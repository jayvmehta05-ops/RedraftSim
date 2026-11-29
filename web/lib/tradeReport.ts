/**
 * The trade report: a pro-style evaluation of one trade, built from small independent checks.
 *
 * Each check follows one rule of thumb a sharp manager uses (lineup impact first, then value, usage, risk,
 * schedule, partner fit, veto risk, timing) and returns findings, or says plainly that the data it needs isn't
 * available. Add a check to CHECKS to teach the report something new; nothing else has to change.
 *
 * The verdict follows the 3-question test: (1) does my starting lineup score more each week? (2) am I keeping
 * my core? (3) could I live with the new player's one bad week? Then partner acceptance and veto risk decide
 * between accept, counter and decline.
 */
import { type Partner, type TradeEval, type Valued, evaluateTrade, findTradesFor, lineupValue, marketValue, positionStrength } from "./trade";
import type { WeekData } from "./weekly";
import { pointsPerGame } from "./engine";
import type { ImportedLeague, LeagueConfig, Pos, RankedPlayer, StatLine, TradeTuning } from "./types";
import { POSITIONS, STAT_KEYS } from "./types";

/** web/data/form.json: last 4 games per player and what each defense allows per position (raw stat lines). */
export interface FormData {
  season: number;
  throughWeek: number;
  keys: string[];
  /** board player id -> [[week, opponent, ...stat line], ...] (oldest first) */
  recent: Record<string, (number | string)[][]>;
  /** team -> { games, QB: line, RB: line, WR: line, TE: line } */
  defense: Record<string, { games: number } & Partial<Record<Pos, number[]>>>;
}

const toLine = (vals: (number | string)[]): StatLine => Object.fromEntries(STAT_KEYS.map((k, i) => [k, Number(vals[i] ?? 0)])) as StatLine;

/** A player's last few games scored with the league's rules: [{ week, opp, pts }]. */
export function recentGames(p: RankedPlayer, form: FormData | null, cfg: LeagueConfig): { week: number; opp: string; pts: number }[] {
  const rows = form?.recent[p.id];
  if (!rows) return [];
  return rows.map((r) => ({ week: Number(r[0]), opp: String(r[1]), pts: Math.round(pointsPerGame(toLine(r.slice(2)), p.pos, cfg.scoring) * 10) / 10 }));
}

/** Defense ranks vs a position with the league's scoring: 1 = allows the fewest points (toughest), 32 = easiest. */
export function defenseRanks(form: FormData | null, pos: Pos, cfg: LeagueConfig): Map<string, { rank: number; pts: number }> {
  const out = new Map<string, { rank: number; pts: number }>();
  if (!form) return out;
  const rows = Object.entries(form.defense)
    .map(([team, d]) => ({ team, pts: d[pos] ? pointsPerGame(toLine(d[pos]!), pos, cfg.scoring) : NaN }))
    .filter((r) => Number.isFinite(r.pts))
    .sort((a, b) => a.pts - b.pts);
  rows.forEach((r, i) => out.set(r.team, { rank: i + 1, pts: Math.round(r.pts * 10) / 10 }));
  return out;
}

export type Tone = "good" | "bad" | "warn" | "info";
export interface Finding { check: string; tone: Tone; text: string }

export interface ReportContext {
  t: TradeEval;
  cfg: LeagueConfig;
  league: ImportedLeague;
  myId: string;
  /** every team's roster valued for the rest of the season (after loans) */
  teams: { id: string; name: string; roster: Valued[] }[];
  partner: Partner;
  weeksLeft: number;
  /** current NFL week */
  week: number;
  /** this week's schedule data (byes, remaining opponents); null until loaded */
  weekData: WeekData | null;
  /** recent games and defense-vs-position (web/data/form.json); null until loaded */
  form: FormData | null;
  tuning?: TradeTuning;
}

export interface TradeReport {
  verdict: "accept" | "counter" | "decline";
  headline: string;
  perWeek: number;
  /** the 3-question test */
  test: { q: string; pass: boolean | null; note: string }[];
  rows: { side: "out" | "in"; p: RankedPlayer; ros: number; ppg: number | null; rosPpg: number | null; status: string; usage: string; last: number[]; lastAvg: number | null }[];
  findings: Finding[];
  partnerView: string[];
  /** checks that couldn't run for lack of data (rule: never guess) */
  missing: string[];
  ladder: { label: string; t: TradeEval }[];
  message: string;
}

