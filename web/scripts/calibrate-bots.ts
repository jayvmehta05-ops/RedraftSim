/**
 * Scores the mock-draft bots against real drafts (data/draft_shape.json, from 2013+ August drafts).
 *   npx tsx scripts/calibrate-bots.ts [sims]
 * Spread = how much a player's pick varies between drafts; drift = average pick minus ADP.
 */
import { readFileSync } from "node:fs";
import { BOT_PROFILES, type BotProfile, botPick, countPositions, mulberry32, shuffle, simRounds, teamOnClock, teamPickIndices } from "../lib/draft";
import { computeBoard } from "../lib/engine";
import type { LeagueConfig, RankedPlayer } from "../lib/types";

const read = (f: string) => JSON.parse(readFileSync(f.includes("/") ? f : new URL(`../data/${f}`, import.meta.url), "utf8"));
const cfg = read("league_settings.json") as LeagueConfig;
const shape = read("draft_shape.json") as { spread: [number, number][]; posShare: Record<string, Record<string, number>> };
const { board } = computeBoard(read(process.env.BOARD ?? "board.json").players, cfg);
const byAdp = [...board].sort((a, b) => a.cur.adp - b.cur.adp);

export const realSd = (adp: number) => {
  const s = shape.spread;
  if (adp <= s[0][0]) return s[0][1];
  for (let i = 1; i < s.length; i++) if (adp <= s[i][0]) return s[i - 1][1] + ((adp - s[i - 1][0]) / (s[i][0] - s[i - 1][0])) * (s[i][1] - s[i - 1][1]);
  return s[s.length - 1][1];
};

export function run(sims: number, profiles: BotProfile[] = BOT_PROFILES) {
  const { rounds } = simRounds(cfg, board.length);
  const picks = new Map<string, number[]>();
  const roundPos: Record<string, number>[] = Array.from({ length: rounds }, () => ({ QB: 0, RB: 0, WR: 0, TE: 0 }));
  const rosterMix = { QB: 0, RB: 0, WR: 0, TE: 0 };
  for (let n = 0; n < sims; n++) {
    const rng = mulberry32(Number(process.env.SEED ?? 1000) + n);
    const seats = shuffle([...profiles, profiles[10 % profiles.length]], rng).slice(0, cfg.teams);
    const idxs = seats.map((_, t) => teamPickIndices(t, cfg.teams, rounds));
    const rosters: RankedPlayer[][] = seats.map(() => []);
    let avail = byAdp;
    const recent: RankedPlayer[] = [];
    for (let i = 0; i < cfg.teams * rounds; i++) {
      const t = teamOnClock(i, cfg.teams);
      const p = botPick({ available: avail, roster: rosters[t], recent: recent.slice(-6), pickIdx: i, picksLeft: idxs[t].filter((x) => x >= i).length, cfg }, seats[t], rng);
      avail = avail.filter((x) => x.id !== p.id);
      rosters[t].push(p); recent.push(p);
      picks.set(p.id, [...(picks.get(p.id) ?? []), i + 1]);
      roundPos[Math.floor(i / cfg.teams)][p.pos]++;
    }
    for (const r of rosters) { const c = countPositions(r); for (const k of ["QB", "RB", "WR", "TE"] as const) rosterMix[k] += c[k]; }
  }
  const edges = [0, 6, 12, 24, 36, 48, 60, 84, 108, 132, 150];
  const rows = edges.slice(1).map((hi, k) => {
    const ps = byAdp.filter((p) => p.cur.adp > edges[k] && p.cur.adp <= hi && (picks.get(p.id)?.length ?? 0) > sims * 0.6);
    const st = ps.map((p) => {
      const x = picks.get(p.id)!, m = x.reduce((a, b) => a + b, 0) / x.length;
      return { sd: Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / x.length), drift: m - p.cur.adp, want: realSd(p.cur.adp), abs: Math.abs(m - p.cur.adp), pos: p.pos };
    });
    const avg = (f: (s: (typeof st)[number]) => number, pos?: string) => { const q = pos ? st.filter((s) => s.pos === pos) : st; return q.length ? q.reduce((a, s) => a + f(s), 0) / q.length : NaN; };
    return { adp: `${edges[k] + 1}-${hi}`, n: st.length, sd: avg((s) => s.sd), real: avg((s) => s.want), absDrift: avg((s) => s.abs), QB: avg((s) => s.drift, "QB"), RB: avg((s) => s.drift, "RB"), WR: avg((s) => s.drift, "WR"), TE: avg((s) => s.drift, "TE") };
  });
  // one number: how far off the spread is (as a ratio) plus how far average picks sit from ADP, relative to real spread
  const score = rows.reduce((a, r) => a + Math.abs(Math.log(r.sd / r.real)) + 0.5 * (r.absDrift / r.real), 0) / rows.length;
  const share = roundPos.slice(0, 13).map((r, i) => Object.entries(r).reduce((a, [p, c]) => a + Math.abs(c / (sims * cfg.teams) - (shape.posShare[i + 1]?.[p] ?? 0)), 0) / 2);
  return { rows, score, posGap: share.reduce((a, b) => a + b, 0) / share.length, roundPos: roundPos.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, +(v / sims).toFixed(1)]))), mix: Object.fromEntries(Object.entries(rosterMix).map(([k, v]) => [k, +(v / sims / cfg.teams).toFixed(2)])) };
}

if (process.argv[1]?.includes("calibrate-bots")) {
  const r = run(Number(process.argv[2] ?? 200));
  console.table(r.rows.map((x) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, typeof v === "number" ? +v.toFixed(1) : v]))));
  console.log("score (lower = closer to real drafts):", r.score.toFixed(3), "| position-by-round gap:", (r.posGap * 100).toFixed(1) + "%", "| avg roster:", r.mix);
  console.table(r.roundPos);
}
