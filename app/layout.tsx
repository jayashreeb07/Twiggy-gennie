import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Twiggy Genie",
  description:
    "Order food from any AI assistant, over MCP — with diet, allergen and budget guardrails enforced in code.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-orange-50 text-neutral-900 antialiased">
        {children}
      </body>
    </html>
  );
}
