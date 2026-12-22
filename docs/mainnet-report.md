# Market Hold'em: mainnet end-to-end report

21 Dec 2026. Real USDC on Solana mainnet. Every number below was read back from the chain; nothing is estimated.

**Result: deployed, set up, 3 real-money games played to the end, 17/17 checks passed, all fees collected, analytics live.**

Live analytics: https://www.marketholdem.xyz/analytics?network=mainnet

## 1. Deployment

| | |
|---|---|
| Program | [`HHWJ…iRCQ`](https://explorer.solana.com/address/HHWJR3BN8EHdDfPtbGg3SQjxtrWHnqBAfBArMegkiRCQ) (`HHWJR3BN8EHdDfPtbGg3SQjxtrWHnqBAfBArMegkiRCQ`) |
| Final deploy transaction | [4FpsP2m1…](https://explorer.solana.com/tx/4FpsP2m1yvkULkzX8nQEcdzX4kXCsQHuH6RtE2khpr1EtRed5T5DGp8rQBMrr2qwEsY7xZU61wLp2TBytnsLKadx) (finalized) |
| Code check | on-chain sha256 `4d63eadc…c78a` = local mainnet build, byte for byte |
| Size / rent | 670,760 bytes / 1.7277 SOL (comes back when the program is closed) |
| Upgrade authority | deployment wallet [`25eB…BNvq`](https://explorer.solana.com/address/25eBahjsFx15pzqQAwk5NMrwYZunEXjvwPhqJ3aMBNvq) |
| Mainnet-only rule | SOL tables are disabled (`SolTablesDisabled`); only USDC tables can be opened |

The first upload attempt stalled on the public RPC's rate limit. It was stopped and its 1.7277 SOL recovered [4rftLbf4…](https://explorer.solana.com/tx/4rftLbf44cp1Uw5udCXRyT51WrSPt9uoiRcHDwt4kar7Day7e2LpFv6nhhxJHuLHkGceL5MTvVuWkZBph6CYB2Aw) (fee 0.000005 SOL). The second upload used a local relay that split traffic between two free public RPCs (PublicNode for sending, the official RPC for reads) and finished in about a minute.

## 2. Setup

| Step | Transaction |
|---|---|
| CHIP play-token mint (authority = program PDA, no freeze authority) | [5rqXkfK7…](https://explorer.solana.com/tx/5rqXkfK7MbmL1M2nEW7XKNJTr4Wmcg213xLpBL5JXgtg7mG9uQ89iG3ttuxodSFMEGB7FR3Hcpn4WPyiBJHeb6o6) |
| eSPL vault for CHIP | [3KF37SFt…](https://explorer.solana.com/tx/3KF37SFtBB3yuHjymGVGnwDLJ8FsCHe1fzHy9AxWtaL4dZB7SYxdwAxYYwyGz9hnFnkvsCsy789sK85Rs95AHKc9) |
| Config: mainnet USDC, 0.5 USDC entry, 3% fee, treasury + admin = deployment wallet, TEE validator | [5vK7dwLe…](https://explorer.solana.com/tx/5vK7dwLerZPQ4GYptvuQiNm8DGfMvhyuSYr16uRcgag8iVzVACZi1MeH1fGA78mDgLTiSBzK9vuPAcZZqyBryWgA) |
| Leaderboard game | [2vYBKRsj…](https://explorer.solana.com/tx/2vYBKRsjmsbZfK32hzhar7xdpMYBbrzz3JWFEiuAEq4jXa2hpR5Dhxs55mcHjYRTMahBQEuva2uD4zYMum9VMzAL) |
| Leaderboard | [5qhG3BLD…](https://explorer.solana.com/tx/5qhG3BLDUjBa7S95KhKpugBNUDAHgutYA9LrjfdCocyGHx18QzqVwT226vkSpRwsmcvAQP84j5A7caVGaj7WbtzM) |

Config [`CTcX…XZFb`](https://explorer.solana.com/address/CTcXFPPPWHSJRrGGYV4hUVMR8cuYcM8i1KPzp6A9XZFb): all 4 setup checks passed. Cost: 0.0073 SOL.

## 3. Games

Seats: the deployment wallet (host, also the fee treasury) and the 3 AI wallets, each played by a strategy bot. The fee sponsor ran every automatic step (start, deal, betting, settle, pay out).

| Game | Table | Styles (host, Marcus, Priya, Leo) | Pot | 3% fee | Winner | Showdown | Wallet changes (host, Marcus, Priya, Leo) |
|---|---|---|---|---|---|---|---|
| 1 | [`H9eC…ygr7`](https://explorer.solana.com/address/H9eC36VjBvgyS2AV8YZ1AJWx9a6VGuSsg2wW2yFKygr7) | conservative, aggressive, bluffing, conservative | 0.6458 | 0.0194 | Marcus | yes | -0.2723, +0.3348, -0.0208, -0.0417 |
| 2 | [`9gzq…qBRi`](https://explorer.solana.com/address/9gzqERB7xTynrZT7MJvRpPP8z9CaHS64i8jFu5o4qBRi) | aggressive, conservative, aggressive, bluffing | 0.4583 | 0.0137 | Host (deployment wallet) | yes | +0.3125, -0.1458, -0.1458, -0.0208 |
| 3 | [`HUvP…CQ5b`](https://explorer.solana.com/address/HUvPLCknSQwWDjVuE4v1EzT1ETk9oESjX7qJ2PXNCQ5b) | bluffing, conservative, aggressive, aggressive | 0.9375 | 0.0281 | Leo | yes | -0.2427, -0.0417, -0.3125, +0.5969 |

The host's change includes the fee it receives as treasury. Game 1 was the table seated by the first run (which crashed on the RPC rate limit before the game started); it was resumed, so no deposit was wasted.

## 4. Checks (17/17 passed)

- ✅ config: mainnet USDC, 0.5 USDC entry, 3% house fee to the deployment wallet, TEE validator
- ✅ game 1: every seat paid exactly 0.5 USDC into escrow
- ✅ game 1: resumed seated table, escrow still holds 2 USDC
- ✅ acting out of turn is refused on mainnet
- ✅ game 1: fee = 3% of the pot; winners get pot − fee; everyone gets back what they didn't bet
- ✅ game 1: nobody put in more than 21 units; CHIP adds up to 96
- ✅ game 1: every wallet changed by exactly its payout − 0.5 USDC (+ the fee for the treasury); escrow empty
- ✅ game 2: every seat paid exactly 0.5 USDC into escrow
- ✅ game 2: fee = 3% of the pot; winners get pot − fee; everyone gets back what they didn't bet
- ✅ game 2: nobody put in more than 21 units; CHIP adds up to 96
- ✅ game 2: every wallet changed by exactly its payout − 0.5 USDC (+ the fee for the treasury); escrow empty
- ✅ game 3: every seat paid exactly 0.5 USDC into escrow
- ✅ game 3: fee = 3% of the pot; winners get pot − fee; everyone gets back what they didn't bet
- ✅ game 3: nobody put in more than 21 units; CHIP adds up to 96
- ✅ game 3: every wallet changed by exactly its payout − 0.5 USDC (+ the fee for the treasury); escrow empty
- ✅ a seated non-host can't cancel before the 10-minute timeout
- ✅ cancel: both depositors refunded to the base unit, escrow empty

## 5. Transactions

| Step | Count |
|---|---|
| create | 4 |
| join | 10 |
| start | 3 |
| deal | 3 |
| open_betting | 3 |
| settle | 3 |
| pay_chips | 3 |
| claim | 12 |
| cancel | 1 |

Every signature is in `scripts/mainnet-e2e-results.json`. Moves inside a hand run on the MagicBlock private rollup (TEE): 48 moves, 550 turn-timer crank ticks and 3 VRF shuffles, all free to the players.

## 6. Money

| Wallet | SOL now | USDC start | USDC now |
|---|---|---|---|
| Deployment (host + treasury) | 2.0553 | 4 | 3.797502 |
| Fee sponsor | 0.1859 | 0 | 0 |
| Marcus | 0.0203 | 2 | 2.14729 |
| Priya | 0.0211 | 2 | 1.520841 |
| Leo | 0.0211 | 2 | 2.534367 |
| **Total** | **2.3037** | **10** | **10.000000** |

- USDC: none created or lost. 10 USDC in, 10 USDC across the wallets. House revenue: 0.061247 USDC (0.019374 + 0.013749 + 0.028124), all collected to the treasury.
- SOL: 4.1972 before the deploy → 2.3037 in the wallets + 1.7277 in the program = 4.0314. **0.1659 SOL used**: about 0.004 deploy fees and program address, 0.0073 setup, about 0.155 for the 3 games plus the cancel test (mostly the dealer's automatic steps, ~0.038 per game). Some of that is rent held in game accounts; how much of it can be reclaimed is not yet verified.

## 7. Analytics

The Mainnet tab reads the program's accounts on mainnet with the same code as devnet: 3 games, $6.00 volume, $1.98 paid to winners, $0.0612 revenue (all collected), treasury balance $3.80, the per-table fee list, outcomes (3 paid out, 1 cancelled), tokens dealt, MagicBlock activity and the USDC leaderboard. Explorer links point to mainnet. Labels that only apply to devnet ("test USDC", "multisig") now say "real USDC" and "deployment wallet" on the Mainnet tab.

## 8. Not covered / known limits

- **SOAR leaderboard:** no scores were submitted. By design it only ranks SOL tables, which are off on mainnet; the analytics page's own USDC leaderboard covers the games.
- **Playing on mainnet from the website:** the site still plays on devnet. Opening mainnet play to visitors needs a mainnet fee-sponsor setup on Vercel and was not part of this trial.
- **Void after 1 hour** (a stuck game refunded): tested on devnet, not run on mainnet, because it needs a table left stuck for an hour.
- **Public RPCs:** the free mainnet RPCs rate-limit heavy use. A dedicated RPC would be needed for real traffic.
- **Shutdown:** closing the program returns its 1.7277 SOL. Remaining balances and token-account rent go to the address you give at shutdown.
