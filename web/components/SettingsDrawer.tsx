"use client";

import Glide from "./Glide";
import { useEffect, useState } from "react";
import { CONNECT_FLAG_KEY, CONNECT_LEAGUE_KEY } from "@/lib/espnConnect";
import { ESPN_AUTH_KEY, savedEspnAuth } from "@/lib/refresh";
import ImportLeague from "./ImportLeague";
import ShareLeague from "./ShareLeague";
import type { ImportedLeague, LeagueConfig, Replacement, Toggles } from "@/lib/types";
import { POSITIONS } from "@/lib/types";

interface Props {
  open: boolean;
  onClose: () => void;
  toggles: Toggles;
  defaults: Toggles;
  onChange: (t: Toggles) => void;
  cfg: LeagueConfig;
  replacement: Replacement;
  league: ImportedLeague | null;
  onImport: (league: ImportedLeague | null) => void;
  myManager: string | null;
  onChooseManager: (id: string | null) => void;
  onOpenEditor: () => void;
  onShare: (share: ImportedLeague["share"]) => void;
  savedLeagues: { key: string; name: string; provider: string }[];
  activeKey: string | null;
  onSwitchLeague: (key: string) => void;
  keeper: boolean;
  onKeeper: (on: boolean) => void;
}

/** Download / restore everything this site keeps in the browser (leagues, leaguemate edits, keepers, settings).
 *  ESPN login cookies are deliberately left out of the file. */
