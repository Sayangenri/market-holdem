# Market Hold'em — engineering notes

## Phase 0 risk spike — result: ALL FOUR CHECKS PASS on the devnet TEE (2026-12-19)

The commit-reveal fallback is **not needed**. The game will run on the devnet Private Ephemeral
Rollup (TEE) as designed.

Spike code: [spike/programs/mh_spike/src/lib.rs](spike/programs/mh_spike/src/lib.rs),
runner: [spike/scripts/run-spike.ts](spike/scripts/run-spike.ts),
raw evidence: [spike/results.json](spike/results.json) (every signature below is in it).

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | Delegate to TEE + `EphemeralPermission` `is_private: true`, owner-only | ✅ owner reads it (with TEE auth token); a stranger **with its own valid token** gets `null`; an anonymous request gets `null` | init_permission `AfBKhR8L…`; probe clone visible on TEE 330 ms after delegation |
| 1b | Flip permission to `is_private: false` (showdown reveal) | ✅ the stranger can read the account right after `UpdateEphemeralPermissionCpi` | set_public `21Ac14GC…` |
| 2 | VRF requested **inside the TEE ER** via `DEFAULT_EPHEMERAL_QUEUE`, scoped `#[vrf_callback]` | ✅ callback landed **1.39 s** after the request | request `9fysfqFC…` |
| 3 | Oracle feed read **inside a TEE instruction** with freshness checks | ✅ SOL/USD $59.886, `age = 0 s` (publish_time == ER clock), `posted_slot == clock.slot` | read_price `5Hev3JNw…` |
| 4 | Hydra crank created on the TEE ER firing a crank-only handler | ✅ 3/3 ticks at 100-slot interval in 3.1 s; direct call rejected by `require_hydra_crank` (`Incorrect authority provided`) | schedule `2sPvwSXa…`, crank PDA `4SMQ3JMa…` |
| + | Close permission + commit-and-undelegate back to base | ✅ base owner back to program after **2.3 s**, committed state (ticks, rnd, price, is_public) correct on base | undelegate `w6mkZS9h…` |

## Exact versions that worked

| Thing | Version | Notes |
|---|---|---|
| Rust | 1.89.0 | `rust-toolchain.toml` |
| Anchor CLI / `anchor-lang` | 1.0.2 | `Anchor.toml [toolchain] solana_version = "3.1.9"` stops avm swapping Solana releases (it silently switched the active release to 3.0.0 during install) |
| Anchor macro crates | **pinned to 1.0.2 in Cargo.lock** | Cargo resolves `anchor-syn`/`anchor-derive-*`/`anchor-attribute-*` to 1.2.2 → `create_account_allow_prefund` not found. Fix: `cargo update -p <crate> --precise 1.0.2` for each (matches the crank-counter example lock) |
| `ephemeral-rollups-sdk` (Rust) | `=0.18.2`, features `anchor, access-control, vrf, crank` | |
| `hydra-api` | 0.2.2 | |
| `@magicblock-labs/ephemeral-rollups-sdk` (TS) | 0.18.2 | |
| `@coral-xyz/anchor` (TS) | 0.32.1 | |
| `@solana/web3.js` | 1.99.0 | |
| Solana build tools | `cargo-build-sbf` 3.1.9 **with `--tools-version v1.57 --arch v3`** | see deviation below |
| Solana deploy CLI | **Agave 4.4.2** (`~/.local/share/solana/install/releases/4.4.2/…/solana`) | see deviation below |
| Node | 26.0.0 locally (the examples use 24.10.0) | no issues seen |

### ⚠️ Deviation from the brief: SBPF v3 + a newer deploy CLI

Devnet base runs **Agave `solana-core 4.5.0`** and **rejects SBPF v0 deployments**
(`Detected sbpf_version required by the executable which are not enabled`). The default
`cargo-build-sbf 3.1.9` / platform-tools v1.52 output is v0. Evidence: the most recently deployed
MagicBlock program on devnet, the oracle `PriCems…` (slot 534128448), is an SBPF v3 ELF
(e_machine 247, e_flags 0x3), while older ones (Hydra, Permission) are v0.

Working recipe:

```bash
cargo build-sbf --tools-version v1.57 --arch v3 --manifest-path programs/<prog>/Cargo.toml
~/.local/share/solana/install/releases/4.4.2/solana-release/bin/solana program deploy \
  -u https://rpc.magicblock.app/devnet --use-rpc --max-sign-attempts 100 \
  --program-id target/deploy/<prog>-keypair.json target/deploy/<prog>.so
```

- platform-tools v1.52 has no `core` for the v3 target; v1.57 does.
- CLI 3.1.9 cannot parse a v3 ELF (`invalid file header`); Agave 4.4.2 (newest stable with a macOS
  arm64 build — 4.5.0 has none) deploys it. Anchor/SDK code is unchanged; only the build target and
  the deploy CLI differ. `anchor build` is still used to generate the IDL.
- The program runs fine on the TEE ER as SBPF v3 (all checks above).

## IDs and endpoints (all confirmed live, not copied from memory)

| Item | Value | How confirmed |
|---|---|---|
| Base RPC | `https://rpc.magicblock.app/devnet` | used for every base tx; its airdrop works (public `api.devnet.solana.com` rate-limits airdrops and deploys) |
| TEE RPC | `https://devnet-tee.magicblock.app` (`?token=<auth>`), WS `wss://devnet-tee.magicblock.app?token=…` | RPS example config + used in spike |
| TEE validator identity | `MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo` | `getIdentity` on devnet-tee; delegation target |
| TEE validator version | `core 2.1.3` | `getVersion` |
| TEE slot time | **~10 ms** (measured 9.99 ms) | so 1 s ≈ 100 ER slots for Hydra `interval_slots` / turn deadlines |
| Magic Router (devnet) | `https://devnet-router.magicblock.app/` | `getRoutes` lists only devnet-as/eu/us (10 ms block time) — **the TEE is not in the router's routes**, so TEE transactions/reads must go straight to the TEE endpoint with an auth token |
| Delegation program | `DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh` | SDK const |
| Permission program | `ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1` | SDK const |
| Magic program / context / ephemeral vault | `Magic111…`, `MagicContext111…`, `MagicVau1t999…` | SDK consts |
| VRF ephemeral queue | `5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc` (`DEFAULT_EPHEMERAL_QUEUE`) | used in check 2 |
| Hydra ephemeral program | `eHyd5BU8QffvHi4GnXwxrK4WpS7pM2x9UGKHBWii7mf`; crank PDA `[b"crank", sponsor, seed]` | hydra-api 0.2.2 source |
| Pricing oracle program | `PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd` | owner of every feed |
| Spike program (devnet) | `2x3xdJPqSqzP77wxXfVCpc4jWSAUicPiNLemvNtjyDXe` | throwaway |
| Dev wallet | `FmqFFC37PS7Uvj8f5Nqrhc1hpxqJ5XJK9zZtGftzV9C1` (`~/.config/solana/id.json`, devnet only) | |

## Oracle feeds — 22 confirmed live and fresh on the TEE (age 0 s)

Feed PDA = `["price_feed", "pyth-lazer", <lazer id as decimal string>]` under `PriCems…`.
Account = `PriceUpdateV3` (144 bytes, discriminator `[234,161,14,36,172,239,15,232]`):
`8 disc | 32 write_authority | 1 verification_level | feed_id 32 | price i64 | conf u64 |
exponent i32 | publish_time i64 | prev_publish_time i64 | ema_price i64 | ema_conf u64 |
posted_slot u64 | publish_time_ms i64`. The stored `feed_id` equals the account address.

**Exponent:** the stored field is a positive *decimals count* (`8`, or `10` for BONK/PEPE) — the
oracle source writes `decimals` there. The skill says it is `+8` on every feed; on the TEE it is
`+10` for BONK and PEPE. We take the exponent from `pyth_lazer_list.json` and assert
`stored == -list_exponent` as a sanity check.

Base-layer copies are stale/zero (owned by the delegation program) — **read prices on the ER only.**

