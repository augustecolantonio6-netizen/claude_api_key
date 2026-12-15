import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "claude-chat",
  description: "Chat web personnel avec gestion locale des paramètres"
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="fr" className="dark"><body className="min-h-dvh bg-[#111113] text-[#f4f4f6] antialiased">{children}</body></html>;
}