"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { CONNECT_FLAG_KEY, CONNECT_LEAGUE_KEY } from "@/lib/espnConnect";
import { type EspnAuth, importFrom, rememberEspnAuth, savedEspnAuth } from "@/lib/refresh";
import { PRIOR, SOURCE } from "@/lib/season";
import { type SleeperChoice, detectImport, sleeperLeagues } from "@/lib/sharedLeague";
import type { ImportedLeague } from "@/lib/types";
import EspnPrivateHelp from "./EspnPrivateHelp";

/** One box: a Sleeper username, or any league link. Figures out the rest. */
export default function ImportLeague({ open, bare, adding, onImport, onCancel, onOpenEditor }: {
  open: boolean; adding: boolean;
  /** no heading: the page around it already has one */
  bare?: boolean;
  onImport: (l: ImportedLeague) => void; onCancel: () => void; onOpenEditor: () => void;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"sleeper" | "espn">("sleeper");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null); // what we're doing right now
  const [error, setError] = useState<string | null>(null);
  const [choices, setChoices] = useState<{ userId: string; leagues: SleeperChoice[] } | null>(null);
  const [privateId, setPrivateId] = useState<string | null>(null); // ESPN said this league is private
  const [connected, setConnected] = useState(false); // just came back from the ESPN bookmark

  useEffect(() => {
    if (!open) return;
    try {
      if (!sessionStorage.getItem(CONNECT_FLAG_KEY)) return;
      sessionStorage.removeItem(CONNECT_FLAG_KEY);
      const lid = sessionStorage.getItem(CONNECT_LEAGUE_KEY);
      sessionStorage.removeItem(CONNECT_LEAGUE_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setConnected(true);
      setTab("espn");
      if (lid) setText(lid);
    } catch { /* storage unavailable */ }
  }, [open]);

  const finish = (l: ImportedLeague) => { setText(""); setChoices(null); setPrivateId(null); setConnected(false); onImport(l); };

  const importEspn = async (id: string, login?: EspnAuth, remember = true, retry = false) => {
    setBusy("Loading your ESPN league…");
    setError(null);
    const auth = login ?? savedEspnAuth();
    let r = await importFrom("espn", id, SOURCE, auth);
    // An expired saved login shouldn't block a public league; a league not renewed this year may exist last year
    if (!r.league && r.needsLogin && auth && !login) r = await importFrom("espn", id, SOURCE, null);
    if (!r.league && r.notFound) { const last = await importFrom("espn", id, PRIOR, auth); if (last.league || last.needsLogin) r = last; }
    setBusy(null);
    if (r.league) {
      if (login) rememberEspnAuth(remember ? login : null);
      finish(r.league);
    } else if (r.needsLogin) {
      setPrivateId(id);
      if (login) setError(r.error ?? null);
      else if (retry) setError("ESPN still says this league is private. Check that the setting says Yes and was saved, then try again in a minute.");
    } else setError(r.error ?? "Import failed");
  };
  const importSleeper = async (id: string, mine?: string) => {
    setBusy("Loading your league…");
    setError(null);
    const r = await importFrom("sleeper", id, SOURCE, null);
    setBusy(null);
    if (r.league) finish({ ...r.league, mine });
    else setError(r.error ?? "Import failed");
  };
  const run = async () => {
    const t = detectImport(text, tab);
    setError(null); setChoices(null); setPrivateId(null);
    if (!t) return;
    if (t.kind === "bad") { setError(t.why); return; }
    if (t.kind === "link") { router.push(`/l/${t.code}`); return; }
    if (t.kind === "espn") { setTab("espn"); await importEspn(t.id); return; }
    if (t.kind === "sleeper") { await importSleeper(t.id); return; }
    setBusy("Finding your leagues…");
    try {
      const found = await sleeperLeagues(t.name, [SOURCE]);
      if (!found.leagues.length) setError(`${t.name} has no ${SOURCE} football leagues on Sleeper.`);
      else if (found.leagues.length === 1) { await importSleeper(found.leagues[0].id, found.userId); return; }
      else setChoices(found);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't reach Sleeper.");
    }
    setBusy(null);
  };

  return (
    <div className="py-4">
      {!bare && <div className="mb-2 flex items-center justify-between">
        <h3 className="text-base font-semibold text-white">{adding ? "Add another league" : "Add your league"}</h3>
        {adding && <button onClick={onCancel} className="px-2 py-1 text-sm text-slate-400 hover:text-white">Cancel</button>}
      </div>}
      {connected && (
        <p className="ff-pop mb-3 rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-200 ring-1 ring-emerald-500/30">
          ✓ ESPN connected. {text ? <>Tap <b>Add league</b> to finish.</> : "Enter your league ID to finish."}
        </p>
      )}
      <div className="flex gap-1 rounded-xl bg-slate-800/70 p-1">
        {(["sleeper", "espn"] as const).map((p) => (
          <button key={p} onClick={() => { setTab(p); setError(null); setChoices(null); setPrivateId(null); }} aria-pressed={tab === p}
            className={`flex-1 rounded-lg px-3 py-2.5 text-sm ${tab === p ? "bg-slate-600 font-semibold text-white" : "text-slate-300"}`}>
            {p === "sleeper" ? "Sleeper" : "ESPN"}
          </button>
        ))}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); if (!busy) void run(); }} className="mt-3">
        <label className="block text-sm font-medium text-slate-200">
          {tab === "sleeper" ? "Your Sleeper username" : "Your ESPN league ID"}
          {/* 16px text: smaller makes iPhones zoom the page in */}
          <input value={text} onChange={(e) => setText(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false}
            placeholder={tab === "sleeper" ? "username, or a league link" : "number, or any league link"}
            className="mt-1.5 w-full rounded-xl bg-slate-800 px-3.5 py-3 text-base text-white ring-1 ring-slate-700 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500" />
        </label>
        <button type="submit" disabled={!!busy || !text.trim()}
          className="mt-3 w-full rounded-xl bg-emerald-500 py-3 text-base font-bold text-slate-950 disabled:bg-slate-800 disabled:text-slate-500">
          {busy ?? (tab === "sleeper" ? "Find my leagues" : "Add league")}
        </button>
      </form>
      <p className="mt-2 text-[13px] leading-relaxed text-slate-400">
        {tab === "sleeper"
          ? "No password needed. Works for every Sleeper league."
          : <>In the ESPN app: <b>League</b> tab → <b>League Info</b>. The League ID is shown there. An old invite link works too.</>}
      </p>
      {error && !privateId && <p role="alert" className="mt-3 rounded-lg bg-rose-500/10 px-3 py-2 text-sm text-rose-200 ring-1 ring-rose-500/25">{error}</p>}
      {choices && (
        <div className="mt-4">
          <div className="text-sm font-semibold text-white">Which league?</div>
          <div className="mt-2 space-y-2">
            {choices.leagues.map((l) => (
              <button key={l.id} disabled={!!busy} onClick={() => importSleeper(l.id, choices.userId)}
                className="flex w-full items-center gap-3 rounded-xl bg-slate-800/70 px-4 py-3 text-left ring-1 ring-slate-700 hover:ring-emerald-500/50 disabled:opacity-50">
                <span className="min-w-0 flex-1"><span className="block truncate font-semibold text-white">{l.name}</span><span className="text-xs text-slate-400">{l.teams} teams · {l.season}</span></span>
                <span className="text-emerald-400" aria-hidden>→</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {privateId && <div className="mt-4"><EspnPrivateHelp leagueId={privateId} onRetry={() => importEspn(privateId, undefined, true, true)} busy={!!busy} error={error} onLogin={(a, remember) => importEspn(privateId, a, remember)} /></div>}
      <p className="mt-4 text-[13px] text-slate-400">
        Yahoo, NFL.com or somewhere else?{" "}
        <button onClick={onOpenEditor} className="font-semibold text-emerald-400 hover:underline">Set your league up by hand</button>
      </p>
    </div>
  );
}