type Check = (c: ReportContext, out: Finding[], missing: string[]) => void;

const names = (ps: RankedPlayer[]) => ps.map((p) => p.name).join(" + ");
const short = (p: RankedPlayer) => p.name.split(" ").slice(-1)[0];
const rosPpg = (p: RankedPlayer) => p.cur.espnRosPpg ?? (p.g26 > 0 ? p.cur.ppg26 : null);
/** Share of a player's fantasy points this season that came from touchdowns (per game). */
function tdShare(p: RankedPlayer): number | null {
  if (!(p.g26 >= 3) || !(p.cur.ppg26 > 0)) return null;
  const s = p.s26;
  const td = 6 * ((s.rush_td ?? 0) + (s.rec_td ?? 0)) + 4 * (s.pass_td ?? 0);
  return Math.min(1, td / p.cur.ppg26);
}
const INJURED = new Set(["IR", "PUP", "Out", "Doubtful", "Suspended"]);
const OLD: Record<Pos, number> = { QB: 37, RB: 28, WR: 31, TE: 32 };
const playoffWeeks = (c: ReportContext) => {
  const start = c.league.schedule?.playoffStart ?? 15;
  const end = c.league.schedule?.lastWeek ?? 17;
  return Array.from({ length: Math.max(0, end - start + 1) }, (_, i) => start + i).filter((w) => w >= c.week);
};

