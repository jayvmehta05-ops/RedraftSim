import type { MetadataRoute } from "next";
import { SITE_NAME } from "@/lib/season";

/** Makes the site installable ("Add to Home Screen" / "Install app"): opens full-screen on My League's app shell. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/app",
    name: SITE_NAME,
    short_name: "Future FF",
    description: "Your league's start/sit, live points, trade ideas and playoff odds, built from your real Sleeper or ESPN league.",
    start_url: "/app",
    scope: "/",
    display: "standalone",
    background_color: "#020617",
    theme_color: "#020617",
    categories: ["sports", "games"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // Long-press the app icon for these
    shortcuts: [
      { name: "Start/Sit", url: "/app#league/startsit", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Trades", url: "/app#league/trades", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Big Board", url: "/app#board", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
