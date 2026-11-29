/**
 * Draft strategy lab: simulate full drafts from your slot with your team following a strategy, against the
 * same bots the mock draft uses, and compare the projected starting lineups each strategy produces.
 *
 * Fairness: simulation i uses the same seed (same bot lineup, same random draws) for every strategy, so
 * differences come from the strategy rather than luck ("common random numbers").
 *
 * Realism: after each draft we also play out a season. Every drafted player gets a random real-world result
 * (some bust, some break out, some miss games hurt), by position: RBs get hurt and bust more than WRs, which is
 * the whole argument behind Zero RB / Hero RB. A player's result is the same in every strategy's version of
 * simulation i, so a strategy only wins by drafting better, not by luck. Teams are scored on what their best
 * lineup actually scored (managers swap injured starters for bench players), so depth counts.
 */
import { type BotTuning, tuneBot } from "./botTuning";
import {
  BOT_PROFILES, type BotProfile, botPick, countPositions, mulberry32, optimalLineup, scoreCandidates, teamOnClock,
  teamPickIndices, type Counts,
} from "./draft";
import type { LeagueConfig, Pos, RankedPlayer } from "./types";

export interface Strategy {
  id: string;
  label: string;
  desc: string;
  /** adjustment (in "picks") added to the normal pick score for a player at `pos` */
  adjust: (pos: Pos, round: number, c: Counts) => number;
}

/**
 * The strategies fantasy analysts actually argue about (FantasyPros, Footballguys, RotoWire, Establish The Run).
 * `plan` is the plain-English version shown with results.
 */
export const STRATEGIES: (Strategy & { plan: string })[] = [
  { id: "bpa", label: "Best available", desc: "Take the site's top suggestion every pick",
    plan: "Don't force a position: take the best player left each pick.", adjust: () => 0 },
  { id: "hero_rb", label: "Hero RB", desc: "One star RB early, then WR/TE until round 6",
    plan: "Take one star running back early, then receivers and a tight end, and wait on more running backs until round 6.",
    adjust: (p, r, c) => (p === "RB" ? (c.RB === 0 && r <= 2 ? 6 : c.RB >= 1 && r <= 6 ? -25 : 0) : 0) },
  { id: "zero_rb", label: "Zero RB", desc: "No RBs in rounds 1–5; load up on WR/TE",
    plan: "Skip running backs for the first 5 rounds, load up on receivers, then grab lots of cheap running backs later.",
    adjust: (p, r) => (p === "RB" && r <= 5 ? -30 : (p === "WR" || p === "TE") && r <= 5 ? 2 : 0) },
  { id: "robust_rb", label: "Robust RB", desc: "RB-RB start, RBs favored through round 4",
    plan: "Start with two running backs, then take receivers.", adjust: (p, r) => (p === "RB" ? (r <= 2 ? 12 : r <= 4 ? 3 : 0) : 0) },
  { id: "dead_zone", label: "Skip the RB dead zone", desc: "RBs only in rounds 1–2 or 7+; WRs in 3–6",
    plan: "Running backs taken in rounds 3–6 bust the most, so take RBs only in rounds 1–2 or after round 6 and use rounds 3–6 on receivers.",
    adjust: (p, r) => (p === "RB" && r >= 3 && r <= 6 ? -25 : p === "WR" && r >= 3 && r <= 6 ? 4 : 0) },
  { id: "wr_heavy", label: "WR-heavy", desc: "Favor WRs through round 4",
    plan: "Lean on wide receivers in the first 4 rounds.", adjust: (p, r) => (p === "WR" && r <= 4 ? 7 : 0) },
  { id: "early_qb", label: "Early elite QB", desc: "Take a QB by round 3",
    plan: "Get a top quarterback in the first 3 rounds.", adjust: (p, r, c) => (p === "QB" && c.QB === 0 && r <= 3 ? 16 : 0) },
  { id: "late_qb", label: "Late QB", desc: "No QB before round 9",
    plan: "Wait on quarterback until round 9 or later and spend early picks elsewhere.", adjust: (p, r) => (p === "QB" && r <= 8 ? -60 : 0) },
  { id: "early_te", label: "Early elite TE", desc: "Take a TE by round 3",
    plan: "Get one of the few elite tight ends in the first 3 rounds.", adjust: (p, r, c) => (p === "TE" && c.TE === 0 && r <= 3 ? 14 : 0) },
  { id: "late_te", label: "Late TE", desc: "No TE before round 8",
    plan: "Wait on tight end until round 8 or later and spend early picks on RB/WR.", adjust: (p, r) => (p === "TE" && r <= 7 ? -40 : 0) },
];

