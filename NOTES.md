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
- Frontend live at **https://market-holdem.vercel.app** (Vercel project `sayan-genris-projects/market-holdem`,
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
