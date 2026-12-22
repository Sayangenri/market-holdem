// MarketHoldemClient: every program instruction, plus reads, waits and subscriptions.
//
// Base-layer transactions (create/join/delegate/start/cancel/claim) go through the Magic Router.
// Game transactions (deal/open_betting/act/settle) go straight to the TEE: the TEE is not in the
// router's routes (NOTES.md). Hands are read through the player's own authenticated TEE connection.
import { Buffer } from "buffer";
import { AnchorProvider, BN, BorshCoder, EventParser, Program } from "@coral-xyz/anchor";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SystemInstruction,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  VersionedTransaction,
} from "@solana/web3.js";
import {
  createTopUpEscrowInstruction,
  DELEGATION_PROGRAM_ID,
  EPHEMERAL_VAULT_ID,
  MAGIC_CONTEXT_ID,
  MAGIC_PROGRAM_ID,
  PERMISSION_PROGRAM_ID,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import { SessionTokenManager } from "@magicblock-labs/gum-sdk";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { IDL } from "./idl/idl";
const idlJson: any = IDL;
import type { MarketHoldem } from "./idl/market_holdem";
import {
  ACTION_ESCROW_INDEX,
  DEFAULT_ESCROW_TOP_UP,
  DEFAULT_MARKET_SECS,
  EPHEMERAL_VRF_QUEUE,
  HYDRA_EPHEMERAL_ID,
  INSTRUCTIONS_SYSVAR,
  MAX_SEATS,
  PROGRAM_ID,
  SESSION_PROGRAM_ID,
  SLOT_HASHES_SYSVAR,
  VRF_PROGRAM_ID,
} from "./constants";
import { defaultEndpoints, Endpoints, keypairWallet, makeConnections, TeeAuth, WalletSigner } from "./connections";
import { feedsForMask } from "./oracle";
import {
  actionEscrowPda,
  crankPda,
  delegationPdas,
  handPda,
  magicFeeVault,
  permissionPda,
  sessionTokenPda,
  tablePda,
  vaultPda,
} from "./pda";
import { decodeHand, decodeTable, HandState, PHASES, TableState } from "./state";
import {

  ata,
  chipMintAuthorityPda,
  ConfigState,
  configPda,
  decodeConfig,
  decodeTokenPayout,
  DEFAULT_USDC_BUY_IN,
  eataOf,
  ESPL_PROGRAM_ID,
  esplVault,
  payoutPda,
  POT,
  stackPda,
  TokenPayoutState,
  TREASURY,
} from "./usdc";
import {
  fetchLeaderboard,
  LeaderboardEntry,
  registerPlayerIxs,
  scoreReceiptPda,
  SOAR_GAME,
  SOAR_LEADERBOARD,
  SOAR_PROGRAM_ID,
  SOAR_TOP_ENTRIES,
  soarAuthPda,
  soarPlayerPda,
  soarPlayerScoresPda,
  soarStatus,
} from "./soar";

export type ActionName = "check" | "bet" | "call" | "raise" | "fold";
export type Where = "base" | "tee";

export interface Session {
  signer: Keypair;
  token: PublicKey;
  validUntil: number;
}

export class TxError extends Error {
  constructor(
    message: string,
    public readonly signature?: string,
    public readonly logs: string[] = [],
  ) {
    super(message);
  }
}

const randomBytes = (n: number) => Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(n)));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Pays base-layer fees for this client's own transactions, plus the player's rent and session
 * top-up (an extra transfer from the sponsor at the front of the transaction). `cosign` must
 * throw `SponsorRefused` when it won't sign; `sendBase` then falls back to the wallet paying.
 */
export interface FeeSponsor {
  feePayer: PublicKey;
  cosign(tx: Transaction): Promise<Transaction>;
}
export class SponsorRefused extends Error {}
/** The player's approval outlived the transaction's blockhash: build and sign it again (still sponsored). */
export class SponsorExpired extends Error {}

/** Lamports a 0-byte system account must keep once it holds any (rent exemption). */
const RENT_EXEMPT_EMPTY = 890_880;
/** Provisional sponsor → player transfer used only to measure what a transaction costs the player. */
const PROBE_TOP_UP = 50_000_000;

export class MarketHoldemClient {
  readonly ep: Endpoints;
  readonly base: Connection;
  readonly router: Connection & { prepareTransaction(tx: Transaction): Promise<Transaction> };
  readonly teeAuth: TeeAuth;
  readonly program: Program<MarketHoldem>;
  readonly coder: BorshCoder;
  readonly events: EventParser;
  /** Send base-layer txs through the Magic Router (default) or straight to the base RPC. */
  useRouter = true;
  /** When set, this client's own base-layer transactions are fee-sponsored. */
  sponsor: FeeSponsor | null = null;
  /** Whether the last `sendBase` was paid by the sponsor. */
  lastSponsored = false;

  constructor(
    readonly wallet: WalletSigner,
    endpoints: Partial<Endpoints> = {},
  ) {
    this.ep = { ...defaultEndpoints(), ...endpoints };
    const c = makeConnections(this.ep);
    this.base = c.base;
    this.router = c.router as any;
    this.teeAuth = c.tee;
    const provider = new AnchorProvider(this.base, wallet as any, { commitment: "confirmed" });
    this.program = new Program<MarketHoldem>(idlJson as MarketHoldem, provider);
    this.coder = new BorshCoder(idlJson as any);
    this.events = new EventParser(PROGRAM_ID, this.coder);
  }

  static fromKeypair(kp: Keypair, endpoints: Partial<Endpoints> = {}) {
    return new MarketHoldemClient(keypairWallet(kp), endpoints);
  }

  get me() {
    return this.wallet.publicKey;
  }

