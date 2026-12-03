/**
 * Draft strategy lab: simulate full drafts from your slot with your team following a plan, against the same bots
 * the mock draft uses, then play each season out (lib/seasonSim.ts) and compare how the plans did.
 *
 * Fairness: simulation i uses the same seed for every plan: same bot seats, same random draws, and the same
 * season for every player. Differences come from the plan, not luck ("common random numbers").
 *
 * Known limit: the simulated seasons average out to this site's own projections, and "Best available" drafts from
 * those same projections, so it has a home-field edge over plans that ignore them. The results say so.
 */
import { type BotTuning, tuneBot } from "./botTuning";
import {
  BOT_PROFILES, type BotProfile, botPick, countPositions, mulberry32, scoreCandidates, shuffle, teamOnClock, type Counts,
} from "./draft";
import { type Season, type SeasonModel, playLeague, playSeason } from "./seasonSim";
import type { LeagueConfig, Pos, RankedPlayer } from "./types";

/** A nudge in "picks" added to the normal pick score, or a hard rule: never / must take that position this round. */
export type Rule = number | "never" | "must";

export interface Strategy {
  id: string;
  label: string;
  desc: string;
  /** plain-English version shown with the results */
  plan: string;
  rule: (pos: Pos, round: number, c: Counts) => Rule;
  /** position the plan is about: hidden when the league doesn't start one */
  needs?: Pos;
}

/** The plans fantasy analysts argue about most. */
export const STRATEGIES: Strategy[] = [
  { id: "bpa", label: "Best available", desc: "Take the site's top suggestion every pick",
    plan: "Don't force a position: take the best player left who fits your roster each pick.", rule: () => 0 },
  { id: "hero_rb", label: "Hero RB", desc: "One RB in rounds 1–2, no more until round 7",
    plan: "Take one star running back in the first 2 rounds, then no more until round 7.",
    rule: (p, r, c) => (p !== "RB" ? 0 : c.RB === 0 && r === 1 ? 6 : c.RB === 0 && r === 2 ? "must" : r <= 6 ? "never" : 0) },
  { id: "zero_rb", label: "Zero RB", desc: "No RBs in rounds 1–5",
    plan: "Skip running backs for the first 5 rounds, then take several later.",
    rule: (p, r) => (p === "RB" && r <= 5 ? "never" : 0) },
  { id: "robust_rb", label: "Robust RB", desc: "RB in rounds 1 and 2, RBs favored in 3–4",
    plan: "Start with two running backs, and lean toward a third in rounds 3–4.",
    rule: (p, r) => (p !== "RB" ? 0 : r <= 2 ? "must" : r <= 4 ? 3 : 0) },
  { id: "dead_zone", label: "Skip the RB dead zone", desc: "No RBs in rounds 3–6",
    plan: "Take running backs in rounds 1–2 or after round 6, and use rounds 3–6 on everything else.",
    rule: (p, r) => (p === "RB" && r >= 3 && r <= 6 ? "never" : 0) },
  { id: "wr_heavy", label: "WR-heavy", desc: "WRs strongly favored in rounds 1–4",
    plan: "Lean hard on wide receivers in the first 4 rounds.", rule: (p, r) => (p === "WR" && r <= 4 ? 7 : 0) },
  { id: "early_qb", label: "Early QB", desc: "A QB by the end of round 3", needs: "QB",
    plan: "Get a top quarterback within the first 3 rounds.",
    rule: (p, r, c) => (p === "QB" && c.QB === 0 && r <= 3 ? (r === 3 ? "must" : 2) : 0) },
  { id: "late_qb", label: "Late QB", desc: "No QB before round 9", needs: "QB",
    plan: "Wait on quarterback until round 9 or later.", rule: (p, r) => (p === "QB" && r <= 8 ? "never" : 0) },
  { id: "early_te", label: "Early TE", desc: "A TE by the end of round 3", needs: "TE",
    plan: "Get a top tight end within the first 3 rounds, without reaching far for one.",
    rule: (p, r, c) => (p === "TE" && c.TE === 0 && r <= 3 ? (r === 3 ? "must" : 2) : 0) },
  { id: "late_te", label: "Late TE", desc: "No TE before round 8", needs: "TE",
    plan: "Wait on tight end until round 8 or later.", rule: (p, r) => (p === "TE" && r <= 7 ? "never" : 0) },
];

export const strategiesFor = (cfg: LeagueConfig) => STRATEGIES.filter((s) => !s.needs || (cfg.roster[s.needs] ?? 0) > 0);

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
  model: SeasonModel;
}

export interface DraftOutcome {
  /** your points per week once the season was played out */
  points: number;
  /** regular-season finish, 1 = best */
  rank: number;
  playoffs: boolean;
  title: boolean;
  positions: Pos[];  // every pick, in order
  names: string[];
}

/** The season for simulation `seed`: compute it once and pass it to every plan's draft. */
export const seasonFor = (setup: LabSetup, seed: number): Season => playSeason(setup.byAdp, setup.model, seed);

