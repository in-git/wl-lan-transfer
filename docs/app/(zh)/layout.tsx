import type { Viewport } from "next";
import { homeMetadata } from "@/lib/seo";
import "../globals.css";

export const metadata = homeMetadata.zh;

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#05080a",
};

export default function ZhLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
