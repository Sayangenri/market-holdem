# Market Hold'em: hackathon submission

**Live (Solana mainnet, real USDC):** https://www.marketholdem.xyz
**Source:** https://github.com/Sayangenri/market-holdem
**X:** https://x.com/marketholdem
**Program:** [`HHWJR3BN8EHdDfPtbGg3SQjxtrWHnqBAfBArMegkiRCQ`](https://explorer.solana.com/address/HHWJR3BN8EHdDfPtbGg3SQjxtrWHnqBAfBArMegkiRCQ)
**Private rollup:** MagicBlock TEE validator `MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo` (`mainnet-tee.magicblock.app`)

## One-liner

Poker where the cards are tokens and the market decides who wins.

## Description

Market Hold'em is a four-player poker game on Solana where every card is a crypto token.

1. **Deal.** Each player is dealt three hidden tokens from a 16-token deck (SOL, BTC, ETH, BONK, WIF, JUP, and more). The shuffle uses MagicBlock VRF, so neither the host nor we can choose the cards.
2. **Bet.** Players check, call, raise or fold across three betting rounds, with a 30-second turn timer enforced on chain.
3. **Watch the market.** At the start of betting, the game snapshots every token's price from the MagicBlock Pricing Oracle. Your score is the average % change of your three tokens from that snapshot.
4. **Showdown.** When the hand timer ends, the best score wins the pot, even in a falling market. The result is committed back to Solana, and each player claims their USDC from escrow.

**How it plays:**
- **Real stakes:** a 0.5 USDC entry on mainnet, held in an on-chain escrow.
- **No setup cost:** network fees are sponsored, and moves are signed by a session key, so there are no wallet popups mid-hand.
- **Private hands:** only you can read your cards until the showdown, enforced by a TEE permission, not just hidden in the UI.
- **Always a game:** AI players (clearly labelled) fill empty seats, and free Practice tables on devnet let anyone try it with no wallet funds.
- **Analytics:** a public page with volume, payouts, a leaderboard and live MagicBlock usage counters.

## MagicBlock features used (8)

| Feature | What it does in Market Hold'em |
|---|---|
| Ephemeral Rollups | The table and all four hands are delegated to MagicBlock's rollup, so every bet runs with no fee and no waiting for blocks. |
| Private ER + Permissions (TEE) | Each hand has a permission whose only member is its owner, so other players can't read your cards before the showdown. |
| VRF | The 16-token deck is shuffled from on-chain verifiable randomness. |
| Pricing Oracle | Start prices for 12 dealt tokens are snapshotted from MagicBlock oracle feeds, and scores use live feeds. |
| Hydra Crank | An on-chain crank ticks about every second to enforce turn timeouts and end the market run. |
| Session Keys | Created with the join transaction, so moves are signed without popups. |
| Magic Router | Base-layer transactions (create, join, delegate, claim) are routed through the Magic Router; game transactions go to the TEE. |
| Ephemeral SPL Tokens | Each seat's CHIP balance and the pot are delegated as eSPL token accounts, settled on the rollup and committed back to Solana. |

## Proof of integration: transaction hashes

Every transaction below is real and confirmed with no error on Solana mainnet. They all come from one full USDC game: table #583919 (`8093843226623583919`), table PDA [`Ep2b1PtrW9wfiMEEr2Li7h16uEKJKpw1jUPcytfGbzxB`](https://explorer.solana.com/address/Ep2b1PtrW9wfiMEEr2Li7h16uEKJKpw1jUPcytfGbzxB), played on 2026-12-22.

### Base layer (Solana mainnet)

| Step | MagicBlock feature | Tx |
|---|---|---|
| Create USDC table + escrow | — | [`VWgRAidW…f8Aw22m3`](https://explorer.solana.com/tx/VWgRAidWv36tz2AVyVHkAnpvX4fKZrEhr9sfeqt7HL9x94HPyCaNaNz86mtPmkAQhohyXEPT6mdSK7qf8Aw22m3) |
| Player joins + session key (`CreateSessionV2`, Session Keys program `KeyspM2s…`) | Session Keys | [`4ij8ewat…dJvQ4sCu`](https://explorer.solana.com/tx/4ij8ewatj3hQWZLRU2j8YFEDmKAfkTxZtKwerf8DPvk2vPWVcHUbv6v467qX7YbqicpRYV1Nfc5oAcxidJvQ4sCu), [`2XeZ5hY7…KeR65rqQ`](https://explorer.solana.com/tx/2XeZ5hY7Br41R7PKmK9vkEC5c69wVhXtmjKGQRZZx3pwUnB29Pj6Zns8ZuzjGPgt8qUTKX3cVpKPGW6gKeR65rqQ) |
| Hand delegated to the rollup (`DelegateHand`, Delegation program `DELeGG…`) | Ephemeral Rollups, Private ER | [`5BiTyyv2…Y8SjCzyT`](https://explorer.solana.com/tx/5BiTyyv2TwdMuLAk8yzZYuAvmQCWKYJJD5cGYQUo3L1iEPfMYZ36JuH8v2iAuBZZ7tjjCyhexMzKaGfBY8SjCzyT) |
| Seat chips + pot delegated as eSPL (`DelegateChips`, eSPL program `SPLxh1LV…`), ×5 | Ephemeral SPL Tokens | [`2FmpRyuN…31gVuTco`](https://explorer.solana.com/tx/2FmpRyuNNhgUM5SSEsUnecP8MEEW8thfbVwcjQodfBoQfTswwonavtMdRYistYmn7kYCYe2VP5pDGTxS31gVuTco), [`2vA9s1kw…vtD3Pfnf`](https://explorer.solana.com/tx/2vA9s1kw2jXPZsHdmuhu2T9vmivhF9x8hXLA73yGFV6JxnTAaoS7r9P8AvjVj1ZDDKckhgoP3mNJ6oYGvtD3Pfnf), [`4YyjmtPP…QFXTZXsN`](https://explorer.solana.com/tx/4YyjmtPPTmLSjRkbVmVgbcEu2mRn5nJxJG7pP5s5yJ12CrG7VyNL5rf67FUnvWD7pVq2mMuRxadfuf91QFXTZXsN), [`gYQCvvkY…xkLvqTZs`](https://explorer.solana.com/tx/gYQCvvkYQDWQLYv2wuYLccCBzAA696QLpSjKCuYVtstCnr7S3LFmbTSC9rbNtNSiaxJALhp1B8K7MpJxkLvqTZs), [`2G7At1wo…RyjBjSce`](https://explorer.solana.com/tx/2G7At1woJ5J4Xyepw6YUcWPM3kh1fDQCJTseJKXxgvWAwUtkHppB8ZXMWVW9DKVCQ7DvhqiX6uZiVX1vRyjBjSce) |
| Table delegated to the TEE validator `MTEW…3xzo` (`StartGame`) | Ephemeral Rollups (private TEE) | [`3jjhwZis…TZJ1jTrK`](https://explorer.solana.com/tx/3jjhwZisFyJszBWph6KmtcE9zuX1TQExoKvDsVinCDkdHgJoxJA4B6gvqxMddio27ZC9XL6LgMCxyD25TZJ1jTrK) |
| Result committed back from the rollup, signed by the TEE validator (`ProcessUndelegation`): table, then hand | Ephemeral Rollups (commit + undelegate) | [`5uaSwhBk…8x4vDAsg`](https://explorer.solana.com/tx/5uaSwhBkjKkvGMcWRENMn4QEdj91TJnPTYVhJ6ggDpFUy936TZpFrcGaisPwSK29RrWqD1QJdd7ZxdfW8x4vDAsg), [`4WNyUbfp…8jWQC9tP`](https://explorer.solana.com/tx/4WNyUbfpiY8mFBnGHBLRGtXjYJAUCCFyCkack1FsEPnQXWS3yxqQSPHJ7xvahpkRgAJrEmU1DffFJxwC8jWQC9tP) |
| Every seat claims USDC from escrow (`ClaimUsdc`), ×4 | settlement | [`2V4LYkcz…f4h2ee22`](https://explorer.solana.com/tx/2V4LYkcz82rs4xDkrEtLomuRx7uxsGSWMVMSFiXLFLYdCohNPd919dbvSTJERUnz5bYwnAg4x9EVTbCQf4h2ee22), [`2aqDz33o…Gb5MePnq`](https://explorer.solana.com/tx/2aqDz33oJV7q7PE6DSeNQq9YStxjQU4PEdsHwGTMnQG6K8kVwmq4oWzmpjxaV7g1WXchPu2ZkLWX3JBtGb5MePnq), [`3GF1HQYH…JM6JgdAk`](https://explorer.solana.com/tx/3GF1HQYHoagCkLp33K9rbfFKSwfiu51az9vDzJ3soqvA9hbnwjDCNwYtYX4pweJX41p4e4HV2CvSTAL1JM6JgdAk), [`LYcpUwtD…stqLbqEW`](https://explorer.solana.com/tx/LYcpUwtDX66gr5tjHeLsEwJHf878KCGGER5b4znKhY2eQy8MddB4RvifMjYWtYinrjX3hX5rqapFUqSstqLbqEW) |

### Inside the MagicBlock rollup (`mainnet-tee.magicblock.app`)

To open one of these in the explorer, add `?cluster=custom&customUrl=https%3A%2F%2Fmainnet-tee.magicblock.app` to the URL.

| Step | MagicBlock feature | Tx |
|---|---|---|
| `OpenBetting`: snapshots 12 start prices from MagicBlock Pricing Oracle feeds (owner `PriCems5…`) and schedules the Hydra crank through the Magic program | Pricing Oracle, Hydra Crank | [`2bM2aG1r…sWGcwJ2n`](https://explorer.solana.com/tx/2bM2aG1rCsdXTcS3CY9fa4yNnifhMpTmqRrPzKMShCBtxkKWHeqV6ZD3WnMLhHidrFPZEjUT2dFa4dbisWGcwJ2n?cluster=custom&customUrl=https%3A%2F%2Fmainnet-tee.magicblock.app) |
| `Tick`: Hydra crank (`eHyd5BU8…`) enforcing turn timers. This table got 181 ticks. | Hydra Crank | [`21JCLAcW…aXzkic72`](https://explorer.solana.com/tx/21JCLAcWUBC1YpDGS1TRGNCbV7kqi5Vs5MV6qmf3zw7R7LyDzPuHfKQ2w5JbC1FenyUCyRRUzs6RwWzGaXzkic72?cluster=custom&customUrl=https%3A%2F%2Fmainnet-tee.magicblock.app), [`5dHwXyBL…AA1ZAaUZ`](https://explorer.solana.com/tx/5dHwXyBLtG9yYX17CY2qY7SLm9VYXT46oS6yLNkZgXu9ZmFd9BxfRW4cikwzWR9GWLEvavt4vg8w8AFoAA1ZAaUZ?cluster=custom&customUrl=https%3A%2F%2Fmainnet-tee.magicblock.app), [`252BXab8…ZygzSmY2`](https://explorer.solana.com/tx/252BXab8UntFZ3N2vfyrtq7ucN3q2ZroKtnugAvJoQKUYA9EkYuzsTagKh92ihq17MBm3xnUszCRTfDLZygzSmY2?cluster=custom&customUrl=https%3A%2F%2Fmainnet-tee.magicblock.app) |

**A note on the VRF deal and the bets.** These run inside the private TEE and touch the permissioned hand accounts. By design, the TEE does not list them publicly: the player's hand account returns 0 signatures on the rollup. So the VRF deal and the bets have no public explorer hash. That privacy is the point of Private Ephemeral Rollups. Their results are public, though:
- the Ephemeral SPL chip balances and the commit/undelegate transactions above;
- the table's "Powered by MagicBlock" panel ("Deck shuffled from on-chain VRF randomness (request #1)");
- the [analytics page](https://www.marketholdem.xyz/analytics).

### Mainnet totals (from the analytics page)

- 6 USDC games played; $12 volume; $3.21 paid to winners.
- 84 moves played on the private rollup; 1,093 Hydra crank ticks; 6 decks shuffled by VRF; 6 games settled back to Solana.

## Links

- Game rules: https://www.marketholdem.xyz/rules
- Analytics: https://www.marketholdem.xyz/analytics
- Free practice (devnet): https://www.marketholdem.xyz/?mode=practice#play
