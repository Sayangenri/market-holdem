import type { Metadata } from "next";
import { Header } from "@/components/Header";
import { Rules } from "@/components/Rules";

export const metadata: Metadata = {
  title: "Game rules · Market Hold'em",
  description: "Every action, when you can use it, how the pot works, who wins and how prize money is paid out.",
  alternates: { canonical: "/rules" },
};

export default function RulesPage() {
  return (
    <>
      <Header />
      <Rules />
    </>
  );
}
