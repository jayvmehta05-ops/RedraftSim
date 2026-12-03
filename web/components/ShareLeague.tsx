"use client";

import { useState } from "react";
import { createShared, removeShared } from "@/lib/sharedLeague";
import type { ImportedLeague } from "@/lib/types";

/** "Share with your league": makes a link leaguemates open with no login, and keeps it fresh from this device. */
export default function ShareLeague({ league, onChange }: { league: ImportedLeague; onChange: (share: ImportedLeague["share"]) => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const url = league.share ? `${typeof window === "undefined" ? "" : window.location.origin}/l/${league.share.code}` : "";
  const make = async () => {
    setBusy(true); setMsg(null);
    try { onChange(await createShared(league)); } catch (e) { setMsg(e instanceof Error ? e.message : "Couldn't make a link."); }
    setBusy(false);
  };
  const send = async () => {
    const data = { title: league.name, text: `Our league is on Future Fantasy. Open this and tap your team:`, url };
    if (navigator.share && window.matchMedia("(pointer: coarse)").matches) {
      try { await navigator.share(data); return; } catch { /* cancelled: copy instead */ }
    }
    try { await navigator.clipboard.writeText(url); setMsg("Link copied ✓"); setTimeout(() => setMsg(null), 2500); } catch { window.prompt("Copy this link:", url); }
  };
  const stop = async () => {
    if (!league.share?.key) return;
    setBusy(true); setMsg(null);
    try { await removeShared(league.share); onChange(undefined); } catch (e) { setMsg(e instanceof Error ? e.message : "Couldn't turn it off."); }
    setBusy(false);
  };
  return (
    <div className="mt-3 rounded-xl bg-slate-800/50 p-3.5 ring-1 ring-slate-700">
      <div className="text-sm font-semibold text-white">Share with your league</div>
      <p className="mt-0.5 text-[13px] leading-relaxed text-slate-400">
        {league.share
          ? <>Anyone with this link can view the league{league.provider === "espn" ? ". It updates whenever " + (league.share.key ? "you open My League here" : "the person who shared it opens the site") : ""}.</>
          : "Leaguemates tap one link and pick their team. No codes, no ESPN login, works on phones."}
      </p>
      {league.share ? (
        <>
          <div className="mt-2 truncate rounded-lg bg-slate-900 px-3 py-2 text-xs text-slate-300">{url.replace(/^https?:\/\//, "")}</div>
          <div className="mt-2 flex items-center gap-3">
            <button onClick={send} className="rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-emerald-400">Send link</button>
            {league.share.key && <button onClick={stop} disabled={busy} className="text-xs text-slate-400 underline hover:text-white">Turn off link</button>}
          </div>
        </>
      ) : (
        <button onClick={make} disabled={busy} className="mt-2.5 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-60">
          {busy ? "Making your link…" : "Make a league link"}
        </button>
      )}
      {msg && <p className="mt-2 text-xs text-emerald-200">{msg}</p>}
    </div>
  );
}