function userPick(ctx: Parameters<typeof scoreCandidates>[0], strategy: Strategy): RankedPlayer {
  const round = Math.floor(ctx.pickIdx / ctx.cfg.teams) + 1;
  const c = countPositions(ctx.roster);
  const scored = scoreCandidates(ctx, 24, strategy.id !== "bpa").map((s) => {
    // With only enough picks left to fill the lineup, filling it beats any plan
    const rule = s.parts.need >= 100 ? 0 : strategy.rule(s.player.pos, round, c);
    return { p: s.player, score: s.score + (rule === "never" ? -1000 : rule === "must" ? 1000 : rule) };
  });
  return scored.reduce((a, b) => (b.score > a.score ? b : a)).p;
}

/** One full simulated draft with your team following `strategy`, then the season. */
export function simulateDraft(setup: LabSetup, strategy: Strategy, seed: number, season = seasonFor(setup, seed)): DraftOutcome {
  const { byAdp, cfg, teams, rounds, userTeam } = setup;
  const rng = mulberry32(seed);
  const seatOrder = [...shuffle(setup.opponents, rng), ...shuffle(BOT_PROFILES, rng)].map((b) => tuneBot(b, setup.tuning ?? null));
  const seats = shuffle(Array.from({ length: teams }, (_, t) => t).filter((t) => t !== userTeam), rng);
  const bots: (BotProfile | null)[] = Array.from({ length: teams }, () => null);
  seats.forEach((t, i) => (bots[t] = seatOrder[i % seatOrder.length]));
  const avail = byAdp.slice();
  const rosters: RankedPlayer[][] = Array.from({ length: teams }, () => []);
  const recent: RankedPlayer[] = [];
  const total = Math.min(teams * rounds, byAdp.length);
  for (let idx = 0; idx < total; idx++) {
    const team = teamOnClock(idx, teams);
    const ctx = {
      available: avail, roster: rosters[team], recent: recent.slice(-6), pickIdx: idx,
      picksLeft: rounds - rosters[team].length, cfg,
    };
    const choice = team === userTeam ? userPick(ctx, strategy) : botPick(ctx, bots[team] ?? BOT_PROFILES[0], rng);
    avail.splice(avail.indexOf(choice), 1);
    rosters[team].push(choice);
    recent.push(choice);
  }
  const res = playLeague(rosters, avail, season, cfg, seed);
  return {
    points: res.ppw[userTeam],
    rank: res.finish[userTeam],
    playoffs: res.playoffs[userTeam],
    title: res.champion === userTeam,
    positions: rosters[userTeam].map((p) => p.pos),
    names: rosters[userTeam].map((p) => p.name),
  };
}

/** Average gap in points per week, simulation by simulation, with its standard error. */
export interface Gap { gain: number; se: number }
export function pairedGap(a: DraftOutcome[], b: DraftOutcome[]): Gap {
  const d = a.map((o, i) => o.points - b[i].points);
  const mean = d.reduce((s, x) => s + x, 0) / Math.max(d.length, 1);
  const sd = Math.sqrt(d.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(d.length - 1, 1));
  return { gain: mean, se: sd / Math.sqrt(Math.max(d.length, 1)) };
}

/**
 * Is a gap bigger than luck? About ten plans are compared at once, so the usual 2 standard errors would call
 * a lucky one "better" far too often; 2.8 keeps the chance of any false alarm near 5%.
 */
export const isReal = (g: Gap) => g.se > 0 && Math.abs(g.gain) / g.se >= 2.8;

export interface StrategyResult {
  strategy: Strategy;
  sims: number;
  avgPoints: number;
  avgRank: number;
  playoffs: number;
  titles: number;
  /** most common position in each of your first 4 rounds, and who it usually was */
  rounds: { pos: string; posShare: number; name: string }[];
  vsBpa: Gap;
  vsBest: Gap;
}

const mode = (xs: string[]) => {
  const m = new Map<string, number>();
  xs.forEach((x) => m.set(x, (m.get(x) ?? 0) + 1));
  return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
};
const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / Math.max(xs.length, 1);

/** Every plan, best average points per week first. `outcomes` must include "bpa". */
export function rankStrategies(strategies: Strategy[], outcomes: Map<string, DraftOutcome[]>): StrategyResult[] {
  const of = (s: Strategy) => outcomes.get(s.id)!;
  const sorted = [...strategies].sort((a, b) => avg(of(b).map((o) => o.points)) - avg(of(a).map((o) => o.points)));
  const best = of(sorted[0]);
  const bpa = outcomes.get("bpa")!;
  return sorted.map((strategy) => {
    const os = of(strategy);
    return {
      strategy, sims: os.length,
      avgPoints: avg(os.map((o) => o.points)),
      avgRank: avg(os.map((o) => o.rank)),
      playoffs: avg(os.map((o) => +o.playoffs)),
      titles: avg(os.map((o) => +o.title)),
      rounds: Array.from({ length: Math.min(4, os[0]?.positions.length ?? 0) }, (_, r) => {
        const pos = mode(os.map((o) => o.positions[r]));
        const same = os.filter((o) => o.positions[r] === pos);
        return { pos, posShare: same.length / os.length, name: mode(same.map((o) => o.names[r])) };
      }),
      vsBpa: pairedGap(os, bpa),
      vsBest: pairedGap(os, best),
    };
  });
}
