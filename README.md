# Market Hold'em

**Poker where the cards are tokens and the market is the dealer.**

> Without privacy there's no bluff. Your hand lives in a MagicBlock private rollup, the deal is provably fair
> with VRF, every bet is instant and free, and the market decides the river.

**Play it (devnet):** https://market-holdem.vercel.app

![Showdown on the live site: cards revealed, scores, payout link and score replay](docs/showdown.jpg)

## How a hand works

1. Four players buy in with devnet SOL. The buy-ins sit in a vault PDA on Solana.
2. The table and the four hand accounts are **delegated to MagicBlock's private Ephemeral Rollup (TEE)**.
3. **VRF** deals each player a hidden hand of 3 tokens from a 16-token deck (SOL, BTC, ETH, BONK, WIF, JUP, …).
   Each hand is protected by a **permission** whose only member is its owner, so nobody else can read it.
4. When betting opens, the program snapshots every dealt token's **oracle price** as its start price.
5. Three rounds of **fixed-limit** betting: 1 unit in round 1, 2 units in rounds 2–3, at most 3 raises per round.
   Every action is signed by a **session key**, so there are no wallet popups.
6. If betting ends before the table's minimum hand length, the hand enters a **market run**: no more betting, the
   prices keep moving, and the **Hydra crank** calls the showdown when the clock runs out.
7. **Showdown:** each live hand scores the average % change of its 3 tokens. The best score wins; ties split.
   `settle` reveals the hands, then commits and undelegates everything back to Solana, and a **Magic Action**
   pays the vault out on the base layer. `claim_payout` is the idempotent fallback.

One person can play a full game alone: **Play vs bots** creates the table, joins you, opens a session key and
funds 3 bots and a dealer key in a single wallet transaction. The bots and the (permissionless) dealer run in your
browser tab and sweep their SOL back to you when the hand ends.

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (Next.js on Vercel)"]
    UI["Lobby / table / showdown"]
    SK["Session key"]
    BOTS["3 bots + dealer loop"]
  end

  subgraph Base["Solana devnet (base layer)"]
    TBL["Table PDA"]
    HND["4 Hand PDAs"]
    VLT["Vault PDA (buy-ins)"]
    PAY["payout / claim_payout"]
  end

  subgraph TEE["MagicBlock Private ER (TEE)"]
    TBLE["Table (delegated)"]
    HNDE["Hands (delegated, permission: owner only)"]
    VRF["VRF queue → callback_deal"]
    ORA["Price oracle feeds (Pyth Lazer)"]
    HYD["Hydra crank → tick ≈1 s"]
  end

  UI -- "create / join / start / claim (via Magic Router)" --> Base
  UI -- "act (signed by session key)" --> TEE
  SK -.-> UI
  BOTS -- "deal / open_betting / settle" --> TEE
  TBL -- "delegate" --> TBLE
  HND -- "delegate" --> HNDE
  VRF -- "randomness" --> HNDE
  ORA -- "start + end prices" --> TBLE
  HYD -- "turn timeouts, rounds, market-run end" --> TBLE
  TBLE -- "commit + undelegate (settle)" --> TBL
  HNDE -- "commit + undelegate (reveal)" --> HND
  TBLE -- "Magic Action" --> PAY
  PAY -- "pays winners" --> VLT
