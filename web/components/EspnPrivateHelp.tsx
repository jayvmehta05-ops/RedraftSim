"use client";

import { useEffect, useState } from "react";
import { bookmarkletCode } from "@/lib/espnConnect";
import type { EspnAuth } from "@/lib/refresh";

// ESPN's steps (support.espn.com article 360000064451). The setting only exists on the website, and tapping an ESPN
// link on a phone opens the ESPN app instead, so people copy the address and paste it into their browser.
const settingsUrl = (id: string) => `https://fantasy.espn.com/football/league/settings?leagueId=${id}`;
const askCommish = (id: string) => `Hey, can you make our ESPN league viewable to the public? It's view-only, nobody can join or change anything. `
  + `On a computer (or paste this in your phone's browser, the ESPN app doesn't have it): ${settingsUrl(id)} `
  + `then Basic Settings → Edit Basic Settings → set the public viewing option to Yes → Save Changes. Then we can all use Future Fantasy without any codes.`;

function CopyButton({ text, label, primary }: { text: string; label: string; primary?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" onClick={async () => {
      try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 2500); } catch { window.prompt("Copy this:", text); }
    }} className={`rounded-lg px-3.5 py-2.5 text-sm font-bold ${primary ? "bg-emerald-500 text-slate-950 hover:bg-emerald-400" : "bg-slate-800 text-slate-100 hover:bg-slate-700"}`}>
      {done ? "Copied ✓" : label}
    </button>
  );
}

/** Bookmark that brings the ESPN login straight back here. Computer is one drag; phones take a few taps. */
function Bookmark() {
  const [code, setCode] = useState("");
  const [how, setHow] = useState<"computer" | "iphone" | "android">("computer");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCode(bookmarkletCode(window.location.origin));
  }, []);
  const steps: Record<typeof how, string[]> = {
    computer: [
      "Open this page on the computer and drag the green ★ button onto your bookmarks bar.",
      "Log in at fantasy.espn.com and open your league.",
      "Click the ★ bookmark. You come back here connected.",
    ],
    iphone: [
      "Tap Copy code.",
      "In Safari, bookmark any page and name it Future Fantasy.",
      "Bookmarks → Edit → Future Fantasy → replace its address with the copied code.",
      "Open your league at fantasy.espn.com in Safari (not the ESPN app), then tap that bookmark.",
    ],
    android: [
      "Tap Copy code.",
      "In Chrome, bookmark any page (☆), then edit it: name it Future Fantasy and paste the code as its address.",
      "Open your league at fantasy.espn.com in Chrome (not the ESPN app).",
      "Tap the address bar, type Future Fantasy, and tap the ★ suggestion.",
    ],
  };
  return (
    <>
      <div className="flex gap-1 rounded-lg bg-slate-800/70 p-1">
        {(["computer", "iphone", "android"] as const).map((h) => (
          <button key={h} type="button" onClick={() => setHow(h)}
            className={`flex-1 rounded-md px-2 py-1.5 text-xs ${how === h ? "bg-slate-600 font-semibold text-white" : "text-slate-300"}`}>
            {h === "iphone" ? "iPhone" : h === "android" ? "Android" : "Computer"}
          </button>
        ))}
      </div>
      <ol className="mt-2 list-decimal space-y-1 pl-5">{steps[how].map((t) => <li key={t}>{t}</li>)}</ol>
      <div className="mt-3">
        {how === "computer"
          // React blocks javascript: links in JSX, so the draggable link gets its address directly
          ? <a ref={(el) => { if (el && code) el.setAttribute("href", code); }} onClick={(e) => e.preventDefault()} draggable
              className="inline-block cursor-grab rounded-lg bg-emerald-500 px-3.5 py-2.5 text-sm font-bold text-slate-950" title="Drag me to your bookmarks bar">★ Future Fantasy</a>
          : <CopyButton text={code} label="Copy code" primary />}
      </div>
    </>
  );
}

/** Paste the two ESPN cookies by hand (computers). */
function PasteCookies({ onLogin, busy }: { onLogin: (a: EspnAuth, remember: boolean) => void; busy: boolean }) {
  const [s2, setS2] = useState("");
  const [swid, setSwid] = useState("");
  const [remember, setRemember] = useState(true);
  const ok = !!s2.trim() && !!swid.trim();
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (ok) onLogin({ espnS2: s2.trim(), swid: swid.trim() }, remember); }} className="space-y-2">
      <p>On fantasy.espn.com while logged in: F12 → Application (Firefox: Storage) → Cookies → espn.com. Copy <b>espn_s2</b> and <b>SWID</b>.</p>
      <input value={s2} onChange={(e) => setS2(e.target.value)} placeholder="espn_s2" type="password" autoComplete="off" aria-label="espn_s2"
        className="w-full rounded-md bg-slate-900 px-3 py-2 text-base text-white ring-1 ring-slate-700 placeholder:text-slate-500 sm:text-sm" />
      <input value={swid} onChange={(e) => setSwid(e.target.value)} placeholder="SWID, like {XXXXXXXX-…}" autoComplete="off" aria-label="SWID"
        className="w-full rounded-md bg-slate-900 px-3 py-2 text-base text-white ring-1 ring-slate-700 placeholder:text-slate-500 sm:text-sm" />
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="accent-emerald-500" />
        Remember on this device (untick on a shared one)
      </label>
      <button type="submit" disabled={busy || !ok} className="rounded-lg bg-emerald-500 px-3.5 py-2.5 text-sm font-bold text-slate-950 disabled:bg-slate-800 disabled:text-slate-500">
        {busy ? "Connecting…" : "Connect"}
      </button>
      <p className="text-slate-500">These work like a password for your ESPN account. They go to ESPN to read your league and are never stored on our server. Logging out of ESPN cancels them.</p>
    </form>
  );
}

