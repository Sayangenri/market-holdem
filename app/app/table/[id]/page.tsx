import { Header } from "@/components/Header";
import { TableScreen } from "@/components/TableScreen";

export default async function TablePage({ params }: PageProps<"/table/[id]">) {
  const { id } = await params;
  return (
    <>
      <Header />
      <TableScreen id={id} />
    </>
  );
}
