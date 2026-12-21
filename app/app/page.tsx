import type { Metadata } from "next";
import { Header } from "@/components/Header";

export const metadata: Metadata = { alternates: { canonical: "/" } };
import { Lobby } from "@/components/Lobby";

export default function Home() {
  return (
    <>
      <Header />
      <Lobby />
    </>
  );
}
