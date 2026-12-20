# Market Hold'em — CHIP + USDC devnet readiness report

**Date:** 2026-12-19/20 (UTC) · **Cluster:** Solana devnet + MagicBlock devnet TEE only · **Mainnet:** nothing
deployed, no mainnet SOL spent, no real USDC used. Phase 3/4 (mainnet) waits for your approval.

## 1. Verdict

Every critical devnet test passes. **Not tested:**
- the redeployed Vercel site;
- Phantom, Backpack and Solflare (only the in-app burner wallet was driven);
- a commission above 0% on devnet (tested locally only).

The remaining risks are listed in §7, and the work needed before mainnet is in §8.

## 2. Status by requirement

| Requirement | Status | Evidence |
|---|---|---|
| Legitimate devnet USDC, mint/program/decimals verified | **PASS** | `usdc-setup.ts`: `4zMMC9sr…ncDU`, SPL Token program, 6 decimals (Circle docs) |
| 0.5 USDC = 24 units → 24 CHIP | **PASS** | every seat got exactly 24 CHIP; 1 unit = 20,833 base units, 8 base units of dust/seat always refunded |
| Fixed limit: 24 start, ≤ 21 contributed, no all-in / side pots | **PASS** | games 2–3 check every contribution ≤ 21 units |
| Spec example: bet 2 units, fold → 22 units refundable | **PASS** | game 1: 22 CHIP = 0.458341 USDC claimed |
| Winner takes the whole eligible pot | **PASS** | games 1–3 and the app game |
| Claim USDC straight from escrow to the wallet | **PASS** | 16 claims on devnet; one clicked in the app (0.1 → 0.7875 USDC) |
| Folded players claim their unused USDC | **PASS** | every folded seat's delta = −(units bet) exactly |
| Exact accounting, escrow ends empty | **PASS** | 4 tables: Σ claims = 2,000,000 base units, escrow 0, Σ CHIP = 96 |
| No duplicate deposit / double claim / foreign claim | **PASS** | all refused on devnet |
| No claim while the game is active | **PASS** | claim before settlement refused |
| Cancel → full refund | **PASS** | refunded to the base unit, CHIP burned, escrow empty |
| Turn timeouts | **PASS** | one seat sat out a turn in games 2 and 3; the timeout resolved it |
| Failed / stuck settlement → void, full refunds | **PASS** (after a fix) | table `8246645658199083218`, stuck in Dealing 1 h: voided, 4 × 0.5 USDC claimed back. The first attempt failed; see §7 item 0 |
| Pause stops new games, never refunds or claims | **PASS** | devnet: new table refused while paused, waiting table cancelled by anyone |
| Commission configurable, 0% on devnet | **PARTIAL** | 0% live on devnet; a non-zero rate is tested in MagicSVM only |
| Config admin = 2-of-3 Squads multisig | **PASS** | 6/6 checks: dev wallet alone refused, 1 approval refused, 2 of 3 works |
| Private hands | **PASS** | opponents' and anonymous reads of hands return nothing (SOL e2e + app privacy check) |
| VRF deal, live prices, market-run countdown, showdown | **PASS** | SOL regression e2e 25/25 after the upgrade; USDC games 2–3 and app game reached a showdown |
| Auto-settle + fallback | **PASS** | permissionless driver settles; SOL `claim_payout` fallback idempotent |
| Bots (aggressive, conservative, bluffing) | **PASS** | games 2–3; never shown as USDC (bots only sit at SOL/demo tables) |
| Session keys | **PASS** | app game: 2+ actions, 0 wallet popups |
| SOAR leaderboard | **NOT RE-TESTED** | SOL tables only; passed in milestone 7, untouched by this change |
| Lobby / table UI | **PASS** (localhost) | full USDC game and a full practice game vs 3 bots in the built-in browser, desktop and phone layouts; **deployed site NOT TESTED** (redeploy needs your OK) |
| Phantom / Backpack / Solflare | **NOT TESTED** | wallet adapter wired; only the burner wallet was driven |

Local tests:
- 21 program unit tests pass.
- 27 MagicSVM tests pass, including 13 for USDC/CHIP.
- 36/36 devnet USDC e2e checks pass.
- All packages typecheck.

## 3. Deployed IDs (devnet)

