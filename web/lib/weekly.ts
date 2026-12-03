/**
 * Weekly start/sit: ESPN's projection for this week (scored with the league's own rules), this week's
 * matchup, bye and injury status, then the best legal lineup compared with the one the manager has set.
 *
 * Injury rule: nobody who is out, doubtful, or hurt with no projected points is ever put in a lineup.
 */
import { pointsPerGame } from "./engine";
import { resolveRoster } from "./rosters";
import { type Valued, lineupSlots } from "./trade";
import type { ImportedLeague, LeagueConfig, RankedPlayer, StatLine } from "./types";
import { STAT_KEYS } from "./types";

/** Response of GET /api/week */
export interface WeekData {
  season: number;
  week: number;
  offseason: boolean;
  generatedAt?: string;
  /** keyed by team abbreviation (board style, e.g. "WAS") */
  teams: Record<string, { opp: string | null; home: boolean; kickoff: number | null; bye: boolean }>;
  /** keyed by ESPN player id; proj is a stat line in STAT_KEYS order; part = what's hurt ("Hamstring") */
  players: Record<string, { team: string; inj: string | null; part?: string; proj: number[] | null }>;
  /** team -> remaining weeks: "DAL" (home vs), "@DAL" (away at) or "BYE" */
  upcoming?: Record<string, Record<string, string>>;
}

export interface WeeklyPlayer {
  p: RankedPlayer;
  pts: number;
  /** espn = ESPN weekly projection; estimate = rest-of-season average (no weekly projection); out = won't play */
  source: "espn" | "estimate" | "out";
  /** why he won't play, in plain words ("on bye", "out", "not expected to play") */
  outWhy: string | null;
  opp: string | null;
  home: boolean;
  kickoff: number | null;
  bye: boolean;
  status: string | null;
  part: string | null;
}

/** One name for each status, whether it came from ESPN or Sleeper. */
const STATUS: Record<string, string> = {
  QUESTIONABLE: "Questionable", DOUBTFUL: "Doubtful", OUT: "Out", INJURY_RESERVE: "IR", IR: "IR", SUSPENSION: "Suspended", PUP: "PUP", NA: "NA",
  Questionable: "Questionable", Doubtful: "Doubtful", Out: "Out", Suspended: "Suspended", Sus: "Suspended",
};
const SEVERITY: Record<string, number> = { Questionable: 1, Doubtful: 2, Out: 3, NA: 3, Suspended: 4, PUP: 4, IR: 4 };
const severity = (s: string | null | undefined) => (s ? SEVERITY[STATUS[s] ?? ""] ?? 0 : 0);
export const worstStatus = (a: string | null, b: string | null) => (severity(b) > severity(a) ? b : a);

/** Human label for an injury status from ESPN or Sleeper. */
export function statusLabel(s: string | null): string | null {
  if (!s) return null;
  const map: Record<string, string> = { Questionable: "Q", Doubtful: "D", Out: "OUT", Suspended: "SUSP" };
  const n = STATUS[s] ?? s;
  return map[n] ?? n;
}

const noPoints = (line: number[] | null | undefined) => !line || line.every((x) => !x);

/** ESPN's numbers for this player in this exact league, from the last roster refresh. */
export interface OwnWeek { proj: number | null; inj?: string | null; /** read after the /api/week snapshot */ newer: boolean }

/**
 * This week's status. ESPN's live answer wins. The weekly board is only a fallback, because it can be days old.
 */
function currentStatus(p: RankedPlayer, week: WeekData, own?: OwnWeek): string | null {
  const e = p.espnId ? week.players[String(p.espnId)] : undefined;
  const saved = p.injury && p.injury !== "Active" ? p.injury : null;
  let s: string | null;
  if (e) s = e.inj ?? (noPoints(e.proj) ? saved : null); // ESPN says healthy and projects points: he's healthy
  else s = own?.inj !== undefined ? own.inj : saved;
  if (own?.newer && own.inj) s = worstStatus(s, own.inj);
  return s ? STATUS[s] ?? s : null;
}

