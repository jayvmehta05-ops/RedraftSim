"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ImportedLeague, LeagueConfig, RankedPlayer } from "@/lib/types";
import { POSITIONS } from "@/lib/types";
import { roundPick } from "@/lib/engine";
import { BOT_PROFILES, botPick, countPositions, mulberry32, openStarterSlots, optimalLineup, scoreCandidates, simRounds, type Scored } from "@/lib/draft";
import { simulateAvailability } from "@/lib/draftSim";
import { statusLabel } from "@/lib/weekly";
import { PosBadge, fmt } from "./ui";

const API = "https://api.sleeper.app/v1";
const POLL_MS = 5000;
const SAVE_KEY = "redraft27.liveDraft";
const OTHER = "other:"; // a pick that isn't on the board (kicker, defense, deep sleeper)

interface SleeperDraft {
  draft_id: string;
  status: string; // pre_draft | drafting | complete | paused
  type: string;   // snake | linear | auction
  season?: string;
  settings: { teams: number; rounds: number; reversal_round?: number };
  draft_order?: Record<string, number> | null;
  metadata?: { name?: string };
}
interface SleeperPick {
  player_id: string;
  pick_no: number;
  round: number;
  draft_slot: number;
  metadata?: { first_name?: string; last_name?: string; position?: string };
}
/** sleeper: follows the real draft. manual: you tap picks as they happen (ESPN and anything else). practice: bots pick. */
type Session =
  | { kind: "sleeper"; id: string; slot: number | null }
  | { kind: "manual" | "practice"; teams: number; slot: number; picks: string[]; seed: number };
interface Pick { id: string; name: string; pos: string; slot: number }

/** Seat (1-based) on the clock for a 0-based pick number, including third-round-reversal drafts. */
function seatAt(idx: number, teams: number, type = "snake", reversal = 0): number {
  const round = Math.floor(idx / teams) + 1;
  const n = idx % teams;
  let back = type !== "linear" && round % 2 === 0;
  if (type !== "linear" && reversal > 1 && round >= reversal) back = !back;
  return back ? teams - n : n + 1;
}

/** The draft's number from a pasted link (sleeper.com/draft/nfl/123?…) or the bare number. */
const draftIdFrom = (s: string) => /draft\/(?:nfl\/)?(\d{6,})/.exec(s)?.[1] ?? /\d{6,}/.exec(s)?.[0] ?? null;

async function getDraft(id: string): Promise<SleeperDraft | null> {
  const r = await fetch(`${API}/draft/${id}`);
  const d = r.ok ? ((await r.json()) as SleeperDraft | null) : null;
  return d?.draft_id ? d : null;
}

/** Keep it open during a real draft: it tracks every pick and says who to take. */
export default function LiveDraft({ board, cfg, league, myManager }: {
  board: RankedPlayer[]; cfg: LeagueConfig; league: ImportedLeague | null; myManager: string | null;
}) {
  const [session, setSession] = useState<Session | null>(null);
  useEffect(() => {
    // A reload or a locked phone must not lose your place mid-draft
    try {
      const s = JSON.parse(localStorage.getItem(SAVE_KEY) ?? "null") as Session | null;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (s?.kind) setSession(s);
    } catch { /* storage unavailable */ }
  }, []);
  const save = (s: Session | null) => {
    setSession(s);
    try { if (s) localStorage.setItem(SAVE_KEY, JSON.stringify(s)); else localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ }
  };
  if (!session) return <Setup cfg={cfg} league={league} myManager={myManager} onStart={save} />;
  if (session.kind === "sleeper") return <SleeperRoom key={session.id} board={board} cfg={cfg} session={session} onChange={save} />;
  return <TapRoom key={session.seed} board={board} cfg={cfg} session={session} onChange={save} />;
}