function BackupRestore() {
  const [msg, setMsg] = useState<string | null>(null);
  const backup = (stamp: number) => {
    try {
      const data: Record<string, string> = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith("redraft") && k !== ESPN_AUTH_KEY) data[k] = localStorage.getItem(k) ?? "";
      }
      const blob = new Blob([JSON.stringify({ app: "future-fantasy", version: 1, exportedAt: new Date(stamp).toISOString(), data }, null, 1)],
        { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `future-fantasy-backup-${new Date(stamp).toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      setMsg(`Saved ${Object.keys(data).length} items to your downloads.`);
    } catch {
      setMsg("Couldn't read this browser's storage.");
    }
  };
  const restore = async (file: File | undefined) => {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!["future-fantasy", "redraft-sim"].includes(parsed?.app) || typeof parsed.data !== "object") throw new Error("not a backup");
      const entries = Object.entries(parsed.data as Record<string, string>).filter(([k, v]) => k.startsWith("redraft") && typeof v === "string");
      entries.forEach(([k, v]) => localStorage.setItem(k, v));
      setMsg(`Restored ${entries.length} items. Reloading…`);
      setTimeout(() => window.location.reload(), 600);
    } catch {
      setMsg("That file isn't a Future Fantasy backup.");
    }
  };
  return (
    <div className="mt-3 border-t border-slate-800 pt-3">
      <div className="flex gap-2">
        <button onClick={(e) => backup(e.timeStamp + performance.timeOrigin)}
          className="flex-1 rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700">Back up my data</button>
        <label className="flex-1 cursor-pointer rounded-lg bg-slate-800 px-3 py-2 text-center text-xs font-semibold text-slate-200 hover:bg-slate-700">
          Restore backup
          <input type="file" accept="application/json,.json" className="hidden" onChange={(e) => restore(e.target.files?.[0])} />
        </label>
      </div>
      <p className="mt-1.5 text-[10px] leading-relaxed text-slate-500">
        {msg ?? "Your leagues, leaguemate notes and settings live in this browser. Sign in to sync them across devices, or back them up to a file."}
      </p>
    </div>
  );
}

function LeagueImport({ league, onImport, myManager, onChooseManager, onOpenEditor, savedLeagues, activeKey, onSwitchLeague, onShare, open }:
  Pick<Props, "league" | "onImport" | "myManager" | "onChooseManager" | "onOpenEditor" | "savedLeagues" | "activeKey" | "onSwitchLeague" | "onShare" | "open">) {
  const [addingAnother, setAddingAnother] = useState(false);
  const [hasSavedLogin, setHasSavedLogin] = useState(false); // an ESPN login is saved on this device
  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHasSavedLogin(!!savedEspnAuth());
    try {
      // Back from the ESPN bookmark with a league we don't have yet: go straight to adding it
      const lid = sessionStorage.getItem(CONNECT_LEAGUE_KEY);
      if (sessionStorage.getItem(CONNECT_FLAG_KEY)) {
        if (!league || (lid && !(league.provider === "espn" && league.leagueId === lid))) setAddingAnother(true);
        else { sessionStorage.removeItem(CONNECT_FLAG_KEY); sessionStorage.removeItem(CONNECT_LEAGUE_KEY); }
      }
    } catch { /* storage unavailable */ }
  }, [open, league]);

  if (league && !addingAnother) {
    const picks = league.drafts.reduce((s, d) => s + d.picks.length, 0);
    return (
      <div className="py-4">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">Your league</h3>
          <button onClick={() => setAddingAnother(true)} className="text-[11px] font-semibold text-emerald-400 hover:underline">+ Add another league</button>
        </div>
        {savedLeagues.length > 1 && (
          <select value={activeKey ?? ""} onChange={(e) => onSwitchLeague(e.target.value)} aria-label="Switch league"
            className="mb-2 w-full rounded-md bg-slate-800 px-2 py-1.5 text-sm text-slate-200 ring-1 ring-slate-700">
            {savedLeagues.map((l) => (
              <option key={l.key} value={l.key}>{l.name} ({l.provider === "manual" ? "by hand" : l.provider === "espn" ? "ESPN" : "Sleeper"})</option>
            ))}
          </select>
        )}
        <div className="rounded-lg bg-emerald-500/10 p-3 ring-1 ring-emerald-500/30">
          <div className="text-sm font-semibold text-white">{league.name}</div>
          <div className="text-xs text-slate-400">
            {league.provider === "sleeper" ? "Sleeper" : league.provider === "espn" ? "ESPN" : "Set up by hand"} · {league.season} · {league.teams} teams · {league.drafts.length} past draft{league.drafts.length === 1 ? "" : "s"} ({picks} picks)
          </div>
        </div>
        {league.managers.length > 0 && (
          <label className="mt-3 block text-xs text-slate-400">
            Which team is yours? (the others become mock-draft bots)
            <select value={myManager ?? ""} onChange={(e) => onChooseManager(e.target.value || null)}
              className="mt-1 w-full rounded-md bg-slate-800 px-2 py-1.5 text-sm text-slate-200 ring-1 ring-slate-700">
              <option value="">Not set</option>
              {league.managers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
        )}
        {league.provider === "espn" && (
          <div className={`mt-2 flex items-center gap-2 rounded-lg px-3 py-2 text-[11px] ring-1 ${hasSavedLogin ? "bg-emerald-500/5 text-emerald-200 ring-emerald-500/20" : "bg-slate-800/50 text-slate-400 ring-slate-700"}`}>
            {hasSavedLogin ? (
              <>
                <span>✓ ESPN login saved on this device, so rosters refresh automatically.</span>
                <button onClick={() => { try { localStorage.removeItem(ESPN_AUTH_KEY); } catch { /* ignore */ } setHasSavedLogin(false); }}
                  className="ml-auto shrink-0 underline hover:text-white">Forget</button>
              </>
            ) : (
              <span>{league.share && !league.share.key ? "Opened from a leaguemate's link, so no ESPN login is needed." : "No ESPN login on this device. Only private leagues need one."}</span>
            )}
          </div>
        )}
        {league.provider !== "manual" && <ShareLeague league={league} onChange={onShare} />}
        {league.notes.length > 0 && (
          <details className="mt-3 text-xs text-slate-400">
            <summary className="cursor-pointer py-1">Small print about this import</summary>
            <ul className="mt-1 space-y-1">{league.notes.map((n) => <li key={n}>• {n}</li>)}</ul>
          </details>
        )}
        <button onClick={onOpenEditor} className="mt-3 w-full rounded-lg bg-slate-800 py-2 text-sm font-semibold text-slate-200 ring-1 ring-slate-700 hover:bg-slate-700">
          Describe leaguemates &amp; edit rosters
        </button>
        <button onClick={() => onImport(null)} className="mt-3 block text-xs text-slate-400 underline hover:text-white">
          {savedLeagues.length > 1 ? "Remove this league" : "Remove league and go back to the site defaults"}
        </button>
      </div>
    );
  }
  return <ImportLeague open={open} adding={!!league} onCancel={() => setAddingAnother(false)} onOpenEditor={onOpenEditor}
    onImport={(l) => { onImport(l); setAddingAnother(false); setHasSavedLogin(!!savedEspnAuth()); }} />;
}

function Seg({ label, hint, value, options: preset, onPick }: {
  label: string; hint: string; value: number; options: { v: number; label: string }[]; onPick: (v: number) => void;
}) {
  // An imported league can carry a value outside the presets (e.g. 0.25 PPR); show it as its own option.
  const options = preset.some((o) => o.v === value) ? preset : [...preset, { v: value, label: `${value} (league)` }];
  return (
    <div className="py-3">
      <div className="mb-1.5 flex items-baseline justify-between">
        <span className="text-sm font-medium text-slate-200">{label}</span>
        <span className="text-[11px] text-slate-500">{hint}</span>
      </div>
      <Glide pill="rounded-md bg-emerald-500" className="grid grid-flow-col gap-1 rounded-lg bg-slate-800/70 p-1">
        {options.map((o) => (
          <button
            key={o.v}
            onClick={() => onPick(o.v)}
            data-active={value === o.v}
            className={`rounded-md px-3 py-1.5 text-sm ${value === o.v ? "font-semibold text-slate-950" : "text-slate-300 hover:bg-slate-700/60"}`}
          >
            {o.label}
          </button>
        ))}
      </Glide>
    </div>
  );
}

export default function SettingsDrawer({ open, onClose, toggles, defaults, onChange, cfg, replacement, league, onImport, myManager, onChooseManager, onOpenEditor, savedLeagues, activeKey, onSwitchLeague, onShare, keeper, onKeeper }: Props) {
  const set = (patch: Partial<Toggles>) => onChange({ ...toggles, ...patch });
  const r = cfg.roster;
  return (
    <>
      <div
        className={`fixed inset-0 z-40 bg-black/50 transition-opacity duration-300 ${open ? "opacity-100" : "pointer-events-none opacity-0"}`}
        onClick={onClose}
      />
      <aside
        className={`fixed right-0 top-0 z-50 flex h-full w-full max-w-sm flex-col border-l border-slate-800 bg-slate-900 shadow-2xl transition-transform duration-500 ease-[var(--ease-sheet)] ${open ? "translate-x-0" : "translate-x-full"}`}
        aria-hidden={!open}
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-white">Settings</h2>
            <p className="text-xs text-slate-400">Everything on the site follows these rules.</p>
          </div>
          <button onClick={onClose} className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white" aria-label="Close settings">✕</button>
        </div>
        <div className="flex-1 divide-y divide-slate-800 overflow-y-auto px-5">
          <LeagueImport open={open} league={league} onImport={onImport} myManager={myManager} onChooseManager={onChooseManager} onOpenEditor={onOpenEditor}
            savedLeagues={savedLeagues} activeKey={activeKey} onSwitchLeague={onSwitchLeague} onShare={onShare} />
          <details open={!league} className="group py-1">
            <summary className="flex cursor-pointer list-none items-center gap-2 py-3 [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-white">Scoring and roster rules</span>
                <span className="block text-xs text-slate-400">{league && league.provider !== "manual" ? "Copied from your league. Nothing to do here." : "Match these to your league."}</span>
              </span>
              <span className="text-slate-400 transition group-open:rotate-90" aria-hidden>›</span>
            </summary>
            <div className="divide-y divide-slate-800">
          <Seg label="League type" hint="keeper adds next-season value" value={keeper ? 1 : 0}
            options={[{ v: 0, label: "Redraft" }, { v: 1, label: "Keeper" }]} onPick={(v) => onKeeper(v === 1)} />
          <Seg label="FLEX spots" hint="RB / WR / TE" value={toggles.flexCount}
            options={[{ v: 1, label: "1 FLEX" }, { v: 2, label: "2 FLEX" }]} onPick={(v) => set({ flexCount: v })} />
          <Seg label="Superflex" hint="flex spot a QB can fill" value={toggles.superflex}
            options={[{ v: 0, label: "Off" }, { v: 1, label: "On" }]} onPick={(v) => set({ superflex: v })} />
          <Seg label="Reception scoring" hint="points per catch" value={toggles.ppr}
            options={[{ v: 1, label: "Full PPR" }, { v: 0.5, label: "Half PPR" }]} onPick={(v) => set({ ppr: v })} />
          <Seg label="Passing TD" hint="points" value={toggles.passTd}
            options={[{ v: 4, label: "4 pts" }, { v: 6, label: "6 pts" }]} onPick={(v) => set({ passTd: v })} />
          <Seg label="TE Premium" hint="bonus per TE catch" value={toggles.tePremium}
            options={[{ v: 0, label: "Off" }, { v: 0.5, label: "+0.5" }]} onPick={(v) => set({ tePremium: v })} />

          <div className="py-4">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Active league</h3>
            <p className="text-sm text-slate-300">
              {cfg.teams} teams · {r.QB} QB · {r.RB} RB · {r.WR} WR · {r.TE} TE · {toggles.flexCount} FLEX{r.SUPERFLEX ? ` · ${r.SUPERFLEX} SFLEX` : ""}{r.K ? ` · ${r.K} K` : ""}{r.DST ? ` · ${r.DST} D/ST` : ""} · {r.BENCH} BN · {cfg.draft_rounds} rounds
            </p>
            <h3 className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-slate-400">Replacement level (season pts)</h3>
            <div className="grid grid-cols-4 gap-2 text-center">
              {POSITIONS.map((p) => (
                <div key={p} className="rounded-lg bg-slate-800/70 px-2 py-2">
                  <div className="text-[11px] text-slate-400">{p}{replacement.starters[p]}</div>
                  <div className="text-sm font-semibold tabular-nums text-white">{replacement.points[p].toFixed(0)}</div>
                </div>
              ))}
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
              Replacement = average of the 3 players just after the last projected starter at each position
              (dedicated slots × teams, plus FLEX spots allocated to the best remaining RB/WR/TE).
            </p>
          </div>
            </div>
          </details>
          <div className="py-4">
            <button
              onClick={() => onChange(defaults)}
              className="w-full rounded-lg border border-slate-700 px-3 py-2.5 text-sm text-slate-300 hover:bg-slate-800"
            >
              {league ? `Reset to ${league.name} rules` : "Reset to site defaults"}
            </button>
            <BackupRestore />
          </div>
        </div>
      </aside>
    </>
  );
}
