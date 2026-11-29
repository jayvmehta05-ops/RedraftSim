/**
 * Installing the site as a home-screen app.
 * Chrome/Android fires "beforeinstallprompt" once, early, so a tiny inline script (PWA_BOOT_SCRIPT, run before
 * React) keeps it on window and registers the service worker. iPhones have no prompt: the user adds it from
 * Safari's Share menu, so we show those steps instead.
 */

export interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

declare global {
  interface Window { __ffInstall?: InstallPromptEvent | null }
}

export const INSTALL_EVENT = "ff-install-ready";

/** Inline, runs before hydration. Registers /sw.js only on the real site (not localhost dev). */
export const PWA_BOOT_SCRIPT = `(function(){try{
window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__ffInstall=e;window.dispatchEvent(new Event('${INSTALL_EVENT}'));});
window.addEventListener('appinstalled',function(){window.__ffInstall=null;window.dispatchEvent(new Event('${INSTALL_EVENT}'));});
var h=location.hostname;if('serviceWorker' in navigator&&h!=='localhost'&&h!=='127.0.0.1'){window.addEventListener('load',function(){navigator.serviceWorker.register('/sw.js').catch(function(){});});}
}catch(e){}})();`;

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export type Platform = "ios" | "android" | "desktop";
export function platform(): Platform {
  if (typeof navigator === "undefined") return "desktop";
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac; touch points give it away
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
  if (/Android/.test(ua)) return "android";
  return "desktop";
}

/** True on iPhone in a browser other than Safari (Add to Home Screen needs Safari's Share menu on older iOS). */
export function iosNotSafari(): boolean {
  if (typeof navigator === "undefined") return false;
  return platform() === "ios" && /CriOS|FxiOS|EdgiOS|Instagram|FBAN|FBAV/.test(navigator.userAgent);
}