/**
 * How much a season can swing from the projection, by position (sd of a log-normal multiplier), and how
 * often players miss real time. RBs are the most fragile; QBs the most stable. Roughly matches how far
 * end-of-season finishes land from preseason ranks.
 */
const SWING: Record<Pos, { sd: number; hurt: number }> = {
  QB: { sd: 0.22, hurt: 0.15 },
  RB: { sd: 0.36, hurt: 0.32 },
  WR: { sd: 0.3, hurt: 0.22 },
  TE: { sd: 0.34, hurt: 0.2 },
};

function hashId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** This player's season in simulation `seed`: the same in every strategy's copy of that simulation. */
export function seasonPoints(p: RankedPlayer, seed: number): number {
  const rng = mulberry32((hashId(p.id) ^ Math.imul(seed, 2654435761)) >>> 0);
  const sw = SWING[p.pos];
  // Box-Muller normal; mean-corrected so the average season equals the projection
  const z = Math.sqrt(-2 * Math.log(rng() || 1e-9)) * Math.cos(2 * Math.PI * rng());
  const perf = Math.exp(z * sw.sd - (sw.sd * sw.sd) / 2);
  const missed = rng() < sw.hurt ? 2 + Math.floor(rng() * 9) : 0; // 2-10 of 17 games
  return Math.max(0, p.cur.points * perf * (1 - missed / 17));
}

function playedOut(roster: RankedPlayer[], seed: number): RankedPlayer[] {
  return roster.map((p) => ({ ...p, cur: { ...p.cur, points: seasonPoints(p, seed) } }));
}

export interface LabSetup {
  byAdp: RankedPlayer[];
  cfg: LeagueConfig;
  teams: number;
  rounds: number;
  userTeam: number;
  /** your real leaguemates (seated first); stock personalities fill any empty seats, like the mock draft */
  opponents: BotProfile[];
  /** your end-of-mock feedback tuning, applied to every bot like in the mock draft */
  tuning?: BotTuning | null;
}

export interface DraftOutcome {
  /** draft-day projected points of your best lineup */
  projected: number;
  /** what your best lineup actually scored once the season was played out (busts, breakouts, injuries) */
  points: number;
  rank: number;
  opening: Pos[];          // your first four picks' positions
  openingNames: string[];  // and who they were
  firstPick: string;       // your first-round player
}

