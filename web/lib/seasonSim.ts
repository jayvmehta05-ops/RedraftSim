/**
 * Plays out a fantasy season for a finished draft, week by week.
 *
 * Every player's season is drawn from what really happened to players like him (web/data/season_model.json,
 * built by scripts/season_model.py): the share of games he plays and how he performs against his projection.
 * Draws are re-centered so the average season equals the player's projection. The projection already allows for
 * missed games, so nothing is taken off a second time, and no position is favored.
 *
 * Managers set lineups the way people do: by what they expect before the games (preseason projection blended with
 * what the player has done so far), never by hindsight. Players who are hurt or on bye sit, the bench fills in,
 * and each position can use one waiver pickup a week when it beats what's on the roster.
 */
import { mulberry32 } from "./draft";
import type { LeagueConfig, Pos, RankedPlayer } from "./types";
import { POSITIONS } from "./types";

export interface SeasonModel {
  seasons: number[];
  n: number;
  /** [share of games played, points per game vs projection] for real drafted players */
  outcomes: Record<Pos, { early: number[][]; late: number[][] }>;
  /** week-to-week standard deviation = a * sqrt(ppg) + b */
  weekSd: Record<Pos, number[]>;
  /** points the next man up gains, as a share of the missing starter's points per game */
  backupBoost: Partial<Record<Pos, number>>;
}

export const WEEKS = 17;
const REG_WEEKS = 14;
const GAMES = 17;        // NFL games per team
const EARLY_ADP = 72;    // matches scripts/season_model.py
const TRUST = 5;         // games of evidence the preseason projection is worth when setting lineups

export interface PlayerSeason {
  /** points each week; NaN when hurt or on bye */
  pts: Float64Array;
  /** what a manager expects before that week's game */
  exp: Float64Array;
}
export type Season = Map<string, PlayerSeason>;

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Gamma draw (never negative, right-skewed like fantasy scores) via Wilson-Hilferty. */
function weekScore(mean: number, sd: number, z: number): number {
  if (mean <= 0) return 0;
  const k = Math.max(1, (mean / sd) ** 2);
  const x = 1 - 1 / (9 * k) + z / (3 * Math.sqrt(k));
  return mean * Math.max(0, x) ** 3;
}

const meanTotals = new WeakMap<SeasonModel, Map<number[][], { total: number; share: number }>>();
function average(model: SeasonModel, rows: number[][]) {
  let m = meanTotals.get(model);
  if (!m) meanTotals.set(model, (m = new Map()));
  let a = m.get(rows);
  if (!a) {
    a = { total: rows.reduce((s, [g, r]) => s + g * r, 0) / rows.length, share: rows.reduce((s, [g]) => s + g, 0) / rows.length };
    m.set(rows, a);
  }
  return a;
}

const onRealTeam = (p: RankedPlayer) => !!p.team && p.team !== "FA" && !p.rookie;

/** One season for the whole player pool. Depends only on `seed`, so every draft plan faces the same season. */
export function playSeason(pool: RankedPlayer[], model: SeasonModel, seed: number): Season {
  type Draw = { p: RankedPlayer; mean: number; out: boolean[]; bye: number; share: number; rng: () => number };
  const draws: Draw[] = pool.map((p) => {
    const rng = mulberry32((hash(p.id) ^ Math.imul(seed, 2654435761)) >>> 0);
    rng(); // the first draw of similar seeds is correlated
    const rows = model.outcomes[p.pos][p.cur.adp <= EARLY_ADP ? "early" : "late"];
    const [g, r] = rows[Math.floor(rng() * rows.length)];
    const avg = average(model, rows);
    const mean = Math.max(0, p.cur.ppg) * (p.projGames / GAMES / avg.total) * r;
    const bye = 4 + (hash((onRealTeam(p) ? p.team! : p.id) + seed) % 10); // weeks 5-14, random: next year's byes aren't out yet
    const missed = Math.round((1 - g) * (WEEKS - 1));
    const from = Math.floor(rng() * (WEEKS - missed + 1));
    return { p, mean, bye, share: avg.share, rng, out: Array.from({ length: WEEKS }, (_, w) => w >= from && w < from + missed) };
  });
  // Next man up: the second RB / WR on an NFL team scores more while the top one is out
  const boost = new Map<Draw, { top: Draw; gain: number }>();
  const groups = new Map<string, Draw[]>();
  for (const d of draws) {
    if (!model.backupBoost[d.p.pos] || !onRealTeam(d.p)) continue;
    const k = `${d.p.team}|${d.p.pos}`;
    groups.set(k, [...(groups.get(k) ?? []), d]);
  }
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => b.p.cur.ppg - a.p.cur.ppg);
    const [top, next] = g;
    const gain = model.backupBoost[top.p.pos]! * top.p.cur.ppg;
    boost.set(next, { top, gain });
    // his projection already includes the usual number of fill-in starts
    next.mean = Math.max(next.mean * 0.5, next.mean - gain * (1 - top.share));
  }
  const season: Season = new Map();
  for (const d of draws) {
    const [a, b] = model.weekSd[d.p.pos];
    const pts = new Float64Array(WEEKS);
    const exp = new Float64Array(WEEKS);
    const bst = boost.get(d);
    const prior = Math.max(0, d.p.cur.ppg);
    let sum = 0;
    let n = 0;
    for (let w = 0; w < WEEKS; w++) {
      const u = Math.max(d.rng(), 1e-9);
      const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * d.rng());
      const extra = bst && bst.top.out[w] ? bst.gain : 0;
      exp[w] = (TRUST * prior + sum) / (TRUST + n) + extra;
      if (d.out[w] || w === d.bye) { pts[w] = NaN; continue; }
      const m = d.mean + extra;
      pts[w] = weekScore(m, Math.max(0.5, a * Math.sqrt(Math.max(m, 0)) + b), z);
      sum += pts[w] - extra;
      n += 1;
    }
    season.set(d.p.id, { pts, exp });
  }
  return season;
}