```

## MagicBlock features used

Every feature runs in the one-player "Play vs bots" flow, and the in-game **Powered by MagicBlock** panel
([`app/components/Panels.tsx`](app/components/Panels.tsx#L37)) shows evidence for each one as it happens.

| # | Feature | How Market Hold'em uses it | Code |
|---|---|---|---|
| 1 | **Ephemeral Rollup** (delegate / commit / undelegate) | `start_game` delegates the table and the 4 hands to the TEE validator; `settle` commits and undelegates them | [`delegate_table`](programs/market_holdem/src/lib.rs#L184), [`delegate_hand`](programs/market_holdem/src/lib.rs#L147), [`#[delegate]`](programs/market_holdem/src/lib.rs#L835), [`commit_and_undelegate`](programs/market_holdem/src/lib.rs#L572) |
| 2 | **Private ER (TEE) + Permission Program** | `deal` creates one ER-local permission per hand with `is_private: true` and the owner as the only member. Clients authenticate to the TEE (`getAuthToken`) to read their own hand. At showdown `settle` **closes** each permission, which makes the hands public (closing is also required before commit-and-undelegate) | [`create_hand_permission`](programs/market_holdem/src/lib.rs#L258), [members](programs/market_holdem/src/lib.rs#L798), [reveal](programs/market_holdem/src/lib.rs#L508), [TEE auth](sdk/src/connections.ts#L92) |
| 3 | **VRF** | `deal` requests randomness from the ephemeral queue; `callback_deal` shuffles the deck and writes the hands | [request](programs/market_holdem/src/lib.rs#L276), [`callback_deal`](programs/market_holdem/src/lib.rs#L301), [shuffle](programs/market_holdem/src/deal.rs) |
| 4 | **Hydra crank** | `open_betting` creates a crank that calls `tick` every 100 ER slots (≈1 s): turn timeouts (auto-check, or fold when facing a bet), round advance, and the end of the market run. `settle` cancels it | [`hydra_cpi::create`](programs/market_holdem/src/lib.rs#L342), [`tick` + `require_hydra_crank`](programs/market_holdem/src/lib.rs#L417) |
| 5 | **Real-time price oracle** | Start prices in `open_betting`, end prices in `settle`, read inside the instruction with a 30 s freshness check | [`read_price`](programs/market_holdem/src/oracle.rs#L85), [freshness](programs/market_holdem/src/oracle.rs#L77), [feed list](programs/market_holdem/src/tokens.rs) |
| 6 | **Session keys** | `act` accepts the player's wallet or a `SessionTokenV2` signer, so betting needs no popups | [`#[session_auth_or]`](programs/market_holdem/src/lib.rs#L399), [`createSessionV2`](sdk/src/client.ts#L618) |
| 7 | **Magic Actions** | `settle` schedules a post-commit `payout` on the base layer that pays the vault to the winners. Payout is idempotent; `claim_payout` is the permissionless fallback | [`CallHandler`](programs/market_holdem/src/lib.rs#L557), [`payout`](programs/market_holdem/src/lib.rs#L585), [`claim_payout`](programs/market_holdem/src/lib.rs#L592) |
| 8 | **Magic Router** | Base-layer transactions go through `devnet-router.magicblock.app`; game transactions go straight to the TEE endpoint (the TEE is not in the router's routes) | [`sendBase`](sdk/src/client.ts#L151), [`sendTee`](sdk/src/client.ts#L176) |
| 9 | **SOAR leaderboard** | After a payout, `submit_leaderboard` (permissionless) reads the settled table, computes the winner's net profit and CPIs SOAR's `submit_score`, signed by the program's `soar-auth` PDA, which is in the SOAR game's authority list. A receipt PDA records each (table, seat) once. Players join with one signature (`initialize_player` + `register_player`); the lobby reads the top-10 list | [`submit_leaderboard`](programs/market_holdem/src/lib.rs#L599), [CPI](programs/market_holdem/src/leaderboard.rs), [SDK](sdk/src/soar.ts), [lobby](app/components/Leaderboard.tsx) |
| 10 | **Ephemeral SPL Token** (USDC tables, played with CHIP) | Each player deposits **0.5 devnet USDC**, which never leaves the table's escrow on Solana, and the program mints them **24 CHIP**. `delegate_chips` (permissionless, one call per seat + the pot) moves every stack into an eSPL ephemeral ATA and delegates it to the TEE, so bets move CHIP from stack to pot on the private rollup. After the showdown, `pay_chips` (TEE) splits the CHIP pot, works out each seat's USDC with integer maths and commits the result to Solana; each player then signs one `claim_usdc` to take their USDC straight from escrow. Cancel refunds every base unit and burns the CHIP; a game stuck for an hour is voided and refunds everyone | [`create_token_table`](programs/market_holdem/src/lib.rs#L149), [`delegate_chips`](programs/market_holdem/src/lib.rs#L222), [`pay_chips`](programs/market_holdem/src/escrow.rs#L500), [`claim_usdc`](programs/market_holdem/src/escrow.rs#L609), [eSPL CPIs](programs/market_holdem/src/escrow.rs#L66), [claim in the SDK](sdk/src/client.ts#L559) |

## Deployed

| | |
|---|---|
| Program (devnet) | `HHWJR3BN8EHdDfPtbGg3SQjxtrWHnqBAfBArMegkiRCQ` |
| SOAR game / leaderboard | `FXA2JiRszNQL3QuS86LH5hmaCQAnnoCxhvQrjtBp4xao` / `DFwvCmjhWsD5LDGnsynnTpqYsp2TSrU6SQGUNtsn1d98` |
| Frontend | https://market-holdem.vercel.app |
| USDC (Circle's devnet mint, 6 decimals) | `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` |
| CHIP mint (6 decimals, minted only by buy-ins, no freeze authority) | `9TsJcEBW75c2aZAtYQuTYj6wjEVExRJoHeikwBUUjFki` |
| Program config (0.5 USDC entry, 0% commission) | `CTcXFPPPWHSJRrGGYV4hUVMR8cuYcM8i1KPzp6A9XZFb` |
| Config admin: Squads v4 2-of-3 multisig / vault (devnet test keys) | `7XJEjRfGb3sSTiXpv1i2h88CZnhUQTvuYLjAp3Tto8Q` / `9a1SYqWGY1bBSFf58CpvgAygXXVSXRhiwcUJKM9mPHkt` |
| TEE validator | `MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo` |
| Base RPC / Router / TEE | `rpc.magicblock.app/devnet` · `devnet-router.magicblock.app` · `devnet-tee.magicblock.app` |

All IDs and endpoints were checked against the MagicBlock docs, SDKs and examples. See [`NOTES.md`](NOTES.md).

## Repository

| Path | What |
|---|---|
| [`programs/market_holdem`](programs/market_holdem) | Anchor 1.0.2 program (ephemeral-rollups-sdk 0.18.x) |
| [`tests-magicsvm-rs`](tests-magicsvm-rs) | MagicSVM integration tests (lifecycle, betting, crank timeouts, payout, market run, SOAR leaderboard against the dumped devnet binary) |
| [`sdk`](sdk) | TypeScript client: PDAs, decoders, scoring, router/TEE connections, permissionless game driver |
| [`bots`](bots) | Monte Carlo bot players (CLI + browser entry) |
| [`app`](app) | Next.js 16 frontend |
| [`scripts`](scripts) | Devnet setup, smoke test and end-to-end games for SOL and USDC tables, the multisig hand-over (`e2e-results.json`, `e2e-usdc-results.json`, `multisig-results.json` = evidence) |
| [`spike`](spike) | Phase 0 risk spike: PER privacy, VRF, oracle and Hydra on the devnet TEE |

## Run locally

Requirements: Node 24, and for the program: Rust 1.89, Solana/Agave CLI, Anchor 1.0.2.

```bash
npm install
npm run app            # http://localhost:3000 — use "burner wallet" + "+1 SOL" to play on devnet
npm run typecheck      # sdk, bots, scripts, app
npm run e2e            # full devnet game: 3 bots + 1 scripted player, asserts the payout
npm run setup:usdc     # one-time: check the USDC mint, the CHIP mint + eSPL vault, create the config
npm run e2e:usdc       # four players, 0.5 devnet USDC each: 3 games, claims, cancel, pause, exact accounting
npm run bots -- --new  # bots from the CLI (see bots/src/cli.ts)
```

Program and tests:

```bash
cargo test -p market_holdem --lib                       # unit tests (betting, scoring, oracle parsing)
anchor build --ignore-keys && (cd tests-magicsvm-rs && cargo +stable test)
```

The devnet build targets SBPF v3 and is deployed with Agave 4.4.2; the exact commands are in `NOTES.md`.

## Known limitations

- **Off-chain collusion.** Players can share their hands outside the game. Privacy stops the *protocol* from
  leaking a hand, not two friends on a call.
- **TEE trust.** Hand privacy depends on MagicBlock's TEE validator and its attestation; a compromised enclave
  could read hands.
- **Devnet only.** Stakes are devnet USDC (Circle's test mint), devnet SOL or demo credits. There is no
  real-money play and no mainnet deployment.
- **USDC and demo tables are not on the leaderboard,** whose scores are in SOL. Bots only play SOL and demo tables.
- **A waiting USDC table can be blocked from starting.** eSPL lets anyone create and delegate an ephemeral ATA,
  so someone can pre-empt a seat's CHIP account. The program then refuses to start (`ChipsGriefed`), but the USDC
  never left the escrow on Solana, so cancelling still refunds every base unit. Details in `NOTES.md`.
- **Browser-run bots.** Bots and the dealer loop run in the player's tab. If it closes mid-hand, the Hydra crank
  times out idle seats and any other tab (or `npm run bots`) can drive the table to settlement.
- **Real wallet extensions** (Phantom / Backpack / Solflare) use the standard wallet adapter but have only been
  tested with the in-app burner wallet so far.
- Each USDC game costs the dealer ≈0.038 devnet SOL (5 `delegate_chips`, start, deal, settle, `pay_chips`) and the
  host ≈0.007 SOL; joiners pay ≈0.0013 SOL. The stack and pot token accounts' rent is not reclaimed yet.