export function weeklyValue(p: RankedPlayer, week: WeekData, cfg: LeagueConfig, own?: OwnWeek): WeeklyPlayer {
  const e = p.espnId ? week.players[String(p.espnId)] : undefined;
  const m = week.teams[e?.team || p.team];
  const status = currentStatus(p, week, own);
  const base = {
    p, opp: m?.opp ?? null, home: !!m?.home, kickoff: m?.kickoff ?? null, bye: !!m?.bye, status,
    part: status ? e?.part ?? p.injuryPart ?? null : null, outWhy: null as string | null,
  };
  const out = (why: string): WeeklyPlayer => ({ ...base, pts: 0, source: "out", outWhy: why });
  if (m?.bye) return out("on bye");
  if (!m || !m.opp) return out("no game this week");
  const sev = severity(status);
  if (sev >= 3) return out(status === "IR" ? "on injured reserve" : status === "Suspended" ? "suspended" : "out");
  if (sev === 2) return out("doubtful, so not expected to play");

  // Our live line, scored by the league's rules; and ESPN's own number for this league when it isn't out of date.
  // A saved number from before he got hurt (or got healthy again) must not beat today's.
  const live = e?.proj
    ? Math.max(0, pointsPerGame(Object.fromEntries(STAT_KEYS.map((k, i) => [k, e.proj![i] ?? 0])) as StatLine, p.pos, cfg.scoring)) : null;
  const exact = own?.proj ?? null;
  const flipped = live != null && exact != null && (live < 0.5) !== (exact < 0.5);
  const pts = exact != null && (own!.newer || !flipped) ? Math.max(0, exact) : live;
  if (status && (pts == null || pts < 0.5)) return { ...out("hurt and projected for 0 points"), status: "Doubtful" }; // same label as the rest of the app
  if (pts != null) return { ...base, pts, source: "espn" };
  const ros = p.cur.espnRosPpg ?? (p.g26 > 0 ? p.cur.ppg26 : 0);
  return { ...base, pts: Math.max(0, ros), source: "estimate" };
}

/**
 * The board with today's injury news, so trades, waivers, rosters, rankings and odds all see it.
 * The board file itself is only rebuilt once a week.
 */
export function withLiveInjuries(board: RankedPlayer[], week: WeekData): RankedPlayer[] {
  const espnRos = board.some((p) => p.cur.espnRosPpg != null);
  return board.map((p) => {
    if (p.rookie) return p;
    const e = p.espnId ? week.players[String(p.espnId)] : undefined;
    let injury = currentStatus(p, week);
    // Tagged questionable but projected for nothing this week: treat him as doubtful everywhere
    const m = week.teams[e?.team || p.team];
    if (injury === "Questionable" && m?.opp && e && noPoints(e.proj)) injury = "Doubtful";
    // On IR and ESPN projects nothing in any remaining week: his season is over, whatever he averaged before
    const done = espnRos && p.cur.espnRosPpg == null && severity(injury) >= 3;
    if (injury === p.injury && !done) return p;
    return { ...p, injury, injuryPart: injury ? e?.part ?? p.injuryPart : null, cur: done ? { ...p.cur, espnRosPpg: 0 } : p.cur };
  });
}

export interface StartSitPlan {
  slots: {
    slot: string; x: WeeklyPlayer | null; started: boolean; locked: boolean; tossUp: WeeklyPlayer | null;
    /** for a questionable starter: who to swap in if he's ruled out */
    backup: WeeklyPlayer | null; risky: boolean;
  }[];
  bench: WeeklyPlayer[];
  bestTotal: number;
  /** total of the QB/RB/WR/TE starters currently set on the platform (null if unknown) */
  currentTotal: number | null;
  start: WeeklyPlayer[];
  sit: WeeklyPlayer[];
}

export const eligibleFor = (slot: string, p: RankedPlayer, cfg: LeagueConfig) =>
  slot === "SFLEX" || (slot === "FLEX" ? cfg.flex_eligible.includes(p.pos) : p.pos === slot);

/**
 * Best lineup for the week. Players whose game has kicked off can't move: if they're starting they stay in,
 * if they're on the bench they stay out. Players who won't play are never picked: the spot is left empty.
 */
