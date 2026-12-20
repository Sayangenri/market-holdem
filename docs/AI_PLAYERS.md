# AI opponents for USDC tables

Three server-managed AI players fill empty seats at **Play for USDC** tables. **Devnet only.** Nothing
exists, is funded or is enabled on mainnet.

## Who they are

| Display name | Username | Strategy (server-only) | Devnet wallet |
|---|---|---|---|
| Marcus | `marcus_k` | Conservative: plays only strong hands, folds to pressure, bluffs ~2% | `3DwGMhBiG92tEBK41rJR8reExxvinbZjB4RAbqyWUrFF` |
| Priya | `priya.v` | Aggressive: bets/raises more hands, never folds to a bet | `6tf8MbFM92TqEP3mfKVsx5tCfJJPX3BohDmJCc9AnXdM` |
| Leo | `leo_ash` | Strategic bluffing: value bets plus ~45% bluffs with weak hands | `EQrS9s9KXgjdNxmAonngYePzvGKx5DKodbWNsvfa6wVC` |
| AI treasury | — | funds the three AIs only | `EWAyBxeCfJeTzSdyzGhyRX3SvnnUEbRZzZVpSTbQzzMx` |

**How they appear in the app (devnet hackathon demo):**
- **Exactly like other players.** AI seats use a human-style name and the same avatar as every other seat. The UI has no AI badge, marker or lobby note. Timers, betting actions, the activity feed and the showdown are identical for every seat.
- **Demo only.** This is for the devnet demo with test USDC. Before any real-money table (mainnet USDC), AI seats must be disclosed to players again (for example a seat marker plus a note at deposit). Hiding them there would mislead players about who they bet against and raises consumer-protection and gambling-licensing issues. `AI_MAINNET` has no AIs and `enabled: false`.
- **No strategies in the browser.** The public roster (`app/lib/ai-roster.json`) holds only neutral ids (`p1`–`p3`), names, usernames and addresses. The style of each wallet lives in `app/lib/server/ai-strategy.ts` (`server-only`). Neither `/api/ai/profiles` nor `/api/ai/tick` returns a style or a decision's reasoning. The server logs the reasoning instead.
- **The keystore** still names its entries `sentinel`, `blaze` and `mirage` internally. The server matches keys to the roster by wallet address.

## How it works

- **Server only.**
  - `app/lib/server/ai.ts` signs for the AIs. It is reached through two routes:
    - `POST /api/ai/tick {tableId}`;
    - `GET /api/ai/profiles`, which returns public data only.
  - Browsers just call `tick` while an AI might have something to do.
  - Every call re-reads the table on-chain and is idempotent. Many tabs calling at once is harmless: an in-process lock and the program's own checks stop double seats.
- **Seat filling:**
  1. A human must be seated. The AIs never fill a table on their own.
  2. The server waits 5–10 s after the last join. The wait comes from the table id, so every server instance agrees on it.
  3. AIs take the remaining seats in roster order.
  4. Each AI deposits exactly 0.5 USDC from its own wallet.
  5. The deposit counts only after the join transaction shows −0.5 USDC from that AI and its stack holds 24 CHIP.
  6. If humans fill the table, no AI joins.
- **Play:** an AI reads **only its own hand**. Its hand permission lists just that AI. It also reads public table data: start prices, the set of dealt tokens and live oracle prices.
  - It runs `bots/src/strategy.ts` with its style from `server/ai-strategy.ts`.
  - It acts through the normal `act` instruction, so the same betting limits, raise cap and turn timer apply. If the server is down, the timer checks or folds for it.
- **Settlement:** each AI claims its own USDC to its own wallet. A second claim is a no-op.

## Keys

- **AI wallets:** an AES-256-GCM keystore.
  - The ciphertext (`AI_KEYSTORE`) and its 32-byte key (`AI_KEYSTORE_KEY`) are separate server env vars.
  - Locally they live in `app/.env.local`: git-ignored, mode 600.
  - On Vercel they must be added as **sensitive** env vars. That hasn't been done; it needs your OK.
- **Treasury:** macOS Keychain (`market-holdem-ai-treasury`). It never touches the server. Only `scripts/ai-setup.ts` signs with it.
- **Browser:** the browser bundle contains public keys only. `/api/ai/profiles` was checked to return no secret material.
- **Signing gate:** the server signs only if `AI.enabled` is true **and** the RPC's genesis hash equals the configured cluster's. A misconfigured RPC therefore can't make it sign on mainnet.

## Money: separate books, hard limits

- **Funding flow:** dev wallet → AI treasury → AI wallets. It is one-way and admin-only (`npm run ai:setup -- --fund`).
  - Human deposits go only into table escrows. No code path moves them to the treasury or to an AI.
- **Limits** (`app/lib/ai.ts`):

| Limit | Value |
|---|---|
| Stake per table | 0.5 USDC (refuses other buy-ins) |
| Minimum to join | 0.5 USDC and 0.02 SOL |
| Allocation per AI | 2 USDC (the most it can ever lose) |
| Top-up cap per run | 6.5 USDC |

  - A top-up larger than the treasury's balance is refused before signing.
- **Transaction log:**
  - `scripts/ai-funding.json` holds every funding transfer, each re-verified from its own balance changes, plus refused top-ups.
  - `scripts/ai-ledger.json` holds per-table books split into human and AI, rebuilt from on-chain records.
  - The lobby shows each AI's live balance and latest transactions.

## Mainnet preparation (NOT active)

`AI_MAINNET` in `app/lib/ai.ts` is disabled. It has no wallets and every limit is 0, and the mainnet genesis hash `5eykt4Us…2N9d` was checked. Before it can be turned on:

1. **Your approval and a funding budget.**
   - Per AI, the budget must cover the allocation you choose, which is its maximum loss.
   - It must also cover SOL for fees and rent. On devnet each AI game cost about 0.0025 SOL; see the report.
2. **KMS / remote signer** for the AI keys, replacing the env-var keystore. Examples: Turnkey, Fireblocks, or AWS KMS with ed25519.
3. **A treasury key held by a multisig.** Top-ups become multisig proposals.
4. **A legal review** of house-funded opponents in real-money games. It must cover disclosure, whether AI play is allowed, and the treatment of AI winnings.
5. **Rate limits** on `/api/ai/tick`, plus monitoring and alerts on AI balances.
