import Link from "next/link";
import { Header } from "@/components/Header";
import { LogoMark } from "@/components/Logo";

export default function NotFound() {
  return (
    <>
      <Header />
      <main className="grid-bg flex-1 grid place-items-center px-4 py-24">
        <div className="text-center">
          <LogoMark size={64} className="mx-auto drop-shadow-[0_14px_40px_rgba(166,240,140,0.35)]" />
          <h1 className="mt-6 text-4xl font-semibold text-ink-50">
            this card isn&apos;t in the <span className="text-grad">deck.</span>
          </h1>
          <p className="mt-3 text-sm text-ink-300">The page you asked for doesn&apos;t exist.</p>
          <Link href="/" className="btn-primary inline-block mt-7 rounded-full px-7 py-3 text-sm">
            back to the lobby
          </Link>
        </div>
      </main>
    </>
  );
}