function shuffle<T>(arr: T[], rng: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** One full simulated draft with your team following `strategy`. */
export function simulateDraft(setup: LabSetup, strategy: Strategy, seed: number): DraftOutcome {
  const { byAdp, cfg, teams, rounds, userTeam } = setup;
  const rng = mulberry32(seed);
  const seatOrder = [...shuffle(setup.opponents, rng), ...shuffle(BOT_PROFILES, rng)].map((b) => tuneBot(b, setup.tuning ?? null));
  const seats = shuffle(Array.from({ length: teams }, (_, t) => t).filter((t) => t !== userTeam), rng);
  const bots: (BotProfile | null)[] = Array.from({ length: teams }, () => null);
  seats.forEach((t, i) => (bots[t] = seatOrder[i % seatOrder.length]));
  const pickIdxs = Array.from({ length: teams }, (_, t) => teamPickIndices(t, teams, rounds));
  let avail = byAdp;
  const rosters: RankedPlayer[][] = Array.from({ length: teams }, () => []);
  const recent: RankedPlayer[] = [];
  const total = teams * rounds;
  for (let idx = 0; idx < total; idx++) {
    const team = teamOnClock(idx, teams);
    const ctx = {
      available: avail, roster: rosters[team], recent: recent.slice(-6), pickIdx: idx,
      picksLeft: pickIdxs[team].filter((i) => i >= idx).length, cfg,
    };
    let choice: RankedPlayer;
    if (team === userTeam) {
      const round = Math.floor(idx / teams) + 1;
      const c = countPositions(rosters[team]);
      const scored = scoreCandidates(ctx, 30).map((s) => ({ p: s.player, score: s.score + strategy.adjust(s.player.pos, round, c) }));
      scored.sort((a, b) => b.score - a.score);
      choice = scored[0]?.p ?? avail[0];
    } else {
      choice = botPick(ctx, bots[team] ?? BOT_PROFILES[0], rng);
    }
    avail = avail.filter((p) => p.id !== choice.id);
    rosters[team].push(choice);
    recent.push(choice);
  }
  const pts = rosters.map((r) => optimalLineup(playedOut(r, seed), cfg).starterPoints);
  const mine = pts[userTeam];
  return {
    projected: optimalLineup(rosters[userTeam], cfg).starterPoints,
    points: mine,
    rank: 1 + pts.filter((x) => x > mine).length,
    opening: rosters[userTeam].slice(0, 4).map((p) => p.pos),
    openingNames: rosters[userTeam].slice(0, 4).map((p) => p.name),
    firstPick: rosters[userTeam][0]?.name ?? "",
  };
}

export interface StrategyResult {
  strategy: Strategy & { plan?: string };
  sims: number;
  avgPoints: number;
  avgProjected: number;
  avgRank: number;
  top3: number;
  /** finished 1st in the league */
  wins: number;
  commonOpening: string;
  commonFirst: string;
  /** most common position and player in each of your first 4 rounds */
  rounds: { pos: string; posShare: number; name: string }[];
  /** vs best available, simulation by simulation: average gain and how sure we are (standard error) */
  vsBpa?: { gain: number; se: number };
}

export function summarize(strategy: Strategy & { plan?: string }, outcomes: DraftOutcome[], baseline?: DraftOutcome[]): StrategyResult {
  const n = Math.max(outcomes.length, 1);
  const mode = (xs: string[]) => {
    const m = new Map<string, number>();
    xs.forEach((x) => m.set(x, (m.get(x) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  };
  const rounds = [0, 1, 2, 3].map((r) => {
    const pos = mode(outcomes.map((o) => o.opening[r] ?? ""));
    return {
      pos, posShare: outcomes.filter((o) => o.opening[r] === pos).length / n,
      name: mode(outcomes.filter((o) => o.opening[r] === pos).map((o) => o.openingNames[r] ?? "")),
    };
  });
  let vsBpa: StrategyResult["vsBpa"];
  if (baseline && baseline.length === outcomes.length && outcomes.length > 1) {
    // Paired: simulation i had the same opponents, luck and player seasons for both, so compare them directly
    const d = outcomes.map((o, i) => o.points - baseline[i].points);
    const mean = d.reduce((s, x) => s + x, 0) / d.length;
    const sd = Math.sqrt(d.reduce((s, x) => s + (x - mean) ** 2, 0) / (d.length - 1));
    vsBpa = { gain: mean, se: sd / Math.sqrt(d.length) };
  }
  return {
    strategy, sims: outcomes.length,
    avgPoints: outcomes.reduce((s, o) => s + o.points, 0) / n,
    avgProjected: outcomes.reduce((s, o) => s + o.projected, 0) / n,
    avgRank: outcomes.reduce((s, o) => s + o.rank, 0) / n,
    top3: outcomes.filter((o) => o.rank <= 3).length / n,
    wins: outcomes.filter((o) => o.rank === 1).length / n,
    commonOpening: mode(outcomes.map((o) => o.opening.join("-"))),
    commonFirst: mode(outcomes.map((o) => o.firstPick)),
    rounds, vsBpa,
  };
}
