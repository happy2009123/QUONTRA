import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { CookieBanner } from "@/components/CookieBanner";
import { ToastProvider } from "@/components/Toast";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://web-jfco.vercel.app";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "QUONTRA — AI Trading Intelligence",
    template: "%s · QUONTRA",
  },
  description:
    "AI-powered multi-market trading intelligence platform. Live market data, deterministic strategy engine, backtesting and paper trading.",
  applicationName: "QUONTRA",
  keywords: [
    "trading signals",
    "backtesting",
    "paper trading",
    "crypto",
    "forex",
    "NSE",
    "technical analysis",
    "AI trading",
  ],
  authors: [{ name: "Happy Kirtania" }],
  creator: "Happy Kirtania",
  openGraph: {
    type: "website",
    siteName: "QUONTRA",
    title: "QUONTRA — AI Trading Intelligence",
    description:
      "Live multi-market data, 31 deterministic strategies, cost-aware backtests and paper trading in one terminal.",
    url: SITE_URL,
  },
  twitter: {
    card: "summary",
    title: "QUONTRA — AI Trading Intelligence",
    description:
      "Live multi-market data, 31 deterministic strategies, cost-aware backtests and paper trading in one terminal.",
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: "#050505",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full bg-background text-text">
        <ToastProvider>
          {children}
          <CookieBanner />
        </ToastProvider>
      </body>
    </html>
  );
}
