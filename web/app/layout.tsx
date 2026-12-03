import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Analytics } from "@vercel/analytics/next";
import Script from "next/script";
import { CONNECT_CAPTURE_SCRIPT } from "@/lib/espnConnect";
import { PWA_BOOT_SCRIPT } from "@/lib/install";
import ErrorReporter from "@/components/ErrorReporter";
import { SITE_NAME, SITE_URL, TARGET } from "@/lib/season";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: SITE_NAME,
  description: `Next season's fantasy football board today: ${TARGET} projections tuned to your league, mock drafts against bots that draft like your leaguemates, and trade, waiver and luck tools for this season.`,
  applicationName: SITE_NAME,
  // Home-screen app on iPhone: full screen, short title under the icon
  appleWebApp: { capable: true, title: "Future FF", statusBarStyle: "black" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: "#020617",
  viewportFit: "cover", // without this iPhones report no safe-area space, and the bottom tabs sit under the home bar
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full">
        {/* One-tap ESPN connect: move "#espn-connect=..." out of the address before any other script runs */}
        <Script id="espn-connect" strategy="beforeInteractive" dangerouslySetInnerHTML={{ __html: CONNECT_CAPTURE_SCRIPT }} />
        {/* Home-screen app: keep Android's install prompt for our button, register the offline-page service worker */}
        <Script id="pwa-boot" strategy="beforeInteractive" dangerouslySetInnerHTML={{ __html: PWA_BOOT_SCRIPT }} />
        <ErrorReporter />
        {children}
        {/* Page-view analytics; collects nothing until Web Analytics is enabled in the Vercel dashboard */}
        <Analytics />
      </body>
    </html>
  );
}