export function planWeek(roster: WeeklyPlayer[], currentStarters: Set<string> | null, cfg: LeagueConfig, now: number): StartSitPlan {
  const kicked = (w: WeeklyPlayer) => w.kickoff != null && w.kickoff <= now;
  const LOCK_BONUS = 10_000;
  const stuck = (w: WeeklyPlayer) => kicked(w) && !!currentStarters?.has(w.p.id);
  // Projections aren't exact enough to act on a fraction of a point: keep the starter you have unless the gain is
  // real, and ask for more before swapping in someone who's questionable
  const lean = (w: WeeklyPlayer) => (currentStarters?.has(w.p.id) ? 0.75 : w.status ? -1.25 : 0);
  const candidates: Valued[] = roster
    .filter((w) => stuck(w) || (w.source !== "out" && !(kicked(w) && currentStarters)))
    .map((w) => ({ p: w.p, v: w.pts + (stuck(w) ? LOCK_BONUS : 0) + lean(w) }));
  const byId = new Map(roster.map((w) => [w.p.id, w]));
  const slots: StartSitPlan["slots"] = lineupSlots(candidates, cfg).map(({ slot, x }) => {
    const w = x ? byId.get(x.p.id)! : null;
    return { slot, x: w, started: !!w && !!currentStarters?.has(w.p.id), locked: !!w && kicked(w), tossUp: null, backup: null, risky: false };
  });
  const inLineup = new Set(slots.flatMap((s) => (s.x ? [s.x.p.id] : [])));
  const bench = roster.filter((w) => !inLineup.has(w.p.id)).sort((a, b) => b.pts - a.pts);

  const spoken = new Set<string>(); // one backup can only cover one spot
  const usable = bench.filter((b) => !kicked(b) && b.source !== "out");
  for (const s of slots) {
    if (!s.x || s.locked) continue;
    const x = s.x;
    const options = usable.filter((b) => eligibleFor(s.slot, b.p, cfg));
    // Close calls: the best eligible bench player within 1.5 points of a starter
    if (options[0] && x.pts - options[0].pts < 1.5) s.tossUp = options[0];
    if (x.status) {
      // He might still be ruled out: best healthy replacement, ideally one whose game starts no earlier
      s.risky = true;
      const healthy = options.filter((b) => !b.status && !spoken.has(b.p.id));
      s.backup = healthy.find((b) => (b.kickoff ?? 0) >= (x.kickoff ?? 0)) ?? healthy[0] ?? options.find((b) => !spoken.has(b.p.id)) ?? null;
      if (s.backup) spoken.add(s.backup.p.id);
    }
  }

  const bestTotal = slots.reduce((t, s) => t + (s.x?.pts ?? 0), 0);
  let currentTotal: number | null = null;
  let start: WeeklyPlayer[] = [];
  let sit: WeeklyPlayer[] = [];
  if (currentStarters && currentStarters.size) {
    const current = roster.filter((w) => currentStarters.has(w.p.id));
    currentTotal = current.reduce((t, w) => t + w.pts, 0);
    start = slots.flatMap((s) => (s.x && !s.started ? [s.x] : [])).sort((a, b) => b.pts - a.pts);
    sit = current.filter((w) => !inLineup.has(w.p.id)).sort((a, b) => a.pts - b.pts);
  }
  return { slots, bench, bestTotal, currentTotal, start, sit };
}

type WeekExtra = NonNullable<NonNullable<ImportedLeague["rosters"]>[number]["week"]>["players"][number];
export interface TeamPlan extends StartSitPlan {
  hasStarters: boolean;
  /** set kicker and D/ST with ESPN's projection (ESPN leagues) */
  extras: WeekExtra[];
  exact: boolean;
}

/** One team's week: Start/Sit, Rosters and This week all use this, so they can't disagree. */
export function teamPlan(
  league: ImportedLeague, managerId: string, maps: { byId: Map<string, RankedPlayer>; byEspn: Map<string, RankedPlayer> },
  data: WeekData, cfg: LeagueConfig, now: number,
): TeamPlan | null {
  const r = league.rosters?.find((x) => x.managerId === managerId);
  if (!r) return null;
  // ESPN leagues: use ESPN's own numbers for this exact league, so totals match the ESPN app (kicker and D/ST included)
  const wk = r.week?.w === data.week ? r.week : null;
  const newer = !!league.fetchedAt && Date.parse(league.fetchedAt) > Date.parse(data.generatedAt ?? "");
  const own = new Map((wk?.players ?? []).map((x) => [x.id, { proj: x.proj, inj: x.inj, newer }]));
  const extras = (wk?.players ?? []).filter((x) => (x.pos === "K" || x.pos === "DEF") && x.slot !== 20 && x.slot !== 21);
  const extraPts = extras.reduce((a, x) => a + (x.proj ?? 0), 0);
  const roster = resolveRoster(r, maps.byId, maps.byEspn).map((p) => weeklyValue(p, data, cfg, p.espnId ? own.get(String(p.espnId)) : undefined));
  const starters = r.starters ? new Set(r.starters.map((id) => (r.idType === "espn" ? maps.byEspn.get(id) : maps.byId.get(id))?.id).filter((x): x is string => !!x)) : null;
  const plan = planWeek(roster, starters, cfg, now);
  return {
    ...plan, bestTotal: plan.bestTotal + extraPts, currentTotal: plan.currentTotal == null ? null : plan.currentTotal + extraPts,
    hasStarters: !!r.starters, extras, exact: !!wk,
  };
}
