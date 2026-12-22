import type { Metadata } from "next";
import { Header } from "@/components/Header";
import { Lobby } from "@/components/Lobby";

export const metadata: Metadata = { alternates: { canonical: "/" } };

export default async function Home({ searchParams }: PageProps<"/">) {
  // the server renders the mode the address asks for, so the page never starts on the other network
  const m = (await searchParams).mode;
  return (
    <>
      <Header />
      <Lobby initialMode={m === "practice" ? "practice" : m === "usdc" ? "usdc" : null} />
    </>
  );
}
