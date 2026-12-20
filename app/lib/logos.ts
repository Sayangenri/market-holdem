// Token logos, keyed by the deck's symbols. URLs are CoinGecko's own image CDN, as returned by
// api.coingecko.com/api/v3/coins/markets for these coin ids (checked 2026-12-20):
// solana, bitcoin, ethereum, bonk, dogwifcoin, jupiter-exchange-solana, jito-governance-token,
// pyth-network, raydium, popcat, official-trump, hyperliquid, sui, dogecoin, pudgy-penguins,
// render-token. Loaded by the browser at runtime; TokenGlyph falls back to a coloured badge.
const cg = (path: string) => `https://coin-images.coingecko.com/coins/images/${path}`;

export const TOKEN_LOGOS: Record<string, string> = {
  SOL: cg("4128/small/solana.png?1718769756"),
  BTC: cg("1/small/bitcoin.png?1696501400"),
  ETH: cg("279/small/ethereum.png?1696501628"),
  BONK: cg("28600/small/bonk.jpg?1696527587"),
  WIF: cg("33566/small/dogwifhat.jpg?1702499428"),
  JUP: cg("34188/small/jup.png?1704266489"),
  JTO: cg("33228/small/jto.png?1701137022"),
  PYTH: cg("31924/small/pyth.png?1701245725"),
  RAY: cg("13928/small/PSigc4ie_400x400.jpg?1696513668"),
  POPCAT: cg("33760/small/image.jpg?1702964227"),
  TRUMP: cg("53746/small/trump.png?1737171561"),
  HYPE: cg("50882/small/hyperliquid.jpg?1729431300"),
  SUI: cg("26375/small/sui-ocean-square.png?1727791290"),
  DOGE: cg("5/small/dogecoin.png?1696501409"),
  PENGU: cg("52622/small/PUDGY_PENGUINS_PENGU_PFP.png?1733809110"),
  RENDER: cg("11636/small/rndr.png?1696511529"),
};

/** Full names for the deck's tokens (display only). */
export const TOKEN_NAMES: Record<string, string> = {
  SOL: "Solana",
  BTC: "Bitcoin",
  ETH: "Ethereum",
  BONK: "Bonk",
  WIF: "dogwifhat",
  JUP: "Jupiter",
  JTO: "Jito",
  PYTH: "Pyth Network",
  RAY: "Raydium",
  POPCAT: "Popcat",
  TRUMP: "Official Trump",
  HYPE: "Hyperliquid",
  SUI: "Sui",
  DOGE: "Dogecoin",
  PENGU: "Pudgy Penguins",
  RENDER: "Render",
};

/** Each token card's gradient (start → end), loosely after the token's own brand colours. */
export const TOKEN_THEME: Record<string, [string, string]> = {
  SOL: ["#8b3ffc", "#14c79a"],
  BTC: ["#ff9f1c", "#e8461e"],
  ETH: ["#5c7cfa", "#9b5cff"],
  BONK: ["#ffb11b", "#f2621f"],
  WIF: ["#d08a5c", "#c2417a"],
  JUP: ["#19b9a0", "#7fcf43"],
  JTO: ["#1fca86", "#0b6f63"],
  PYTH: ["#7442d8", "#d255f0"],
  RAY: ["#3653ff", "#36c2f0"],
  POPCAT: ["#ff6b6b", "#ff9e42"],
  TRUMP: ["#e0a81b", "#b3501c"],
  HYPE: ["#3ee6b8", "#11807a"],
  SUI: ["#4aa3ff", "#2448e0"],
  DOGE: ["#d6b13a", "#a0761d"],
  PENGU: ["#58b9ff", "#5a6cf0"],
  RENDER: ["#ff3d61", "#8b2cf0"],
};