| Symbol | Lazer id | List exp | Feed account |
|---|---|---|---|
| BTC | 1 | -8 | `71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr` |
| ETH | 2 | -8 | `5vaYr1hpv8yrSpu8w3K95x22byYxUJCCNCSYJtqVWPvG` |
| PYTH | 3 | -8 | `8s2NFDX4KSoFPndkajFmWAjGhG7hhH1qnkLu4EMZqzHF` |
| PEPE | 4 | -10 | `4vNPKfsD743Qixa993s4woso36m69H3uuqcnj6GMdH7x` |
| SOL | 6 | -8 | `ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu` |
| BONK | 9 | -10 | `4WWpu2fva3uZjmZS95fezYFfoydmYi3PU7ApnqG9cYss` |
| WIF | 10 | -8 | `Cy6KSY9DCcJ5HiKL3H4ir6XiSC1PczCCJj7LEe9Y8A7x` |
| SUI | 11 | -8 | `5WLZBMYdJ9PyNLEVxUumz9XZ11446L6dEPHGkPGehJ2j` |
| DOGE | 13 | -8 | `Gi5NTTpv9bzBQTgjKyqczJPtSbH1ojebLFgRrP3JKZYZ` |
| XRP | 14 | -8 | `6ghNHfjf5YP1aKtpAfdHK1KrtKEm5Ww6SaDffDTxf5xX` |
| AVAX | 18 | -8 | `HVJYkTTj3cK5SBGyfMi6GfuUKWK1zmVSs23nVcRwFhfS` |
| LINK | 19 | -8 | `7PSQntC3hQvRPxQLgQTMtMM8U6JDFttmzBow3fT57tQT` |
| RENDER | 34 | -8 | `HZFAA9ddj39Wicd1fY3TFy5fQSQvLy5867UVVLZg8CC4` |
| RAY | 54 | -8 | `uXugBZDXUvFnBYF5Yizrf8TqfxsgnKBXWEEDZRC3ZtY` |
| JTO | 91 | -8 | `G27CrnbG37qfRH15eaXbPtNQ48VagMttoJQBarpRK5nc` |
| JUP | 92 | -8 | `G2kZYbT2e2qig54RH8FY6G5ihq1QsxTZsNVuAZMV7AW2` |
| PENGU | 97 | -8 | `4guYu7di8tSfFgt7hWntxr2v4ZJLf6yp4X8Dq7ECEbqW` |
| HYPE | 110 | -8 | `CxEkVoCUwSAprvAhdWRPH63JeioQVNDtyZYEMRXuLu6x` |
| POPCAT | 130 | -8 | `AuiyyRtjbTfrnoALr48n8yzXTNYN96Q2Rrh9bBirLHdc` |
| MEW | 137 | -8 | `2rJdmzvSY6AAH5DvE2rXsMtg8nfLkuwTmGz9eMTGu6BM` |
| FARTCOIN | 182 | -8 | `CVFcoSKcJZGMDv9xJWNERXxHjs7KcT3RYBPLCHdG2Jok` |
| TRUMP | 203 | -8 | `C2UFtZHYkcNR6a1Z7chMd82UwYDZZN2SNVhSFoiksCKZ` |

22 ≥ 12 needed for 4 players × 3 tokens, so no cut to 3 players / 2 tokens is required.
Probe: `cd spike && npx tsx scripts/probe-feeds.ts`.

## Findings that shape the full build

- **Permission member flags**: `AUTHORITY_FLAG | TX_LOGS_FLAG | TX_MESSAGE_FLAG | TX_BALANCES_FLAG`
  (sealed-auction pattern) — enough for the owner to read the account and its tx logs.
- **Rent pre-funding**: the delegated PDA pays permission rent and Hydra crank rent on the ER.
  Fund it on base with `ephemeral_rent(EphemeralPermission::size_of(n))` +
  `ephemeral_rent(crank_account_size(region_len_for(metas, data)))` before delegating.
- **Close the ER-local permission before commit-and-undelegate** (done in the same instruction).
- **TEE privacy is per account, not per field.** A `Hand` PDA per player is the right granularity;
  the shared `Table` must stay public (or be readable by all seated players).
- **The TEE is not in the Magic Router's routes.** The frontend sends base txs through the Magic
  Router / base RPC, and all game txs and reads go directly to `devnet-tee` with the player's auth
  token. Confirm against the docs in milestone 4 whether the router can forward TEE txs.
- **Turn timer**: 10 ms ER slots → e.g. a 30 s turn = 3000 slots; Hydra tick interval 100 slots (≈1 s).
- `getPermissionStatus` / `waitUntilPermissionActive` from the TS SDK 0.18.2 fail on devnet-tee
  (`Permission status request failed`, empty body) both with and without a token. Privacy still
  works; the client should instead poll `getAccountInfo` with the owner's token. To investigate
  (might need a different URL form) — **not blocking**.
- `CreateEphemeralPermission` logs `Deprecated MagicBlockInstruction::CreateMagicAccount; migrate to
  … EphSystem111…` — emitted by the permission program itself on validator 2.1.3, not our code.

## Open risks (not covered by the spike)

1. **Magic Action payout from a TEE commit** — not exercised yet. Milestone 3 must test
   commit-and-undelegate + `add_post_commit_actions` → base `payout`, including escrow funding
   (`TopUpEphemeralBalance` in the magic-actions example) and the `#[action]` escrow-signer check,
   plus the `claim_payout` fallback.
2. **Session keys on the TEE** — the session-token account must be readable on the TEE ER; verify
   in milestone 2/3.
3. **Commit limits/fees** — one game = one delegation session with a single commit-and-undelegate, so
   we stay far under the 10-commit cap; the ~3M-lamport session fee per delegated account (Table +
   4 Hands) must be budgeted into the buy-in or host deposit.

## Milestone 2 — program: lifecycle, escrow, delegation, private hands, VRF deal (2026-12-19)

Program `market_holdem`, id `HHWJR3BN8EHdDfPtbGg3SQjxtrWHnqBAfBArMegkiRCQ` (not deployed yet). Its upgrade keypair
is in `keys/` (git-ignored) and `target/deploy/`. Tests: 7 unit (`cargo test -p market_holdem --lib`) plus
4 MagicSVM (`cd tests-magicsvm-rs && cargo +stable test`, after `anchor build --ignore-keys`), all passing.

Design decisions, and departures from the brief's section 4:
- **Deck = 16 tokens**, not all 22: the majors and the Solana names (SOL BTC ETH BONK WIF JUP JTO PYTH RAY POPCAT
  TRUMP HYPE SUI DOGE PENGU RENDER), all from the confirmed-live table above. A unit test re-derives every feed PDA
  from its Lazer id. 16 keeps `dealt_mask` small and `open_betting` under the account limit.
- **Start prices are read in `open_betting`, not in the VRF callback.** The callback stays at 5 accounts (table +
  4 hands); `open_betting` (permissionless, called right after `Dealt`) takes the 12 dealt feeds as remaining
  accounts in ascending token order, checks key/owner/discriminator/feed id/posted_slot/price>0/exponent/age ≤ 30 s,
  takes antes and opens round 1. The table records which tokens are dealt (`dealt_mask`, public), never who holds them.
- **Delegation is split**: `delegate_hand(seat)` × 4, then `start_game` (checks all 4 hands are delegated, sets
  `Dealing`, delegates the table). One transaction doing all 5 delegations would exceed the account limit.
  Permissionless once full, so a full table can't be stranded.
- **Permissions are created inside `deal`**, in the same transaction as the VRF request, so no hand is ever
  written while readable. Each hand pays for its own permission (pre-funded at join, as in the spike). The table
  is pre-funded at create time for the Hydra crank's ephemeral rent (milestone 3).
- **VRF replay guard**: `vrf_nonce` is sent as a callback arg and must match. A re-request is allowed only after
  `VRF_RETRY_SLOTS` (≈2.5 min at 10 ms ER slots), so a lost fulfillment can't hang the table.
- Buy-in = 24 units (ante 1; worst case per player is 21), MIN 0.01 / MAX 10 devnet SOL. `cancel_table`: the host
  may cancel at any time while waiting, anyone after 10 min; it refunds buy-ins and closes hands.
- `Table`/`Hand` accounts are boxed: `Deal::try_accounts` was 16 bytes over the 4 KB stack limit.
- The SBPF v3 build (`--tools-version v1.57 --arch v3`, 350 KB) compiles with no stack warnings. MagicSVM loads
  the default `anchor build` (v0) artifact.

Not yet verified on devnet (comes in the milestone 4 E2E): the 4 permission CPIs + VRF request in a single `deal`
transaction against the real TEE (CU and the account limit), and `open_betting` with 12 real feed accounts.

## Milestone 3 — betting, Hydra tick, scoring, showdown, Magic Action payout (2026-12-19)

Tests: 17 unit tests (betting engine, scoring, payouts, shuffle, oracle) and 8 MagicSVM tests (4 per milestone),
all passing. MagicSVM loads the real Hydra ephemeral program and gum session-keys program as fixtures (copied from
the crank-counter and session-keys examples). The SBPF v3 build is 549 KB with no stack warnings.

Flow on the ER:
- `open_betting` starts the Hydra crank (sponsor = table, authority = table, 100 slots ≈ 1 s, 3,600 runs).
- `act` is signed by the seat's wallet or its gum `SessionTokenV2` (`#[session_auth_or]`).
- The crank's `tick` auto-checks or auto-folds a seat whose 3,000-slot (≈30 s) turn expired.
- When betting ends, phase becomes `Showdown` and the `ShowdownReached` event fires. Then anyone calls `settle`.

