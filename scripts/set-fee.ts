// Devnet only: set the house fee on USDC pots through the 2-of-3 Squads multisig that is the config admin.
//   npx tsx scripts/set-fee.ts [bps=300]
// The fee goes to the multisig's vault #0 (the same vault that is the config admin), so only 2 of the
// 3 members can ever move the revenue. Approved by the CLI wallet + test key A (bots/keys/msig-a.json),
// executed by the CLI wallet. Tables copy the fee when they are created; running tables keep their terms.
// Evidence: scripts/fee-results.json.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Keypair, PublicKey, TransactionMessage } from "@solana/web3.js";
import * as multisig from "@sqds/multisig";
import { BN } from "@coral-xyz/anchor";
import { configPda, MarketHoldemClient } from "@market-holdem/sdk";
import { cliWallet } from "@market-holdem/bots";

const bps = Number(process.argv[2] ?? 300);
if (!Number.isInteger(bps) || bps < 0 || bps > 1000) throw new Error("bps must be 0–1000 (the program caps it at 10%)");

const key = (name: string) => {
  const url = new URL(`../bots/keys/${name}.json`, import.meta.url);
  if (!existsSync(url)) throw new Error(`missing bots/keys/${name}.json (run scripts/multisig-setup.ts first)`);
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(url, "utf8"))));
};
const prior = JSON.parse(readFileSync(new URL("./multisig-results.json", import.meta.url), "utf8"));
const msPda = new PublicKey(prior.multisig);
const [vault] = multisig.getVaultPda({ multisigPda: msPda, index: 0 });
if (vault.toBase58() !== prior.vault) throw new Error("vault mismatch");

const dev = cliWallet();
const a = key("msig-a");
const c = MarketHoldemClient.fromKeypair(dev);
const conn = c.base;
if ((await conn.getGenesisHash()) !== "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG") throw new Error("not devnet");

const before = await c.fetchConfig(true);
if (!before.admin.equals(vault)) throw new Error(`config admin is ${before.admin}, not the multisig vault`);
// No per-pot cap beyond the whole escrow (4 × the largest buy-in): the fee is a flat percentage.
const cap = before.maxTokenBuyIn * 4n;

const ix = await c.program.methods
  .setConfig({
    admin: before.admin,
    tokenMint: before.tokenMint,
    chipMint: before.chipMint,
    minTokenBuyIn: new BN(before.minTokenBuyIn.toString()),
    maxTokenBuyIn: new BN(before.maxTokenBuyIn.toString()),
    rakeBps: bps,
    rakeCap: new BN(cap.toString()),
    treasury: vault,
    validator: before.validator,
  } as any)
  .accountsStrict({ admin: vault, config: configPda() })
  .instruction();

const send = async (sig: Promise<string>) => {
  const s = await sig;
  await conn.confirmTransaction(s, "confirmed");
  return s;
};
const ms = await multisig.accounts.Multisig.fromAccountAddress(conn, msPda, "confirmed");
const index = BigInt(ms.transactionIndex.toString()) + 1n;
const txs: Record<string, string> = {};
txs.create = await send(
  multisig.rpc.vaultTransactionCreate({
    connection: conn,
    feePayer: dev,
    multisigPda: msPda,
    transactionIndex: index,
    creator: dev.publicKey,
    vaultIndex: 0,
    ephemeralSigners: 0,
    transactionMessage: new TransactionMessage({ payerKey: vault, recentBlockhash: (await conn.getLatestBlockhash()).blockhash, instructions: [ix] }),
  }),
);
txs.propose = await send(multisig.rpc.proposalCreate({ connection: conn, feePayer: dev, creator: dev, multisigPda: msPda, transactionIndex: index }));
txs.approveCli = await send(multisig.rpc.proposalApprove({ connection: conn, feePayer: dev, member: dev, multisigPda: msPda, transactionIndex: index }));
txs.approveA = await send(multisig.rpc.proposalApprove({ connection: conn, feePayer: dev, member: a, multisigPda: msPda, transactionIndex: index }));
txs.execute = await send(
  multisig.rpc.vaultTransactionExecute({ connection: conn, feePayer: dev, multisigPda: msPda, transactionIndex: index, member: dev.publicKey, signers: [dev] }),
);

const after = await c.fetchConfig(true);
const ok = after.rakeBps === bps && after.treasury.equals(vault) && after.rakeCap === cap && after.admin.equals(vault);
const out = {
  at: new Date().toISOString(),
  cluster: "devnet",
  multisig: msPda.toBase58(),
  proposalIndex: index.toString(),
  before: { rakeBps: before.rakeBps, rakeCap: before.rakeCap.toString(), treasury: before.treasury.toBase58() },
  after: { rakeBps: after.rakeBps, rakeCap: after.rakeCap.toString(), treasury: after.treasury.toBase58() },
  ok,
  txs,
};
writeFileSync(new URL("./fee-results.json", import.meta.url), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
process.exit(ok ? 0 : 1);
