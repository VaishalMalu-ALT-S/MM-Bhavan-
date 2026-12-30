import type { Metadata } from "next";
import { Inter, Fraunces, Noto_Sans_Tamil } from "next/font/google";
import "./globals.css";

const tamil = Noto_Sans_Tamil({ subsets: ["tamil"], variable: "--font-tamil", weight: ["400", "600", "700"] });
const jakarta = Inter({ subsets: ["latin"], variable: "--font-jakarta", weight: ["400", "500", "600", "700"] });
const display = Fraunces({ subsets: ["latin"], variable: "--font-display", weight: ["500", "600", "700"] });

export const metadata: Metadata = { title: "MM Bhavan Restaurant ERP", description: "Billing, kitchen, stock and reports for MM Bhavan" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${jakarta.variable} ${display.variable} ${tamil.variable}`}>
      <body>{children}</body>
    </html>
  );
}