/** What to do about a private ESPN league, easiest way first. */
export default function EspnPrivateHelp({ leagueId, onRetry, onLogin, busy, error, refreshing }: {
  leagueId: string;
  /** the commissioner flipped the switch: try again without a login */
  onRetry: () => void;
  onLogin: (a: EspnAuth, remember: boolean) => void; busy: boolean; error?: string | null;
  /** already imported; ESPN just wants a login again to update rosters */
  refreshing?: boolean;
}) {
  const box = "group rounded-xl bg-slate-950/60 ring-1 ring-slate-800 open:ring-emerald-500/30";
  const head = "flex cursor-pointer list-none items-center gap-3 px-3.5 py-3 text-sm font-semibold text-white [&::-webkit-details-marker]:hidden";
  const body = "px-3.5 pb-3.5 text-[13px] leading-relaxed text-slate-300";
  const n = (i: number) => <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-800 text-xs font-bold text-emerald-300">{i}</span>;
  return (
    <div className="space-y-2 rounded-2xl bg-amber-500/10 p-3.5 ring-1 ring-amber-500/25">
      <div className="text-sm font-semibold text-amber-200">{refreshing ? "ESPN needs a login again to update this league" : "This ESPN league is private"}</div>
      <p className="text-[13px] text-slate-300">{error ?? "Pick the one that fits you. The first three need no codes."}</p>
      <details className={box} open name="espn-private">
        <summary className={head}>{n(1)}I&apos;m the commissioner</summary>
        <div className={body}>
          <p>You don&apos;t need codes. Turn on one ESPN setting:</p>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5">
            <li>Copy your settings link.<div className="mt-1.5"><CopyButton text={settingsUrl(leagueId)} label="Copy settings link" primary /></div></li>
            <li><b>Paste it into the address bar</b> of Safari or Chrome and log in. (Tapping an ESPN link opens the ESPN app, which doesn&apos;t have this setting.) A computer is easiest.</li>
            <li>Basic Settings → Edit Basic Settings.</li>
            <li>Set the public viewing option to <b>Yes</b>, then Save Changes.</li>
          </ol>
          <button type="button" onClick={onRetry} disabled={busy}
            className="mt-3 w-full rounded-lg bg-slate-800 px-3.5 py-2.5 text-sm font-bold text-white ring-1 ring-emerald-500/40 hover:bg-slate-700 disabled:opacity-60">
            {busy ? "Checking…" : "I did it, try again"}
          </button>
          <p className="mt-2 text-slate-400">Anyone with the link can then see standings, box scores and team pages. Nobody can join or change anything, and you can switch it back any time (rosters here stop updating if you do).</p>
        </div>
      </details>
      <details className={box} name="espn-private">
        <summary className={head}>{n(2)}Someone else is the commissioner</summary>
        <div className={body}>
          Send them this. It has their settings link and the exact steps. Once they&apos;ve done it, try again here.
          <div className="mt-3 flex flex-wrap gap-2">
            <CopyButton text={askCommish(leagueId)} label="Copy the message" primary />
            <button type="button" onClick={onRetry} disabled={busy} className="rounded-lg bg-slate-800 px-3.5 py-2.5 text-sm font-bold text-slate-100 hover:bg-slate-700 disabled:opacity-60">Try again</button>
          </div>
        </div>
      </details>
      <details className={box} name="espn-private">
        <summary className={head}>{n(3)}A leaguemate already uses Future Fantasy</summary>
        <div className={body}>
          Ask them to tap <b>Share with your league</b> in their settings and text you the link. Open it, tap your team, done.
        </div>
      </details>
      <details className={box} name="espn-private">
        <summary className={head}>{n(4)}Keep it private: connect once on a computer</summary>
        <div className={body}>
          <p className="mb-2">Do this once, then use <b>Share with your league</b> to send the link to your own phone and your friends. Phones can do it too, in a few more taps.</p>
          <Bookmark />
        </div>
      </details>
      <details className={box} name="espn-private">
        <summary className={head}>{n(5)}Paste ESPN cookies by hand</summary>
        <div className={body}><PasteCookies onLogin={onLogin} busy={busy} /></div>
      </details>
    </div>
  );
}