Design decisions, and departures from the brief:
- **Showdown runs in `settle` (permissionless), not inside `tick`.** Hydra forbids the crank PDA inside its own
  scheduled instruction, so a tick can't cancel its crank, and after undelegation every later tick would fail.
  `settle` reads end prices, scores, reveals, cancels the crank (the table PDA is its authority), closes the 4
  hand permissions, and does `commit_and_undelegate`(table + 4 hands) plus a post-commit Magic Action → `payout`.
  Bots, clients and the SDK call it on `ShowdownReached`.
- **Intent payer = the delegated table PDA** (rewards-delegated-vrf pattern: `as_signer`, `.magic_fee_vault(...)`,
  `build_and_invoke_signed`). The fee vault is `magic_fee_vault_pda_from_validator(table.validator)`. The
  validator is stored at `start_game`, so a validator account is now required there. The table carries
  `SETTLE_RESERVE` = 0.001 SOL for the Base Action fee (200k CU × 50k µlamports = 10k lamports).
- **Escrow authority = the vault PDA**, not the table. MagicSVM re-delegated the table when it was the escrow
  authority: the action lists the escrow authority as writable, and the delegation metadata outlives the
  undelegation there. The vault is never delegated, so it sidesteps that. **The client must fund
  `action_escrow_pda(table)`** with DLP `TopUpEphemeralBalance(pubkey = vault, index = 255)`, bundled with
  `start_game`. If it doesn't, `claim_payout` still pays.
- **Payout is idempotent because it drains the vault**: everyone gets back what they didn't put in the pot,
  winners split the pot, and the remainder plus any stray lamports go to the lowest winning seat. An empty vault
  means already paid, so the `paid` flag was dropped: the committed table can't be written while it's still
  owned by the delegation program. `payout`/`claim_payout` accept a table owned by us or by DLP, and re-derive
  table/vault PDAs from the stored bumps.
- **Scoring**: the mean relative change of the 3 tokens in 1e-6 units (0.01 bps), computed in i128. Start and
  end exponents must match, so 8- and 10-decimal feeds compare fairly. Ties split.
- **Reveal**: `settle` closes every hand's permission and sets `revealed`. Folded hands become public too:
  after undelegation every hand is a base-layer account anyway.
- **Bet structure**: a round allows one bet plus 3 raises; the worst case per seat is 21 of the 24 buy-in units
  (unit-tested).

Not verified on devnet at the end of milestone 3 — all four were verified in the milestone 4 E2E (below):
- Magic Action escrow funding on the real DLP. MagicSVM 0.3.1 ran the action even with an unfunded escrow.
- Hydra `Cancel` with a delegated PDA authority on devnet-tee (it passes in MagicSVM with the real hydra .so).
- `settle` CU and transaction size with 12 feeds: 30 accounts, a legacy transaction, ≈1.1 KB.
- Session tokens being readable on the TEE.

## Milestone 4 — SDK, bots, devnet E2E (2026-12-19)

Program deployed to devnet: `HHWJR3BN8EHdDfPtbGg3SQjxtrWHnqBAfBArMegkiRCQ` (SBPF v3 build, 549 KB,
deploy sig `3jD7q4c2KcrPXQY1P2CjAmNL45bVXTfoetRthL4117Q6DJ7TrwxsUXVeokVYHA4zSsRw3CCpZG5XY3tgHRn6orxN`).

**`sdk/`** (`@market-holdem/sdk`, TypeScript, browser + Node):
- `connections.ts`: base RPC, Magic Router (`ConnectionMagicRouter`), and `TeeAuth`, which caches one TEE
  auth token and connection per wallet (`getAuthToken` → `?token=` on RPC and WS) and refreshes before expiry.