| What | Address |
|---|---|
| Program (upgraded again for the void fix, tx `2dEzmqRa…E7Ja`) | `HHWJR3BN8EHdDfPtbGg3SQjxtrWHnqBAfBArMegkiRCQ` |
| USDC (Circle devnet) | `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` |
| CHIP (6 dec, mint authority = program PDA, no freeze) | `9TsJcEBW75c2aZAtYQuTYj6wjEVExRJoHeikwBUUjFki` |
| eSPL program / CHIP global vault | `SPLxh1LVZzEkX99H6rqYizhytLWPZVV296zyYDPagv2` / `2S8XFvmdCCUTg7VqzAeEmsbPaSGTKAe8JKpVCurSZ1h1` |
| Config | `CTcXFPPPWHSJRrGGYV4hUVMR8cuYcM8i1KPzp6A9XZFb` |
| Squads v4 program / multisig / vault (= config admin) | `SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf` / `7XJEjRfGb3sSTiXpv1i2h88CZnhUQTvuYLjAp3Tto8Q` / `9a1SYqWGY1bBSFf58CpvgAygXXVSXRhiwcUJKM9mPHkt` |
| TEE validator | `MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo` |

## 4. Games and accounting (devnet USDC, base units: 1 USDC = 1,000,000)

| Table | Scenario | Units bet | CHIP after | USDC claimed | Winner |
|---|---|---|---|---|---|
| `3573334099110645030` | spec example: Bob bets, raised, folds; 2 fold | 1 / 2 / 3 / 1 | 23 / 22 / 28 / 23 | 0.4792 / 0.4583 / 0.5833 / 0.4792 | Carol, pot 7 |
| `6459018849301854172` | bots: aggressive, conservative, bluffing, default; Carol times out once | 3 / 3 / 1 / 1 | 21 / 29 / 23 / 23 | 0.4375 / 0.6042 / 0.4792 / 0.4792 | Bob, pot 8 (showdown) |
| `8114845598543572246` | bots: bluffing, aggressive, default, conservative; Alice times out once | 1 / 4 / 1 / 4 | 23 / 30 / 23 / 20 | 0.4792 / 0.625 / 0.4792 / 0.4167 | Bob, pot 10 (showdown) |
| `8246645658199083218` | **void**: started, never dealt, settled after 1 h | 0 / 0 / 0 / 0 | 24 each | 0.5 each | none (voided) |
| `4890382078295975138` | **through the app**: burner bets and calls 3 rounds vs aggressive Bob | 7 / 7 / 1 / 1 | 33 / 17 / 23 / 23 | 0.6875 / 0.3542 / 0.4792 / 0.4792 | burner, pot 16 (showdown) |

- For every table and every wallet, the USDC change equals the amount claimed minus 0.5, to the base unit.
- The four seats' claims sum to 2,000,000 base units every time, and each escrow ends at 0.

## 5. Transactions (Solana devnet explorer: append `?cluster=devnet`)

- Devnet USDC sent to the four test players: `5qRNcZCRGekzrgUB5rA5VjF8QFZSVSEQRB8GdM647WwFFrAAshxGg3CjmpVNUaw3hBzaBJ3ynRqWMFp8onyvwiKq`
- Game 1:
  - create `5PS5xp1VyBCwbZG4M7R9oqFMewrngMM1wkNu7iM4vaTj7i1vCt23WXwfENhKMvenEtv4Sz3jSgDFDkkX3Kw4nXwZ`
  - start `68ZWNcyGiXchuLK74JqwUk75iLTT8cHVrDHKEESsHoCYH9PfiSnaQ8cdo1MaH28yCRQBvdYFe5vJZk4PBmv7L5q`
  - claims:
    - `2twhJqev…kLGYa`
    - `4i6NzYkp…tnmCe`
    - `3W9EXaMT…wnRpK6`
    - `2n9FRweN…XP5Vv`
- Private-rollup (TEE) transactions are not on the public explorer:
  - game 1 settle `4Y3rEm3v…rFd5`, `pay_chips` `22jAKALb…6Cbs`
  - game 2 settle `4viFhdxS…e3UQ`, `pay_chips` `27r4phb7…SSf7a`
  - game 3 settle `52v154Dz…RKj6`, `pay_chips` `39b3t3bS…rhP`
  - void settle `41fp43rX…1urd`, `pay_chips` `3AMff2jt…t7T`
