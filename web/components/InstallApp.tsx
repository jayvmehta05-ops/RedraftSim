"use client";

import { useEffect, useState } from "react";
import { INSTALL_EVENT, iosNotSafari, isStandalone, platform, type Platform } from "@/lib/install";
import { IconClose } from "./icons";

/** What install path this device has: a real prompt (Android/Chrome), Share-menu steps (iPhone), or nothing. */
export function useInstall() {
  const [state, setState] = useState<{ ready: boolean; canPrompt: boolean; standalone: boolean; platform: Platform }>(
    { ready: false, canPrompt: false, standalone: false, platform: "desktop" });
  useEffect(() => {
    const sync = () => setState({ ready: true, canPrompt: !!window.__ffInstall, standalone: isStandalone(), platform: platform() });
    sync();
    window.addEventListener(INSTALL_EVENT, sync);
    return () => window.removeEventListener(INSTALL_EVENT, sync);
  }, []);
  const prompt = async (): Promise<boolean> => {
    const e = window.__ffInstall;
    if (!e) return false;
    await e.prompt();
    const { outcome } = await e.userChoice;
    window.__ffInstall = null;
    window.dispatchEvent(new Event(INSTALL_EVENT));
    return outcome === "accepted";
  };
  /** Worth offering: not already installed, and either a prompt is waiting or it's an iPhone/Android phone */
  const offer = state.ready && !state.standalone && (state.canPrompt || state.platform !== "desktop");
  return { ...state, offer, prompt };
}

const ShareIcon = () => (
  <svg viewBox="0 0 24 24" className="inline h-4 w-4 align-[-3px] text-sky-400" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-label="Share">
    <path d="M12 3v12M8 7l4-4 4 4" /><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />
  </svg>
);

/** Steps to put the app on the home screen; tries the one-tap prompt first where the browser has one. */
export function InstallSheet({ onClose }: { onClose: () => void }) {
  const inst = useInstall();
  const [done, setDone] = useState(false);
  const notSafari = iosNotSafari();
  return (
    <div className="ff-fade fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Install the app" onClick={(e) => e.stopPropagation()}
        className="ff-pop w-full max-w-sm rounded-t-2xl bg-slate-900 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] ring-1 ring-slate-700 sm:rounded-2xl">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/icon-192.png" alt="" className="h-11 w-11 rounded-xl" />
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold text-white">Get the app</h2>
            <p className="text-xs text-slate-400">Opens full screen from your home screen. Free, no app store.</p>
          </div>
          <button onClick={onClose} className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white" aria-label="Close"><IconClose className="h-4 w-4" /></button>
        </div>

        {inst.standalone || done ? (
          <p className="mt-4 rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-300 ring-1 ring-emerald-500/30">✓ Installed. Open Future FF from your home screen.</p>
        ) : inst.canPrompt ? (
          <button onClick={() => { void inst.prompt().then((ok) => { if (ok) setDone(true); }); }}
            className="mt-4 w-full rounded-xl bg-emerald-500 py-3 text-sm font-bold text-slate-950 hover:bg-emerald-400">Install Future FF</button>
        ) : inst.platform === "ios" ? (
          notSafari ? (
            <ol className="mt-4 space-y-2 text-sm text-slate-200">
              <li>1. Tap <b>⋯</b> (or the compass) and choose <b>Open in Safari</b>.</li>
              <li>2. In Safari, tap <ShareIcon /> <b>Share</b>.</li>
              <li>3. Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li>
            </ol>
          ) : (
            <ol className="mt-4 space-y-2 text-sm text-slate-200">
              <li>1. Tap <ShareIcon /> <b>Share</b> at the bottom of Safari (top right on iPad).</li>
              <li>2. Scroll down and tap <b>Add to Home Screen</b>.</li>
              <li>3. Tap <b>Add</b>. Future FF shows up next to your other apps.</li>
            </ol>
          )
        ) : inst.platform === "android" ? (
          <ol className="mt-4 space-y-2 text-sm text-slate-200">
            <li>1. Tap <b>⋮</b> at the top right of Chrome.</li>
            <li>2. Tap <b>Add to Home screen</b> (or <b>Install app</b>).</li>
            <li>3. Tap <b>Install</b>.</li>
          </ol>
        ) : (
          <p className="mt-4 text-sm text-slate-300">In Chrome or Edge, click the install icon at the right end of the address bar. On your phone, open this site and use <b>Add to Home Screen</b>.</p>
        )}
        <p className="mt-3 text-[11px] text-slate-500">Your league, settings and sign-in carry over. It updates itself, nothing to download again.</p>
      </div>
    </div>
  );
}

const BANNER_KEY = "redraft27.installBanner";
const FIRST_KEY = "redraft27.firstVisit";

/** One-time, dismissible nudge on phones (never when already installed). */
export function InstallBanner({ onOpen }: { onOpen: () => void }) {
  const inst = useInstall();
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    let seen = true;
    // Only from a later day's visit: someone who came back wants it, a first-time visitor just loses screen space
    try {
      const first = Number(localStorage.getItem(FIRST_KEY));
      if (!first) localStorage.setItem(FIRST_KEY, String(Date.now()));
      seen = !first || Date.now() - first < 12 * 3600_000 || localStorage.getItem(BANNER_KEY) === "1";
    } catch { /* private mode */ }
    const t = setTimeout(() => setHidden(seen), 4000);
    return () => clearTimeout(t);
  }, []);
  if (hidden || !inst.offer || inst.platform === "desktop") return null;
  const dismiss = () => { setHidden(true); try { localStorage.setItem(BANNER_KEY, "1"); } catch { /* ignore */ } };
  return (
    <div className="ff-pop fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30 flex items-center gap-3 rounded-2xl bg-slate-900/95 p-3 shadow-xl ring-1 ring-slate-700 backdrop-blur-md lg:hidden">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icons/icon-192.png" alt="" className="h-9 w-9 shrink-0 rounded-lg" />
      <div className="min-w-0 flex-1 text-xs">
        <div className="font-semibold text-white">Add Future FF to your home screen</div>
        <div className="text-slate-400">Opens like an app, full screen.</div>
      </div>
      <button onClick={() => { dismiss(); onOpen(); }} className="shrink-0 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950">Add</button>
      <button onClick={dismiss} className="shrink-0 rounded-md p-1 text-slate-500 hover:text-white" aria-label="Not now"><IconClose className="h-4 w-4" /></button>
    </div>
  );
}

/** Small "Get the app" link for pages outside the app shell (landing page). Hidden when installed or on desktop without a prompt. */
export function GetAppLink({ className = "" }: { className?: string }) {
  const inst = useInstall();
  const [open, setOpen] = useState(false);
  if (!inst.offer) return null;
  return (
    <>
      <button onClick={() => setOpen(true)} className={className}>📱 Get the app</button>
      {open && <InstallSheet onClose={() => setOpen(false)} />}
    </>
  );
}