- `client.ts` (`MarketHoldemClient`): every instruction. Base txs go through the Magic Router; game txs go
  straight to the TEE.
  - `startGame` delegates the 4 hands (2 per tx), then sends `start_game` and the DLP `TopUpEphemeralBalance` for
    the vault's action escrow in one tx.
  - `act` can be signed by a gum session key; `createSession` calls `create_session_v2` from the gum IDL.
  - Reads: `fetchTable` (auto-locates base vs TEE), `fetchMyHand` (private, via the player's TEE token),
    `onTable` (TEE websocket), `waitTable`, `listBaseTables`, `parseEvents`.
- `driver.ts` `advance()`: performs the next permissionless step (start → deal/redeal → open_betting → settle
  → claim_payout fallback after 20 s). Used by bots now and by the frontend later.
- `oracle.ts`: PriceUpdateV3 decoder, `fetchPrices`, `onPrice`. `scoring.ts` and `state.ts` mirror the Rust
  (`handScore`, `payouts`, `legalActions`).
- `tokens.ts` and `idl/` are generated by `scripts/sync-sdk.ts` from `tokens.rs` and `target/idl`, so they can't drift.

**`bots/`**: `Bot` joins, opens a session key, and plays its turns.
- Strategy: Monte Carlo win probability. It deals the 9 unseen dealt tokens to the live opponents at random and
  scores everything at live TEE oracle prices.
  - The estimate is shrunk toward the fair share in early rounds; prices barely move within a hand, so early
    reads are noise.
  - Strong hands bet or raise, and the bot calls on pot odds. There is a 15% bluff on any spot that would
    otherwise check or fold.
  - Options: `neverFold` (loose caller), `skipTurns` (to test the timeout).
- CLI: `npm run bots -- --new` (4 bots) or `npm run bots -- --table <id> [--driver]` fills the empty seats of a
  human's table.
- Wallets: in `keys/bots/` (git-ignored), funded from the CLI wallet. Funding refuses any RPC that isn't devnet.

**Devnet E2E: `npm run e2e`.** Evidence is in `scripts/e2e-results.json` (showdown run) and
`scripts/e2e-results-fold-to-one.json`. Both runs passed every check.

| Check | Result |
|---|---|
| Magic Action escrow funded on the real DLP | ✅ 2,329,600 lamports (2M top-up + rent) |
| Hands private on the TEE | ✅ owner reads; another player gets `null`; no token gets `null`; the base copy is all zeros |
| VRF deal (4 permission CPIs + VRF request, 1M CU limit) | ✅ fulfilled in 1.3–2.4 s |
| Session tokens readable on the TEE, all bot actions signed by session keys | ✅ |
| Oracle start prices for all 12 dealt tokens | ✅ |
| Hydra crank auto-ticks on devnet-tee (no cranker of ours) | ✅ 64 ticks in a 64 s hand |
| Hydra timeout | ✅ Dave sat out; the tick auto-checked him after ≈32 s (3,000 slots) |
| `settle` with 12 feeds | ✅ 32 accounts, legacy tx, 133,564 CU |
| `settle` with one live seat (no feeds) | ✅ 20 accounts, 119,983 CU |
| Hydra `Cancel` with a delegated PDA authority | ✅ crank account closed |
| Commit + undelegate back to base | ✅ ≈2.2 s after settle |
| Magic Action payout | ✅ vault drained ≈0.3 s after undelegation; claim not needed |
| Payouts | ✅ match `scoring.rs` to the lamport (showdown: 69 mSOL to the winner, 9 to each loser) |
| `claim_payout` after payment | ✅ idempotent no-op |

Timings (showdown run): TEE clone after delegation 0.74 s, open_betting 1.0 s, 22 actions in 64 s
(including the 32 s timeout), whole run 102 s including funding, joins and session keys.

Findings:
- **The TEE returns `computeUnitsConsumed = 0` for the deal tx** but real values for open_betting and settle.
  The deal succeeds with a 1M CU limit, so its real CU on devnet is unknown. MagicSVM measured it earlier.
- **Price movement within a hand is tiny.** Showdown scores were ±0.01–0.03% (1–3 bps) over ~1 minute. Scoring
  in 1e-6 units still separates hands (no ties so far). Addressed below with the market run (user's decision).
- Bot keypair paths: Node `URL.pathname` keeps `%20` for the space in the repo path. Use `fileURLToPath`.

Still not verified:
- Whether the Magic Router can forward TEE transactions. The SDK sends them straight to the TEE, which works.
- Multiple concurrent tables, and a VRF redeal after `VRF_RETRY_SLOTS` (the code path exists; never triggered).

### Market run: minimum hand length (2026-12-19, after milestone 4, user decision)

Prices barely move in the ~1 minute betting takes, so a hand now has a minimum length so the market can move:
- `create_table(table_id, buy_in, market_secs)`: the host picks 0–1,800 s (`MAX_MARKET_SECS`). The SDK
  defaults to 180 s (`DEFAULT_MARKET_SECS`), and the bots CLI takes `--market-secs`.
- `open_betting` sets `showdown_at = now + market_secs` on the ER clock (`unix_timestamp`; it tracks wall
  time — the E2E saw 0 s of difference).
- When betting ends with ≥2 seats live before `showdown_at`, the phase becomes **`MarketRun`** (appended last in
  `Phase`, so older discriminants keep their values) and `MarketRunStarted{showdown_at, pot}` is emitted.
  A fold-to-one hand skips it: there is nothing to score. If betting runs past `showdown_at`, the hand goes
  straight to `Showdown`.
- The Hydra `tick` moves `MarketRun → Showdown` once `showdown_at` passes and emits `ShowdownReached`.
  `settle` also accepts an expired `MarketRun`, so settlement never depends on the crank. A `settle` during the
  run fails with `MarketRunning` (6030).
- Table layout: `market_secs: u32` and `showdown_at: i64` were appended. Tables created by the old program can't
  be decoded by the new one; they were all settled test tables.
- Tests: 18 unit tests, including `market_run_holds_live_showdowns_only`, and 12 MagicSVM tests, including the 4
  new ones in `tests/market_run.rs`: hold until `showdown_at`, tick ends it, an expired run settles without a
  tick, fold-to-one skips it, `market_secs` is capped.
- Devnet E2E with `market_secs = 150` (`scripts/e2e-results.json`), **25/25 checks**:
  - Betting ended after 61 s and the hand was held in `MarketRun`.
  - The early `settle` was rejected with `MarketRunning`.
  - The tick flipped the hand to `Showdown` within 1 s of `showdown_at`.
  - 12-feed settle: 32 accounts, 140,472 CU. Payouts exact.
  - Scores spread −0.009% to −0.041% over the 2.5-minute hand.

Upgrade: the program grew to 552,256 bytes, so `solana program extend … 20000` came before the deploy (sig
`2MhC3PdEEJzkv2cEMJP53GHtYuTm4bMoHV3u3GCQGqENpisMxw8ZV2pYznwBXa6qMsGZGi71bQpfV2DXBN8ra9cV`).

**Finding — the TEE kept running the previous program binary for a while after the upgrade.** A game started
~1 minute after the deploy had `create_table` (base) run the new code, but `open_betting` (TEE) ran the old code.
The old code ignores the extra trailing fields, so `showdown_at` stayed 0 and there was no market run. A few
minutes later the TEE's ProgramData matched base (same last-deployed slot), and the next run used the new code.
I don't know how long the TEE takes to pick up an upgrade or whether it can be forced. **After any upgrade,
wait until the TEE's ProgramData slot equals base's before starting games**, and make layout changes
append-only so a stale binary fails safe.

## Milestone 5 — frontend (2026-12-19)

`app/` is a Next.js 16.5.3 app (React 19.3, Tailwind 4.3, Turbopack). Run it with `npm run app`; the production
build (`next build`) passes. Pages: the lobby `/` and the table `/table/[id]`.

### How one person plays a full game alone
- **Play vs bots = one wallet transaction**: `create_table`, the player's `join_table` escrow, `createSessionV2`
  (4 h, 0.005 SOL top-up), and SOL transfers to a fresh dealer key + 3 bot keys. Those 4 keys are generated in the
  browser and stored in localStorage *before* the transaction is sent, so a crash never strands funds.
- The same page then runs the bots (`@market-holdem/bots/browser`: strategy + `Bot`, no Node imports) and the
  permissionless dealer loop (`advance()` from the SDK: start/delegate → deal → open_betting → settle → claim
  fallback). Vercel can't host long-running bots, so they live in the player's tab. Anyone else's tab can drive a
  table too, because every step is guarded on-chain.
- When the vault is empty, all 4 helper keys are swept back to the player.
- Spectators and the lobby read tables, oracle prices and the ER clock **anonymously** from the TEE
  (`teeAuth.public_()`). Only `fetchMyHand` and the player's own transactions use an authenticated TEE token. The
  player signs one message at join; the token is stored in localStorage.

### Departures from the spec (decided, not guessed)
- **Session keys**: gum's `SessionProvider` / react hooks only create V1 `SessionToken`s; the program checks
  `SessionTokenV2`. The app calls `createSessionV2` through gum-sdk's `SessionTokenManager.program` (the SDK's
  `createSessionIx`) instead of using `SessionProvider`.
- **Burner wallet**: besides Phantom / Backpack / Solflare (Wallet Standard, `wallets=[]`), the header offers a
  devnet burner keypair kept in localStorage, so the game can be tested in browsers without a wallet extension.
  The "+1 SOL" button calls `requestAirdrop` on the MagicBlock devnet RPC; it worked during testing.
- **Activity feed**: derived from successive table states (polled every 600 ms), not from log subscriptions, so
  spectators get it with no TEE token.

### Browser compatibility findings
- **Turbopack doesn't map NodeNext `./x.js` imports onto `.ts` sources** in workspace packages, and has no
  `extensionAlias`. `sdk/` and `bots/` now use extensionless relative imports with `moduleResolution: "Bundler"`
  (tsc, tsx and Turbopack all accept them).
- **Next's injected browser `Buffer` polyfill (`next/dist/compiled/buffer`) has no BigInt methods.**
  `@magicblock-labs/ephemeral-rollups-sdk` calls `buffer.writeBigUInt64LE` in `topUpEphemeralBalance`, so
  `startGame` failed in the browser. Turbopack rewrites the SDK's bare global `Buffer` into that polyfill, so
  replacing `globalThis.Buffer` isn't enough. `app/lib/polyfills.ts` adds `read/writeBig(U)Int64LE` to the
  polyfill's prototype (and to buffer v6's, if it ever lacks them).
- Every SDK file that uses `Buffer` imports it from `buffer`; the IDL is a generated `idl.ts` (JSON import
  attributes are not portable across tsx/tsc/Turbopack).

### Verified in the built-in browser on devnet (burner wallet, 2 full games)
| Check | Result |
|---|---|
| Play vs bots: 1 transaction, bots join, dealer delegates | ✓ table + 4 hands on the TEE ~20 s after the click |
| VRF deal, my hand readable only by me | ✓ my 3 tokens shown; reading an opponent's hand with my TEE token returns nothing; opponents face down |
| Start prices + live market board | ✓ 12 start prices, feeds 0.2–1 s fresh, dealt-but-not-mine tokens marked "someone holds this" |
| Betting with no popups | ✓ 6 + 3 actions (check, call, raise) signed by the session key; 3-raise cap and the round-2/3 2-unit bets shown correctly |
| Turn timer ring | ✓ from `turn_deadline_slot` and the measured ER slot time |
| Market run | ✓ game 2 (3-min hands): betting closed at 18:05:14, countdown, the Hydra tick called showdown at 18:07:07 (= betting open + 180 s) |
| Showdown | ✓ sequential card flips, score count-up, winner glow, replay chart; payout deltas match the on-chain payout |
| Payout | ✓ one base tx: `Payout` Magic Action + 5 `ProcessUndelegation`s. Game 1 vault −0.096 SOL: me +0.009, Orion +0.056, Vega +0.022, Lyra +0.009 (exact) |
| Helper sweep | ✓ dealer + bot SOL returned after both games |

Game 1: table `4499340809846710115`, payout `GQ2vvLPJoUHHKoJRe5SxKJpLXrjrJKYE4QhG7p126UfPpJz4gnNBWAkJeMA8GwivfpGfVLAjVAhVcnp5cdoBhD1`.
Game 2: table `5907135859862211987`, payout `48xveetjLu8Xf2vetZYYbN5GGjDyZfRCHw5Xmz19DJ9U5nWtB5SMxxyPWqX6zqnTAr8antH2AcNgUuFUNskJPZrB`.

### Not verified / open
- **Real wallet extensions** (Phantom, Backpack, Solflare) were not tested: the built-in browser has none. The
  code path is the standard wallet adapter's `signTransaction` / `signMessage`; it needs a manual pass before the demo.
- **Cost per game**: besides chips lost, the burner's balance fell by ~0.014 SOL (game 1) and ~0.017 SOL (game 2)
  after the sweep. I measured those totals but haven't broken them down (account rent left in table, hand,
  permission and session accounts vs. transaction fees). Look into this before choosing default buy-ins.
- If the player closes the tab mid-game, the bots stop acting (the Hydra turn timeout folds/checks them) and the
  dealer stops. Reopening the table page resumes both from localStorage; any other tab can also drive the table.

## Milestone 6 — deploy, README, DEMO (2026-12-19)
- Frontend live at **https://www.marketholdem.xyz** (custom domain, registered at Hostinger; the bare
  domain and http redirect to it with a 308; https://market-holdem.vercel.app still serves the same
  deployment) (Vercel project `sayan-genris-projects/market-holdem`,
  root directory `app`, Node 24.x, deployed with `npx vercel deploy --prod` from the repo root).