interface Option { pos: Pos; exp: number; pts: number }

/** One waiver pickup per position and week: the typical result of the five best-looking undrafted players. */
function waivers(undrafted: RankedPlayer[], season: Season): Option[][] {
  return Array.from({ length: WEEKS }, (_, w) => POSITIONS.flatMap((pos) => {
    const best = undrafted.flatMap((p) => {
      const s = p.pos === pos ? season.get(p.id) : undefined;
      return s && !Number.isNaN(s.pts[w]) ? [{ exp: s.exp[w], pts: s.pts[w] }] : [];
    }).sort((x, y) => y.exp - x.exp).slice(0, 5);
    if (!best.length) return [];
    return [{ pos, exp: best.reduce((t, x) => t + x.exp, 0) / best.length, pts: best.reduce((t, x) => t + x.pts, 0) / best.length }];
  }));
}

function lineupPoints(options: Option[], cfg: LeagueConfig): number {
  options.sort((x, y) => y.exp - x.exp);
  const used = new Array<boolean>(options.length).fill(false);
  let total = 0;
  const take = (n: number, ok: (p: Pos) => boolean) => {
    for (let i = 0; i < options.length && n > 0; i++) {
      if (used[i] || !ok(options[i].pos)) continue;
      used[i] = true;
      total += options[i].pts;
      n -= 1;
    }
  };
  for (const pos of POSITIONS) take(cfg.roster[pos] ?? 0, (p) => p === pos);
  take(cfg.roster.FLEX ?? 0, (p) => cfg.flex_eligible.includes(p));
  take(cfg.roster.SUPERFLEX ?? 0, () => true);
  return total;
}

export interface SeasonResult {
  /** average points per week */
  ppw: number[];
  /** regular-season finish, 1 = best */
  finish: number[];
  playoffs: boolean[];
  champion: number;
}

/** Head-to-head season: 14 weeks, then playoffs (top 6 with two byes in leagues of 10+, top 4 in smaller ones). */
export function playLeague(rosters: RankedPlayer[][], undrafted: RankedPlayer[], season: Season, cfg: LeagueConfig, seed: number): SeasonResult {
  const n = rosters.length;
  const wire = waivers(undrafted, season);
  const score = rosters.map((r) => Array.from({ length: WEEKS }, (_, w) => {
    const opts: Option[] = [...wire[w]];
    for (const p of r) {
      const s = season.get(p.id);
      if (s && !Number.isNaN(s.pts[w])) opts.push({ pos: p.pos, exp: s.exp[w], pts: s.pts[w] });
    }
    return lineupPoints(opts, cfg);
  }));
  // Random round-robin order (circle method); with an odd number of teams one sits out each week
  const rng = mulberry32((seed ^ 0x5bd1e995) >>> 0);
  const seats: number[] = Array.from({ length: n + (n % 2) }, (_, i) => (i < n ? i : -1));
  for (let i = seats.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [seats[i], seats[j]] = [seats[j], seats[i]]; }
  const wins = new Array<number>(n).fill(0);
  for (let w = 0; w < REG_WEEKS; w++) {
    for (let i = 0; i < seats.length / 2; i++) {
      const a = seats[i];
      const b = seats[seats.length - 1 - i];
      if (a < 0 || b < 0) continue;
      wins[score[a][w] >= score[b][w] ? a : b] += 1;
    }
    seats.splice(1, 0, seats.pop()!);
  }
  const reg = score.map((s) => s.slice(0, REG_WEEKS).reduce((x, y) => x + y, 0));
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => wins[b] - wins[a] || reg[b] - reg[a]);
  const size = Math.min(n, n >= 10 ? 6 : n >= 4 ? 4 : 2);
  let alive = order.slice(0, size);
  for (let w = WEEKS - (size === 6 ? 3 : size > 2 ? 2 : 1); w < WEEKS; w++) {
    const byes = alive.length === 6 ? alive.slice(0, 2) : [];
    const play = alive.slice(byes.length);
    const through = [...byes];
    for (let i = 0; i < Math.floor(play.length / 2); i++) {
      const hi = play[i];
      const lo = play[play.length - 1 - i];
      through.push(score[hi][w] >= score[lo][w] ? hi : lo);
    }
    if (play.length % 2) through.push(play[Math.floor(play.length / 2)]);
    alive = through.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  }
  return {
    ppw: score.map((s) => s.reduce((x, y) => x + y, 0) / WEEKS),
    finish: rosters.map((_, t) => order.indexOf(t) + 1),
    playoffs: rosters.map((_, t) => order.indexOf(t) < size),
    champion: alive[0],
  };
}
