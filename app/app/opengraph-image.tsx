import { ImageResponse } from "next/og";
import { LOGO_DATA_URI } from "@/lib/logo-svg";

export const alt = "Market Hold'em — poker where the cards are tokens";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: "80px",
          background: "radial-gradient(circle at 75% 45%, rgba(63,207,142,0.32), rgba(7,9,8,0) 55%), #070908",
          color: "#edf2ec",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 22 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={LOGO_DATA_URI} width={88} height={88} alt="" />
          <div style={{ fontSize: 44, fontWeight: 600, letterSpacing: -1.5 }}>market hold&apos;em</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", marginTop: 56, fontSize: 84, fontWeight: 600, letterSpacing: -3, lineHeight: 1.02 }}>
          <span>poker where the</span>
          <span style={{ display: "flex" }}>
            cards are&nbsp;<span style={{ color: "#a6f08c" }}>tokens.</span>
          </span>
        </div>
        <div style={{ marginTop: 34, fontSize: 28, color: "#a8b4ab" }}>Three tokens each. Bet on your hand. The market decides who wins.</div>
      </div>
    ),
    size,
  );
}
