import { ImageResponse } from "next/og";
import { LOGO_DATA_URI } from "@/lib/logo-svg";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      // iOS rounds the corners itself, so fill the square with the tile's gradient behind the mark
      <div style={{ width: "100%", height: "100%", display: "flex", background: "linear-gradient(135deg, #d4f9bd, #a6f08c 45%, #3fcf8e)" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={LOGO_DATA_URI} width={180} height={180} alt="" />
      </div>
    ),
    size,
  );
}