- `.vercelignore` is an allow-list (root manifests + `sdk/`, `bots/`, `app/`). The deployment's file tree was
  checked: 63 source files, no `keys/`, no `.env*`.
- **Definition of done, on the deployed site** (burner wallet, built-in browser): one transaction for Play vs bots,
  4 actions signed by the session key with no popups, hand private (opponent read refused), 3 betting rounds,
  showdown, payout on devnet, helper SOL swept back. Table `6443073425284655968`, payout
  `EncNCfyaupvykckmQC1JThwk2eeGF3umUbdW1wiJqu7qMbsAgkeqLuBr1xxDV6JgJKzcT5bCgu6Xt3LvN1hxtY5`.
- Program unchanged on devnet since the market-run upgrade (`HHWJR3BN8EHdDfPtbGg3SQjxtrWHnqBAfBArMegkiRCQ`).
- `README.md` (pitch, Mermaid diagram, feature table with file/line links, setup, IDs, limitations) and `DEMO.md`
  (2-minute script) added.
- **Departure from the spec, row 2:** at showdown `settle` *closes* each hand's permission instead of flipping
  it to `is_private: false`. Both make the hand public (the spike verified both); closing is also required
  before commit-and-undelegate, so one CPI does both jobs.

## Milestone 7 — stretch goals (2026-12-19)

### 1. SOAR leaderboard ✓
- **What SOAR is on devnet (checked, not assumed):** program `SoarNNzwQHMwcfdkdLc6kvbkoMSxcHy89gTHrjhJYkk`,
  executable on devnet, last deployed in slot 268779916, 579 leaderboards in use. The repo
  (github.com/magicblock-labs/SOAR, last commit 2024-04-29) is Anchor 0.29; its TS SDK pins `@coral-xyz/anchor`
  0.27, and its CPI crate `soar-cpi` 0.1.4 pins anchor-lang 0.29, so neither works with our Anchor 1.0.2 /
  anchor-ts 0.32. The CPI and the few client instructions are encoded by hand.
- **The published IDL (`crates/soar-cpi/idl.json`) is stale:** `RegisterLeaderBoardInput` and `LeaderBoard`
  in `programs/soar/src` have an extra `allow_multiple_scores: bool` that the IDL lacks. The live
  leaderboard accounts on devnet carry that byte (414 of 579 have it set), so the deployed program matches the
  source, not the IDL. We follow the source.
- **Verification against the real binary:** the program was dumped from devnet into
  `tests-magicsvm-rs/fixtures/soar.so` (sha256 `19382c37…551eb`) and `tests/leaderboard.rs` runs
  `add_leaderboard`, `initialize_player`, `register_player` and our CPI into `submit_score` against it.
- **Design:** `submit_leaderboard(seat)` (base layer, permissionless) loads the committed table
  (same owner/PDA checks as `claim_payout`), requires `Settled`, computes the seat's net profit
  (`pot / winners − total_contrib`, 0 for non-winners → `NoWinToRecord`), checks the SOAR player and scores-list
  PDAs belong to that seat's wallet, and CPIs `submit_score` signed by our `soar-auth` PDA
  (`36AzzrGhnbSb1scWxrNiBXaoVwUiWHbbYc94WJjnNCCj`). A `["score", table, seat]` receipt PDA makes each win count once.
  The SOAR game/leaderboard/top-entries addresses are pinned in `leaderboard.rs`, so nobody can burn a receipt
  by pointing the call at a game of their own that also lists our PDA.
- **Why not inside the payout Magic Action:** a failing base action removes every action in its strategy,
  so an unregistered winner would also cancel the payout. A separate call keeps the payout independent.
- **Devnet setup** (`scripts/soar-setup.ts`, idempotent): game `FXA2JiRszNQL3QuS86LH5hmaCQAnnoCxhvQrjtBp4xao`
  (auth = dev wallet + `soar-auth` PDA; keypair in gitignored `bots/keys/soar-game.json`, powerless now),
  leaderboard #1 `DFwvCmjhWsD5LDGnsynnTpqYsp2TSrU6SQGUNtsn1d98` (“Biggest wins”, descending, 9 decimals,
  top 10, one entry per player), top entries `A9k4s21TAneZhmYjCmisaLwPyhNUWtEbFZopXAq8m1DB`.
- **Program upgrade:** extended by 30,000 bytes (`tcNwSa8c…` deploy), now 576,872 bytes, slot 534837577.
- **Devnet end to end:** the 4 e2e bots registered with SOAR; `npm run e2e` on the upgraded program passed all
  25 checks (table `1697482284052077689`, Alice won 0.019 SOL pot having put in 0.006). `submit_leaderboard`
  recorded 0.013 SOL for Alice (`2ZAnmVif76njp1536r1yNQFReoRBG9sxqoVzrrX8gGyUJTMu4wkaGadxubGhLKA4efo57U2msvf7KWKj5gTjdJZh`);
  a second call found the receipt and did nothing; the lobby shows the entry.
- **Frontend:** lobby leaderboard (top 10 with SOAR usernames) and a one-signature “Join”; verified with the
  burner in the built-in browser. The browser dealer submits registered winners after the payout, before the
  sweep (it pays the ~0.0009 SOL receipt rent), and the MagicBlock panel has a SOAR row with the score tx.
- **Not verified:** that dealer step in a live browser game. It calls the same `submitLeaderboard` that was
  verified from the CLI, but no browser game has been won by a registered player yet.

### 2. CHIP token: buy-ins in an SPL token through Ephemeral SPL Token ✓ (superseded by milestone 8)

- **What was built.** A table can be created for the devnet **CHIP** token instead of SOL.
  - Mint `9TsJcEBW75c2aZAtYQuTYj6wjEVExRJoHeikwBUUjFki`, 6 decimals.
  - Mint authority is our PDA `["chip-mint"]` = `4G51CcmcAvyMZEiLayQ74x2rFZbF1Gu98pvgovnWZS3S`.
  - `chip_faucet` tops any wallet up to 1,000 CHIP.
  - Buy-ins range from 24 to 100,000 CHIP.
  - Setup is `scripts/chip-setup.ts` (idempotent). The mint keypair is in gitignored `bots/keys/chip-mint.json`; it is powerless after setup.
  - The eSPL global vault is `2S8XFvmdCCUTg7VqzAeEmsbPaSGTKAe8JKpVCurSZ1h1`, and its ATA is `FiFT2epTVnkg7zYHpTMp32wrsq93JBpizMYvi7VH1H6Y`.
- **eSPL program used directly** (`SPLxh1LVZzEkX99H6rqYizhytLWPZVV296zyYDPagv2`). Its instruction layouts were read from the eSPL source, and the binary is dumped to `tests-magicsvm-rs/fixtures/espl.so` (sha256 `ad9b58c4…bad60`, 1,001,992 bytes).
  - **Instructions used:**
    - `0` InitializeEphemeralAta
    - `2` DepositSplTokens
    - `3` WithdrawSplTokens
    - `4` DelegateEphemeralAta
    - `36` EnsureMagicAtaDestination
  - **Deposit** does not need the eATA owner's signature.
  - **Withdraw** needs the owner as signer, and it must be the **first** account.
  - **Init** needs the payer as a signer.
  - **SDK problems.** The Rust SDK 0.18.2 `spl` feature can't be used.
    - It pulls `getrandom` 0.4 (through `encryption`), which does not build for SBF.
    - Its wrappers also get the init signer and the withdraw account order wrong.
    - So the five CPIs are hand-built in `chips.rs` (`mod espl`).
- **Flow.**
  1. `create_chip_table` / `join_chip_table` deposit each buy-in into the eATA of the table's vault PDA.
  2. `start_game` also needs `delegate_chips`. That instruction delegates our `ChipPayout` record and, through eSPL, the vault eATA. `start_game` checks that both delegation records name the table's validator.
  3. `settle` on a CHIP table writes pot, contributions and winners into `ChipPayout`. It schedules no SOL payout action.
  4. `pay_chips` (permissionless, TEE) moves each seat's share with a plain SPL transfer, signed by the vault PDA, into the seat's ATA. For most players that is a **Magic ATA**, created first by eSPL `EnsureMagicAtaDestination`. Then `ChipPayout` is committed and undelegated with `paid = true` and the amounts.
  5. Players withdraw with eSPL's shuttle flow: `withdrawSpl(…, { magicAtaSource })`, one base signature.
  6. `cancel_table` refunds through eSPL `WithdrawSplTokens`, signed by the vault.
