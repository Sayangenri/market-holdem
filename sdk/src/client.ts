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
  SystemProgram,
  Transaction,
  TransactionInstruction,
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
    const res = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
    if (res.value.err) {
      const logs = await this.logsOf(conn, sig);
      throw new TxError(`transaction failed: ${JSON.stringify(res.value.err)}`, sig, logs);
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
    const tx = new Transaction().add(...ixs);
    tx.feePayer = this.me;
    const conn = this.useRouter ? this.router : this.base;
    const { blockhash, lastValidBlockHeight } = this.useRouter
      ? await (this.router as any).getLatestBlockhashForTransaction(tx)
      : await this.base.getLatestBlockhash("confirmed");
    tx.recentBlockhash = blockhash;
    tx.lastValidBlockHeight = lastValidBlockHeight;
    if (extraSigners.length) tx.partialSign(...extraSigners);
    const signed = await this.wallet.signTransaction(tx);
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
  async listBaseTables(): Promise<TableState[]> {
    const disc = (idlJson as any).accounts.find((a: any) => a.name === "Table").discriminator as number[];
    const accs = await this.base.getProgramAccounts(PROGRAM_ID, {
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

  async joinTableIx(tableOrId: PublicKey | bigint) {
    const table = tableOrId instanceof PublicKey ? tableOrId : tablePda(tableOrId);
    return this.program.methods
      .joinTable()
      .accountsStrict({
        player: this.me,
        table,
        vault: vaultPda(table),
        hand: handPda(table, this.me),
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  async delegateHandIx(table: PublicKey, seat: number, seatPlayer: PublicKey) {
    const hand = handPda(table, seatPlayer);
    const d = delegationPdas(hand);
    return this.program.methods
      .delegateHand(seat)
      .accountsStrict({
        payer: this.me,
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
    const sigs: string[] = [];
    // Two hands per transaction keeps each well under the size and CU limits.
    for (let i = 0; i < delegateIxs.length; i += 2) {
      sigs.push(await this.sendBase([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ...delegateIxs.slice(i, i + 2)]));
    }
    const d = delegationPdas(table);
    const start = await this.program.methods
      .startGame(new BN(tableId.toString()))
      .accountsStrict({
        payer: this.me,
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
      .remainingAccounts([{ pubkey: this.ep.teeValidator, isSigner: false, isWritable: false }])
      .instruction();
    const vault = vaultPda(table);
    const topUp = createTopUpEscrowInstruction(actionEscrowPda(table), vault, this.me, escrowTopUp, ACTION_ESCROW_INDEX);
    sigs.push(await this.sendBase([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), start, topUp]));
    return { started: true as const, sigs };
  }

  async cancelTable(tableId: bigint) {
    const table = tablePda(tableId);
    const t = await this.fetchTable(table, "base");
    if (!t) throw new Error("table not found");
    const ix = await this.program.methods
      .cancelTable()
      .accountsStrict({ caller: this.me, table, vault: vaultPda(table), systemProgram: SystemProgram.programId })
      .remainingAccounts(
        t.seats.slice(0, t.seatCount).flatMap((p) => [
          { pubkey: p, isSigner: false, isWritable: true },
          { pubkey: handPda(table, p), isSigner: false, isWritable: true },
        ]),
      )
      .instruction();
    return this.sendBase([ix]);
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

  /** Act for my seat, signed by my wallet or by a session key (no popup). */
  async act(tableId: bigint, action: ActionName, session?: Session) {
    const table = tablePda(tableId);
    const signer = session ? session.signer.publicKey : this.me;
    const ix = await this.program.methods
      .act({ [action]: {} } as any)
      .accountsStrict({ signer, table, sessionToken: session ? session.token : null })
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
    const ix = await this.program.methods
      .settle()
      .accountsStrict({
        payer: this.me,
        table,
        ...this.handsAndPermissions(table, t.seats),
        crank: t.crank,
        hydraProgram: HYDRA_EPHEMERAL_ID,
        magicFeeVault: magicFeeVault(t.validator),
        vault: vaultPda(table),
        magicProgram: MAGIC_PROGRAM_ID,
        magicContext: MAGIC_CONTEXT_ID,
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
