"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { LeagueConfig, Pos, RankedPlayer } from "@/lib/types";
import { POSITIONS } from "@/lib/types";
import { roundPick } from "@/lib/engine";
import {
  BOT_PROFILES, type BotProfile, botPick, countPositions, letterGrade, mulberry32, optimalLineup,
  scoreCandidates, shuffle, simRounds, teamOnClock, teamPickIndices,
} from "@/lib/draft";
import type { LeaguemateProfile } from "@/lib/leaguemates";
import { encodeMock } from "@/lib/share";
import { draftReplay, pickReaction, simulateAvailability, tierCountdown } from "@/lib/draftSim";
import MockSurvey from "./MockSurvey";
import { type BotTuning, applyBotIssues, describeBotTuning, loadBotTuning, saveBotTuning, tuneBot } from "@/lib/botTuning";
import { Flags, POS_CELL, PosBadge, TierBadge, fmt } from "./ui";
import { TARGET, yy } from "@/lib/season";

type Phase = "setup" | "live" | "done";
const SPEEDS = [
  { label: "Instant", ms: 15 },
  { label: "Fast", ms: 180 },
  { label: "Live", ms: 650 },
];

interface Locked { board: RankedPlayer[]; cfg: LeagueConfig; userTeam: number; leagueName: string | null }
/** A draft in progress, kept while you look at another tab (it comes back paused). Gone on a page reload. */
interface SavedMock { phase: Phase; picks: string[]; locked: Locked; bots: (BotProfile | null)[]; autoMe: boolean; speed: number; rng: () => number; surveyed: boolean }
const memory: { mock: SavedMock | null } = { mock: null };

