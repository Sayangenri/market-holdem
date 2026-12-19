# Market Hold'em — 2-minute demo script

Setup before recording: open https://market-holdem.vercel.app, connect a devnet wallet (or "burner wallet" +
"+1 SOL"), pick **0.024 SOL** and **1 min** hand length. Keep a block explorer tab ready.

| Time | Beat | On screen | Voice-over |
|---|---|---|---|
| 0:00–0:12 | **1. Hook** | Lobby: live price ticker, headline | "This is poker where the cards are tokens and the market is the dealer. Without privacy there's no bluff, so your hand lives in a MagicBlock private rollup." |
| 0:12–0:30 | **2. One click, no popups** | Click **Play vs bots**, approve the single wallet transaction. Seats fill: Vega, Orion, Lyra. Activity: "delegated to the private rollup", "VRF dealt 12 tokens" | "One transaction creates the table, buys me in, opens a session key and funds three bots. That's the last wallet popup of the game. The table and every hand just moved into MagicBlock's TEE rollup, and VRF dealt the cards." |
| 0:30–0:48 | **3. Private hand vs locked cards** | Zoom on **Your hand** (3 tokens, start price, live %), then the opponents' 🔒 cards. Point at the panel row "Checked: reading …'s hand with your TEE token returns nothing" | "I can see my three tokens and how they're moving. My opponents' hands are locked: each one has a permission with only its owner as member. The app even tries to read an opponent's hand with my credentials, and the TEE refuses." |
| 0:48–1:15 | **4. Bet through 3 rounds** | Call / raise; watch the market board ticks, sparklines, "someone holds this" tags, turn ring counting down. Round 2/3 badges switch to 2-unit bets | "Fixed-limit betting, three rounds. Every bet is signed by the session key: instant, free, no popups. The board shows every token's live oracle price, and which ones someone else is holding, so you bet on what the market is doing to hands you can't see. The Hydra crank is the game clock: miss your turn and it checks or folds you." |
| 1:15–1:38 | **5. Showdown + payout** | (If the hand is short, the market-run countdown first.) Cards flip one by one, scores count up, winner glows, score replay chart. Click **Payout on Solana devnet ↗** → explorer shows `Payout` + `ProcessUndelegation` | "Showdown. Each hand scores the average move of its three tokens since the deal. Settle reveals the hands, commits everything back to Solana, and a Magic Action pays the pot out of the escrow vault, right here on the base layer." |
| 1:38–2:00 | **6. Powered by MagicBlock + architecture** | Scroll to the **Powered by MagicBlock** panel (all ✓), then the README Mermaid diagram | "Every step ran on MagicBlock: delegation into the private ER, permissions for hidden hands, VRF for the deal, the real-time oracle for prices, a Hydra crank for timeouts, session keys for betting, the Magic Router for base transactions and a Magic Action for the payout. Base layer holds the money, the TEE holds the secrets, and the market decides the river." |

Tips
- A 1-minute hand usually goes straight to showdown after betting; use 3 minutes to show the market-run countdown.
- If the payout link says "waiting for the payout action…", it appears within a few seconds of the table
  returning to Solana.
