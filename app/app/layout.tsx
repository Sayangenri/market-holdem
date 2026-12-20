import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Space_Grotesk } from "next/font/google";
import "./globals.css";
import { Providers } from "@/lib/providers";
import { Footer } from "@/components/Footer";

const grotesk = Space_Grotesk({ variable: "--font-grotesk", subsets: ["latin"], weight: ["400", "500", "600", "700"] });
const geist = Geist({ variable: "--font-geist", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  metadataBase: new URL("https://market-holdem.vercel.app"),
  title: "Market Hold'em — poker where the cards are tokens",
  description:
    "Fixed-limit poker on MagicBlock: hands dealt by VRF, hidden in a private rollup, scored by the live market. Devnet only.",
  applicationName: "Market Hold'em",
};

export const viewport: Viewport = { themeColor: "#070908", colorScheme: "dark" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${grotesk.variable} ${geist.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        <Providers>
          {children}
          <Footer />
        </Providers>
      </body>
    </html>
  );
}
