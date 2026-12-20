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
