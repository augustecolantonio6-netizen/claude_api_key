import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "claude-chat",
  description: "Application de chat en français avec conversations conservées localement"
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="fr" className="dark"><body className="min-h-dvh bg-[#111113] text-[#f4f4f6] antialiased selection:bg-[#c2643f]/30 selection:text-[#f4f4f6]">{children}</body></html>;
}