- **Finding: the ER shows a read-only copy of a base ATA at the same address.**
  - A wallet with a base CHIP ATA (every player, since they paid from it) has that account visible on the TEE at the canonical ATA address. It reads as a normal token account but is not writable.
  - The first `pay_chips` treated it as "already on the ER" and failed with `Account is immutable`.
  - A program can't tell that copy from a delegated eATA's projection. So `pay_chips(er_ready)` takes a bitmask. The SDK sets a bit only when the seat's eATA is delegated on base; every other seat gets a Magic ATA.
  - A bit set for a read-only copy fails the transaction (seen on devnet).
  - A cleared bit on a delegated eATA was not tried.
  - Either way the destination is the seat owner's canonical ATA address.
  - The SDK's `chipTeeAccount` uses `isMagicAtaTokenAccount` and the base eATA owner for the same reason. It reports a read-only copy as 0 instead of as TEE winnings, and picks the right withdrawal builder.
- **Stale TEE binary, again.** Right after the CHIP deploy, a game's `settle` failed on the TEE with Anchor `3008`. The same transaction succeeded on the same table a couple of minutes later, once the TEE's ProgramData showed the new deploy slot (see the milestone 4 finding).
- **MagicSVM** (`tests/chips.rs`, 4 tests).
  - The tests cover:
    - the faucet;
    - escrow on create and join;
    - start, deal and betting;
    - a 12-feed settle with `ChipPayout`;
    - `pay_chips` into delegated player eATAs;
    - the cancel refund through eSPL.
  - Not covered: MagicSVM 0.3.1 can't run the Magic ATA path (it lacks the magic program's `CreateMagicAta`), so that path is verified only on devnet.
- **Devnet end to end** (`npm run e2e:chips`, evidence in `scripts/e2e-chips-results.json`): all 15 checks pass.
  - Table `5270990385522884996`, 4 × 24 CHIP. The bots finished at 23, 49, 12 and 12 CHIP.
  - Settle: 12 feeds plus `ChipPayout`, 33 accounts, 126,527 CU (`3twa6wH3…`).
  - Payout: `pay_chips` into four Magic ATAs (`2hpjnhBF…`).
  - Privacy: Alice can't read Bob's TEE balance, and an anonymous client can't read the vault's.
  - `submit_leaderboard` rejects the table with `WrongTableKind`.
  - Withdrawals landed on base within seconds, and CHIP net across the table is 0.
- **Program upgrade.** It is now 771,080 bytes, deployed at slot 534849935 (`4fHWVxD4…`).
- **Frontend.** The lobby has a SOL / CHIP choice. The header shows CHIP balances, a faucet button, and a "withdraw N CHIP" button when the TEE holds winnings. Browser bots take their buy-in from the faucet. Amounts are shown in the table's currency.
  - Verified with the burner wallet in the built-in browser. Vs-bots table `3499938009564703626`: Lyra won 52 CHIP, and the header's withdraw moved the burner's 7 CHIP back to base (976 → 983).
- **Known limitations.**
  - **Delegation griefing.** eSPL `DelegateEphemeralAta` needs only a payer, so anyone can delegate a Waiting table's vault eATA to another validator.
    - `start_game` then refuses, because the escrow is not on the table's TEE.
    - `cancel_table` can't refund until the eATA is back on base, and undelegating requires the vault PDA's signature.
    - No CHIP can be taken, but they stay locked until the program gains an instruction that undelegates the eATA through eSPL.
  - **Leaderboard.** CHIP tables are excluded from the SOAR leaderboard, whose scores are SOL.

## Milestone 8 — USDC tables played with CHIP, config, multisig (2026-12-19/20, devnet only)

User decisions: buy-ins in devnet USDC, betting in a dedicated CHIP token through eSPL ("CHIP + USDC");
fixed-limit kept (24 units, ≤ 21 contributed, no all-in, no side pots); commission configurable, 0% on devnet;
2-of-3 multisig with devnet test keys; no mainnet, real USDC or real-money play without explicit approval.

- **IDs, all checked on chain or in an official package, none guessed.**
  - USDC devnet `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` (Circle docs). `usdc-setup.ts` checks it:
    SPL Token program `TokenkegQ…`, 6 decimals, initialized. Mainnet `EPjFWdd5…Dt1v` is in the SDK but unused.
  - CHIP `9TsJcEBW75c2aZAtYQuTYj6wjEVExRJoHeikwBUUjFki`: 6 decimals, mint authority PDA `["chip-mint"]`, no freeze
    authority (checked by the setup script). eSPL CHIP vault `2S8XFvmd…Z1h1`, ATA `FiFT2epT…1H6Y`.
  - Config PDA `CTcXFPPPWHSJRrGGYV4hUVMR8cuYcM8i1KPzp6A9XZFb`: USDC + CHIP, 0.5 USDC min = max, 0 bps, treasury
    default, validator `MTEWGuqx…xzo`. Created by the upgrade authority (`init_config` reads ProgramData).
  - Squads v4 `SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf`, the `PROGRAM_ID` exported by `@sqds/multisig` 2.1.4,
    confirmed deployed and executable on devnet.
  - Token logos: CoinGecko's image CDN, URLs from `api.coingecko.com/api/v3/coins/markets` (`app/lib/logos.ts`).