const CHECKS: Check[] = [
  // Step 1: lineup impact, per week
  (c, out) => {
    const per = c.t.myGain / Math.max(c.weeksLeft, 1);
    if (per >= 1.5) out.push({ check: "Lineup", tone: "good", text: `Your starting lineup gains about ${per.toFixed(1)} pts a week.` });
    else if (per > 0.3) out.push({ check: "Lineup", tone: "info", text: `Small lineup gain: about ${per.toFixed(1)} pts a week. Make sure you're not overpaying for it.` });
    else if (per > -0.3) out.push({ check: "Lineup", tone: "warn", text: "Your starting lineup barely changes. Standing pat is a valid answer." });
    else out.push({ check: "Lineup", tone: "bad", text: `Your starting lineup loses about ${Math.abs(per).toFixed(1)} pts a week.` });
  },
  // 2-for-1: the "1" must be clearly better than both, and the open spot gets filled by your bench
  (c, out) => {
    if (c.t.give.length <= c.t.get.length) return;
    const val = new Map(c.t.rosterBefore.map((x) => [x.p.id, x.v]));
    const theirVal = new Map(c.partner.roster.map((x) => [x.p.id, x.v]));
    const bestIn = Math.max(...c.t.get.map((p) => theirVal.get(p.id) ?? 0));
    const bestOut = Math.max(...c.t.give.map((p) => val.get(p.id) ?? 0));
    if (bestIn > bestOut * 1.15) out.push({ check: "Consolidation", tone: "good", text: `${names(c.t.get)} is clearly better than anyone you send, and your bench fills the open spot (counted in the lineup math).` });
    else out.push({ check: "Consolidation", tone: "warn", text: "This 2-for-1 doesn't bring back a clearly better player. Consolidation only pays when the one is a real upgrade." });
  },
  // Step 2: total value (ESPN rest-of-season) and market value
  (c, out) => {
    const val = new Map([...c.t.rosterBefore, ...c.partner.roster].map((x) => [x.p.id, x.v]));
    const outV = c.t.give.reduce((s, p) => s + (val.get(p.id) ?? 0), 0);
    const inV = c.t.get.reduce((s, p) => s + (val.get(p.id) ?? 0), 0);
    out.push({ check: "Value", tone: inV >= outV ? "info" : "warn",
      text: `Rest-of-season points: you send ${outV.toFixed(0)}, you get ${inV.toFixed(0)}.${inV < outV && c.t.myGain > 0 ? " You get less total value, but more of it lands in your starting lineup." : ""}` });
    if (c.t.marketEdge <= -1) out.push({ check: "Value", tone: "bad", text: `You'd give up much more trade value than you get back (market ${c.t.marketEdge.toFixed(1)}). ${short(c.t.give[0])} should fetch more.` });
    else if (c.t.marketEdge >= 1) out.push({ check: "Value", tone: "warn", text: `It leans hard your way (market +${c.t.marketEdge.toFixed(1)}): great if they say yes, but it may not get through.` });
  },
  // Step 3: usage and touchdown dependence
  (c, out) => {
    for (const p of c.t.get) {
      const td = tdShare(p);
      if (td != null && td >= 0.45) out.push({ check: "Usage", tone: "warn", text: `${p.name}: ${Math.round(td * 100)}% of his points come from touchdowns. TD-heavy production rarely holds; don't pay for it.` });
      const share = p.pos === "RB" ? p.touchShare : p.tgtShare;
      if (share != null && share >= (p.pos === "RB" ? 0.55 : 0.24)) out.push({ check: "Usage", tone: "good", text: `${p.name} has elite volume (${Math.round(share * 100)}% ${p.pos === "RB" ? "of team touches" : "target share"}). Volume repeats.` });
    }
    for (const p of c.t.give) {
      const td = tdShare(p);
      if (td != null && td >= 0.45) out.push({ check: "Usage", tone: "good", text: `Selling ${p.name} is selling high: ${Math.round(td * 100)}% of his points are touchdowns.` });
    }
  },
  // Step 3b: recent form (last 3-4 games with the league's scoring) vs the season
  (c, out, missing) => {
    if (!c.form) { missing.push("Last 3-4 games (still loading)"); return; }
    for (const p of [...c.t.get, ...c.t.give]) {
      const g = recentGames(p, c.form, c.cfg);
      if (g.length < 3 || !(p.cur.ppg26 > 0)) continue;
      const last3 = g.slice(-3);
      const avg = last3.reduce((s, x) => s + x.pts, 0) / last3.length;
      const incoming = c.t.get.includes(p);
      const sorted = [...last3].map((x) => x.pts).sort((a, b) => a - b);
      const spike = sorted[2] > 2 * Math.max(sorted[1], 1) && sorted[2] > p.cur.ppg26 * 1.6;
      const list = last3.map((x) => `${x.pts.toFixed(1)} vs ${x.opp}`).join(", ");
      if (spike) out.push({ check: "Form", tone: incoming ? "warn" : "good", text: `${p.name}: last 3 = ${list}. One big game is driving it; one game isn't a trend.` });
      else if (avg >= p.cur.ppg26 * 1.2) out.push({ check: "Form", tone: incoming ? "good" : "warn", text: `${p.name} is heating up: ${avg.toFixed(1)} a game over the last 3 (${list}) vs ${p.cur.ppg26.toFixed(1)} on the season.${incoming ? "" : " Selling now sells after good games, which is the right time."}` });
      else if (avg <= p.cur.ppg26 * 0.75) out.push({ check: "Form", tone: incoming ? "warn" : "info", text: `${p.name} is cooling off: ${avg.toFixed(1)} a game over the last 3 (${list}) vs ${p.cur.ppg26.toFixed(1)} on the season. Check for a role change before ${incoming ? "buying" : "selling low"}.` });
    }
  },
  // Step 4: risk (injury status, age)
  (c, out) => {
    for (const p of c.t.get) {
      if (p.injury && INJURED.has(p.injury)) out.push({ check: "Risk", tone: "bad", text: `${p.name} is ${p.injury}${p.injuryPart ? ` (${p.injuryPart})` : ""}. Don't buy an injured player unless the discount is big.` });
      else if (p.injury === "Questionable") out.push({ check: "Risk", tone: "warn", text: `${p.name} is questionable${p.injuryPart ? ` (${p.injuryPart})` : ""}.` });
      if (p.age && p.age >= OLD[p.pos]) out.push({ check: "Risk", tone: "info", text: `${p.name} is ${p.age.toFixed(0)}: decline risk at ${p.pos}.` });
    }
    for (const p of c.t.give) {
      if (p.injury && INJURED.has(p.injury)) out.push({ check: "Risk", tone: "info", text: `${p.name} is ${p.injury}: when two players are close, keep the healthy one and sell the injured one.` });
    }
  },
  // Step 5: schedule (byes and the fantasy playoffs)
  (c, out, missing) => {
    const up = c.weekData?.upcoming;
    if (!up) { missing.push("Remaining byes and playoff matchups (schedule not available right now: try again in a few minutes)"); return; }
    const pw = playoffWeeks(c);
    for (const p of [...c.t.get, ...c.t.give]) {
      const sched = up[p.team];
      if (!sched) continue;
      const bye = Object.entries(sched).find(([, v]) => v === "BYE")?.[0];
      if (bye) out.push({ check: "Schedule", tone: pw.includes(Number(bye)) ? (c.t.get.includes(p) ? "bad" : "good") : "info", text: `${p.name} has a bye in week ${bye}${pw.includes(Number(bye)) ? " (fantasy playoffs)" : ""}.` });
    }
    if (pw.length) {
      const champ = pw[pw.length - 1];
      const tag = (r?: { rank: number }) => !r ? "" : r.rank <= 8 ? ` (tough, #${r.rank})` : r.rank >= 25 ? ` (easy, #${r.rank})` : ` (#${r.rank})`;
      for (const p of [...c.t.get, ...c.t.give]) {
        const ranks = defenseRanks(c.form, p.pos, c.cfg);
        const games = pw.map((w) => ({ w, opp: up[p.team]?.[w] ?? "?" }));
        const opp = (o: string) => o.replace(/^@/, "");
        const scored = games.filter((g) => g.opp !== "BYE" && g.opp !== "?").map((g) => ranks.get(opp(g.opp))?.rank).filter((x): x is number => x != null);
        const avgRank = scored.length ? scored.reduce((s, x) => s + x, 0) / scored.length : null;
        const incoming = c.t.get.includes(p);
        const tone: Tone = avgRank == null ? "info" : avgRank >= 21 ? (incoming ? "good" : "warn") : avgRank <= 11 ? (incoming ? "warn" : "good") : "info";
        out.push({ check: "Schedule", tone, text: `${p.name} in weeks ${pw[0]}-${champ}: ${games.map((g) => `${g.opp}${g.opp === "BYE" || g.opp === "?" ? "" : tag(ranks.get(opp(g.opp)))}`).join(", ")}.` });
      }
      if (c.form) out.push({ check: "Schedule", tone: "info", text: `Defense ranks = fantasy points allowed to that position with your scoring, through week ${c.form.throughWeek} (#1 allows the fewest).` });
    }
    if (!c.form) missing.push("Defense-vs-position rankings (still loading)");
  },
  // Step 7: veto and collusion risk
  (c, out) => {
    if (Math.abs(c.t.marketEdge) >= 1.5) out.push({ check: "League", tone: "bad", text: "This looks lopsided by market value. A commissioner could veto it." });
    const loans = c.league.rules?.loans ?? [];
    if (c.t.get.some((p) => loans.some((l) => l.playerId === p.id))) out.push({ check: "League", tone: "warn", text: "One of these players is on a 1-week loan. Loan swaps can look like collusion to the league." });
  },
  // Step 8: timing (deadline, kickoffs)
  (c, out, missing) => {
    const at = c.league.schedule?.tradeDeadlineAt;
    if (at) {
      const days = Math.ceil((at - Date.now()) / 86_400_000);
      if (days < 0) out.push({ check: "Timing", tone: "bad", text: "The trade deadline has passed." });
      else if (days <= 3) out.push({ check: "Timing", tone: "warn", text: `Trade deadline in ${days} day${days === 1 ? "" : "s"}: leave time for it to process before the deadline.` });
    }
    const teams = c.weekData?.teams;
    if (teams) {
      const started = [...c.t.give, ...c.t.get].filter((p) => { const g = teams[p.team]; return g?.kickoff && g.kickoff < Date.now(); });
      if (started.length) out.push({ check: "Timing", tone: "info", text: `${names(started)} already played this week, so the trade can't help (or hurt) this week's score.` });
    }
    missing.push("Practice reports (DNP / limited / full): check them before sending");
  },
];

