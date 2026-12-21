// One-time mainnet setup after the program deploy. Idempotent. Signed by the deployment wallet
// (upgrade authority, config admin and treasury for the trial — owner's decision, NOTES.md).
//   MARKET_HOLDEM_CLUSTER=mainnet MARKET_HOLDEM_BASE_RPC=https://api.mainnet-beta.solana.com npx tsx scripts/mainnet-setup.ts
// 1. Mainnet USDC checked on-chain (SPL Token, 6 decimals).
// 2. CHIP mint from bots/keys/chip-mint.json (same address as devnet), authority = the program's PDA.
// 3. eSPL global vault for CHIP + its ATA.
// 4. Config: USDC, CHIP, 0.5 USDC entry, 3% house fee (no cap), treasury = admin = deployment wallet,
//    validator = the TEE (MTEWG…, confirmed on mainnet-tee by mainnet-check.ts).
// 5. SOAR game + leaderboard from bots/keys/soar-game.json (same addresses as devnet).
// Evidence: scripts/mainnet-setup-results.json
import { readFileSync, writeFileSync } from "node:fs";
import { Buffer } from "buffer";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { createInitializeMint2Instruction, getMinimumBalanceForRentExemptMint, MINT_SIZE, TOKEN_PROGRAM_ID, unpackMint } from "@solana/spl-token";
import { deriveVault, deriveVaultAta, initVaultAtaIx, initVaultIx } from "@magicblock-labs/ephemeral-rollups-sdk";
import { BN } from "@coral-xyz/anchor";
import {
  CHIP_DECIMALS,
  CHIP_DEVNET as CHIP,
  chipMintAuthorityPda,
  configPda,
  DEFAULT_USDC_BUY_IN,
  LEADERBOARD_DECIMALS,
  MarketHoldemClient,
  PROGRAM_ID,
  SOAR_GAME,
  SOAR_LEADERBOARD,
  SOAR_PROGRAM_ID,
  SOAR_TOP_ENTRIES,
  soarAuthPda,
  USDC_DECIMALS,
  USDC_MAINNET as USDC,
} from "@market-holdem/sdk";
import { assertMainnet, mainnetKeys } from "./mainnet-keys";

const { deployer: admin } = mainnetKeys();
const c = MarketHoldemClient.fromKeypair(admin);
await assertMainnet(c.base);
const out: any = { at: new Date().toISOString(), cluster: "mainnet-beta", admin: admin.publicKey.toBase58(), txs: {} };
const save = () => writeFileSync(new URL("./mainnet-setup-results.json", import.meta.url), JSON.stringify(out, null, 2));
const solStart = await c.base.getBalance(admin.publicKey, "confirmed");

const prog = await c.base.getAccountInfo(PROGRAM_ID, "confirmed");
if (!prog?.executable) throw new Error("program not deployed on mainnet");

// 1. USDC
const usdcInfo = await c.base.getAccountInfo(USDC, "confirmed");
if (!usdcInfo?.owner.equals(TOKEN_PROGRAM_ID)) throw new Error("USDC is not an SPL Token mint");
const usdc = unpackMint(USDC, usdcInfo);
if (usdc.decimals !== USDC_DECIMALS || !usdc.isInitialized) throw new Error("unexpected USDC mint");

// 2. CHIP
const chipInfo = await c.base.getAccountInfo(CHIP, "confirmed");
if (chipInfo) {
  const m = unpackMint(CHIP, chipInfo);
  if (!m.mintAuthority?.equals(chipMintAuthorityPda()) || m.decimals !== CHIP_DECIMALS || m.freezeAuthority) throw new Error("CHIP exists with wrong settings");
} else {
  const mintKp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(new URL("../bots/keys/chip-mint.json", import.meta.url), "utf8"))));
  if (!mintKp.publicKey.equals(CHIP)) throw new Error("chip-mint keypair mismatch");
  out.txs.chipMint = await c.sendBase(
    [
      SystemProgram.createAccount({ fromPubkey: admin.publicKey, newAccountPubkey: CHIP, space: MINT_SIZE, lamports: await getMinimumBalanceForRentExemptMint(c.base), programId: TOKEN_PROGRAM_ID }),
      createInitializeMint2Instruction(CHIP, CHIP_DECIMALS, chipMintAuthorityPda(), null),
    ],
    [mintKp],
  );
  save();
}

// 3. eSPL vault for CHIP
const [vault] = deriveVault(CHIP);
const vaultAta = deriveVaultAta(CHIP, vault);
const [v, va] = await c.base.getMultipleAccountsInfo([vault, vaultAta], "confirmed");
if (!(v && va)) {
  const ixs = v ? [] : [initVaultIx(vault, CHIP, admin.publicKey)];
  ixs.push(initVaultAtaIx(admin.publicKey, vaultAta, vault, CHIP));
  out.txs.esplVault = await c.sendBase(ixs);
  save();
}