- **Design.** USDC never leaves base: create/join transfer the buy-in into the vault PDA's USDC ATA and mint
  24 CHIP into the seat's stack PDA ATA. `delegate_chips(0–4)` moves each stack (and the pot, index 4) into an
  eSPL eATA delegated to the configured validator. `act` moves only the new contribution (accounting uses
  `Table.chips_in`, so CHIP donated to a stack changes nothing). `settle` fills the `TokenPayout` record;
  `pay_chips` (TEE) catches up antes/timeouts, splits the CHIP pot (remainder to the lowest winning seat),
  computes USDC with `payouts_after_rake`, checks Σ USDC + rake = 4 × buy-in and Σ CHIP = 96, then commits and
  undelegates the record. `claim_usdc(seat)` on base pays from escrow once per seat (seat 4 = treasury's rake).
- **0.5 USDC = 24 units.** 500,000 base units → 1 unit = 20,833; the 8 leftover base units per seat are always
  refunded with the stack. 1 unit = 1 CHIP (1,000,000 CHIP base units).
- **Void.** A game unsettled `VOID_AFTER_SECS` (3,600 s) after `start_game` can be settled by anyone as void:
  every seat gets its whole buy-in back. Pause (`set_paused`, admin only) blocks new tables and starts and lets
  anyone cancel a waiting table at once; it never blocks refunds or claims.
- **Void before `deal` (found on devnet, fixed).** The TEE refuses a transaction that lists a missing account as
  writable ("Immutable account … has been modified" → `InvalidWritableAccount`); MagicSVM does not. The hand
  permissions only exist after `deal`, so `settle`'s four permissions are now `Option`, and the SDK passes the
  ones that exist on the TEE. Devnet table `8246645658199083218` then voided and refunded 4 × 0.5 USDC.
- **MagicSVM** (`tests/tokens.rs`, 13 tests, all pass). Includes the spec's bet-2-fold → 22 units case,
  commission, a full 12-feed showdown, cancel + burn, griefed eATA, two void paths, demo tables, config
  authority, wrong mint, pause, validator pinning.
  - Artifact: in MagicSVM 0.3.1 an undelegated account keeps its delegation metadata on base and the next base
    write re-delegates it, so tests close the record's metadata after `pay_chips`. The real validator doesn't.
- **Devnet end to end** (`npm run e2e:usdc`, `scripts/e2e-usdc-results.json`): **34/34 checks pass.**
  - Game 1 `3573334099110645030`: the seat that bet 2 units and folded has exactly 22 CHIP = 0.458341 USDC.
    Pot 7 to Carol. Every wallet moved by exactly (claimed − 0.5 USDC), escrow empty.
  - Games 2 `6459018849301854172` and 3 `8114845598543572246`: strategy bots (aggressive, conservative,
    bluffing, default), one seat sitting out a turn each, both reached a real showdown. Pots 8 and 10.
  - Refused: second deposit, act out of turn, claim before settlement, second claim, claiming another seat,
    non-host cancel before 10 min, deposit without USDC, new table while paused, pause by a non-admin.
  - Cancel: both depositors refunded to the base unit, their CHIP burned, escrow empty.
  - Costs (devnet SOL, measured): dealer ≈0.0380 per game, host ≈0.0071, each joiner ≈0.0013.
  - Bug found and fixed in the script only: `.map(formatUsdc)` passed the array index as the decimals. Checks
    compare raw integers, so no result changed; the recorded amounts were rewritten from the on-chain records.
- **Through the app** (localhost, burner wallet, table `4890382078295975138`): deposit and table creation from
  the lobby, three script players joined, the page's dealer delegated and dealt, the burner bet/called with its
  session key (0 popups), won the 16-CHIP pot at the market showdown and clicked **Claim 0.6875 USDC**: its
  balance went 0.1 → 0.7875. The three others claimed; claimed = 0b1111, escrow 0, amounts sum to 2,000,000.
- **Multisig** (`scripts/multisig-setup.ts`, `scripts/multisig-results.json`, 6/6): 2-of-3 multisig
  `7XJEjRfG…a8Q`, vault `9a1SYqWG…PHkt` is now the config admin. The dev wallet alone is refused; one approval
  can't execute; dev + key A paused; keys A + B (no dev wallet) unpaused. The test keys are in gitignored
  `bots/keys/msig-*.json`. The **program upgrade authority was not moved** (still the dev wallet).
- **Known limitations.**
  - CHIP of a cancelled table that already reached eSPL stays in program-owned eATAs (worthless; the USDC is
    refunded on base).
  - Stack and pot ATA rent (~0.002 SOL each) is not reclaimed.
  - With commission > 0, the winner gets the whole CHIP pot and the rake comes off their USDC.
  - A permanently dead TEE can't be recovered on chain: the void needs `settle` to run on the TEE.
  - Phantom / Backpack / Solflare have not been driven end to end (burner wallet only).

## Milestone 9 — server-managed AI opponents for USDC tables (devnet only)

Full design and mainnet prerequisites: `docs/AI_PLAYERS.md`.
- **Game modes:** Practice and Play for USDC. "Play for SOL" was removed from the lobby, and SOL tables are hidden from it. The program still supports them, and nothing on-chain changed.
- **Wallets:** three AIs (shown as Marcus, Priya and Leo; keystore names `sentinel`, `blaze`, `mirage`) plus an AI treasury, created by `scripts/ai-setup.ts`.
- **UI:** AI seats look like every other seat (same avatar style, human-style names, no badge or strategy tag). For the devnet demo the UI has no AI marker at all; disclosure must return before any real-money table (see `docs/AI_PLAYERS.md`). Styles are server-only (`app/lib/server/ai-strategy.ts`, keyed by wallet address) and appear in no API response or browser bundle.
  - The AI keys are an AES-256-GCM keystore in two server env vars.
  - The treasury key is in the macOS Keychain.
  - The public roster is `app/lib/ai-roster.json`.
- **Server:** `app/lib/server/ai.ts` (imports `server-only`), exposed as `POST /api/ai/tick` and `GET /api/ai/profiles`.
  - It signs only if the RPC genesis hash equals the configured cluster's. Both hashes were read live on 2026-12-20: devnet `EtWTRABZ…ZBG`, mainnet `5eykt4Us…2N9d`.
- **Waiting time:** measured from the table's latest base-layer signature (`getSignaturesForAddress(table, 1).blockTime`). It is 5 + (tableId mod 6) s, so every server instance agrees.
- **Deposit proof:** the AI's USDC owner balance goes down by exactly the buy-in in the join transaction (parsed pre/post token balances), and its stack ATA holds 24 CHIP.
- **What an AI can see:** its own hand, read on the TEE with its own token (the permission has one member), plus public table data. It never sees other players' hands.
- **Concurrency:** a per-table in-process lock, plus the program refusing a second seat for the same wallet. There's no cross-instance lock: on Vercel, two instances could race, and the loser's join fails on-chain.
- **Tests:** `npm run e2e:ai`, results in `scripts/e2e-ai-results.json`. Ledger: `scripts/ai-ledger.ts` writes `scripts/ai-ledger.json`.

## Mainnet cost estimate (2026-12-20, calculation only — nothing deployed)

Scope asked for: practice stays on devnet; USDC tables, the program and everything they need go to mainnet.
SOL ≈ $60 (exchange quotes $59.4–$60.4 on 2026-12-20). Lamport fees are the same on every cluster.

| Item | SOL | Source |
|---|---|---|
| Program rent (859,408-byte .so + 45) | 2.2134 (locked, recoverable by closing) | `solana rent` on mainnet; equals the devnet program's balance |
| Deploy buffer | 2.2134 (temporary, refunded after deploy) | same size as the program |
| Deploy write transactions | ~0.01–0.02 | ~860 writes × 5,000 lamports + priority fees (estimate) |
| Config + treasury USDC ATA + Squads 2-of-3 multisig | ~0.01 | ATA rent 0.00204; Squads `multisigCreationFee` read from mainnet ProgramConfig = 0 lamports (docs quote 0.1 SOL via their UI) |
| 3 AI players + AI treasury: SOL float | ~0.46 | devnet funding log used 0.12 each + treasury |
| **Per USDC game** | **~0.049** (≈ $2.9) | e2e-usdc measured: dealer 0.0380, host 0.0071, each other seat 0.0013 |

USDC: 0.5 per seat per game. AI float of 2 USDC each covers ~4 worst-case hands (max loss 21/24 chips = 0.4375);
5 each (15 total) is more comfortable.

**Problem to solve before mainnet:** the ~0.049 SOL (~$2.9) per game is mostly paid by the human host
(0.05 SOL dealer fund), about 6× a 0.5 USDC buy-in. Unconfirmed: mainnet priority-fee levels and whether the
MagicBlock mainnet ERs charge the same per-session fees as devnet (`fees-and-commit-economics` says the protocol is
the same; not measured on mainnet). Practice-on-devnet + USDC-on-mainnet needs the app to talk to two clusters.

### Update 2026-12-21: 2–3 USDC games on mainnet (calculation only — nothing deployed)

SOL ≈ $60 (OKX $59.89, Coinglass $60.04 on 2026-12-20). `solana rent` against api.mainnet-beta today:
859,453 bytes → 2.2134 SOL; a 165-byte token account → 0.00075 SOL (lower than the 0.00204 above).

| Item | SOL | Back? |
|---|---|---|
| Program account (rent) | 2.2134 | only by closing the program for good |
| Deploy buffer | 2.2134 | yes, refunded when the deploy completes (needed at the same time as the program rent) |
| Deploy write txs | ~0.02 | no (≈860 × 5,000 lamports + priority fees, estimate) |
| Config, CHIP mint, treasury ATA, multisig | ~0.02 | mostly locked as rent |
| Fee sponsor float (3 games × ~0.05 + margin) | 0.20 | unused part yes |
| 3 AI players' SOL float | 0.10 | unused part yes |
| **Peak SOL to hold** | **≈ 4.8 (≈ $285)** | |
| **Actually spent for 3 games** | **≈ 0.2 (≈ $12)** | game cost measured on devnet: ~0.049/USDC game |

USDC: ~6 (1.5 for the human, 1.5 per AI seat). The house fee is 0%, so USDC only moves between these wallets.
Unconfirmed: mainnet priority-fee levels; MagicBlock mainnet ER/delegation fees vs devnet; mainnet oracle feed
addresses, VRF queue and eSPL availability (not looked up yet); `rpc.magicblock.app/mainnet` returned 403
(regional block) from the dev machine on 2026-12-21. Mainnet still needs the owner's approval and legal clearance.

### Smaller program build (2026-12-21, tested locally, not deployed)

Optimising only `market_holdem` for size (dependencies stay at opt-level 3; a full `opt-level=s|z` build fails:
crypto_common functions exceed the 4 KB SBF stack frame):

```bash
cargo build-sbf --tools-version v1.57 --arch v3 --manifest-path programs/market_holdem/Cargo.toml \
  -- --config 'profile.release.package.market_holdem.opt-level="z"'
# output: programs/market_holdem/target/sbpfv3-solana-solana/release/market_holdem.so (cargo-build-sbf runs
# from the program folder); strip with ~/.cache/solana/v1.57/platform-tools/llvm/bin/llvm-objcopy --strip-all
```

| Build | Deployed bytes | Program rent |
|---|---|---|
| current (opt-level 3) | 859,408 | 2.2134 SOL |
| own crate `s` | 746,672 | 1.9231 SOL |
| own crate `z` | 671,552 | 1.7297 SOL (−0.484) |

Stripping the opt-level-3 build reproduces the deployed devnet file byte for byte, so the sizes compare like for
like. MagicSVM: 27/27 pass on both the current and the `z` build. Not yet verified: compute-unit headroom of the
`z` build on the real TEE (deal with 4 permission CPIs + VRF, open_betting with 12 feeds, eSPL). Upgrading the devnet
program in place to check it needs ≈1.73 SOL of buffer; the dev wallet had 1.33 SOL.

Revised 3-game mainnet estimate with the `z` build: peak ≈ 3.65 SOL (program 1.73 + buffer 1.73, refunded + ~0.19);
spent ≈ 0.17–0.19 SOL; USDC 2 minimum (rebalancing between games) to ~6 (no rebalancing).

## Fee sponsorship (devnet, 2026-12-21)

Players need 0 SOL: a server-held sponsor wallet pays network fees, the player's rent and session top-up,
and funds the dealer/bots; their leftovers are swept back to the sponsor.

- Sponsor: `85SrA5TkfywrMNp2NshyxLwmAvsdBsdvQwsjH4FL4TB1`, funded 0.5 devnet SOL from the CLI wallet
  (`scripts/sponsor-funding.json`). Key: AES-256-GCM keystore in `SPONSOR_KEYSTORE` / `SPONSOR_KEYSTORE_KEY`
  (app/.env.local, mode 600, git-ignored; on Vercel as sensitive env vars). Server code only (`app/lib/server/sponsor.ts`).
- Flow: SDK `sendBase` (when `client.sponsor` is set) simulates the tx to measure the player's cost, adds an exact
  sponsor → player top-up, the wallet signs, `POST /api/sponsor` checks + co-signs. On refusal it falls back to the
  wallet paying (old behaviour).
- Server checks: sponsor must be fee payer; programs limited to ours, session keys, System, Compute Budget, ATA, Token;
  the sponsor may appear only as the source of a System transfer; at least one game/session instruction; all other
  signatures present; simulated with sigVerify and must cost the sponsor ≤ 0.12 SOL; refuses below a 0.03 SOL floor.
  Rate limits (40/h per IP, 30/day per signer) are in-memory per server instance: best-effort only.
- Measured (`scripts/sponsor-check.ts`, 13/13; browser games): practice game ≈ 0.027 SOL, USDC table ≈ 0.045 SOL
  (the player's SOL unchanged to the lamport). 0.5 SOL ≈ 10–18 games; top up with `npx tsx scripts/sponsor-setup.ts --fund`.
- Known limits: per-instance rate limits can be bypassed by spreading requests; a wallet with 0 SOL keeps the
  0.00089 SOL rent-exempt minimum. Devnet only; mainnet needs a KMS/remote signer and a real rate limiter.

## House fee 3% on USDC pots (devnet, 2026-12-21)

- Owner asked for a 3% cut of each pot as revenue. No program change: `rake_bps`/`rake_cap`/`treasury` already existed
  (capped at 10%, copied into each table's `TokenPayout` at creation, fee only off the pot, `pay_chips` checks
  Σ seats + fee = 4 × buy-in).
- Set by Squads proposal #3 (`scripts/set-fee.ts`, `scripts/fee-results.json`), approved by the CLI wallet + test key A:
  `rake_bps` 0 → 300, `rake_cap` 0 → 2,000,000 (the whole escrow, i.e. no cap), treasury → multisig vault #0
  `9a1SYqWGY1bBSFf58CpvgAygXXVSXRhiwcUJKM9mPHkt` (also the config admin).
- Collection: `claim_usdc(4)` was never called by anything. The SDK's `claimUsdc` now appends the treasury claim to
  the first seat claim of a table with an uncollected fee (permissionless; the money can only go to the treasury).
- CHIP is unchanged: the winner's CHIP stack holds the whole pot; the fee comes off the winner's USDC.
- At 0.5 USDC tables the fee is tiny (a 4u ante-only pot ≈ 0.0025 USDC; the largest possible pot, 4 × 21u = 84u ≈ 1.75 USDC, ≈ 0.0525 USDC).
  Analytics shows 4 decimals below $1.

## Mainnet preparation (2026-12-21) — nothing deployed, nothing funded, nothing spent

Owner asked to start mainnet prep. Done read-only or locally:

- **Wallets** (`scripts/mainnet-wallets.ts` → `mainnet-wallets.json`, addresses only): fee sponsor
  `9JqEEUFFE8PjcEdjJ7mASfeTRenGV8XzAAHAJ1iBWptk`; AI 1 `2aMkRXn9zPtEcNkvUZDY6TS8AmX5oRtSoL18oJu9BjHC`;
  AI 2 `EPEDEWJQcpMvMpPPdgP5ApxH2oS6ydqwDSh7pB2uye1f`; AI 3 `3Dz3B3Vc6ySUY98bBPZW32JCYfwRKFddKB3RrZvxGQQi`.
  Deployment wallet (pays the deploy, becomes the program's upgrade authority, receives the program's rent back on
  close) `25eBahjsFx15pzqQAwk5NMrwYZunEXjvwPhqJ3aMBNvq`, created here at the owner's request so their own wallet key never
  leaves their wallet app. At deploy time it is written to a temporary mode-600 file for the Solana CLI and removed after.
  Keys: AES-256-GCM keystores in `app/.env.mainnet.local` (mode 600, git-ignored). **Only copy is on this machine:
  the owner must back it up.** On shutdown, every remaining SOL/USDC goes back to an address the owner gives.
- **Live checks** (`scripts/mainnet-check.ts` → `mainnet-check-results.json`): 55/56.
  - Executable on mainnet: Delegation, Permission, eSPL, Hydra, VRF, oracle `PriCems…`, session keys, SOAR, Squads v4.
  - `mainnet-tee` and `mainnet-tee-as` (core 2.1.3): identity `MTEWGuqx…xzo` (same as devnet), ephemeral VRF queue
    present, all 16 feed accounts owned by `PriCems…` with the **same addresses as devnet**, 0–1 s old.
  - Router `router.magicblock.app` answers `getRoutes`. Our program ID, CHIP mint, config PDA and the SOAR
    game/leaderboard/top-entries addresses are all free on mainnet (CHIP and SOAR game come from keypairs in
    `bots/keys`, so they get the same addresses). USDC `EPjFWdd5…` = 6 decimals.
  - ❌ `rpc.magicblock.app/mainnet` → 403 (regional block) from this machine. Use `NEXT_PUBLIC_BASE_RPC` /
    `MARKET_HOLDEM_BASE_RPC` (public `api.mainnet-beta.solana.com` works but is rate-limited; a paid RPC is better for
    the ~860-write deploy).
- **Program:** no address changes needed. New `mainnet` cargo feature: `create_table` (plain SOL stakes, a devnet test
  mode with no fee/limits/governance) returns `SolTablesDisabled` (6047). Mainnet build = feature `mainnet` +
  own-crate `opt-level="z"`, stripped: `target/mainnet/market_holdem.so`, 670,760 bytes, rent 1.7277 SOL,
  sha256 `4d63eadc…c78a`. MagicSVM on it: the 10 USDC/practice tests pass; the 17 others all fail with
  `SolTablesDisabled` because they open SOL tables (checked per test). Everything else is identical to the `z` build
  that passed 27/27. ⚠️ `cargo build-sbf` without `CARGO_TARGET_DIR` writes `target/deploy/market_holdem.so`:
  back it up first (it is the devnet build).
- **SDK/app:** `CLUSTER` from `NEXT_PUBLIC_CLUSTER` / `MARKET_HOLDEM_CLUSTER` (default devnet), `endpointsFor()`,
  `MAINNET` endpoints, `GENESIS`. Explorer links, sponsor RPC, wallet provider, TEE panel and AI config follow it.
  AI seats are labelled "AI player" on mainnet; `AI_MAINNET.enabled` stays false. Devnet regression after the
  change: sponsor-check 13/13 (real 0-SOL table), typecheck clean.
- **Still open before any mainnet spend:** owner go-ahead (legal clearance waived by the owner on 2026-12-21: hackathon trial);
  a mainnet Squads multisig with the owner's own member keys (devnet uses test keys); a non-blocked base RPC;
  MagicBlock mainnet fees measured on the first game; sponsor rate limits are in-memory (keep its balance small).
- **Owner decisions for the mainnet trial (2026-12-21):** config admin = the deployment wallet `25eBahjs…BNvq` (no
  multisig for the trial: one signature to set up and to close); treasury (3% fee) = the deployment wallet too; the
  return address for all leftover SOL/USDC is given at shutdown. Funding is on its way; the deploy is confirmed once more
  right before it spends.

## Mainnet trial (2026-12-21) — deployed and played

- Program `HHWJR3BN8EHdDfPtbGg3SQjxtrWHnqBAfBArMegkiRCQ` on mainnet (sha256 matches `target/mainnet/market_holdem.so`), upgrade
  authority = deployment wallet. Setup by `scripts/mainnet-setup.ts` (results in `scripts/mainnet-setup-results.json`).
- 3 USDC games + cancel test by `scripts/mainnet-e2e.ts`: 17/17 checks, 0.061247 USDC fees collected. Full report:
  `docs/mainnet-report.md`.
- Public RPC limits: api.mainnet-beta rate-limits the deploy upload and 4 polling bots; PublicNode refuses
  getProgramAccounts, token-index reads and big getMultipleAccounts. Scripts ran behind a local relay that splits the two
  (sends + simple reads to PublicNode, the rest to the official RPC); `MARKET_HOLDEM_BASE_WS` names the real websocket.
- SOAR scores are not submitted on mainnet (SDK ranks SOL tables only; SOL tables are off on mainnet).