/** Their weakest starting position vs the league average. */
function weakestSpot(c: ReportContext): Pos | null {
  const avg = { QB: 0, RB: 0, WR: 0, TE: 0 } as Record<Pos, number>;
  const filled = c.teams.filter((t) => t.roster.length);
  for (const t of filled) { const s = positionStrength(t.roster, c.cfg); for (const p of POSITIONS) avg[p] += s[p] / filled.length; }
  const mine = positionStrength(c.partner.roster, c.cfg);
  let worst: Pos | null = null, gap = Infinity;
  for (const p of POSITIONS) { const g = avg[p] > 0 ? mine[p] / avg[p] : 1; if (g < gap) { gap = g; worst = p; } }
  return gap < 0.95 ? worst : null;
}

export function buildTradeReport(c: ReportContext): TradeReport {
  const findings: Finding[] = [];
  const missing: string[] = [];
  for (const check of CHECKS) check(c, findings, missing);
  const perWeek = c.t.myGain / Math.max(c.weeksLeft, 1);

  // The 3-question test
  const mineSorted = [...c.t.rosterBefore].sort((a, b) => b.v - a.v);
  const core = mineSorted.slice(0, 2).map((x) => x.p.id);
  const val = new Map([...c.t.rosterBefore, ...c.partner.roster].map((x) => [x.p.id, x.v]));
  const losingCore = c.t.give.filter((p) => core.includes(p.id));
  const bestIn = Math.max(0, ...c.t.get.map((p) => val.get(p.id) ?? 0));
  const coreOk = losingCore.length === 0 || bestIn >= Math.max(...losingCore.map((p) => val.get(p.id) ?? 0));
  const shaky = c.t.get.filter((p) => (p.injury && INJURED.has(p.injury)) || (tdShare(p) ?? 0) >= 0.45);
  const test = [
    { q: "Does my starting lineup score more each week?", pass: perWeek > 0.3, note: perWeek > 0.3 ? `+${perWeek.toFixed(1)} pts/week` : `${perWeek.toFixed(1)} pts/week` },
    { q: "Am I keeping my core players?", pass: coreOk, note: coreOk ? (losingCore.length ? `${names(losingCore)} goes, but the return is better` : "Your two best players stay") : `You'd give up ${names(losingCore)}` },
    { q: "Would I be okay with the new player's one bad week?", pass: shaky.length === 0, note: shaky.length ? `${names(shaky)}: injury or touchdown-dependent` : "Healthy, volume-based production" },
  ];

  // Partner view
  const weak = weakestSpot(c);
  const theirRec = c.league.rosters?.find((r) => r.managerId === c.partner.id)?.record;
  const desperate = theirRec ? theirRec.wins < theirRec.losses : false;
  const partnerView: string[] = [];
  const fills = weak && c.t.give.some((p) => p.pos === weak);
  if (weak) partnerView.push(fills ? `It fills their weakest spot (${weak}).` : `Their weakest spot is ${weak}, and this doesn't help it: offer a ${weak} if you can.`);
  if (theirRec) partnerView.push(desperate ? `They're ${theirRec.wins}-${theirRec.losses}: they need points now, not depth.` : `They're ${theirRec.wins}-${theirRec.losses} and contending: they'll only take a clear upgrade.`);
  partnerView.push(c.t.theirGain >= 0 ? `Their starting lineup improves by ${c.t.theirGain.toFixed(0)} pts, which is the easiest sell.` : `Their starting lineup loses ${Math.abs(c.t.theirGain).toFixed(0)} pts, so expect pushback.`);
  partnerView.push(`Chance they say yes: about ${Math.round(c.t.accept * 100)}%${c.partner.lean?.style?.includes("set by you") ? " (using what you told us about how they trade)" : ""}.`);

  // Negotiation ladder: opening offer, one sweetener, then the realistic max (or walk away)
  const ladder: { label: string; t: TradeEval }[] = [{ label: "Opening offer", t: c.t }];
  const after = lineupValue(c.t.rosterAfter, c.cfg);
  const starterIds = new Set(after.starters.map((x) => x.p.id));
  const sweeteners = c.t.rosterBefore
    .filter((x) => !starterIds.has(x.p.id) && !c.t.give.some((p) => p.id === x.p.id))
    .sort((a, b) => (weak && b.p.pos === weak ? 1 : 0) - (weak && a.p.pos === weak ? 1 : 0) || b.v - a.v)
    .slice(0, 4);
  let best: TradeEval | null = null;
  for (const s of sweeteners) {
    const v = evaluateTrade(c.t.rosterBefore, c.partner.roster, [...c.t.give, s.p], c.t.get, c.cfg, c.partner.id, c.partner.lean, undefined, true, c.tuning);
    if (v.myGain > 0 && v.accept > c.t.accept + 0.05 && (!best || v.accept > best.accept)) best = v;
  }
  if (best && c.t.marketEdge > -0.5) ladder.push({ label: `Add a sweetener (${short(best.give[best.give.length - 1])})`, t: best });
  // Underselling? Ask for one of their bench players on top instead of adding anything
  if (c.t.marketEdge <= -0.5) {
    const theirAfter = lineupValue(c.partner.roster, c.cfg);
    const theirStarters = new Set(theirAfter.starters.map((x) => x.p.id));
    let more: TradeEval | null = null;
    for (const x of c.partner.roster.filter((y) => !theirStarters.has(y.p.id) && !c.t.get.some((p) => p.id === y.p.id)).sort((a, b) => b.v - a.v).slice(0, 4)) {
      const v = evaluateTrade(c.t.rosterBefore, c.partner.roster, c.t.give, [...c.t.get, x.p], c.cfg, c.partner.id, c.partner.lean, undefined, true, c.tuning);
      if (v.accept >= 0.35 && v.myGain >= c.t.myGain && (!more || v.marketEdge > more.marketEdge)) more = v;
    }
    if (more) ladder.push({ label: `Ask for more (add ${short(more.get[more.get.length - 1])})`, t: more });
  }
  const target = [...c.t.get].sort((a, b) => marketValue(b) - marketValue(a))[0];
  if (target) {
    const alt = findTradesFor(target, c.t.rosterBefore, c.partner, c.cfg, 3, new Set(c.league.rules?.locked ?? []), c.tuning)
      .find((x) => x.accept >= 0.45 && x.myGain > 0 && x.give.map((p) => p.id).sort().join() !== c.t.give.map((p) => p.id).sort().join());
    if (alt) ladder.push({ label: "Max offer, then walk away", t: alt });
  }

  // Verdict
  const bad = findings.filter((f) => f.tone === "bad").length;
  let verdict: TradeReport["verdict"];
  if (!test[0].pass || (!coreOk && !(perWeek > 2)) || c.t.marketEdge <= -1.5) verdict = "decline";
  else if (c.t.accept < 0.4 || c.t.marketEdge <= -1 || Math.abs(c.t.marketEdge) >= 1.5 || bad >= 2) verdict = "counter";
  else verdict = "accept";
  const headline = verdict === "accept"
    ? `Send it: +${perWeek.toFixed(1)} pts/week to your lineup and a realistic yes.`
    : verdict === "counter"
      ? (c.t.marketEdge <= -1 ? "Your lineup gains, but you're underselling: ask for more (see the ladder)."
        : c.t.accept < 0.4 ? "Good for you, but they're unlikely to accept as is: counter with the ladder below." : "Worth pursuing, but fix the red flags first.")
      : (!test[0].pass ? "Decline: it doesn't make your starting lineup better." : c.t.marketEdge <= -1.5 ? "Decline: you'd sell well below value." : "Decline: you'd give up a core player without a clear upgrade.");

  const rows = [
    ...c.t.give.map((p) => ({ side: "out" as const, p })),
    ...c.t.get.map((p) => ({ side: "in" as const, p })),
  ].map(({ side, p }) => ({
    side, p, ros: val.get(p.id) ?? 0, ppg: p.g26 > 0 ? p.cur.ppg26 : null, rosPpg: rosPpg(p),
    status: p.injury ? `${p.injury}${p.injuryPart ? ` (${p.injuryPart})` : ""}` : "Healthy",
    usage: p.pos === "QB" ? "—" : p.pos === "RB" && p.touchShare != null ? `${Math.round(p.touchShare * 100)}% touches`
      : p.tgtShare != null ? `${Math.round(p.tgtShare * 100)}% targets` : "—",
    ...(() => {
      const g = recentGames(p, c.form, c.cfg).slice(-3).map((x) => x.pts);
      return { last: g, lastAvg: g.length ? g.reduce((s, x) => s + x, 0) / g.length : null };
    })(),
  }));

  // A short, friendly message (from the ladder's first realistic step)
  const pitch = verdict === "decline" ? null : (ladder.find((l) => l.t.accept >= 0.45) ?? ladder[0]).t;
  const message = pitch
    ? `Hey ${c.partner.name}! ${fills && weak ? `Saw you could use a ${weak}. ` : ""}Would you do ${names(pitch.give)} for ${names(pitch.get)}? ${pitch.theirGain >= 0 ? "I think it helps your lineup too." : "Open to tweaking it if you want."}`
    : `Don't send this one. ${headline.replace(/^Decline: /, "").replace(/^./, (ch) => ch.toUpperCase())}`;

  return { verdict, headline, perWeek, test, rows, findings, partnerView, missing: Array.from(new Set(missing)), ladder, message };
}