// 4. config
if (!(await c.base.getAccountInfo(configPda(), "confirmed"))) {
  const programData = PublicKey.findProgramAddressSync([PROGRAM_ID.toBuffer()], new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111"))[0];
  const ix = await c.program.methods
    .initConfig({
      admin: admin.publicKey,
      tokenMint: USDC,
      chipMint: CHIP,
      minTokenBuyIn: new BN(DEFAULT_USDC_BUY_IN.toString()),
      maxTokenBuyIn: new BN(DEFAULT_USDC_BUY_IN.toString()),
      rakeBps: 300,
      rakeCap: new BN((DEFAULT_USDC_BUY_IN * 4n).toString()),
      treasury: admin.publicKey,
      validator: c.ep.teeValidator,
    } as any)
    .accountsStrict({ authority: admin.publicKey, config: configPda(), programData, systemProgram: SystemProgram.programId })
    .instruction();
  out.txs.config = await c.sendBase([ix]);
  save();
}

// 5. SOAR
const str = (s: string) => {
  const b = Buffer.from(s, "utf8");
  const len = Buffer.alloc(4);
  len.writeUInt32LE(b.length);
  return Buffer.concat([len, b]);
};
const gameKp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(new URL("../bots/keys/soar-game.json", import.meta.url), "utf8"))));
if (!gameKp.publicKey.equals(SOAR_GAME)) throw new Error("soar-game keypair mismatch");
const [game, lb] = await c.base.getMultipleAccountsInfo([SOAR_GAME, SOAR_LEADERBOARD], "confirmed");
if (!game) {
  const auth = [admin.publicKey, soarAuthPda()];
  const authVec = Buffer.alloc(4);
  authVec.writeUInt32LE(auth.length);
  out.txs.soarGame = await c.sendBase(
    [
      new TransactionInstruction({
        programId: SOAR_PROGRAM_ID,
        keys: [
          { pubkey: admin.publicKey, isSigner: true, isWritable: true },
          { pubkey: SOAR_GAME, isSigner: true, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data: Buffer.concat([
          Buffer.from([0x2c, 0x3e, 0x66, 0xf7, 0x7e, 0xd0, 0x82, 0xd7]),
          str("Market Hold'em"),
          str("Poker where the cards are tokens and the market is the dealer"),
          Buffer.from([5, 2]),
          PublicKey.default.toBuffer(),
          authVec,
          ...auth.map((k) => k.toBuffer()),
        ]),
      }),
    ],
    [gameKp],
  );
  save();
}
if (!lb) {
  out.txs.soarLeaderboard = await c.sendBase([
    new TransactionInstruction({
      programId: SOAR_PROGRAM_ID,
      keys: [
        { pubkey: admin.publicKey, isSigner: true, isWritable: false },
        { pubkey: admin.publicKey, isSigner: true, isWritable: true },
        { pubkey: SOAR_GAME, isSigner: false, isWritable: true },
        { pubkey: SOAR_LEADERBOARD, isSigner: false, isWritable: true },
        { pubkey: SOAR_TOP_ENTRIES, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data: Buffer.concat([
        Buffer.from([144, 52, 184, 146, 225, 137, 102, 49]),
        str("Biggest wins: net profit in one hand"),
        PublicKey.default.toBuffer(),
        Buffer.from([1, LEADERBOARD_DECIMALS]),
        Buffer.from([0, 0]),
        Buffer.from([10, 0, 0]),
      ]),
    }),
  ]);
  save();
}

const cfg = await c.fetchConfig(true);
out.config = {
  address: cfg.address.toBase58(),
  admin: cfg.admin.toBase58(),
  tokenMint: cfg.tokenMint.toBase58(),
  chipMint: cfg.chipMint.toBase58(),
  buyIn: cfg.minTokenBuyIn.toString(),
  rakeBps: cfg.rakeBps,
  rakeCap: cfg.rakeCap.toString(),
  treasury: cfg.treasury.toBase58(),
  validator: cfg.validator.toBase58(),
  paused: cfg.paused,
};
out.checks = {
  configOk: cfg.rakeBps === 300 && cfg.tokenMint.equals(USDC) && cfg.chipMint.equals(CHIP) && cfg.treasury.equals(admin.publicKey) && cfg.admin.equals(admin.publicKey),
  chipMint: !!(await c.base.getAccountInfo(CHIP, "confirmed")),
  esplVault: !!(await c.base.getAccountInfo(vaultAta, "confirmed")),
  soar: !!(await c.base.getAccountInfo(SOAR_LEADERBOARD, "confirmed")),
};
out.solSpent = (solStart - (await c.base.getBalance(admin.publicKey, "confirmed"))) / LAMPORTS_PER_SOL;
save();
console.log(JSON.stringify(out, null, 2));
