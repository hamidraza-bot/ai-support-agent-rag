import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "AI Customer Support Agent — Answers Only From Your Knowledge, With Citations",
  description:
    "Production-ready RAG customer support agent: cited answers from your docs, verified order lookup, groundedness-checked escalation, 104-case evaluation gate. Live demo inside.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