- Void table claims (base layer): `4tPhMHXy…CPHa4`, `5GntTDHf…mWeY3`, `3v75s9TL…f5PCBE`, `5xixsgeh…E1urkc`
- Multisig:
  - create `p2RUQC3z…Sg`
  - admin hand-over `m2bKgbPp…RNG`
  - pause execute `62no1zDG…Mszk`
  - unpause execute `2qFXSWvF…5jRZ`
- Every signature is listed in full in `scripts/e2e-usdc-results.json` and `scripts/multisig-results.json`.

## 6. Costs (devnet SOL, measured)

| Who | Per game |
|---|---|
| Dealer (permissionless steps: 5 × `delegate_chips`, start, deal, settle, `pay_chips`) | ≈ 0.0380 SOL |
| Table host (table, payout record, stack ATA rent) | ≈ 0.0071 SOL |
| Each joiner (stack ATA rent + fees) | ≈ 0.0013 SOL |
| Program upgrade (one-off) | ≈ 0.23 SOL the first time; ≈ 0.004 SOL for the void-fix upgrade |

Stack and pot token-account rent (≈ 0.002 SOL each) is not reclaimed yet; that's most of the host's and joiners' cost.

## 7. Security findings

0. **Fixed during testing: a void before the deal could never settle on the real TEE.**
   - `settle` listed the four hand-permission accounts as writable. They are created in `deal`, so a table
     stuck before `deal` didn't have them, and the TEE refused the transaction
     (`InvalidWritableAccount`, "Immutable account … has been modified").
   - MagicSVM accepts missing writable accounts, so the local void test passed and missed it.
   - Fix: the permissions are optional in `settle`. The SDK and the tests pass only the ones that exist. Program
     upgraded on devnet; the stuck table then voided and all four seats got 0.5 USDC back.
1. **High: the upgrade authority is a single hot key** (the dev wallet).
   - Whoever holds it can replace the program and drain every escrow.
   - The config admin is already the multisig; the upgrade authority is not.
2. **High: there is no way out if the private rollup dies.**
   - A void needs `settle` to run on the TEE.
   - If the TEE is gone for good, the USDC stays in escrow.
   - It can't be stolen, but on-chain it can't be recovered either.
3. **Medium: payouts depend on the TEE validator.**
   - The program enforces Σ USDC + rake = 4 × buy-in, so a validator can never pay out more than the escrow holds.
   - A malicious validator could still misreport hands, prices or actions and change who gets what.
4. **Medium: a waiting table can be blocked from starting** (`ChipsGriefed`), because eSPL lets anyone create and delegate an ephemeral token account first. Funds are safe: cancel refunds them.
5. **Low:**
   - CHIP from cancelled tables that already reached eSPL stays in program-owned accounts. It is worthless; the USDC is refunded.
   - Rent is not reclaimed.
   - Token logos load from CoinGecko, so viewers' IP addresses reach a third party.
6. **Process:** there has been no independent audit, and the test multisig keys sit on one machine.

## 8. What must change before mainnet (needs your approval and legal clearance)

1. **Keys and governance:**
   - A Squads multisig with real, separately held keys.
   - Move the **upgrade authority** to it, or make the program immutable.
   - The config admin goes to the same multisig.
2. **An independent audit** of `escrow.rs`, `config.rs`, `lib.rs` and the eSPL CPIs.
3. **An escape hatch for a dead TEE**, e.g. a base-layer refund after a long timeout once the delegation can be force-ended. This needs MagicBlock's guidance; I have not found a documented path.
4. **Configuration:**
   - mainnet USDC `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`;
   - a new CHIP mint and eSPL vault;
   - the mainnet TEE validator and endpoints, to be confirmed from MagicBlock's docs (not looked up yet);
   - commission and treasury.
5. **App:**
   - remove the burner wallet and the "+1 SOL" airdrop;
   - test Phantom, Backpack and Solflare end to end;
   - self-host the token logos;
   - reclaim rent.
6. **Legal clearance** for real-money play in each target region, plus age checks and geofencing.
7. **Keep devnet running** alongside, and redeploy the devnet site with this build. That redeploy needs your OK.
