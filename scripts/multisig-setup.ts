// Devnet only: hand the program config's admin to a Squads v4 2-of-3 multisig and prove it works.
//   npx tsx scripts/multisig-setup.ts
// Members: the Solana CLI wallet + two test keys (bots/keys/msig-a.json, msig-b.json; gitignored,
// created on first run). Squads v4 program SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf, as
// exported by @sqds/multisig 2.1.4 (PROGRAM_ID) and confirmed deployed on devnet.
// Steps: create the multisig → set_config(admin = vault #0), signed by the current admin → check
// the CLI wallet alone can no longer pause → pause through a vault transaction with 1 then 2
// approvals → unpause with the two test keys only. The program's upgrade authority is NOT moved
// (that is a mainnet step, see NOTES.md). Evidence: scripts/multisig-results.json.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, TransactionInstruction, TransactionMessage } from "@solana/web3.js";
import * as multisig from "@sqds/multisig";
import { BN } from "@coral-xyz/anchor";
import { configPda, MarketHoldemClient } from "@market-holdem/sdk";
import { cliWallet, fund } from "@market-holdem/bots";

const { Permissions } = multisig.types;
const keyFile = (name: string) => {
  const url = new URL(`../bots/keys/${name}.json`, import.meta.url);
  if (!existsSync(url)) writeFileSync(url, JSON.stringify([...Keypair.generate().secretKey]));
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(url, "utf8"))));
};
const results: Record<string, any> = { at: new Date().toISOString(), cluster: "devnet", squadsProgram: multisig.PROGRAM_ID.toBase58(), checks: [], txs: {} };
const save = () => writeFileSync(new URL("./multisig-results.json", import.meta.url), JSON.stringify(results, null, 2));
let failed = 0;
const check = (name: string, ok: boolean, detail?: any) => {
  if (!ok) failed++;
  results.checks.push({ name, ok, detail });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail !== undefined ? " — " + JSON.stringify(detail) : ""}`);
  save();
};
const fails = async (f: () => Promise<unknown>) => {
  try {
    await f();
    return null;
  } catch (e: any) {
    return `${e.message} ${(e.logs ?? []).join(" ")}`;
  }
};

const dev = cliWallet();
const c = MarketHoldemClient.fromKeypair(dev);
const conn = c.base;
if ((await conn.getGenesisHash()) !== "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG") throw new Error("not devnet");
const a = keyFile("msig-a");
const b = keyFile("msig-b");
const createKey = keyFile("msig-create");
await fund(conn, dev, [a.publicKey, b.publicKey], 0.05 * LAMPORTS_PER_SOL);

const [msPda] = multisig.getMultisigPda({ createKey: createKey.publicKey });
const [vault] = multisig.getVaultPda({ multisigPda: msPda, index: 0 });
results.multisig = msPda.toBase58();
results.vault = vault.toBase58();
results.members = [dev.publicKey.toBase58(), a.publicKey.toBase58(), b.publicKey.toBase58()];

if (!(await conn.getAccountInfo(msPda, "confirmed"))) {
  const [programConfig] = multisig.getProgramConfigPda({});
  const { treasury } = await multisig.accounts.ProgramConfig.fromAccountAddress(conn, programConfig);
  results.txs.create = await multisig.rpc.multisigCreateV2({
    connection: conn,
    treasury,
    createKey,
    creator: dev,
    multisigPda: msPda,
    configAuthority: null,
    threshold: 2,
    members: [dev, a, b].map((k) => ({ key: k.publicKey, permissions: Permissions.all() })),
    timeLock: 0,
    rentCollector: null,
    sendOptions: { preflightCommitment: "confirmed" },
  });
  await conn.confirmTransaction(results.txs.create, "confirmed");
}
const ms = await multisig.accounts.Multisig.fromAccountAddress(conn, msPda, "confirmed");
check("multisig is 2-of-3 with no config authority and no time lock", ms.threshold === 2 && ms.members.length === 3 && ms.configAuthority.equals(PublicKey.default) && ms.timeLock === 0, {
  threshold: ms.threshold,
  members: ms.members.map((m) => m.key.toBase58()),
});

// hand the config admin to the vault
let cfg = await c.fetchConfig(true);
if (!cfg.admin.equals(vault)) {
  if (!cfg.admin.equals(dev.publicKey)) throw new Error(`config admin is ${cfg.admin}, neither the CLI wallet nor the vault`);
  const ix = await c.program.methods
    .setConfig({
      admin: vault,
      tokenMint: cfg.tokenMint,
      chipMint: cfg.chipMint,
      minTokenBuyIn: new BN(cfg.minTokenBuyIn.toString()),
      maxTokenBuyIn: new BN(cfg.maxTokenBuyIn.toString()),
      rakeBps: cfg.rakeBps,
      rakeCap: new BN(cfg.rakeCap.toString()),
      treasury: cfg.treasury,
      validator: cfg.validator,
    } as any)
    .accountsStrict({ admin: dev.publicKey, config: configPda() })
    .instruction();
  results.txs.handOver = await c.sendBase([ix]);
  cfg = await c.fetchConfig(true);
}
check("config admin is the multisig vault", cfg.admin.equals(vault), { admin: cfg.admin.toBase58() });

const pauseIx = (p: boolean) => c.program.methods.setPaused(p).accountsStrict({ admin: vault, config: configPda() }).instruction();
const solo = await fails(async () =>
  c.sendBase([await c.program.methods.setPaused(true).accountsStrict({ admin: dev.publicKey, config: configPda() }).instruction()]),
);
check("the CLI wallet alone can no longer change the config", !!solo && /NotAdmin|0x17|has_one|2001/i.test(solo), solo?.slice(0, 100));

/** Propose `ix` from the vault; approve with `approvers`; execute with `executor`. */
async function viaVault(label: string, ix: TransactionInstruction, approvers: Keypair[], executor: Keypair, tryEarly: boolean) {
  const now = await multisig.accounts.Multisig.fromAccountAddress(conn, msPda, "confirmed");
  const index = BigInt(now.transactionIndex.toString()) + 1n;
  const proposer = approvers[0];
  const send = async (sig: Promise<string>) => {
    const s = await sig;
    await conn.confirmTransaction(s, "confirmed");
    return s;
  };
  const txs: Record<string, string> = {};
  txs.create = await send(
    multisig.rpc.vaultTransactionCreate({
      connection: conn,
      feePayer: proposer,
      multisigPda: msPda,
      transactionIndex: index,
      creator: proposer.publicKey,
      vaultIndex: 0,
      ephemeralSigners: 0,
      transactionMessage: new TransactionMessage({ payerKey: vault, recentBlockhash: (await conn.getLatestBlockhash()).blockhash, instructions: [ix] }),
    }),
  );
  txs.propose = await send(multisig.rpc.proposalCreate({ connection: conn, feePayer: proposer, creator: proposer, multisigPda: msPda, transactionIndex: index }));
  txs.approve1 = await send(multisig.rpc.proposalApprove({ connection: conn, feePayer: approvers[0], member: approvers[0], multisigPda: msPda, transactionIndex: index }));
  if (tryEarly) {
    const early = await fails(() =>
      send(multisig.rpc.vaultTransactionExecute({ connection: conn, feePayer: executor, multisigPda: msPda, transactionIndex: index, member: executor.publicKey, signers: [executor] })),
    );
    check(`${label}: one approval is not enough to execute`, !!early, early?.slice(0, 100));
  }
  txs.approve2 = await send(multisig.rpc.proposalApprove({ connection: conn, feePayer: approvers[1], member: approvers[1], multisigPda: msPda, transactionIndex: index }));
  txs.execute = await send(
    multisig.rpc.vaultTransactionExecute({ connection: conn, feePayer: executor, multisigPda: msPda, transactionIndex: index, member: executor.publicKey, signers: [executor] }),
  );
  results.txs[label] = { index: index.toString(), ...txs };
  save();
}

await viaVault("pause", await pauseIx(true), [dev, a], dev, true);
check("2 of 3 (CLI wallet + key A) paused new games", (await c.fetchConfig(true)).paused === true);
await viaVault("unpause", await pauseIx(false), [a, b], b, false);
check("2 of 3 without the CLI wallet (keys A + B) unpaused", (await c.fetchConfig(true)).paused === false);

console.log(`\n${results.checks.length - failed}/${results.checks.length} checks passed`);
process.exit(failed ? 1 : 0);
