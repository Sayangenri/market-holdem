import { Header } from "@/components/Header";
import type { Metadata } from "next";
import { TableScreen } from "@/components/TableScreen";

export async function generateMetadata({ params }: PageProps<"/table/[id]">): Promise<Metadata> {
  const { id } = await params;
  const tag = /^\d{1,20}$/.test(id) ? `#${id.slice(-6)}` : "";
  return { title: tag ? `Table ${tag} · Market Hold'em` : "Table · Market Hold'em", alternates: { canonical: `/table/${id}` } };
}

export default async function TablePage({ params }: PageProps<"/table/[id]">) {
  const { id } = await params;
  return (
    <>
      <Header />
      <TableScreen id={id} />
    </>
  );
}
