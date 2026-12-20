import { Buffer } from "buffer";
import { PublicKey } from "@solana/web3.js";
import {
  delegateBufferPdaFromDelegatedAccountAndOwnerProgram,
  delegationMetadataPdaFromDelegatedAccount,
  delegationRecordPdaFromDelegatedAccount,
  escrowPdaFromEscrowAuthority,
  magicFeeVaultPdaFromValidator,
  permissionPdaFromAccount,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import { ACTION_ESCROW_INDEX, HYDRA_EPHEMERAL_ID, PROGRAM_ID } from "./constants";

export const u64le = (n: bigint | number) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};

export const tablePda = (tableId: bigint | number) =>
  PublicKey.findProgramAddressSync([Buffer.from("table"), u64le(tableId)], PROGRAM_ID)[0];

export const handPda = (table: PublicKey, player: PublicKey) =>
  PublicKey.findProgramAddressSync([Buffer.from("hand"), table.toBuffer(), player.toBuffer()], PROGRAM_ID)[0];

export const vaultPda = (table: PublicKey) =>
  PublicKey.findProgramAddressSync([Buffer.from("vault"), table.toBuffer()], PROGRAM_ID)[0];

/** `market_holdem::crank_seed`: "tick:" ‖ table_id LE ‖ zero padding to 32 bytes. */
export const crankSeed = (tableId: bigint | number) => {
  const seed = Buffer.alloc(32);
  seed.write("tick:", 0, "ascii");
  u64le(tableId).copy(seed, 5);
  return seed;
};

/** Hydra ephemeral crank PDA `[b"crank", sponsor, seed]` (hydra-api `find_ephemeral_base_crank_pda`). */
export const crankPda = (table: PublicKey, tableId: bigint | number) =>
  PublicKey.findProgramAddressSync([Buffer.from("crank"), table.toBuffer(), crankSeed(tableId)], HYDRA_EPHEMERAL_ID)[0];

export const permissionPda = (account: PublicKey) => permissionPdaFromAccount(account);

/** The vault's Magic Action escrow (DLP `["balance", vault, 255]`). */
export const actionEscrowPda = (table: PublicKey) => escrowPdaFromEscrowAuthority(vaultPda(table), ACTION_ESCROW_INDEX);

export const magicFeeVault = (validator: PublicKey) => magicFeeVaultPdaFromValidator(validator);

/** Delegation PDAs of `account`; its buffer lives under the program that owns it (ours by default). */
export const delegationPdas = (account: PublicKey, ownerProgram: PublicKey = PROGRAM_ID) => ({
  buffer: delegateBufferPdaFromDelegatedAccountAndOwnerProgram(account, ownerProgram),
  record: delegationRecordPdaFromDelegatedAccount(account),
  metadata: delegationMetadataPdaFromDelegatedAccount(account),
});

/** gum SessionTokenV2 PDA: `["session_token_v2", target_program, session_signer, authority]`. */
export const sessionTokenPda = (sessionSigner: PublicKey, authority: PublicKey, sessionProgram: PublicKey) =>
  PublicKey.findProgramAddressSync(
    [Buffer.from("session_token_v2"), PROGRAM_ID.toBuffer(), sessionSigner.toBuffer(), authority.toBuffer()],
    sessionProgram,
  )[0];