// ------------------------------------------------------------------ setup
function Setup({ cfg, league, myManager, onStart }: {
  cfg: LeagueConfig; league: ImportedLeague | null; myManager: string | null; onStart: (s: Session) => void;
}) {
  const [how, setHow] = useState<"sleeper" | "manual" | "practice" | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [found, setFound] = useState<SleeperDraft[]>([]);
  const [teams, setTeams] = useState(cfg.teams);
  const sleeperId = league?.provider === "sleeper" ? league.leagueId : null;

  // Imported Sleeper league: find its upcoming draft, so there's no link to copy
  useEffect(() => {
    if (!sleeperId) return;
    let stop = false;
    fetch(`${API}/league/${sleeperId}/drafts`).then((r) => r.json())
      .then((ds) => { if (!stop && Array.isArray(ds)) setFound(ds.filter((d: SleeperDraft) => d.status !== "complete")); })
      .catch(() => { /* paste a link instead */ });
    return () => { stop = true; };
  }, [sleeperId]);

  const open = (d: SleeperDraft) => onStart({ kind: "sleeper", id: d.draft_id, slot: (myManager && d.draft_order?.[myManager]) || null });
  const connect = async () => {
    const id = draftIdFrom(input);
    if (!id) { setError("Paste the link to your Sleeper draft."); return; }
    setBusy(true);
    setError(null);
    try {
      const d = await getDraft(id);
      if (d) open(d); else setError("Sleeper doesn't have that draft. Open the draft in Sleeper, tap Share and copy the link.");
    } catch {
      setError("Couldn't reach Sleeper. Check your connection and try again.");
    }
    setBusy(false);
  };

  const options = [
    { id: "sleeper" as const, title: "Sleeper draft", what: "Picks fill in by themselves." },
    { id: "manual" as const, title: "ESPN, Yahoo or in person", what: "Tap each player as he's picked." },
    { id: "practice" as const, title: "Try a pretend draft", what: "See how it works. Computer teams pick around you." },
  ];
  return (
    <section className="mx-auto max-w-xl space-y-3">
      <h2 className="text-2xl font-bold tracking-tight text-white">Draft helper</h2>
      <p className="text-sm text-slate-400">Keep this open during your draft. It tracks who&apos;s gone and tells you who to take.</p>
      {found.map((d) => (
        <button key={d.draft_id} onClick={() => open(d)} className="w-full rounded-xl bg-emerald-500 p-4 text-left text-slate-950">
          <div className="font-bold">{d.status === "drafting" ? "Your draft is live: join it" : "Open your league's draft"}</div>
          <div className="text-sm">{d.metadata?.name ?? league?.name} {d.season}</div>
        </button>
      ))}
      {options.map((o) => (
        <div key={o.id} className={`overflow-hidden rounded-xl bg-slate-900 ring-1 ${how === o.id ? "ring-emerald-500/60" : "ring-slate-800"}`}>
          <button onClick={() => { setHow(how === o.id ? null : o.id); setError(null); }} aria-expanded={how === o.id} className="block w-full p-4 text-left">
            <div className="font-semibold text-white">{o.title}</div>
            <div className="mt-0.5 text-sm text-slate-400">{o.what}</div>
          </button>
          {how === o.id && o.id === "sleeper" && (
            <form className="space-y-2 px-4 pb-4" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
              <label className="block text-sm text-slate-300">
                Paste your draft link
                <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="sleeper.com/draft/nfl/…" autoCapitalize="off" autoCorrect="off"
                  className="mt-1 w-full rounded-lg bg-slate-800 px-3 py-2.5 text-white ring-1 ring-slate-700 placeholder:text-slate-500" />
              </label>
              <p className="text-xs text-slate-500">In Sleeper, open the draft and copy its link. Mock drafts work too.</p>
              {error && <p className="text-sm text-rose-300">{error}</p>}
              <button disabled={busy || !input.trim()} className="w-full rounded-lg bg-emerald-500 py-2.5 text-sm font-bold text-slate-950 disabled:bg-slate-800 disabled:text-slate-500">{busy ? "Finding it…" : "Follow this draft"}</button>
            </form>
          )}
          {how === o.id && o.id !== "sleeper" && (
            <div className="space-y-3 px-4 pb-4">
              <label className="flex items-center gap-2 text-sm text-slate-300">
                Teams
                <select value={teams} onChange={(e) => setTeams(Number(e.target.value))} className="rounded-lg bg-slate-800 px-3 py-2 text-white ring-1 ring-slate-700">
                  {Array.from({ length: 17 }, (_, i) => i + 4).map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
              <SeatPicker teams={teams} onPick={(slot) => onStart({ kind: o.id as "manual" | "practice", teams, slot, picks: [], seed: Date.now() })} />
            </div>
          )}
        </div>
      ))}
    </section>
  );
}

function SeatPicker({ teams, onPick }: { teams: number; onPick: (n: number) => void }) {
  return (
    <div>
      <div className="text-sm text-slate-300">Which pick do you have in round 1?</div>
      <div className="mt-2 grid grid-cols-5 gap-2">
        {Array.from({ length: teams }, (_, i) => i + 1).map((n) => (
          <button key={n} onClick={() => onPick(n)} className="rounded-lg bg-slate-800 py-2.5 text-sm font-bold text-white ring-1 ring-slate-700 hover:bg-emerald-500 hover:text-slate-950">{n}</button>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Sleeper: follows the real draft
function SleeperRoom({ board, cfg, session, onChange }: {
  board: RankedPlayer[]; cfg: LeagueConfig; session: Extract<Session, { kind: "sleeper" }>; onChange: (s: Session | null) => void;
}) {
  const [draft, setDraft] = useState<SleeperDraft | null>(null);
  const [raw, setRaw] = useState<SleeperPick[]>([]);
  const [offline, setOffline] = useState(false);
  const { id } = session;
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    const load = async () => {
      if (running) return;
      running = true;
      if (timer) clearTimeout(timer);
      let done = false;
      try {
        const [d, p] = await Promise.all([getDraft(id), fetch(`${API}/draft/${id}/picks`).then((r) => r.json())]);
        if (stop) return;
        if (!d || !Array.isArray(p)) throw new Error("bad response");
        setDraft(d);
        setRaw((p as SleeperPick[]).sort((a, b) => a.pick_no - b.pick_no));
        setOffline(false);
        done = d.status === "complete";
      } catch {
        if (stop) return;
        setOffline(true); // one dropped request must not freeze the board mid-draft
      } finally {
        running = false;
      }
      if (!done) timer = setTimeout(load, POLL_MS);
    };
    const onBack = () => { if (document.visibilityState === "visible") void load(); }; // phone unlocked: catch up now
    void load();
    document.addEventListener("visibilitychange", onBack);
    return () => { stop = true; if (timer) clearTimeout(timer); document.removeEventListener("visibilitychange", onBack); };
  }, [id]);

  const picks = useMemo<Pick[]>(() => raw.map((p) => ({
    id: p.player_id, slot: p.draft_slot, pos: p.metadata?.position ?? "",
    name: `${p.metadata?.first_name ?? ""} ${p.metadata?.last_name ?? ""}`.trim() || "Unknown player",
  })), [raw]);

  if (!draft) {
    return (
      <div className="mx-auto max-w-xl rounded-xl bg-slate-900 p-6 text-sm text-slate-400 ring-1 ring-slate-800">
        {offline ? "Can't reach Sleeper. Trying again…" : "Opening your draft…"}
        <button onClick={() => onChange(null)} className="mt-3 block rounded-lg bg-slate-800 px-4 py-2 font-semibold text-slate-200">Back</button>
      </div>
    );
  }
  const teams = draft.settings.teams;
  if (!session.slot || session.slot > teams) {
    return <div className="mx-auto max-w-xl rounded-xl bg-slate-900 p-4 ring-1 ring-slate-800"><SeatPicker teams={teams} onPick={(slot) => onChange({ ...session, slot })} /></div>;
  }
  return (
    <Room board={board} cfg={cfg} teams={teams} rounds={draft.settings.rounds} slot={session.slot} picks={picks}
      type={draft.type} reversal={draft.settings.reversal_round} title={draft.metadata?.name || "Sleeper draft"}
      state={draft.status === "complete" ? "done" : draft.status === "drafting" ? "live" : draft.status === "paused" ? "paused" : "waiting"}
      notice={offline ? "Lost connection to Sleeper. Trying again…" : draft.type === "auction" ? "This is an auction, so ignore the pick order: use the list as a ranking." : null}
      onSeat={() => onChange({ ...session, slot: null })} onExit={() => onChange(null)} />
  );
}

// ------------------------------------------------------------------ manual and practice
function TapRoom({ board, cfg, session, onChange }: {
  board: RankedPlayer[]; cfg: LeagueConfig; session: Extract<Session, { picks: string[] }>; onChange: (s: Session | null) => void;
}) {
  const { teams, slot, picks: ids, kind, seed } = session;
  const practice = kind === "practice";
  const tcfg = useMemo(() => ({ ...cfg, teams }), [cfg, teams]);
  // Practice skips the kicker and defense rounds: bots have nobody to pick there
  const rounds = practice ? simRounds(tcfg, board.length).rounds : cfg.draft_rounds;
  const byId = useMemo(() => new Map(board.map((p) => [p.id, p])), [board]);
  const picks = useMemo<Pick[]>(() => ids.map((id, i) => {
    const p = byId.get(id);
    return { id, slot: seatAt(i, teams), name: p?.name ?? (id.startsWith(OTHER) ? "Kicker, defense or other" : "Player"), pos: p?.pos ?? "" };
  }), [ids, byId, teams]);
  const done = ids.length >= teams * rounds;
  const seat = seatAt(ids.length, teams);
  const add = (id: string) => { if (!done) onChange({ ...session, picks: [...ids, id] }); };

  const bot = useRef(add);
  useEffect(() => { bot.current = add; });
  useEffect(() => {
    if (!practice || done || seat === slot) return;
    const t = setTimeout(() => {
      const gone = new Set(ids);
      const roster = picks.filter((p) => p.slot === seat).flatMap((p) => byId.get(p.id) ?? []);
      const choice = botPick({
        available: [...board].sort((a, b) => a.cur.adp - b.cur.adp).filter((p) => !gone.has(p.id)), roster,
        recent: ids.slice(-6).flatMap((id) => byId.get(id) ?? []), pickIdx: ids.length, picksLeft: rounds - roster.length, cfg: tcfg,
      }, BOT_PROFILES[(seat + seed) % BOT_PROFILES.length], mulberry32(seed + ids.length * 7919));
      if (choice) bot.current(choice.id);
    }, 500);
    return () => clearTimeout(t);
  }, [practice, done, seat, slot, ids, picks, byId, board, rounds, tcfg, seed]);

  return (
    <Room board={board} cfg={cfg} teams={teams} rounds={rounds} slot={slot} picks={picks} skillOnly={practice}
      title={practice ? "Pretend draft" : "Your draft"} state={done ? "done" : "live"}
      onPick={practice && seat !== slot ? undefined : add} practice={practice}
      onUndo={ids.length && !practice ? () => onChange({ ...session, picks: ids.slice(0, -1) }) : undefined}
      onExit={() => onChange(null)} />
  );
}

// ------------------------------------------------------------------ the draft screen, shared by all three
function why(s: Scored, cfg: LeagueConfig, mine: RankedPlayer[]): string {
  const out: string[] = [];
  const open = openStarterSlots(countPositions(mine), cfg);
  if (open[s.player.pos] > 0) out.push(`you still need ${s.player.pos === "RB" ? "an" : "a"} ${s.player.pos}`);
  else if (cfg.flex_eligible.includes(s.player.pos) && open.FLEX > 0) out.push("fills your FLEX");
  if (s.parts.value >= 3) out.push(`usually goes ${Math.round(s.parts.value)} picks earlier`);
  if (s.parts.run > 0) out.push(`${s.player.pos}s are going fast`);
  const t = (out.length ? out : ["best player left"]).slice(0, 2).join(", ");
  return t[0].toUpperCase() + t.slice(1);
}

function Room({ board, cfg, teams, rounds, slot, picks, type, reversal, title, state, notice, skillOnly, practice, onPick, onUndo, onSeat, onExit }: {
  board: RankedPlayer[]; cfg: LeagueConfig; teams: number; rounds: number; slot: number; picks: Pick[]; type?: string; reversal?: number;
  title: string; state: "waiting" | "live" | "paused" | "done"; notice?: string | null; skillOnly?: boolean; practice?: boolean;
  /** record a pick for whoever is on the clock (missing when picks come from Sleeper or a bot is picking) */
  onPick?: (id: string) => void; onUndo?: () => void; onSeat?: () => void; onExit: () => void;
}) {
  const [q, setQ] = useState("");
  const byId = useMemo(() => new Map(board.map((p) => [p.id, p])), [board]);
  const byAdp = useMemo(() => [...board].sort((a, b) => a.cur.adp - b.cur.adp), [board]);
  const rcfg = useMemo(() => ({ ...cfg, teams, draft_rounds: rounds }), [cfg, teams, rounds]);
  const idx = picks.length;
  const total = teams * rounds;
  const available = useMemo(() => { const t = new Set(picks.map((p) => p.id)); return byAdp.filter((p) => !t.has(p.id)); }, [byAdp, picks]);
  const mine = picks.filter((p) => p.slot === slot);
  const players = useMemo(() => picks.filter((p) => p.slot === slot).flatMap((p) => byId.get(p.id) ?? []), [picks, slot, byId]);

  const [upcoming, after] = useMemo(() => {
    const out: number[] = [];
    for (let i = idx; i < total && out.length < 2; i++) if (seatAt(i, teams, type, reversal) === slot) out.push(i);
    return out;
  }, [idx, total, teams, type, reversal, slot]);
  const myTurn = state !== "done" && upcoming === idx;

  // Kickers and defenses aren't ranked here: save the last picks for the ones your league needs
  const special = skillOnly ? 0 : Math.max(0, (cfg.roster.K ?? 0) + (cfg.roster.DST ?? 0) - mine.filter((p) => !byId.has(p.id)).length);
  const picksLeft = rounds - mine.length;
  const specialNow = state !== "done" && special > 0 && picksLeft <= special;

  // Chance each player lasts. On the clock: until my next pick. Waiting: until it's my turn.
  const target = myTurn ? after : upcoming;
  const odds = useMemo(() => {
    if (state === "done" || target == null || type === "auction") return null;
    const bots = Array.from({ length: teams }, (_, i) => BOT_PROFILES[i % BOT_PROFILES.length]);
    return simulateAvailability({ byAdp, picks: picks.map((p) => p.id), byId, bots, cfg: rcfg, teams, rounds }, myTurn ? idx + 1 : idx, target, slot - 1,
      available.slice(0, 70), 60, idx * 7919 + 13);
  }, [state, target, type, teams, byAdp, picks, byId, rcfg, rounds, myTurn, idx, slot, available]);
  const suggestions = useMemo(() => {
    if (state === "done" || specialNow || !available.length) return [];
    // Waiting: no use naming players who'll be gone before my turn
    const pool = myTurn || !odds ? available : available.filter((p) => (odds.get(p.id) ?? 1) >= 0.25);
    return scoreCandidates({
      available: pool.length ? pool : available, roster: players, cfg: rcfg, pickIdx: upcoming ?? idx,
      recent: picks.slice(-6).flatMap((p) => byId.get(p.id) ?? []), picksLeft: Math.max(1, picksLeft - special),
    }).sort((a, b) => b.score - a.score).slice(0, 5);
  }, [state, specialNow, available, players, rcfg, upcoming, idx, picks, byId, picksLeft, special, myTurn, odds]);
  const lasts = (p: RankedPlayer) => {
    const o = odds?.get(p.id);
    if (o == null || target == null) return "";
    const at = roundPick(target + 1, teams);
    if (!myTurn) return ` · ${Math.round(o * 100)}% chance he's there at ${at}`;
    return o < 0.1 ? " · won't last to your next pick" : ` · ${Math.round(o * 100)}% chance he's still there at ${at}`;
  };

  const needle = q.trim().toLowerCase();
  const list = available.filter((p) => !needle || p.name.toLowerCase().includes(needle)).slice(0, needle ? 12 : 8);
  const lineup = useMemo(() => optimalLineup(players, cfg), [players, cfg]);
  const counts = countPositions(players);
  const wait = upcoming != null ? upcoming - idx : null;
  const pick = (id: string) => { onPick?.(id); setQ(""); };
  const btn = myTurn ? (practice ? "Draft" : "I took him") : "Picked";

  return (
    <section className="space-y-4" data-noswipe-page="">
      <div className={`rounded-2xl p-4 ring-1 ${myTurn ? "bg-emerald-500 text-slate-950 ring-emerald-400" : "bg-slate-900 text-white ring-slate-800"}`} aria-live="polite">
        <div className="text-2xl font-black tracking-tight">
          {state === "done" ? "Draft done" : state === "waiting" && !idx ? "Draft hasn't started" : state === "paused" ? "Draft is paused"
            : myTurn ? "Your pick!" : wait == null ? "You have no picks left" : wait === 1 ? "You're next" : `${wait} picks until you`}
        </div>
        <div className={`mt-0.5 text-sm ${myTurn ? "text-slate-900" : "text-slate-400"}`}>
          {title}{state !== "done" ? ` · pick ${roundPick(Math.min(idx + 1, total), teams)}` : ""} · you pick {slot}{slot === 1 ? "st" : slot === 2 ? "nd" : slot === 3 ? "rd" : "th"}
        </div>
        <div className="mt-3 flex flex-wrap gap-2 text-sm font-semibold">
          {onUndo && <button onClick={onUndo} className="rounded-lg bg-slate-800 px-3 py-2 text-slate-200">Undo last pick</button>}
          {onSeat && state !== "done" && <button onClick={onSeat} className="rounded-lg bg-slate-800 px-3 py-2 text-slate-200">Not pick {slot}?</button>}
          <button onClick={onExit} className="rounded-lg bg-slate-800 px-3 py-2 text-slate-200">{state === "done" ? "Start over" : "Leave"}</button>
        </div>
      </div>
      {notice && <p className="rounded-xl bg-amber-500/10 px-4 py-3 text-sm text-amber-200 ring-1 ring-amber-500/30">{notice}</p>}

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="space-y-4">
          {specialNow && <p className="rounded-xl bg-sky-500/10 p-4 text-sm text-sky-100 ring-1 ring-sky-500/30">Use your last {picksLeft <= 1 ? "pick" : `${picksLeft} picks`} on {special > 1 ? "a kicker and a defense" : "the kicker or defense you still need"}. Look for an easy Week 1 opponent: the difference between them is small.</p>}
          {suggestions.length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-bold text-white">{myTurn ? "Take one of these" : "Who to take when it's your turn"}</h3>
              <ol className="space-y-2">
                {suggestions.map((s, i) => {
                  const p = s.player;
                  return (
                    <li key={p.id} className={`flex items-center gap-3 rounded-xl p-3 ring-1 ${i === 0 ? "bg-emerald-500/10 ring-emerald-500/40" : "bg-slate-900 ring-slate-800"}`}>
                      <PosBadge pos={p.pos} rank={p.cur.posRank} />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-1.5 font-semibold text-white">
                          {p.name}<span className="text-xs font-normal text-slate-500">{p.team}</span>
                          {p.injury && !["Active", "Questionable", "Doubtful"].includes(p.injury) && <span className="rounded bg-red-500/20 px-1 text-[10px] font-bold text-red-300">{statusLabel(p.injury)}{p.injuryPart ? ` · ${p.injuryPart}` : ""}</span>}
                        </div>
                        <div className="text-sm text-slate-400">{why(s, cfg, players)}</div>
                        <div className="text-xs text-slate-500">
                          {fmt(p.cur.ppg)} pts a game{lasts(p)}
                        </div>
                      </div>
                      {onPick && <button onClick={() => pick(p.id)} className="shrink-0 rounded-lg bg-emerald-500 px-3 py-2.5 text-sm font-bold text-slate-950">{btn}</button>}
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
          {state !== "done" && (
            <div>
              <h3 className="mb-2 text-sm font-bold text-white">{onPick ? (myTurn ? "Or pick someone else" : "Who just got picked?") : "Best players left"}</h3>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a name" aria-label="Find a player" autoComplete="off" autoCorrect="off"
                className="w-full rounded-lg bg-slate-900 px-3 py-2.5 text-white ring-1 ring-slate-700 placeholder:text-slate-500" />
              <div className="mt-2 overflow-hidden rounded-xl ring-1 ring-slate-800">
                {list.map((p) => (
                  <div key={p.id} className="flex items-center gap-3 border-b border-slate-800/70 bg-slate-950 px-3 py-2 last:border-0">
                    <PosBadge pos={p.pos} />
                    <span className="min-w-0 flex-1 truncate text-white">{p.name} <span className="text-xs text-slate-500">{p.team}</span></span>
                    {onPick && <button onClick={() => pick(p.id)} className="shrink-0 rounded-lg bg-slate-800 px-3 py-2 text-sm font-semibold text-emerald-300">{btn}</button>}
                  </div>
                ))}
                {!list.length && <p className="bg-slate-950 px-3 py-3 text-sm text-slate-500">Nobody left by that name.</p>}
                {onPick && !practice && (
                  <button onClick={() => pick(`${OTHER}${idx}`)} className="w-full bg-slate-900 px-3 py-3 text-left text-sm font-semibold text-slate-300">Kicker, defense or someone not listed</button>
                )}
              </div>
            </div>
          )}
        </div>

        <aside className="space-y-4">
          <div className="rounded-xl bg-slate-900/60 p-4 ring-1 ring-slate-800">
            <h3 className="mb-2 text-sm font-bold text-white">Your team</h3>
            {lineup.slots.map((s, i) => (
              <div key={i} className="flex items-center gap-2 py-1 text-sm">
                <span className="w-12 text-xs font-bold text-slate-500">{s.slot}</span>
                <span className={s.player ? "truncate text-white" : "text-slate-600"}>{s.player?.name ?? "Open"}</span>
              </div>
            ))}
            {lineup.bench.length > 0 && <p className="mt-2 text-xs text-slate-400">Bench: {lineup.bench.map((p) => p.name).join(", ")}</p>}
            <div className="mt-3 grid grid-cols-4 gap-1 text-center text-xs">
              {POSITIONS.map((p) => <div key={p} className="rounded bg-slate-800/60 py-1 text-slate-400">{p} <span className="font-semibold text-white">{counts[p]}</span></div>)}
            </div>
          </div>
          <div className="rounded-xl bg-slate-900/60 p-4 ring-1 ring-slate-800">
            <h3 className="mb-2 text-sm font-bold text-white">Last picks</h3>
            {idx === 0 && <p className="text-sm text-slate-500">None yet.</p>}
            {picks.slice(-8).map((p, i, a) => ({ p, no: idx - a.length + i + 1 })).reverse().map(({ p, no }) => (
              <div key={no} className="flex items-center gap-2 py-0.5 text-sm">
                <span className="w-11 text-xs tabular-nums text-slate-500">{roundPick(no, teams)}</span>
                <span className={`flex-1 truncate ${p.slot === slot ? "font-semibold text-emerald-300" : "text-slate-200"}`}>{p.name}</span>
                <span className="text-xs text-slate-500">{p.pos}</span>
              </div>
            ))}
          </div>
        </aside>
      </div>
    </section>
  );
}
