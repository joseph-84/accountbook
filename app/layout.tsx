import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "공동 가계부", robots: { index: false, follow: false },
  manifest: "/manifest.webmanifest", icons: { icon: "/icon.svg" },
};
export const viewport: Viewport = {
  width: "device-width", initialScale: 1, viewportFit: "cover",
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f4f6f3" }, { media: "(prefers-color-scheme: dark)", color: "#141a17" }],
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="ko"><body>{children}</body></html>;
}
