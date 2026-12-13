import type { Viewport } from "next";
import { homeMetadata } from "@/lib/seo";
import "../globals.css";

export const metadata = homeMetadata.en;

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#05080a",
};

export default function EnLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
