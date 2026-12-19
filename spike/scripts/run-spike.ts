// Phase 0 spike runner: executes every check against devnet + the devnet TEE ER and
// writes evidence (signatures, values, timings) to spike/results.json.
import * as anchor from "@coral-xyz/anchor";
import { BN, Program } from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import {
  getAuthToken,
  getPermissionStatus,
  waitUntilPermissionActive,
  permissionPdaFromAccount,
  EPHEMERAL_VAULT_ID,
  MAGIC_PROGRAM_ID,
  PERMISSION_PROGRAM_ID,
  DELEGATION_PROGRAM_ID,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import nacl from "tweetnacl";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { randomBytes } from "node:crypto";

const BASE_RPC = process.env.BASE_RPC ?? "https://rpc.magicblock.app/devnet";
const TEE_RPC = process.env.TEE_RPC ?? "https://devnet-tee.magicblock.app";
const TEE_VALIDATOR = new PublicKey("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo"); // getIdentity on devnet-tee
const EPHEMERAL_QUEUE = new PublicKey("5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc"); // vrf::consts::DEFAULT_EPHEMERAL_QUEUE
const HYDRA_EPHEMERAL = new PublicKey("eHyd5BU8QffvHi4GnXwxrK4WpS7pM2x9UGKHBWii7mf"); // hydra_api::ephemeral::ID
const SOL_USD_FEED = new PublicKey("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu");

const idl = JSON.parse(readFileSync(new URL("../target/idl/mh_spike.json", import.meta.url), "utf8"));
const owner = Keypair.fromSecretKey(
  Uint8Array.from(JSON.parse(readFileSync(`${homedir()}/.config/solana/id.json`, "utf8"))),
);
const stranger = Keypair.generate(); // never a permission member, never funded

const results: Record<string, unknown> = { startedAt: new Date().toISOString(), owner: owner.publicKey.toBase58() };
const save = () => writeFileSync(new URL("../results.json", import.meta.url), JSON.stringify(results, null, 2));
const log = (k: string, v: unknown) => {
  results[k] = v;
  console.log(`• ${k}:`, typeof v === "string" ? v : JSON.stringify(v));
  save();
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const wallet = (kp: Keypair) => new anchor.Wallet(kp);
const base = new Connection(BASE_RPC, "confirmed");
const baseProgram = new Program<any>(idl, new anchor.AnchorProvider(base, wallet(owner), { commitment: "confirmed" }));

async function teeConnFor(kp: Keypair): Promise<{ conn: Connection; url: string }> {
  const auth = await getAuthToken(TEE_RPC, kp.publicKey, (m: Uint8Array) =>
    Promise.resolve(nacl.sign.detached(m, kp.secretKey)),
  );
  const url = `${TEE_RPC}?token=${auth.token}`;
  return { conn: new Connection(url, { commitment: "confirmed", wsEndpoint: `${TEE_RPC.replace(/^http/, "ws")}?token=${auth.token}` }), url };
}

const probePda = PublicKey.findProgramAddressSync([Buffer.from("probe"), owner.publicKey.toBuffer()], baseProgram.programId)[0];
const permissionPda = permissionPdaFromAccount(probePda);

async function erLogs(conn: Connection, sig: string) {
  for (let i = 0; i < 20; i++) {
    const tx = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" }).catch(() => null);
    if (tx) return { err: tx.meta?.err ?? null, logs: tx.meta?.logMessages ?? [] };
    await sleep(500);
  }
  return { err: "not found", logs: [] as string[] };
}

async function main() {
  log("programId", baseProgram.programId.toBase58());
  log("probe", probePda.toBase58());
  log("permissionPda", permissionPda.toBase58());

  // ---------- BASE: initialize + delegate to the TEE validator ----------
  const baseInfo = await base.getAccountInfo(probePda);
  if (!baseInfo) {
    const secret = new BN(randomBytes(8).toString("hex"), 16);
    const sig = await baseProgram.methods.initialize(secret).accountsPartial({ owner: owner.publicKey }).rpc();
    log("base.initialize", { sig, secret: secret.toString() });
  } else if (baseInfo.owner.equals(DELEGATION_PROGRAM_ID)) {
    log("base.initialize", "probe already delegated from a previous run");
  }
  if (!(await base.getAccountInfo(probePda))!.owner.equals(DELEGATION_PROGRAM_ID)) {
    const sig = await baseProgram.methods
      .delegateProbe()
      .accountsPartial({ owner: owner.publicKey, probe: probePda })
      .remainingAccounts([{ pubkey: TEE_VALIDATOR, isSigner: false, isWritable: false }])
      .rpc();
    log("base.delegate", sig);
  }

  const ownerTee = await teeConnFor(owner);
  const teeProgram = new Program<any>(idl, new anchor.AnchorProvider(ownerTee.conn, wallet(owner), { commitment: "confirmed" }));

  // wait for the TEE clone
  const t0 = Date.now();
  for (;;) {
    const a = await ownerTee.conn.getAccountInfo(probePda).catch(() => null);
    if (a && a.owner.equals(baseProgram.programId)) break;
    if (Date.now() - t0 > 60_000) throw new Error("probe never showed up on TEE");
    await sleep(1000);
  }
  log("tee.cloneVisibleAfterMs", Date.now() - t0);

  // ---------- CHECK 1: private permission ----------
  {
    const sig = await teeProgram.methods
      .initPermission()
      .accountsPartial({
        owner: owner.publicKey,
        probe: probePda,
        permission: permissionPda,
        permissionProgram: PERMISSION_PROGRAM_ID,
        ephemeralVault: EPHEMERAL_VAULT_ID,
        magicProgram: MAGIC_PROGRAM_ID,
      })
      .rpc();
    log("check1.initPermission", { sig, ...(await erLogs(ownerTee.conn, sig)) });
    log("check1.permissionActive", await waitUntilPermissionActive(TEE_RPC, probePda, 30_000));
    log("check1.permissionStatus", await getPermissionStatus(ownerTee.url, probePda).catch((e) => String(e)));

    const strangerTee = await teeConnFor(stranger);
    const anon = new Connection(TEE_RPC, "confirmed");
    const readAs = async (c: Connection) => {
      try {
        const a = await c.getAccountInfo(probePda);
        if (!a) return "null (hidden)";
        const p = teeProgram.coder.accounts.decode("probe", a.data);
        return { visible: true, secret: p.secret.toString() };
      } catch (e) {
        return `error: ${String(e).slice(0, 200)}`;
      }
    };
    log("check1.readAsOwnerMember", await readAs(ownerTee.conn));
    log("check1.readAsStrangerWithToken", await readAs(strangerTee.conn));
    log("check1.readAsAnonymousNoToken", await readAs(anon));
  }

  // ---------- CHECK 2: VRF from inside the TEE ER ----------
  {
    const before = (await (teeProgram.account as any).probe.fetch(probePda)).rndCount as number;
    const t = Date.now();
    const sig = await teeProgram.methods
      .requestRandomness(7)
      .accountsPartial({ payer: owner.publicKey, probe: probePda, oracleQueue: EPHEMERAL_QUEUE })
      .rpc();
    log("check2.requestSig", { sig, ...(await erLogs(ownerTee.conn, sig)) });
    let after = before;
    while (Date.now() - t < 90_000) {
      after = (await (teeProgram.account as any).probe.fetch(probePda)).rndCount as number;
      if (after > before) break;
      await sleep(500);
    }
    const p = await (teeProgram.account as any).probe.fetch(probePda);
    const sigs = await ownerTee.conn.getSignaturesForAddress(probePda, { limit: 5 }).catch(() => []);
    log("check2.vrf", {
      callbackReceived: after > before,
      latencyMs: Date.now() - t,
      rnd: Buffer.from(p.rnd as number[]).toString("hex"),
      recentProbeSigs: sigs.map((s) => s.signature),
    });
  }

  // ---------- CHECK 3: oracle read inside a TEE instruction ----------
  {
    const sig = await teeProgram.methods
      .readPrice()
      .accountsPartial({ owner: owner.publicKey, probe: probePda, priceFeed: SOL_USD_FEED })
      .rpc();
    const p = await (teeProgram.account as any).probe.fetch(probePda);
    log("check3.oracle", {
      sig,
      price: (p.price as BN).toString(),
      humanPrice: Number((p.price as BN).toString()) / 1e8,
      publishTime: (p.pricePublishTime as BN).toString(),
      ageSecsInsideIx: (p.priceAgeSecs as BN).toString(),
      readSlot: (p.priceReadSlot as BN).toString(),
      logs: (await erLogs(ownerTee.conn, sig)).logs.filter((l) => l.includes("oracle:")),
    });
  }

  // ---------- CHECK 4: Hydra crank on the TEE ER ----------
  {
    const s1 = await ownerTee.conn.getSlot();
    const tt = Date.now();
    await sleep(5000);
    const s2 = await ownerTee.conn.getSlot();
    const msPerSlot = (Date.now() - tt) / (s2 - s1);
    log("check4.teeSlotTimeMs", msPerSlot);
    const intervalSlots = Math.max(1, Math.round(1000 / msPerSlot)); // ~1s
    const seed = randomBytes(32);
    const crank = PublicKey.findProgramAddressSync([Buffer.from("crank"), probePda.toBuffer(), seed], HYDRA_EPHEMERAL)[0];
    const sig = await teeProgram.methods
      .scheduleTick([...seed], new BN(intervalSlots), new BN(3))
      .accountsPartial({
        payer: owner.publicKey,
        probe: probePda,
        crank,
        vault: EPHEMERAL_VAULT_ID,
        magicProgram: MAGIC_PROGRAM_ID,
        hydraProgram: HYDRA_EPHEMERAL,
      })
      .rpc();
    log("check4.schedule", { sig, crank: crank.toBase58(), intervalSlots, ...(await erLogs(ownerTee.conn, sig)) });
    const t = Date.now();
    let ticks = 0;
    while (Date.now() - t < 60_000) {
      ticks = Number((await (teeProgram.account as any).probe.fetch(probePda)).ticks);
      if (ticks >= 3) break;
      await sleep(500);
    }
    const p = await (teeProgram.account as any).probe.fetch(probePda);
    const crankSigs = await ownerTee.conn.getSignaturesForAddress(crank, { limit: 10 }).catch(() => []);
    log("check4.crank", {
      ticks,
      waitedMs: Date.now() - t,
      crankStartSlot: (p.crankStartSlot as BN).toString(),
      lastTickSlot: (p.lastTickSlot as BN).toString(),
      triggerSigs: crankSigs.map((s) => s.signature),
    });
    // a direct call must be rejected by require_hydra_crank
    try {
      await teeProgram.methods.tick().accountsPartial({ probe: probePda }).rpc();
      log("check4.directCallRejected", false);
    } catch (e) {
      log("check4.directCallRejected", String(e).slice(0, 300));
    }
  }

  // ---------- reveal: flip permission public, stranger can now read ----------
  {
    const sig = await teeProgram.methods
      .setPublic()
      .accountsPartial({
        owner: owner.publicKey,
        probe: probePda,
        permission: permissionPda,
        permissionProgram: PERMISSION_PROGRAM_ID,
        ephemeralVault: EPHEMERAL_VAULT_ID,
        magicProgram: MAGIC_PROGRAM_ID,
      })
      .rpc();
    await sleep(2000);
    const strangerTee = await teeConnFor(stranger);
    const a = await strangerTee.conn.getAccountInfo(probePda).catch((e) => String(e));
    log("reveal.setPublic", {
      sig,
      strangerReadAfter: a && typeof a !== "string" ? "visible" : String(a),
      permissionStatus: await getPermissionStatus(strangerTee.url, probePda).catch((e) => String(e)),
    });
  }

  // ---------- commit + undelegate back to base ----------
  {
    const sig = await teeProgram.methods
      .undelegate()
      .accountsPartial({
        payer: owner.publicKey,
        probe: probePda,
        permission: permissionPda,
        permissionProgram: PERMISSION_PROGRAM_ID,
        ephemeralVault: EPHEMERAL_VAULT_ID,
      })
      .rpc();
    const t = Date.now();
    let back = false;
    while (Date.now() - t < 90_000) {
      const a = await base.getAccountInfo(probePda);
      if (a && a.owner.equals(baseProgram.programId)) { back = true; break; }
      await sleep(1500);
    }
    const p = back ? await (baseProgram.account as any).probe.fetch(probePda) : null;
    log("undelegate", {
      sig,
      backOnBase: back,
      afterMs: Date.now() - t,
      committed: p && { ticks: p.ticks.toString(), rndCount: p.rndCount, price: p.price.toString(), isPublic: p.isPublic },
    });
  }
  log("finishedAt", new Date().toISOString());
}

main().catch((e) => {
  log("fatal", String(e?.stack ?? e).slice(0, 2000));
  process.exit(1);
});
