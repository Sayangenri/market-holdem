import type { Metadata } from "next";
import { Suspense } from "react";
import { Header } from "@/components/Header";
import { AnalyticsPage } from "@/components/AnalyticsPage";

export const metadata: Metadata = {
  title: "Analytics · Market Hold'em",
  description: "Live game analytics read from Solana: volume, payouts, players, tables and the leaderboard, for mainnet and devnet.",
  alternates: { canonical: "/analytics" },
};

export default function Page() {
  return (
    <>
      <Header />
      <Suspense>
        <AnalyticsPage />
      </Suspense>
    </>
  );
}
