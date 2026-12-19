import type { NextConfig } from "next";

// The game runs client-side (wallets, TEE auth, websockets), so Cache Components/PPR are off.
const nextConfig: NextConfig = {
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