export default function MockDraft({ board, cfg, leaguemates = [], myManager = null, leagueName = null, onOpenEditor, onTuneLeaguemate }: {
  board: RankedPlayer[]; cfg: LeagueConfig; leaguemates?: LeaguemateProfile[]; myManager?: string | null; leagueName?: string | null;
  onOpenEditor?: () => void;
  /** end-of-draft feedback about one leaguemate ("takes RBs earlier") edits their profile */
  onTuneLeaguemate?: (managerId: string, issueIds: string[]) => void;
}) {
  const [rawPhase, setPhase] = useState<Phase>(() => memory.mock?.phase ?? "setup");
  const [locked, setLocked] = useState<Locked | null>(() => memory.mock?.locked ?? null);
  // A draft keeps the settings it started with, even if the league is switched or edited halfway through
  const lcfg = rawPhase !== "setup" && locked ? locked.cfg : cfg;
  const lb = rawPhase !== "setup" && locked ? locked.board : board;
  const teams = lcfg.teams;
  // K and D/ST aren't projected: simulate the skill-position rounds and reserve the last rounds for them.
  const reserved: { slot: string; n: number }[] = [
    { slot: "K", n: lcfg.roster.K ?? 0 },
    { slot: "D/ST", n: lcfg.roster.DST ?? 0 },
  ].filter((x) => x.n > 0);
  const { rounds, reserved: reservedRounds, cut } = simRounds(lcfg, lb.length);
  const total = teams * rounds;

  const [slotPick, setSlot] = useState(1);
  const slot = Math.min(slotPick, teams); // the league may have shrunk since the slot was picked
  const [speed, setSpeed] = useState(() => memory.mock?.speed ?? 1);
  const [autoMe, setAutoMe] = useState(() => memory.mock?.autoMe ?? false);
  const [useLeague, setUseLeague] = useState(true);
  // Site-wide bot tuning from past end-of-draft feedback (applied to every bot when a draft starts)
  const [botTuning, setBotTuning] = useState<BotTuning | null>(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setBotTuning(loadBotTuning()); }, []);
  const tunedNotes = describeBotTuning(botTuning);
  const [shareMsg, setShareMsg] = useState<string | null>(null);
  const opponents = leaguemates.filter((m) => m.managerId !== myManager);
  const leagueMode = useLeague && opponents.length > 0;
  // Already answered before switching tabs: asking again would tune the bots twice for one draft
  const [skipSurvey, setSkipSurvey] = useState(() => memory.mock?.surveyed ?? false);
  const [surveyed, setSurveyed] = useState(skipSurvey);
  const [paused, setPaused] = useState(() => !!memory.mock);
  const [picks, setPicks] = useState<string[]>(() => memory.mock?.picks ?? []);
  const [bots, setBots] = useState<(BotProfile | null)[]>(() => memory.mock?.bots ?? []);
  const [posFilter, setPosFilter] = useState<Pos | "ALL">("ALL");
  const [q, setQ] = useState("");
  const rngRef = useRef<() => number>(memory.mock?.rng ?? (() => 0.5));
  useEffect(() => {
    memory.mock = rawPhase !== "setup" && locked ? { phase: rawPhase, picks, locked, bots, autoMe, speed, rng: rngRef.current, surveyed } : null;
  }, [rawPhase, picks, locked, bots, autoMe, speed, surveyed]);

  const userTeam = rawPhase !== "setup" && locked ? locked.userTeam : slot - 1;
  const phase: Phase = rawPhase === "live" && picks.length >= total ? "done" : rawPhase;
  const byId = useMemo(() => new Map(lb.map((p) => [p.id, p])), [lb]);
  const byAdp = useMemo(() => [...lb].sort((a, b) => a.cur.adp - b.cur.adp), [lb]);
  const taken = useMemo(() => new Set(picks), [picks]);
  const available = useMemo(() => byAdp.filter((p) => !taken.has(p.id)), [byAdp, taken]);
  const rosters = useMemo(() => {
    const r: RankedPlayer[][] = Array.from({ length: teams }, () => []);
    picks.forEach((id, i) => r[teamOnClock(i, teams)].push(byId.get(id)!));
    return r;
  }, [picks, byId, teams]);

  const pickIdx = picks.length;
  const onClock = pickIdx < total ? teamOnClock(pickIdx, teams) : -1;
  const userOnClock = phase === "live" && onClock === userTeam && !autoMe;
  const userPickIdx = useMemo(() => teamPickIndices(userTeam, teams, rounds), [userTeam, teams, rounds]);
  const nextUserPick = userPickIdx.find((i) => i >= pickIdx);

  const ctxFor = (team: number) => {
    const myPicks = teamPickIndices(team, teams, rounds);
    return {
      available,
      roster: rosters[team],
      recent: picks.slice(-6).map((id) => byId.get(id)!),
      pickIdx,
      picksLeft: myPicks.filter((i) => i >= pickIdx).length,
      cfg: lcfg,
    };
  };

  const suggestions = useMemo(() => {
    if (phase !== "live" || onClock !== userTeam) return [];
    return scoreCandidates(ctxFor(userTeam)).sort((a, b) => b.score - a.score).slice(0, 4);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, onClock, userTeam, available, rosters]);

  // Monte Carlo: chance each player is still there at your NEXT pick if you pass on him now
  const odds = useMemo(() => {
    if (!userOnClock) return null;
    const next = userPickIdx.find((i) => i > pickIdx);
    if (next == null) return null;
    const watch = available.slice(0, 80);
    const map = simulateAvailability({ byAdp, picks, byId, bots, cfg: lcfg, teams, rounds }, pickIdx + 1, next, userTeam, watch, 150, pickIdx * 7919 + 13);
    return { next, map };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userOnClock, pickIdx]);

  // Bot (and auto-me) picks
  useEffect(() => {
    if (phase !== "live" || paused || pickIdx >= total) return;
    if (onClock === userTeam && !autoMe) return;
    const t = setTimeout(() => {
      const ctx = ctxFor(onClock);
      const profile = bots[onClock] ?? BOT_PROFILES[0];
      const choice = onClock === userTeam
        ? scoreCandidates(ctx).sort((a, b) => b.score - a.score)[0].player
        : botPick(ctx, profile, rngRef.current);
      setPicks((p) => [...p, choice.id]);
    }, SPEEDS[speed].ms);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, paused, pickIdx, onClock, autoMe, speed]);

  // Seeded from the click's timestamp, so every mock plays out differently.
  const start = (startSlot: number, entropy: number) => {
    // Read the saved tuning now: an account sync may have updated it since this page loaded
    const tuning = loadBotTuning();
    setBotTuning(tuning);
    const seed = Math.floor(entropy * 1000) % 2 ** 31;
    const rng = mulberry32(seed);
    rngRef.current = rng;
    // Leaguemates first (their real tendencies), topped up with stock personalities if the league is short.
    const order: BotProfile[] = (leagueMode
      ? [...shuffle(opponents, rng), ...shuffle(BOT_PROFILES, rng)]
      : shuffle(BOT_PROFILES, rng)).map((b) => tuneBot(b, tuning));
    const b: (BotProfile | null)[] = [];
    let k = 0;
    for (let t = 0; t < teams; t++) b.push(t === startSlot - 1 ? null : order[k++ % order.length]);
    setBots(b);
    setLocked({ board, cfg, userTeam: startSlot - 1, leagueName: leagueMode ? leagueName : null });
    setShareMsg(null);
    setSurveyed(false);
    setSkipSurvey(false);
    setPicks([]);
    setPaused(false);
    setPhase("live");
  };

  const draft = (id: string) => {
    if (!userOnClock) return;
    setPicks((p) => [...p, id]);
  };

  const teamName = (t: number) => (t === userTeam ? "You" : bots[t]?.name ?? `Team ${t + 1}`);

  // Positional run detector (last 6 picks)
  const run = (() => {
    const recent = picks.slice(-6).map((id) => byId.get(id)!);
    for (const p of POSITIONS) {
      const n = recent.filter((x) => x.pos === p).length;
      if ((p === "QB" || p === "TE") ? n >= 2 : n >= 4) return { pos: p, n };
    }
    return null;
  })();

  // ------------------------------------------------------------------ setup screen
  if (phase === "setup") {
    return (
      <section className="mx-auto max-w-3xl rounded-2xl bg-slate-900 p-6 ring-1 ring-slate-800">
        <h2 className="text-lg font-semibold text-white">{teams}-Team Mock Draft Room</h2>
        <p className="mt-1 text-sm text-slate-400">
          {cfg.draft_rounds}-round snake draft vs. {teams - 1} AI bots drafting from the live {TARGET} ADP + VORP board with roster-need logic for
          {" "}{cfg.roster.QB} QB · {cfg.roster.RB} RB · {cfg.roster.WR} WR · {cfg.roster.TE} TE · {cfg.roster.FLEX} FLEX.
          {reservedRounds > 0 && ` Rounds ${cfg.draft_rounds - reservedRounds + 1}–${cfg.draft_rounds} are reserved for ${reserved.map((x) => x.slot).join(" and ")} (not projected).`}
          {cut > 0 && ` Only the first ${rounds} rounds are drafted, because the projected player pool runs out after that.`}
        </p>
        <h3 className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wide text-slate-400">Your draft slot</h3>
        <div className="grid grid-cols-6 gap-2 sm:grid-cols-12">
          {Array.from({ length: teams }, (_, i) => i + 1).map((s) => (
            <button key={s} onClick={() => setSlot(s)}
              className={`rounded-lg py-2 text-sm font-semibold tabular-nums transition ${slot === s ? "bg-emerald-500 text-slate-950" : "bg-slate-800 text-slate-300 hover:bg-slate-700"}`}>
              1.{String(s).padStart(2, "0")}
            </button>
          ))}
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-4">
          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Bot speed</h3>
            <div className="flex rounded-lg bg-slate-800 p-1">
              {SPEEDS.map((s, i) => (
                <button key={s.label} onClick={() => setSpeed(i)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold ${speed === i ? "bg-slate-600 text-white" : "text-slate-400"}`}>{s.label}</button>
              ))}
            </div>
          </div>
          <label className="mt-6 flex items-center gap-2 text-sm text-slate-300">
            <input type="checkbox" checked={autoMe} onChange={(e) => setAutoMe(e.target.checked)} className="accent-emerald-500" />
            Auto-draft my team too
          </label>
        </div>
        <div className="mt-5 rounded-lg bg-slate-800/50 p-3 text-xs text-slate-400">
          {opponents.length > 0 && (
            <div className="mb-2 flex rounded-lg bg-slate-900 p-1">
              <button onClick={() => setUseLeague(true)}
                className={`flex-1 rounded-md px-3 py-1.5 text-xs font-semibold ${leagueMode ? "bg-emerald-500 text-slate-950" : "text-slate-400"}`}>
                My leaguemates{leagueName ? ` (${leagueName})` : ""}
              </button>
              <button onClick={() => setUseLeague(false)}
                className={`flex-1 rounded-md px-3 py-1.5 text-xs font-semibold ${!leagueMode ? "bg-slate-600 text-white" : "text-slate-400"}`}>
                AI personalities
              </button>
            </div>
          )}
          {tunedNotes.length > 0 && (
            <div className="mb-2 flex flex-wrap items-center gap-2 rounded-md bg-emerald-500/5 px-2.5 py-1.5 text-[11px] text-slate-300 ring-1 ring-emerald-500/20">
              <span><b className="text-emerald-300">Tuned by your feedback:</b> {tunedNotes.join("; ")}.</span>
              <button onClick={() => { saveBotTuning(null); setBotTuning(null); }} className="ml-auto rounded px-1.5 py-0.5 font-semibold text-slate-400 hover:bg-slate-800 hover:text-white">Reset</button>
            </div>
          )}
          <div className="mb-1 flex items-center font-semibold text-slate-300">
            Your opponents
            {onOpenEditor && (
              <button onClick={onOpenEditor} className="ml-auto py-1.5 text-[11px] font-semibold text-emerald-400 hover:underline">
                {leaguemates.length ? "Describe / edit leaguemates" : "Use your real leaguemates →"}
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
            {(leagueMode ? opponents : BOT_PROFILES).map((b) => (
              <div key={b.name} className="rounded-md bg-slate-900/70 px-2 py-1.5" title={b.style}>
                <div className="truncate text-[12px] font-medium text-slate-200">{b.name}</div>
                <div className="truncate text-[10px] text-slate-500">{b.style}</div>
              </div>
            ))}
          </div>
          {leagueMode && !myManager && (
            <p className="mt-2 text-amber-300/80">Tip: pick your own team in Settings → Your league so you aren&apos;t also drafting against yourself.</p>
          )}
        </div>
        <button onClick={(e) => start(slot, e.timeStamp + performance.timeOrigin)}
          className="sticky bottom-20 mt-6 w-full rounded-xl bg-emerald-500 py-3 text-sm font-bold text-slate-950 shadow-lg shadow-slate-950/60 hover:bg-emerald-400 lg:static lg:shadow-none">
          Start mock draft from 1.{String(slot).padStart(2, "0")}
        </button>
      </section>
    );
  }

  // ------------------------------------------------------------------ results
  const results = rosters.map((r, t) => ({ t, ...optimalLineup(r, lcfg) }));
  const mean = results.reduce((s, r) => s + r.starterPoints, 0) / teams;
  const sd = Math.sqrt(results.reduce((s, r) => s + (r.starterPoints - mean) ** 2, 0) / teams) || 1;
  const ranked = [...results].sort((a, b) => b.starterPoints - a.starterPoints);
  const share = async () => {
    const mine = results[userTeam];
    const myPickIdx = teamPickIndices(userTeam, teams, rounds);
    const code = encodeMock({
      v: 1, t: teams, s: userTeam + 1, r: ranked.findIndex((r) => r.t === userTeam) + 1,
      g: letterGrade((mine.starterPoints - mean) / sd), pts: Math.round(mine.starterPoints),
      lg: locked?.leagueName ?? undefined,
      p: myPickIdx.slice(0, 9).map((i) => {
        const pl = byId.get(picks[i]);
        return [pl?.name ?? "?", pl?.pos ?? "", roundPick(i + 1, teams)] as [string, string, string];
      }),
    });
    const url = `${window.location.origin}/share/${code}`;
    try {
      const canShare = typeof navigator.share === "function" && window.matchMedia("(pointer: coarse)").matches;
      if (canShare) await navigator.share({ title: `My ${TARGET} mock draft`, url });
      else await navigator.clipboard.writeText(url);
      setShareMsg(canShare ? "Shared!" : "Link copied!");
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return; // closed the share sheet on purpose
      window.prompt("Copy your share link:", url);
    }
  };
  const myLineup = results[userTeam];
  const tiers = tierCountdown(available);
  const recentPicks = picks.slice(-4).map((id, k) => {
    const idx = picks.length - Math.min(4, picks.length) + k;
    const pl = byId.get(id)!;
    return { idx, pl, team: teamOnClock(idx, teams), r: pickReaction(idx + 1, pl) };
  }).reverse();
  const showLiveGrades = phase === "live" && pickIdx >= teams * 2;
  const replay = phase === "done" ? draftReplay(picks, byId, byAdp, userPickIdx) : null;
  const oddsCls = (x: number) => (x >= 0.7 ? "text-emerald-300" : x >= 0.35 ? "text-amber-300" : "text-rose-300");

  const list = available.filter((p) =>
    (posFilter === "ALL" || p.pos === posFilter) && (!q || p.name.toLowerCase().includes(q.toLowerCase())),
  ).slice(0, 60);
  const suggestedIds = new Set(suggestions.map((s) => s.player.id));

  return (
    // A sideways swipe mid-draft would leave the draft by accident, so phones don't page from here
    <section className="space-y-4" data-noswipe-page={phase === "live" ? "" : undefined}>
      {/* status bar */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl bg-slate-900 px-4 py-3 ring-1 ring-slate-800">
        {phase === "live" ? (
          <>
            <div className="text-sm">
              <span className="text-slate-400">Pick </span>
              <span className="font-semibold tabular-nums text-white">{roundPick(pickIdx + 1, teams)}</span>
              <span className="text-slate-500"> ({pickIdx + 1}/{total})</span>
            </div>
            <div className={`rounded-full px-3 py-1 text-xs font-semibold ${onClock === userTeam ? "animate-pulse bg-emerald-500 text-slate-950" : "bg-slate-800 text-slate-300"}`}>
              On the clock: {teamName(onClock)}
            </div>
            {nextUserPick != null && onClock !== userTeam && (
              <span className="text-xs text-slate-400">Your next pick: {roundPick(nextUserPick + 1, teams)} ({nextUserPick - pickIdx} away)</span>
            )}
            {run && <span className="rounded-full bg-orange-500/20 px-2.5 py-1 text-xs font-semibold text-orange-300">{run.pos} run: {run.n} of last 6</span>}
          </>
        ) : (
          <div className="text-sm font-semibold text-white">Draft complete — you finished #{ranked.findIndex((r) => r.t === userTeam) + 1} of {teams} in projected starter points</div>
        )}
        <div className="ml-auto flex gap-2">
          {phase === "live" && (
            <button onClick={() => setPaused((p) => !p)} className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700">{paused ? "Resume" : "Pause"}</button>
          )}
          {phase === "done" && (
            <button onClick={share} className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400">
              {shareMsg ?? "Share result"}
            </button>
          )}
          <button onClick={() => setPhase("setup")} className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700">New mock</button>
        </div>
      </div>

      {phase === "live" && recentPicks.length > 0 && (
        <div className="flex gap-2 overflow-x-auto [scrollbar-width:none]">
          {recentPicks.map(({ idx, pl, team, r }) => (
            <div key={idx} className="flex shrink-0 items-center gap-2 rounded-lg bg-slate-900/70 px-3 py-1.5 text-xs ring-1 ring-slate-800">
              <span className="tabular-nums text-slate-500">{roundPick(idx + 1, teams)}</span>
              <span className="text-slate-400">{teamName(team)}</span>
              <PosBadge pos={pl.pos} />
              <span className="font-medium text-white">{pl.name}</span>
              {r.kind !== "fair" && (
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${r.kind === "reach" ? "bg-rose-500/15 text-rose-300" : "bg-emerald-500/15 text-emerald-300"}`}>
                  {r.kind === "steal" ? `STEAL +${r.delta}` : r.kind === "value" ? `VALUE +${r.delta}` : `REACH ${r.delta}`}
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {phase === "done" && !skipSurvey && (
        <MockSurvey onSent={() => setSurveyed(true)} context={{ opponents: locked?.leagueName ? "leaguemates" : "personalities", teams: String(teams), slot: String(userTeam + 1) }}
          mates={bots.flatMap((b) => (b && "managerId" in b ? [{ id: (b as LeaguemateProfile).managerId, name: b.name }] : []))}
          onTune={(ids) => { const next = applyBotIssues(loadBotTuning(), ids); saveBotTuning(next); setBotTuning(next); }}
          onTuneMate={onTuneLeaguemate} />
      )}
      {phase === "done" && (
        <div className="overflow-x-auto rounded-xl ring-1 ring-slate-800">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-slate-900 text-[11px] uppercase tracking-wide text-slate-400">
              <tr><th className="px-3 py-2 text-left">#</th><th className="px-3 py-2 text-left">Team</th><th className="px-3 py-2 text-left">Grade</th><th className="px-3 py-2 text-left">Starter pts</th><th className="px-3 py-2 text-left">Starter VORP</th><th className="px-3 py-2 text-left">Top-4 bench pts</th><th className="px-3 py-2 text-left">Early picks</th></tr>
            </thead>
            <tbody>
              {ranked.map((r, i) => (
                <tr key={r.t} className={`border-t border-slate-800 ${r.t === userTeam ? "bg-emerald-500/10" : ""}`}>
                  <td className="px-3 py-2 tabular-nums text-slate-400">{i + 1}</td>
                  <td className="px-3 py-2 font-medium text-white">{teamName(r.t)}<span className="ml-1 text-xs text-slate-500">1.{String(r.t + 1).padStart(2, "0")}</span></td>
                  <td className="px-3 py-2 font-bold text-emerald-300">{letterGrade((r.starterPoints - mean) / sd)}</td>
                  <td className="px-3 py-2 tabular-nums text-slate-200">{fmt(r.starterPoints, 0)}</td>
                  <td className="px-3 py-2 tabular-nums text-slate-300">{fmt(r.starterVorp, 0)}</td>
                  <td className="px-3 py-2 tabular-nums text-slate-400">{fmt(r.benchPoints, 0)}</td>
                  <td className="px-3 py-2 text-xs text-slate-400">{rosters[r.t].slice(0, 3).map((p) => p.name).join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {replay && (
        <div className="grid gap-3 md:grid-cols-2">
          {replay.bestValue && (
            <div className="rounded-xl bg-emerald-500/10 p-4 ring-1 ring-emerald-500/30">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-300">Your best value pick</div>
              <div className="mt-1 text-sm text-white">
                <b>{replay.bestValue.took.name}</b> at {roundPick(replay.bestValue.pickNo, teams)}
                <span className="text-slate-400"> · ADP {replay.bestValue.took.cur.adp}{replay.bestValue.r.delta > 0 ? `, ${replay.bestValue.r.delta} picks after his ADP` : ""}</span>
              </div>
            </div>
          )}
          <div className="rounded-xl bg-slate-900/60 p-4 ring-1 ring-slate-800">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Replay: biggest missed opportunities</div>
            {replay.misses.length === 0 ? (
              <p className="mt-1 text-sm text-slate-300">None worth more than 8 points: you took the best (or nearly the best) projected player at that position every time.</p>
            ) : (
              <ul className="mt-1 space-y-1 text-sm">
                {replay.misses.map((m) => (
                  <li key={m.pickNo} className="text-slate-300">
                    {roundPick(m.pickNo, teams)}: you took <b className="text-white">{m.took.name}</b>, but <b className="text-white">{m.alt?.name}</b> was still there
                    <span className="text-rose-300"> (+{fmt(m.gap, 0)} projected pts)</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
        {/* available players */}
        <div className="rounded-xl bg-slate-900/60 ring-1 ring-slate-800">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 p-3">
            <div className="flex max-w-full overflow-x-auto rounded-lg bg-slate-900 p-1 ring-1 ring-slate-800">
              {(["ALL", ...POSITIONS] as const).map((f) => (
                <button key={f} onClick={() => setPosFilter(f)}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold ${posFilter === f ? "bg-slate-700 text-white" : "text-slate-400"}`}>{f}</button>
              ))}
            </div>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…"
              className="min-w-0 flex-1 rounded-lg bg-slate-900 px-3 py-1.5 text-sm text-white ring-1 ring-slate-800 placeholder:text-slate-500 focus:outline-none" />
            {userOnClock && <span className="w-full text-xs font-semibold text-emerald-400 sm:w-auto">You&apos;re on the clock — pick a player</span>}
          </div>
          {phase === "live" && (
            <div className="flex gap-1.5 overflow-x-auto border-b border-slate-800 px-3 py-2 [scrollbar-width:none]">
              {POSITIONS.map((pos) => {
                const t = tiers[pos];
                if (!t) return null;
                const urgent = t.left <= 2;
                return (
                  <span key={pos} title={`Left in tier ${t.tier}: ${t.names.join(", ")}${t.left > 3 ? "…" : ""}`}
                    className={`flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] ring-1 ${urgent ? "bg-rose-500/10 text-rose-200 ring-rose-500/30" : "bg-slate-900 text-slate-300 ring-slate-800"}`}>
                    <PosBadge pos={pos} /> Tier {t.tier}: <b className="tabular-nums">{t.left}</b> left{urgent ? " ⚠" : ""}
                  </span>
                );
              })}
            </div>
          )}
          {odds && suggestions.length > 0 && (
            <div className="border-b border-slate-800 bg-slate-950/60 px-3 py-2 text-[11px] text-slate-400">
              <span className="font-semibold text-slate-200">If you wait until {roundPick(odds.next + 1, teams)}</span> ({odds.next - pickIdx} picks):{" "}
              {suggestions.slice(0, 4).map((x, i) => {
                const pr = odds.map.get(x.player.id) ?? 0;
                return (
                  <span key={x.player.id}>{i ? " · " : ""}{x.player.name} <b className={oddsCls(pr)}>{Math.round(pr * 100)}%</b></span>
                );
              })}
              <span className="text-slate-600"> chance still available (150 simulations)</span>
            </div>
          )}
          <div className="max-h-[560px] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-slate-900 text-[11px] uppercase tracking-wide text-slate-400">
                <tr><th className="hidden px-2 py-1.5 text-left sm:table-cell">ADP</th><th className="px-2 py-1.5 text-left">Player</th><th className="hidden px-2 py-1.5 text-left sm:table-cell">Pos</th><th className="hidden px-2 py-1.5 text-left sm:table-cell">Tier</th><th className="px-2 py-1.5 text-left">PPG</th><th className="hidden px-2 py-1.5 text-left sm:table-cell">VORP</th>{odds && <th className="px-2 py-1.5 text-left" title="Chance he's still available at your next pick">Next</th>}<th /></tr>
              </thead>
              <tbody>
                {list.map((p) => (
                  <tr key={p.id} className={`border-t border-slate-800/70 ${suggestedIds.has(p.id) ? "bg-emerald-500/10" : ""}`}>
                    <td className="hidden px-2 py-1.5 tabular-nums text-slate-400 sm:table-cell">{p.cur.adp}</td>
                    <td className="px-2 py-1.5">
                      <span className="font-medium text-white">{p.name}</span>
                      <span className="ml-1.5 text-[11px] text-slate-500">{p.rookie ? `R${yy(TARGET)}` : p.team}</span>
                      <span className="ml-1.5"><Flags flags={p.flags.filter((f) => f !== "rookie")} notes={p.notes} /></span>
                      {suggestedIds.has(p.id) && <span className="ml-1.5 rounded bg-emerald-500/20 px-1 text-[10px] font-semibold text-emerald-300">SUGGESTED</span>}
                      <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-slate-500 sm:hidden">
                        <PosBadge pos={p.pos} rank={p.cur.posRank} /><TierBadge tier={p.cur.tier} /> ADP {p.cur.adp} · VORP {fmt(p.cur.vorp, 0)}
                      </div>
                    </td>
                    <td className="hidden px-2 py-1.5 sm:table-cell"><PosBadge pos={p.pos} rank={p.cur.posRank} /></td>
                    <td className="hidden px-2 py-1.5 sm:table-cell"><TierBadge tier={p.cur.tier} /></td>
                    <td className="px-2 py-1.5 tabular-nums text-slate-200">{fmt(p.cur.ppg)}</td>
                    <td className="hidden px-2 py-1.5 tabular-nums text-slate-300 sm:table-cell">{fmt(p.cur.vorp, 0)}</td>
                    {odds && (
                      <td className={`px-2 py-1.5 text-xs font-semibold tabular-nums ${odds.map.has(p.id) ? oddsCls(odds.map.get(p.id)!) : "text-slate-600"}`}>
                        {odds.map.has(p.id) ? `${Math.round(odds.map.get(p.id)! * 100)}%` : "—"}
                      </td>
                    )}
                    <td className="px-2 py-1.5 text-right">
                      <button disabled={!userOnClock} onClick={() => draft(p.id)}
                        className="rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-600">
                        Draft
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* my roster */}
        <aside className="rounded-xl bg-slate-900/60 p-3 ring-1 ring-slate-800">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Your team · 1.{String(userTeam + 1).padStart(2, "0")}</h3>
          <div className="space-y-1">
            {myLineup.slots.map((s, i) => (
              <div key={i} className="flex items-center gap-2 rounded-md bg-slate-800/50 px-2 py-1.5 text-sm">
                <span className="w-10 text-[11px] font-semibold text-slate-500">{s.slot}</span>
                {s.player ? (
                  <>
                    <span className="flex-1 truncate text-white">{s.player.name}</span>
                    <span className="text-xs tabular-nums text-slate-400">{fmt(s.player.cur.ppg)}</span>
                  </>
                ) : <span className="flex-1 text-slate-600">—</span>}
              </div>
            ))}
            {reserved.flatMap((x) => Array.from({ length: x.n }, () => x.slot)).map((slot, i) => (
              <div key={`r${i}`} className="flex items-center gap-2 rounded-md bg-slate-800/30 px-2 py-1.5 text-sm" title="Drafted in the reserved final rounds; not projected">
                <span className="w-10 text-[11px] font-semibold text-slate-500">{slot}</span>
                <span className="flex-1 text-xs text-slate-600">Late-round pick (not projected)</span>
              </div>
            ))}
            {Array.from({ length: Math.max(rounds - myLineup.slots.length, myLineup.bench.length) }, (_, i) => myLineup.bench[i]).map((p, i) => (
              <div key={`b${i}`} className="flex items-center gap-2 rounded-md px-2 py-1 text-sm">
                <span className="w-10 text-[11px] font-semibold text-slate-600">BN</span>
                {p ? (
                  <>
                    <span className="flex-1 truncate text-slate-300">{p.name}</span>
                    <PosBadge pos={p.pos} />
                  </>
                ) : <span className="flex-1 text-slate-700">—</span>}
              </div>
            ))}
          </div>
          <div className="mt-3 grid grid-cols-4 gap-1 text-center text-[11px]">
            {POSITIONS.map((p) => (
              <div key={p} className="rounded bg-slate-800/60 py-1 text-slate-400">{p} <span className="font-semibold text-white">{countPositions(rosters[userTeam])[p]}</span></div>
            ))}
          </div>
          <div className="mt-2 text-xs text-slate-400">Projected starter points: <span className="font-semibold text-white">{fmt(myLineup.starterPoints, 0)}</span></div>
        </aside>
      </div>

      {/* draft grid */}
      <div className="overflow-x-auto rounded-xl ring-1 ring-slate-800">
        <div className="grid min-w-[1100px]" style={{ gridTemplateColumns: `40px repeat(${teams}, minmax(0, 1fr))` }}>
          <div className="bg-slate-900" />
          {Array.from({ length: teams }, (_, t) => (
            <div key={t} className={`truncate bg-slate-900 px-1.5 py-2 text-center text-[11px] font-semibold ${t === userTeam ? "text-emerald-400" : "text-slate-400"}`} title={bots[t]?.style}>
              {teamName(t)}
              {showLiveGrades && (
                <span className="ml-1 rounded bg-slate-800 px-1 text-[10px] font-bold text-emerald-300" title="Live grade from projected starters so far">
                  {letterGrade((results[t].starterPoints - mean) / sd)}
                </span>
              )}
            </div>
          ))}
          {Array.from({ length: rounds }, (_, r) => (
            <div key={r} className="contents">
              <div className="flex items-center justify-center border-t border-slate-800 bg-slate-900 text-[11px] text-slate-500">R{r + 1}</div>
              {Array.from({ length: teams }, (_, t) => {
                const idx = r % 2 === 0 ? r * teams + t : r * teams + (teams - 1 - t);
                const p = picks[idx] ? byId.get(picks[idx]) : null;
                const current = idx === pickIdx && phase === "live";
                return (
                  <div key={t}
                    className={`h-12 border-l border-t border-slate-800 p-1 text-[11px] leading-tight ${p ? POS_CELL[p.pos] : ""} ${current ? "ring-2 ring-inset ring-emerald-400" : ""} ${t === userTeam && !p ? "bg-emerald-500/5" : ""}`}>
                    {p ? (
                      <>
                        <div className="truncate font-semibold text-white">{p.name}</div>
                        <div className="flex items-center gap-1 text-slate-300/80">
                          {p.pos} · {roundPick(idx + 1, teams)}
                          {(() => {
                            const r = pickReaction(idx + 1, p);
                            return r.kind === "steal" ? <span className="font-bold text-emerald-300" title={`Steal: ${r.delta} picks after ADP`}>▲{r.delta}</span>
                              : r.kind === "reach" ? <span className="font-bold text-rose-300" title={`Reach: ${-r.delta} picks before ADP`}>▼{-r.delta}</span> : null;
                          })()}
                        </div>
                      </>
                    ) : <div className="text-slate-700">{roundPick(idx + 1, teams)}</div>}
                  </div>
                );
              })}
            </div>
          ))}
          {reservedRounds > 0 && (
            <>
              <div className="flex items-center justify-center border-t border-slate-800 bg-slate-900 text-[10px] text-slate-500">R{lcfg.draft_rounds - reservedRounds + 1}{reservedRounds > 1 ? `–${lcfg.draft_rounds}` : ""}</div>
              <div className="border-l border-t border-slate-800 px-2 py-2 text-[11px] text-slate-500" style={{ gridColumn: `span ${teams}` }}>
                Reserved for {reserved.map((x) => x.slot).join(" and ")}: every team fills these slots late; kickers and defenses aren&apos;t projected.
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