  tee(): Promise<Connection> {
    return this.teeAuth.connection(this.wallet);
  }

  // ------------------------------------------------------------------ sending

  private async confirm(conn: Connection, sig: string, blockhash: string, lastValidBlockHeight: number) {
    let res: { value: { err: unknown } };
    try {
      res = await this.pollConfirm(conn, sig, lastValidBlockHeight);
    } catch (e) {
      // A slow RPC can miss the confirmation and report the blockhash expired even though the
      // transaction landed. Ask for its status before calling it failed, so nobody pays twice.
      let st = null;
      for (let i = 0; i < 6 && !st; i++) {
        st = (await conn.getSignatureStatuses([sig], { searchTransactionHistory: true }).catch(() => null))?.value[0] ?? null;
        if (!st) await sleep(1500);
      }
      if (!st) throw e;
      res = { value: { err: st.err } };
    }
    if (res.value.err) {
      const logs = await this.logsOf(conn, sig);
      throw new TxError(`transaction failed: ${JSON.stringify(res.value.err)}`, sig, logs);
    }
  }

  /** Poll the signature every half second: much faster than a subscription on slow public RPCs. */
  private async pollConfirm(conn: Connection, sig: string, lastValidBlockHeight: number): Promise<{ value: { err: unknown } }> {
    for (let i = 0; ; i++) {
      const st = (await conn.getSignatureStatuses([sig]).catch(() => null))?.value[0];
      if (st && (st.err || st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return { value: { err: st.err } };
      if (i % 6 === 5 && (await conn.getBlockHeight("confirmed").catch(() => 0)) > lastValidBlockHeight) throw new Error(`Signature ${sig} has expired: block height exceeded.`);
      await sleep(500);
    }
  }

  async logsOf(conn: Connection, sig: string): Promise<string[]> {
    for (let i = 0; i < 10; i++) {
      const tx = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" }).catch(() => null);
      if (tx) return tx.meta?.logMessages ?? [];
      await sleep(400);
    }
    return [];
  }

  /** Sign with the wallet (+ extra keypairs) and send on the base layer. */
  async sendBase(ixs: TransactionInstruction[], extraSigners: Keypair[] = []): Promise<string> {
    const sp = this.sponsor;
    if (sp) {
      for (let attempt = 0; ; attempt++) {
        try {
          const sig = await this.sendSponsored(ixs, extraSigners, sp);
          this.lastSponsored = true;
          return sig;
        } catch (e) {
          // A slow approval expires the blockhash: ask again, still sponsored. Never switch the bill to the player for that.
          if (e instanceof SponsorExpired) {
            if (attempt < 1) continue;
            throw new TxError("The approval took too long and expired. Please try again.");
          }
          if (!(e instanceof SponsorRefused)) throw e;
          console.warn("fee sponsor refused, paying from the wallet:", e.message);
          break;
        }
      }
    }
    this.lastSponsored = false;
    // Transfers the sponsor would have made (funding the dealer and bots) come from the wallet instead.
    const own = sp
      ? ixs.map((ix) => {
          if (!ix.programId.equals(SystemProgram.programId) || SystemInstruction.decodeInstructionType(ix) !== "Transfer") return ix;
          const t = SystemInstruction.decodeTransfer(ix);
          return t.fromPubkey.equals(sp.feePayer) ? SystemProgram.transfer({ fromPubkey: this.me, toPubkey: t.toPubkey, lamports: t.lamports }) : ix;
        })
      : ixs;
    return this.sendSigned(own, extraSigners, this.me);
  }

  /** The address that funds helper keys (dealer, bots) for this client's next transaction. */
  get funder(): PublicKey {
    return this.sponsor?.feePayer ?? this.me;
  }

  private async sendSponsored(ixs: TransactionInstruction[], extraSigners: Keypair[], sp: FeeSponsor): Promise<string> {
    // Measure what the transaction costs the wallet (rent, session top-up) with a provisional top-up.
    const pre = await this.base.getBalance(this.me, "confirmed");
    const probe = new Transaction().add(SystemProgram.transfer({ fromPubkey: sp.feePayer, toPubkey: this.me, lamports: PROBE_TOP_UP }), ...ixs);
    probe.feePayer = sp.feePayer;
    probe.recentBlockhash = (await this.base.getLatestBlockhash("confirmed")).blockhash;
    const sim = await this.base.simulateTransaction(new VersionedTransaction(probe.compileMessage()), {
      sigVerify: false,
      replaceRecentBlockhash: true,
      commitment: "confirmed",
      accounts: { encoding: "base64", addresses: [this.me.toBase58()] },
    });
    if (sim.value.err) throw new TxError(`Transaction simulation failed: ${JSON.stringify(sim.value.err)}`, undefined, sim.value.logs ?? []);
    const post = sim.value.accounts?.[0]?.lamports ?? pre + PROBE_TOP_UP;
    const spend = pre + PROBE_TOP_UP - post;
    const topUp = spend > 0 ? spend + Math.max(0, RENT_EXEMPT_EMPTY - pre) : 0;
    const all = topUp > 0 ? [SystemProgram.transfer({ fromPubkey: sp.feePayer, toPubkey: this.me, lamports: topUp }), ...ixs] : ixs;
    return this.sendSigned(all, extraSigners, sp.feePayer, sp);
  }

  private async sendSigned(ixs: TransactionInstruction[], extraSigners: Keypair[], feePayer: PublicKey, sp?: FeeSponsor): Promise<string> {
    const tx = new Transaction().add(...ixs);
    tx.feePayer = feePayer;
    const conn = this.useRouter ? this.router : this.base;
    const { blockhash, lastValidBlockHeight } = this.useRouter
      ? await (this.router as any).getLatestBlockhashForTransaction(tx)
      : await this.base.getLatestBlockhash("confirmed");
    tx.recentBlockhash = blockhash;
    tx.lastValidBlockHeight = lastValidBlockHeight;
    if (extraSigners.length) tx.partialSign(...extraSigners);
    let signed = await this.wallet.signTransaction(tx);
    if (sp) signed = await sp.cosign(signed);
    let sig: string;
    try {
      sig = await conn.sendRawTransaction(signed.serialize(), { skipPreflight: false, preflightCommitment: "confirmed" });
    } catch (e: any) {
      throw new TxError(e.message ?? String(e), undefined, e.logs ?? e.transactionLogs ?? []);
    }
    await this.confirm(this.base, sig, blockhash, lastValidBlockHeight);
    return sig;
  }

  /**
   * Send on the TEE. `feePayer` defaults to the wallet; pass a session keypair to sign with it
   * instead (no wallet popup).
   */
  async sendTee(ixs: TransactionInstruction[], signer?: Keypair): Promise<string> {
    const conn = await this.tee();
    const tx = new Transaction().add(...ixs);
    tx.feePayer = signer ? signer.publicKey : this.me;
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
    tx.recentBlockhash = blockhash;
    const signed = signer ? (tx.sign(signer), tx) : await this.wallet.signTransaction(tx);
    const raw = signed.serialize();
    let sig: string;
    try {
      sig = await conn.sendRawTransaction(raw, { skipPreflight: false, preflightCommitment: "confirmed" });
    } catch (e: any) {
      throw new TxError(e.message ?? String(e), undefined, e.logs ?? e.transactionLogs ?? []);
    }
    await this.confirm(conn, sig, blockhash, lastValidBlockHeight);
    return sig;
  }

  // ------------------------------------------------------------------ reads

  /** Where the table lives now: on base while waiting/after settlement, on the TEE in between. */
  async locate(table: PublicKey): Promise<Where | null> {
    const info = await this.base.getAccountInfo(table, "confirmed");
    if (!info) return null;
    if (info.owner.equals(PROGRAM_ID)) return "base";
    if (info.owner.equals(DELEGATION_PROGRAM_ID)) return "tee";
    return null;
  }

  async fetchTable(tableOrId: PublicKey | bigint | number, where?: Where): Promise<(TableState & { where: Where }) | null> {
    const table = tableOrId instanceof PublicKey ? tableOrId : tablePda(tableOrId);
    const loc = where ?? (await this.locate(table));
    if (!loc) return null;
    // Tables are public on the TEE: read them without a wallet signature.
    const conn = loc === "base" ? this.base : this.teeAuth.public_();
    const info = await conn.getAccountInfo(table, "confirmed");
    if (!info) return null;
    return { ...decodeTable(this.coder, table, info.data), where: loc };
  }

  /** My private hand: readable only by me on the TEE, by anyone on base after settlement. */
  async fetchMyHand(table: PublicKey): Promise<HandState | null> {
    return this.fetchHand(table, this.me);
  }

  async fetchHand(table: PublicKey, player: PublicKey, where?: Where): Promise<HandState | null> {
    const hand = handPda(table, player);
    const loc = where ?? (await this.locate(hand));
    if (!loc) return null;
    const conn = loc === "base" ? this.base : await this.tee();
    const info = await conn.getAccountInfo(hand, "confirmed");
    return info ? decodeHand(this.coder, hand, info.data) : null;
  }

  /** Tables owned by the program on base (waiting, settled, cancelled). In-game tables are delegated. */
  async listBaseTables(conn: Connection = this.base): Promise<TableState[]> {
    const disc = (idlJson as any).accounts.find((a: any) => a.name === "Table").discriminator as number[];
    const accs = await conn.getProgramAccounts(PROGRAM_ID, {
      commitment: "confirmed",
      filters: [{ memcmp: { offset: 0, bytes: Buffer.from(disc).toString("base64"), encoding: "base64" } as any }],
    });
    // Tables from older program versions have a shorter layout: skip what doesn't decode.
    return accs.flatMap((a) => {
      try {
        return [decodeTable(this.coder, a.pubkey, a.account.data)];
      } catch {
        return [];
      }
    });
  }

  /** Subscribe to table updates on the TEE (the table account is not private). */
  async onTable(table: PublicKey, cb: (t: TableState) => void): Promise<() => Promise<void>> {
    const conn = this.teeAuth.public_();
    const id = conn.onAccountChange(table, (info) => cb(decodeTable(this.coder, table, info.data)), { commitment: "confirmed" });
    return () => conn.removeAccountChangeListener(id);
  }

  /** Poll until `pred` holds (works across the base ↔ TEE move). */
  async waitTable(
    tableOrId: PublicKey | bigint | number,
    pred: (t: TableState & { where: Where }) => boolean,
    { timeoutMs = 60_000, intervalMs = 500, where }: { timeoutMs?: number; intervalMs?: number; where?: Where } = {},
  ): Promise<TableState & { where: Where }> {
    const deadline = Date.now() + timeoutMs;
    let last: (TableState & { where: Where }) | null = null;
    while (Date.now() < deadline) {
      last = await this.fetchTable(tableOrId, where).catch(() => null);
      if (last && pred(last)) return last;
      await sleep(intervalMs);
    }
    throw new Error(`timed out waiting for table; last phase: ${last ? PHASES[last.phase] : "none"}`);
  }

  parseEvents(logs: string[]) {
    return [...this.events.parseLogs(logs)];
  }

  // ------------------------------------------------------------------ base layer

  newTableId(): bigint {
    return randomBytes(8).readBigUInt64LE() >> 1n; // keep it positive for JS consumers
  }

  /**
   * @param marketSecs minimum hand length from the start of betting (0–1800). A hand that finishes
   *   betting early with ≥2 seats live waits in `MarketRun` so prices have time to move.
   */
  async createTable(buyInLamports: bigint, marketSecs = DEFAULT_MARKET_SECS, tableId: bigint = this.newTableId()) {
    const { ix, table } = await this.createTableIx(buyInLamports, marketSecs, tableId);
    const sig = await this.sendBase([ix]);
    return { tableId, table, sig };
  }

  async createTableIx(buyInLamports: bigint, marketSecs = DEFAULT_MARKET_SECS, tableId: bigint = this.newTableId()) {
    const table = tablePda(tableId);
    const ix = await this.program.methods
      .createTable(new BN(tableId.toString()), new BN(buyInLamports.toString()), marketSecs)
      .accountsStrict({
        host: this.me,
        config: configPda(),
        table,
        vault: vaultPda(table),
        hand: handPda(table, this.me),
        systemProgram: SystemProgram.programId,
      })
      .instruction();
    return { ix, table, tableId };
  }

  async joinTable(tableOrId: PublicKey | bigint) {
    return this.sendBase([await this.joinTableIx(tableOrId)]);
  }

  /** Join any table: a SOL or demo table with `join_table`, a USDC table with `join_token_table`. */
  async joinTableIx(tableOrId: PublicKey | bigint, known?: TableState) {
    const table = tableOrId instanceof PublicKey ? tableOrId : tablePda(tableOrId);
    const t = known ?? (await this.fetchTable(table, "base"));
    if (!t) throw new Error("table not found");
    const vault = vaultPda(table);
    if (t.kind === "usdc") {
      const stack = stackPda(table, this.me);
      return this.program.methods
        .joinTokenTable()
        .accountsStrict({
          player: this.me,
          config: configPda(),
          table,
          vault,
          hand: handPda(table, this.me),
          vaultAta: ata(t.tokenMint, vault),
          playerAta: ata(t.tokenMint, this.me),
          chipMint: t.chipMint,
          chipMintAuthority: chipMintAuthorityPda(),
          stack,
          stackAta: ata(t.chipMint, stack),
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .instruction();
    }
    return this.program.methods
      .joinTable()
      .accountsStrict({
        player: this.me,
        config: configPda(),
        table,
        vault,
        hand: handPda(table, this.me),
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  // ------------------------------------------------------------------ config

  private configCache?: { at: number; c: ConfigState };

  /** The program config (accepted USDC and CHIP mints, commission, pause). Cached for 30 s. */
  async fetchConfig(fresh = false): Promise<ConfigState> {
    if (!fresh && this.configCache && Date.now() - this.configCache.at < 30_000) return this.configCache.c;
    const addr = configPda();
    const a = await this.base.getAccountInfo(addr, "confirmed");
    if (!a) throw new Error("program config not initialized (run scripts/usdc-setup.ts)");
    const c = decodeConfig(this.coder, addr, a.data);
    this.configCache = { at: Date.now(), c };
    return c;
  }

  // ------------------------------------------------------------------ USDC tables (played as CHIP)

  /** USDC in `owner`'s wallet (base units of the configured mint). */
  async usdcBalance(owner: PublicKey = this.me): Promise<bigint> {
    const { tokenMint } = await this.fetchConfig();
    // a plain account read: some free RPCs refuse getTokenAccountBalance ("indexed" method)
    const info = await this.base.getAccountInfo(ata(tokenMint, owner), "confirmed");
    if (!info) return 0n; // no USDC account yet
    if (info.data.length < 72) throw new Error("not a token account");
    return Buffer.from(info.data).readBigUInt64LE(64); // SPL token account: amount at byte 64
  }

  /** Create a USDC table: the buy-in (default 0.5 USDC) moves to the escrow, the host gets 24 CHIP. */
  async createTokenTable(buyIn = DEFAULT_USDC_BUY_IN, marketSecs = DEFAULT_MARKET_SECS, tableId: bigint = this.newTableId()) {
    const { ix, table } = await this.createTokenTableIx(buyIn, marketSecs, tableId);
    const sig = await this.sendBase([ix]);
    return { tableId, table, sig };
  }

  async createTokenTableIx(buyIn = DEFAULT_USDC_BUY_IN, marketSecs = DEFAULT_MARKET_SECS, tableId: bigint = this.newTableId()) {
    const cfg = await this.fetchConfig();
    const table = tablePda(tableId);
    const vault = vaultPda(table);
    const stack = stackPda(table, this.me);
    const ix = await this.program.methods
      .createTokenTable(new BN(tableId.toString()), new BN(buyIn.toString()), marketSecs)
      .accountsStrict({
        host: this.me,
        config: cfg.address,
        table,
        vault,
        hand: handPda(table, this.me),
        payout: payoutPda(table),
        mint: cfg.tokenMint,
        vaultAta: ata(cfg.tokenMint, vault),
        hostAta: ata(cfg.tokenMint, this.me),
        chipMint: cfg.chipMint,
        chipMintAuthority: chipMintAuthorityPda(),
        stack,
        stackAta: ata(cfg.chipMint, stack),
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
    return { ix, table, tableId };
  }

  /** Create a demo table: virtual credits, nothing escrowed (players still pay rent and fees). */
  async createDemoTable(marketSecs = DEFAULT_MARKET_SECS, tableId: bigint = this.newTableId()) {
    const { ix, table } = await this.createDemoTableIx(marketSecs, tableId);
    const sig = await this.sendBase([ix]);
    return { tableId, table, sig };
  }

  async createDemoTableIx(marketSecs = DEFAULT_MARKET_SECS, tableId: bigint = this.newTableId()) {
    const table = tablePda(tableId);
    const ix = await this.program.methods
      .createDemoTable(new BN(tableId.toString()), marketSecs)
      .accountsStrict({
        host: this.me,
        config: configPda(),
        table,
        vault: vaultPda(table),
        hand: handPda(table, this.me),
        systemProgram: SystemProgram.programId,
      })
      .instruction();
    return { ix, table, tableId };
  }

  /** Put one CHIP account of a full USDC table into eSPL on the TEE: seat 0–3's stack or `POT`. */
  async delegateChipsIx(t: TableState, index: number) {
    const table = t.address;
    const payout = payoutPda(table);
    const owner = index === POT ? vaultPda(table) : stackPda(table, t.seats[index]);
    const eata = eataOf(owner, t.chipMint);
    const { esplVault: gv, esplVaultAta } = esplVault(t.chipMint);
    const dp = delegationPdas(payout);
    const de = delegationPdas(eata, ESPL_PROGRAM_ID);
    return this.program.methods
      .delegateChips(index)
      .accountsStrict({
        payer: this.me,
        config: configPda(),
        table,
        bufferPayout: dp.buffer,
        delegationRecordPayout: dp.record,
        delegationMetadataPayout: dp.metadata,
        payout,
        vaultOrStack: owner,
        ownerAta: ata(t.chipMint, owner),
        ownerEata: eata,
        chipMint: t.chipMint,
        esplVault: gv,
        esplVaultAta,
        eataBuffer: de.buffer,
        eataRecord: de.record,
        eataMetadata: de.metadata,
        esplProgram: ESPL_PROGRAM_ID,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        ownerProgram: PROGRAM_ID,
        delegationProgram: DELEGATION_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  /** A USDC table's record: on base until it is delegated with the CHIP, on the TEE during the
   * game, back on base once `pay_chips` commits it. */
  async fetchPayout(table: PublicKey): Promise<(TokenPayoutState & { where: Where }) | null> {
    const addr = payoutPda(table);
    const b = await this.base.getAccountInfo(addr, "confirmed");
    if (!b) return null;
    if (b.owner.equals(PROGRAM_ID)) return { ...decodeTokenPayout(this.coder, addr, b.data), where: "base" };
    // a program account with no permission, like the table: the public TEE endpoint reads it
    const tee = await this.teeAuth.public_().getAccountInfo(addr, "confirmed");
    return tee ? { ...decodeTokenPayout(this.coder, addr, tee.data), where: "tee" } : null;
  }

  /** Settle a USDC table's CHIP on the TEE and fix every seat's USDC. Permissionless; once. */
  async payChips(tableId: bigint) {
    const table = tablePda(tableId);
    const c = await this.fetchPayout(table);
    if (!c) throw new Error("not a USDC table");
    if (c.where !== "tee" || c.paid) return null;
    if (!c.settled) throw new Error("table not settled yet");
    const vault = vaultPda(table);
    const stacks = c.seats.map((p) => stackPda(table, p));
    const ix = await this.program.methods
      .payChips()
      .accountsStrict({
        payer: this.me,
        payout: c.address,
        vault,
        potAta: ata(c.chipMint, vault),
        stack0: stacks[0],
        stack1: stacks[1],
        stack2: stacks[2],
        stack3: stacks[3],
        stackAta0: ata(c.chipMint, stacks[0]),
        stackAta1: ata(c.chipMint, stacks[1]),
        stackAta2: ata(c.chipMint, stacks[2]),
        stackAta3: ata(c.chipMint, stacks[3]),
        tokenProgram: TOKEN_PROGRAM_ID,
        magicProgram: MAGIC_PROGRAM_ID,
        magicContext: MAGIC_CONTEXT_ID,
      })
      .instruction();
    return this.sendTee([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ix]);
  }

  async claimUsdcIx(table: PublicKey, seat: number, c: TokenPayoutState) {
    const recipient = seat === TREASURY ? c.treasury : c.seats[seat];
    const vault = vaultPda(table);
    return this.program.methods
      .claimUsdc(seat)
      .accountsStrict({
        caller: this.me,
        payout: c.address,
        vault,
        vaultAta: ata(c.mint, vault),
        recipient,
        recipientAta: ata(c.mint, recipient),
        mint: c.mint,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  /**
   * Claim a seat's USDC (default: my seat) from the escrow to that seat's wallet, once the
   * CHIP payout is on base. Returns null if there is nothing (left) to claim.
   */
  async claimUsdc(tableId: bigint, seat?: number, payer?: Keypair): Promise<string | null> {
    const table = tablePda(tableId);
    const c = await this.fetchPayout(table);
    if (!c) throw new Error("not a USDC table");
    if (c.where !== "base" || !c.paid) return null;
    const s = seat ?? c.seats.findIndex((p) => p.equals(this.me));
    if (s < 0) throw new Error("not seated at this table");
    if (c.claimed & (1 << s)) return null;
    const ixs = [await this.claimUsdcIx(table, s, c)];
    // The house fee sits in the escrow until someone collects it to the treasury; the first
    // player to claim does it in the same transaction (anyone may, the money only goes there).
    if (s !== TREASURY && c.rake > 0n && !(c.claimed & (1 << TREASURY))) ixs.push(await this.claimUsdcIx(table, TREASURY, c));
    return payer ? this.sendBaseAs(ixs, payer) : this.sendBase(ixs);
  }

  async delegateHandIx(table: PublicKey, seat: number, seatPlayer: PublicKey) {
    const hand = handPda(table, seatPlayer);
    const d = delegationPdas(hand);
    return this.program.methods
      .delegateHand(seat)
      .accountsStrict({
        payer: this.me,
        config: configPda(),
        table,
        bufferHand: d.buffer,
        delegationRecordHand: d.record,
        delegationMetadataHand: d.metadata,
        hand,
        ownerProgram: PROGRAM_ID,
        delegationProgram: DELEGATION_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .remainingAccounts([{ pubkey: this.ep.teeValidator, isSigner: false, isWritable: false }])
      .instruction();
  }

  /**
   * Full table → delegate the 4 hands, then start the game (delegates the table) and fund the
   * vault's Magic Action escrow. Permissionless; idempotent across retries.
   */
  async startGame(tableId: bigint, escrowTopUp = DEFAULT_ESCROW_TOP_UP) {
    const table = tablePda(tableId);
    const t = await this.fetchTable(table, "base");
    if (!t) throw new Error("table not found");
    if (t.where !== "base" || t.phase !== PHASES.indexOf("Waiting")) return { started: false as const };
    if (t.seatCount < MAX_SEATS) throw new Error("table is not full");
    const hands = t.seats.map((p) => handPda(table, p));
    const infos = await this.base.getMultipleAccountsInfo(hands, "confirmed");
    const delegateIxs: TransactionInstruction[] = [];
    for (let s = 0; s < MAX_SEATS; s++) {
      if (!infos[s]?.owner.equals(DELEGATION_PROGRAM_ID)) delegateIxs.push(await this.delegateHandIx(table, s, t.seats[s]));
    }
    // Every delegation below is independent, so they all go out at once and the game starts after
    // one round of confirmations instead of seven. Two hands per transaction keeps each well under
    // the size and CU limits.
    const pending: Promise<string>[] = [];
    for (let i = 0; i < delegateIxs.length; i += 2) {
      pending.push(this.sendBase([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ...delegateIxs.slice(i, i + 2)]));
    }
    const chipRemaining: { pubkey: PublicKey; isSigner: boolean; isWritable: boolean }[] = [];
    if (t.kind === "usdc") {
      // the four CHIP stacks and the pot go into eSPL on the TEE; the last one also delegates
      // the payout record. One per transaction (each is three eSPL CPIs).
      const payout = payoutPda(table);
      const info = await this.base.getAccountInfo(payout, "confirmed");
      if (info?.owner.equals(PROGRAM_ID)) {
        const ready = decodeTokenPayout(this.coder, payout, info.data).chipsReady;
        // whichever chip transaction lands last also delegates the payout record (chips_ready full)
        for (let i = 0; i <= POT; i++) {
          if (ready & (1 << i)) continue;
          pending.push(this.delegateChipsIx(t, i).then((ix) => this.sendBase([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ix])));
        }
      }
      for (const a of [payout, delegationPdas(payout).record]) chipRemaining.push({ pubkey: a, isSigner: false, isWritable: false });
    }
    const settled = await Promise.allSettled(pending);
    const failed = settled.find((r): r is PromiseRejectedResult => r.status === "rejected");
    // a failed one is retried on the next run: the steps above skip what is already delegated
    if (failed) throw failed.reason;
    const sigs = settled.map((r) => (r as PromiseFulfilledResult<string>).value);
    const d = delegationPdas(table);
    const start = await this.program.methods
      .startGame(new BN(tableId.toString()))
      .accountsStrict({
        payer: this.me,
        config: configPda(),
        bufferTable: d.buffer,
        delegationRecordTable: d.record,
        delegationMetadataTable: d.metadata,
        table,
        hand0: hands[0],
        hand1: hands[1],
        hand2: hands[2],
        hand3: hands[3],
        ownerProgram: PROGRAM_ID,
        delegationProgram: DELEGATION_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .remainingAccounts([{ pubkey: this.ep.teeValidator, isSigner: false, isWritable: false }, ...chipRemaining])
      .instruction();
    const vault = vaultPda(table);
    // only SOL tables schedule a payout Magic Action, so only they fund its escrow
    const topUp = t.kind !== "sol" ? [] : [createTopUpEscrowInstruction(actionEscrowPda(table), vault, this.me, escrowTopUp, ACTION_ESCROW_INDEX)];
    sigs.push(await this.sendBase([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), start, ...topUp]));
    return { started: true as const, sigs };
  }

  async cancelTable(tableId: bigint) {
    const table = tablePda(tableId);
    const t = await this.fetchTable(table, "base");
    if (!t) throw new Error("table not found");
    const vault = vaultPda(table);
    const usdc = t.kind === "usdc";
    const tok = <T>(v: T) => (usdc ? v : null);
    const ix = await this.program.methods
      .cancelTable()
      .accountsStrict({
        caller: this.me,
        config: configPda(),
        table,
        vault,
        systemProgram: SystemProgram.programId,
        mint: tok(t.tokenMint),
        vaultAta: tok(ata(t.tokenMint, vault)),
        tokenProgram: tok(TOKEN_PROGRAM_ID),
        associatedTokenProgram: tok(ASSOCIATED_TOKEN_PROGRAM_ID),
        chipMint: tok(t.chipMint),
      })
      .remainingAccounts(
        t.seats.slice(0, t.seatCount).flatMap((p) => [
          { pubkey: p, isSigner: false, isWritable: true },
          { pubkey: handPda(table, p), isSigner: false, isWritable: true },
          ...(usdc
            ? [
                { pubkey: ata(t.tokenMint, p), isSigner: false, isWritable: true },
                { pubkey: stackPda(table, p), isSigner: false, isWritable: false },
                { pubkey: ata(t.chipMint, stackPda(table, p)), isSigner: false, isWritable: true },
              ]
            : []),
        ]),
      )
      .instruction();
    return this.sendBase([ComputeBudgetProgram.setComputeUnitLimit({ units: 600_000 }), ix]);
  }

  async payoutAccounts(table: PublicKey) {
    const t = await this.fetchTable(table, "base");
    if (!t) throw new Error("table not found");
    return {
      table,
      vault: vaultPda(table),
      seat0: t.seats[0],
      seat1: t.seats[1],
      seat2: t.seats[2],
      seat3: t.seats[3],
      systemProgram: SystemProgram.programId,
    };
  }

  /** Permissionless fallback payout; a no-op if the Magic Action already paid. */
  async claimPayout(tableId: bigint) {
    const table = tablePda(tableId);
    const ix = await this.program.methods.claimPayout().accountsStrict(await this.payoutAccounts(table)).instruction();
    return this.sendBase([ix]);
  }

  // ------------------------------------------------------------------ SOAR leaderboard

  leaderboard(): Promise<LeaderboardEntry[]> {
    return fetchLeaderboard(this.base);
  }

  soarStatus(user: PublicKey = this.me) {
    return soarStatus(this.base, user);
  }

  /** Create a SOAR profile (if needed) and register it for the leaderboard. The wallet signs. */
  async registerForLeaderboard(username: string) {
    const st = await this.soarStatus();
    if (st.registered) return null;
    return this.sendBase(registerPlayerIxs(this.me, username, st.profile));
  }

  async submitLeaderboardIx(table: PublicKey, seat: number, payer: PublicKey = this.me) {
    const t = await this.fetchTable(table, "base");
    if (!t) throw new Error("table not found");
    const player = soarPlayerPda(t.seats[seat]);
    return this.program.methods
      .submitLeaderboard(seat)
      .accountsStrict({
        payer,
        table,
        receipt: scoreReceiptPda(table, seat),
        soarAuth: soarAuthPda(),
        soarPlayer: player,
        soarGame: SOAR_GAME,
        soarLeaderboard: SOAR_LEADERBOARD,
        soarPlayerScores: soarPlayerScoresPda(player),
        soarTopEntries: SOAR_TOP_ENTRIES,
        soarProgram: SOAR_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  /**
   * Record each settled winner who registered with SOAR and is not on record yet. Permissionless;
   * pass a funded keypair (e.g. the session signer) to pay without a wallet prompt.
   * Returns the submitted seats and their signatures.
   */
  async submitLeaderboard(tableId: bigint, payer?: Keypair): Promise<{ seat: number; sig: string }[]> {
    const table = tablePda(tableId);
    const t = await this.fetchTable(table, "base");
    // the leaderboard ranks SOL tables (it predates USDC tables; demo credits are not money)
    if (!t || t.phaseName !== "Settled" || t.kind !== "sol") return [];
    const done: { seat: number; sig: string }[] = [];
    for (let seat = 0; seat < t.seatCount; seat++) {
      if (!(t.winners & (1 << seat))) continue;
      const player = soarPlayerPda(t.seats[seat]);
      const [list, receipt] = await this.base.getMultipleAccountsInfo(
        [soarPlayerScoresPda(player), scoreReceiptPda(table, seat)],
        "confirmed",
      );
      if (!list || receipt) continue;
      const ix = await this.submitLeaderboardIx(table, seat, payer?.publicKey ?? this.me);
      const sig = payer ? await this.sendBaseAs([ix], payer) : await this.sendBase([ix]);
      done.push({ seat, sig });
    }
    return done;
  }

  /** Send on base with a local keypair as fee payer and only signer (no wallet prompt). */
  async sendBaseAs(ixs: TransactionInstruction[], payer: Keypair): Promise<string> {
    const tx = new Transaction().add(...ixs);
    tx.feePayer = payer.publicKey;
    const { blockhash, lastValidBlockHeight } = await this.base.getLatestBlockhash("confirmed");
    tx.recentBlockhash = blockhash;
    tx.sign(payer);
    let sig: string;
    try {
      sig = await this.base.sendRawTransaction(tx.serialize(), { skipPreflight: false, preflightCommitment: "confirmed" });
    } catch (e: any) {
      throw new TxError(e.message ?? String(e), undefined, e.logs ?? e.transactionLogs ?? []);
    }
    await this.confirm(this.base, sig, blockhash, lastValidBlockHeight);
    return sig;
  }

  vaultBalance(tableId: bigint) {
    return this.base.getBalance(vaultPda(tablePda(tableId)), "confirmed");
  }

  // ------------------------------------------------------------------ TEE (game)

  private handsAndPermissions(table: PublicKey, seats: PublicKey[]) {
    const hands = seats.map((p) => handPda(table, p));
    return {
      hand0: hands[0],
      hand1: hands[1],
      hand2: hands[2],
      hand3: hands[3],
      permission0: permissionPda(hands[0]),
      permission1: permissionPda(hands[1]),
      permission2: permissionPda(hands[2]),
      permission3: permissionPda(hands[3]),
      permissionProgram: PERMISSION_PROGRAM_ID,
      ephemeralVault: EPHEMERAL_VAULT_ID,
    };
  }

  /** Create the private hand permissions and request the VRF deal. Permissionless. */
  async deal(tableId: bigint) {
    const table = tablePda(tableId);
    const t = await this.fetchTable(table, "tee");
    if (!t) throw new Error("table not on the TEE yet");
    const ix = await this.program.methods
      .deal(randomBytes(1)[0])
      .accountsStrict({
        payer: this.me,
        table,
        ...this.handsAndPermissions(table, t.seats),
        magicProgram: MAGIC_PROGRAM_ID,
        oracleQueue: EPHEMERAL_VRF_QUEUE,
        programIdentity: PublicKey.findProgramAddressSync([Buffer.from("identity")], PROGRAM_ID)[0],
        vrfProgram: VRF_PROGRAM_ID,
        slotHashes: SLOT_HASHES_SYSVAR,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
    return this.sendTee([ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }), ix]);
  }

  /** Snapshot start prices, take antes, start the Hydra crank. Permissionless, after `Dealt`. */
  async openBetting(tableId: bigint) {
    const table = tablePda(tableId);
    const t = await this.fetchTable(table, "tee");
    if (!t) throw new Error("table not on the TEE");
    const ix = await this.program.methods
      .openBetting()
      .accountsStrict({
        payer: this.me,
        table,
        crank: crankPda(table, tableId),
        ephemeralVault: EPHEMERAL_VAULT_ID,
        magicProgram: MAGIC_PROGRAM_ID,
        hydraProgram: HYDRA_EPHEMERAL_ID,
      })
      .remainingAccounts(feedsForMask(t.dealtMask).map((pubkey) => ({ pubkey, isSigner: false, isWritable: false })))
      .instruction();
    return this.sendTee([ComputeBudgetProgram.setComputeUnitLimit({ units: 600_000 }), ix]);
  }

  /**
   * Act for my seat, signed by my wallet or by a session key (no popup). On a USDC table the
   * bet moves in CHIP from my stack to the pot; pass the table state you have to skip a read.
   */
  async act(tableId: bigint, action: ActionName, session?: Session, known?: TableState) {
    const table = tablePda(tableId);
    const signer = session ? session.signer.publicKey : this.me;
    const t = known ?? (await this.fetchTable(table, "tee"));
    const usdc = t?.kind === "usdc";
    const stack = usdc ? stackPda(table, t!.seats[t!.toAct]) : null;
    const ix = await this.program.methods
      .act({ [action]: {} } as any)
      .accountsStrict({
        signer,
        table,
        sessionToken: session ? session.token : null,
        stack,
        stackAta: usdc ? ata(t!.chipMint, stack!) : null,
        potAta: usdc ? ata(t!.chipMint, vaultPda(table)) : null,
        tokenProgram: usdc ? TOKEN_PROGRAM_ID : null,
      })
      .instruction();
    return this.sendTee([ix], session?.signer);
  }

  /** Score, reveal, cancel the crank, commit + undelegate with the payout Magic Action. Permissionless. */
  async settle(tableId: bigint) {
    const table = tablePda(tableId);
    const t = await this.fetchTable(table, "tee");
    if (!t) throw new Error("table not on the TEE");
    const live = ~t.folded & 0b1111; // fold-to-one hands settle without feeds
    const feeds = live.toString(2).split("1").length - 1 > 1 ? feedsForMask(t.dealtMask) : [];
    // A game voided before `deal` has no hand permissions: pass None, since the ER rejects a
    // missing account marked writable.
    const accs = this.handsAndPermissions(table, t.seats);
    const perms = [accs.permission0, accs.permission1, accs.permission2, accs.permission3];
    const exist = await (await this.tee()).getMultipleAccountsInfo(perms);
    const [permission0, permission1, permission2, permission3] = perms.map((p, i) => (exist[i] ? p : null));
    const ix = await this.program.methods
      .settle()
      .accountsStrict({
        payer: this.me,
        table,
        ...accs,
        permission0,
        permission1,
        permission2,
        permission3,
        // none if the game is voided before betting opened
        crank: t.crank.equals(PublicKey.default) ? null : t.crank,
        hydraProgram: HYDRA_EPHEMERAL_ID,
        magicFeeVault: magicFeeVault(t.validator),
        vault: vaultPda(table),
        magicProgram: MAGIC_PROGRAM_ID,
        magicContext: MAGIC_CONTEXT_ID,
        payout: t.kind === "usdc" ? payoutPda(table) : null,
      })
      .remainingAccounts(feeds.map((pubkey) => ({ pubkey, isSigner: false, isWritable: false })))
      .instruction();
    return this.sendTee([ComputeBudgetProgram.setComputeUnitLimit({ units: 1_200_000 }), ix]);
  }

  // ------------------------------------------------------------------ session keys

  /** Create a gum SessionTokenV2 for this program on base (one wallet signature). */
  async createSession(validForSecs = 3600, topUpLamports = 10_000_000): Promise<Session> {
    const { ix, session } = await this.createSessionIx(validForSecs, topUpLamports);
    await this.sendBase([ix], [session.signer]);
    return session;
  }

  /** Build `create_session_v2`; the returned session signer must co-sign the transaction. */
  async createSessionIx(validForSecs = 3600, topUpLamports = 10_000_000): Promise<{ ix: TransactionInstruction; session: Session }> {
    const signer = Keypair.generate();
    const token = sessionTokenPda(signer.publicKey, this.me, SESSION_PROGRAM_ID);
    const mgr = new SessionTokenManager(this.wallet as any, this.base);
    const validUntil = Math.floor(Date.now() / 1000) + validForSecs;
    const ix = await (mgr.program.methods as any)
      .createSessionV2(true, new BN(validUntil), new BN(topUpLamports))
      .accountsStrict({
        sessionToken: token,
        sessionSigner: signer.publicKey,
        feePayer: this.me,
        authority: this.me,
        targetProgram: PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
    return { ix, session: { signer, token, validUntil } };
  }

  /** Is this session token still on-chain and unexpired (base layer)? */
  async sessionValid(session: Session): Promise<boolean> {
    if (session.validUntil < Date.now() / 1000 + 60) return false;
    return !!(await this.base.getAccountInfo(session.token, "confirmed"));
  }
}

export { INSTRUCTIONS_SYSVAR };
