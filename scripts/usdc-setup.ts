// One-time devnet setup for USDC tables (played with CHIP). Idempotent; devnet only.
//   npx tsx scripts/usdc-setup.ts
// 1. Checks Circle's devnet USDC mint on-chain: SPL Token program, 6 decimals, initialized.
// 2. The CHIP mint: 6 decimals, mint authority = the program's `chip-mint` PDA (only buy-ins mint
//    CHIP), no freeze authority. Created from bots/keys/chip-mint.json (gitignored) if missing.
// 3. eSPL's global vault for CHIP and the vault's CHIP ATA, which hold every CHIP deposit.
// 4. The program config: devnet USDC, CHIP, a 0.5 USDC entry, 0% commission, the devnet TEE as
//    the only validator. Must be signed by the upgrade authority; admin = that wallet until the
//    multisig takes over (scripts/multisig-setup.ts).
import { readFileSync } from "node:fs";
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { createInitializeMint2Instruction, getMinimumBalanceForRentExemptMint, MINT_SIZE, TOKEN_PROGRAM_ID, unpackMint } from "@solana/spl-token";
import { deriveVault, deriveVaultAta, initVaultAtaIx, initVaultIx } from "@magicblock-labs/ephemeral-rollups-sdk";
import { BN } from "@coral-xyz/anchor";
import {
  CHIP_DECIMALS,
  CHIP_DEVNET,
  chipMintAuthorityPda,
  configPda,
  DEFAULT_USDC_BUY_IN,
  MarketHoldemClient,
  PROGRAM_ID,
  USDC_DECIMALS,
  USDC_DEVNET,
} from "@market-holdem/sdk";
import { cliWallet } from "@market-holdem/bots";

const admin = cliWallet();
const c = MarketHoldemClient.fromKeypair(admin);
const genesis = await c.base.getGenesisHash();
// devnet genesis (solana docs, "Clusters"); refuse to configure anything else
if (genesis !== "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG") throw new Error(`not devnet (genesis ${genesis})`);

// 1. USDC
const usdcInfo = await c.base.getAccountInfo(USDC_DEVNET, "confirmed");
if (!usdcInfo || !usdcInfo.owner.equals(TOKEN_PROGRAM_ID)) throw new Error("devnet USDC mint missing or not an SPL Token mint");
const usdc = unpackMint(USDC_DEVNET, usdcInfo);
if (usdc.decimals !== USDC_DECIMALS || !usdc.isInitialized) throw new Error(`unexpected USDC mint: ${usdc.decimals} decimals`);
console.log("USDC", USDC_DEVNET.toBase58(), `token program ${usdcInfo.owner.toBase58()}, ${usdc.decimals} decimals, supply ${usdc.supply}`);

// 2. CHIP
const chipInfo = await c.base.getAccountInfo(CHIP_DEVNET, "confirmed");
if (chipInfo) {
  const m = unpackMint(CHIP_DEVNET, chipInfo);
  if (!m.mintAuthority?.equals(chipMintAuthorityPda()) || m.decimals !== CHIP_DECIMALS || m.freezeAuthority)
    throw new Error("CHIP mint exists with the wrong authority, decimals or a freeze authority");
  console.log("CHIP exists", CHIP_DEVNET.toBase58(), `supply ${m.supply}`);
} else {
  const mintKp = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(readFileSync(new URL("../bots/keys/chip-mint.json", import.meta.url), "utf8"))),
  );
  if (!mintKp.publicKey.equals(CHIP_DEVNET)) throw new Error(`keypair is ${mintKp.publicKey}, expected ${CHIP_DEVNET}`);
  const sig = await c.sendBase(
    [
      SystemProgram.createAccount({
        fromPubkey: admin.publicKey,
        newAccountPubkey: CHIP_DEVNET,
        space: MINT_SIZE,
        lamports: await getMinimumBalanceForRentExemptMint(c.base),
        programId: TOKEN_PROGRAM_ID,
      }),
      createInitializeMint2Instruction(CHIP_DEVNET, CHIP_DECIMALS, chipMintAuthorityPda(), null),
    ],
    [mintKp],
  );
  console.log("CHIP created", CHIP_DEVNET.toBase58(), sig);
}

// 3. eSPL global vault for CHIP
const [vault] = deriveVault(CHIP_DEVNET);
const vaultAta = deriveVaultAta(CHIP_DEVNET, vault);
const [v, va] = await c.base.getMultipleAccountsInfo([vault, vaultAta], "confirmed");
if (v && va) {
  console.log("eSPL CHIP vault exists", vault.toBase58(), "ATA", vaultAta.toBase58());
} else {
  const ixs = v ? [] : [initVaultIx(vault, CHIP_DEVNET, admin.publicKey)];
  ixs.push(initVaultAtaIx(admin.publicKey, vaultAta, vault, CHIP_DEVNET));
  console.log("eSPL CHIP vault ready", vault.toBase58(), await c.sendBase(ixs));
}

// 4. config
const args = {
  admin: admin.publicKey,
  tokenMint: USDC_DEVNET,
  chipMint: CHIP_DEVNET,
  minTokenBuyIn: new BN(DEFAULT_USDC_BUY_IN.toString()),
  maxTokenBuyIn: new BN(DEFAULT_USDC_BUY_IN.toString()),
  rakeBps: 0,
  rakeCap: new BN(0),
  treasury: PublicKey.default,
  validator: c.ep.teeValidator,
};
const programData = PublicKey.findProgramAddressSync([PROGRAM_ID.toBuffer()], new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111"))[0];
if (await c.base.getAccountInfo(configPda(), "confirmed")) {
  console.log("config exists", configPda().toBase58());
} else {
  const ix = await c.program.methods
    .initConfig(args as any)
    .accountsStrict({ authority: admin.publicKey, config: configPda(), programData, systemProgram: SystemProgram.programId })
    .instruction();
  console.log("config created", configPda().toBase58(), await c.sendBase([ix]));
}
const cfg = await c.fetchConfig(true);
console.log(
  JSON.stringify(
    {
      ...cfg,
      address: cfg.address.toBase58(),
      admin: cfg.admin.toBase58(),
      tokenMint: cfg.tokenMint.toBase58(),
      chipMint: cfg.chipMint.toBase58(),
      treasury: cfg.treasury.toBase58(),
      validator: cfg.validator.toBase58(),
      minTokenBuyIn: cfg.minTokenBuyIn.toString(),
      maxTokenBuyIn: cfg.maxTokenBuyIn.toString(),
      rakeCap: cfg.rakeCap.toString(),
    },
    null,
    2,
  ),
);
