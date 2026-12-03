/**
 * Server-side league import (used by app/api/league/route.ts).
 *
 * Reads a league's roster slots, scoring and draft history from Sleeper (any league, by id) or ESPN
 * (public leagues only; private ESPN leagues need the owner's login cookies, which we never ask for)
 * and normalizes it to this app's LeagueConfig shape.
 */
import { SITE_URL } from "./season";
import type { ImportedLeague, LeagueDraft, Scoring } from "./types";

/** ESPN login cookies for private leagues. Passed straight through to ESPN; never stored or logged here. */
export interface EspnAuth {
  espnS2: string;
  swid: string;
}

function cookieHeader(auth?: EspnAuth): Record<string, string> {
  if (!auth?.espnS2 || !auth?.swid) return {};
  const clean = (v: string) => v.trim().replace(/^"|"$/g, "");
  const s2 = clean(auth.espnS2);
  let swid = clean(auth.swid);
  if (!swid.startsWith("{")) swid = `{${swid}}`;
  // Reject anything that could inject extra headers or cookies
  if (!/^[A-Za-z0-9%+/=_.-]{20,2000}$/.test(s2) || !/^\{[0-9A-Fa-f-]{36}\}$/.test(swid)) {
    throw new ImportError("Those ESPN cookie values don't look right. Copy espn_s2 and SWID exactly as shown.");
  }
  return { Cookie: `espn_s2=${s2}; SWID=${swid}` };
}

const UA = { "User-Agent": `future-fantasy/1.0 (+${SITE_URL})` };
const BASE_SCORING: Scoring = {
  pass_yd: 0.04, pass_td: 4, pass_int: -2, pass_2pt: 2, rush_yd: 0.1, rush_td: 6, rush_2pt: 2,
  rec: 1, rec_yd: 0.1, rec_td: 6, rec_2pt: 2, fum_lost: -2, te_premium: 0,
};

export class ImportError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { ...UA, ...(init?.headers ?? {}) }, cache: "no-store" });
  if (r.status === 401 || r.status === 403) throw new ImportError("PRIVATE", r.status);
  if (r.status === 404) throw new ImportError("League not found. Check the league ID.", 404);
  if (!r.ok) throw new ImportError(`Upstream error ${r.status}`, 502);
  return (await r.json()) as T;
}

const emptyRoster = () => ({ QB: 0, RB: 0, WR: 0, TE: 0, FLEX: 0, SUPERFLEX: 0, K: 0, DST: 0, BENCH: 0 });

// ------------------------------------------------------------------ Sleeper
interface SleeperLeague {
  league_id: string;
  name: string;
  season: string;
  total_rosters: number;
  roster_positions: string[];
  scoring_settings: Record<string, number>;
  settings: Record<string, number>;
  previous_league_id: string | null;
}
interface SleeperDraft { draft_id: string; season: string; type: string; status: string }
interface SleeperPick {
  round: number; pick_no: number; picked_by: string; player_id: string;
  metadata: { position?: string; first_name?: string; last_name?: string };
}

const SLEEPER_SCORING: Record<string, keyof Scoring> = {
  pass_yd: "pass_yd", pass_td: "pass_td", pass_int: "pass_int", pass_2pt: "pass_2pt",
  rush_yd: "rush_yd", rush_td: "rush_td", rush_2pt: "rush_2pt", rec: "rec", rec_yd: "rec_yd",
  rec_td: "rec_td", rec_2pt: "rec_2pt", fum_lost: "fum_lost", bonus_rec_te: "te_premium",
  bonus_rec_rb: "rec_rb", bonus_rec_wr: "rec_wr", pass_cmp: "pass_cmp", pass_inc: "pass_inc", pass_att: "pass_att", rush_att: "rush_att",
};
// Offensive rules we know about but don't model (only reported when non-zero).
const SLEEPER_UNMODELED: Record<string, string> = {
  pass_fd: "passing first downs", rush_fd: "rushing first downs", rec_fd: "receiving first downs",
  fum: "fumbles (not lost)",
  bonus_pass_yd_300: "300+ passing yard bonus", bonus_pass_yd_400: "400+ passing yard bonus",
  bonus_rush_yd_100: "100+ rushing yard bonus", bonus_rush_yd_200: "200+ rushing yard bonus",
  bonus_rec_yd_100: "100+ receiving yard bonus", bonus_rec_yd_200: "200+ receiving yard bonus",
  pass_td_40p: "40+ yd passing TD bonus", rush_td_40p: "40+ yd rushing TD bonus", rec_td_40p: "40+ yd receiving TD bonus",
};

/** Turn per-week (team, points, matchup) rows into each team's weekly points and opponents. */
function weeklyFrom(weeks: { team: string; points: number; matchup: string | null }[][], played = weeks.length) {
  const out = new Map<string, { weekly: number[]; opponents: (string | null)[] }>();
  weeks.forEach((rows, w) => {
    for (const r of rows) {
      const t = out.get(r.team) ?? { weekly: [], opponents: [] };
      // scores only for completed weeks; opponents for the whole regular season (future ones feed playoff odds)
      if (w < played) t.weekly[w] = Math.round(r.points * 100) / 100;
      t.opponents[w] = r.matchup == null ? null : rows.find((o) => o.matchup === r.matchup && o.team !== r.team)?.team ?? null;
      out.set(r.team, t);
    }
  });
  return out;
}

/** Completed regular-season weeks from Sleeper's matchups endpoint (one request per week). */
async function sleeperWeekly(lg: SleeperLeague, ownerOf: Map<number, string>) {
  const playoffStart = Number(lg.settings?.playoff_week_start) || 15;
  let last = Number(lg.settings?.last_scored_leg) || 0;
  if (!last) {
    const st = await getJson<{ week: number; season: string; season_type: string }>("https://api.sleeper.app/v1/state/nfl").catch(() => null);
    if (st && st.season === lg.season) last = st.season_type === "regular" ? st.week - 1 : st.season_type === "post" ? 18 : 0;
  }
  const n = Math.max(0, Math.min(playoffStart - 1, 18));
  const raw = await Promise.all(Array.from({ length: n }, (_, i) =>
    getJson<{ roster_id: number; matchup_id: number | null; points: number }[]>(
      `https://api.sleeper.app/v1/league/${lg.league_id}/matchups/${i + 1}`).catch(() => [])));
  const weeks = raw.map((rows) => (Array.isArray(rows) ? rows : [])
    .filter((r) => ownerOf.has(r.roster_id))
    .map((r) => ({ team: ownerOf.get(r.roster_id)!, points: Number(r.points) || 0, matchup: r.matchup_id == null ? null : String(r.matchup_id) })));
  // Completed weeks: up to the last scored week, and never past the first week nobody scored in
  const unplayed = weeks.findIndex((rows) => !rows.some((r) => r.points > 0));
  const played = Math.min(last, unplayed === -1 ? weeks.length : unplayed);
  return weeklyFrom(weeks, played);
}

/** Playoff weeks and trade deadline from Sleeper league settings. */
function sleeperSchedule(st: Record<string, number>): ImportedLeague["schedule"] {
  const playoffStart = Number(st.playoff_week_start) || 15;
  const rounds = Math.max(1, Math.ceil(Math.log2(Math.max(2, Number(st.playoff_teams) || 6))));
  // playoff_round_type: 0 = one week per round, 1 = two-week championship, 2 = two weeks per round
  const type = Number(st.playoff_round_type) || 0;
  const weeks = type === 2 ? rounds * 2 : type === 1 ? rounds + 1 : rounds;
  const deadline = Number(st.trade_deadline);
  return {
    playoffStart, lastWeek: Math.min(18, playoffStart + weeks - 1),
    tradeDeadlineWeek: deadline && deadline < 99 ? deadline : null,
    playoffTeams: Number(st.playoff_teams) || 6,
  };
}

async function importSleeper(id: string): Promise<ImportedLeague> {
  const lg = await getJson<SleeperLeague>(`https://api.sleeper.app/v1/league/${encodeURIComponent(id)}`);
  if (!lg || !lg.league_id) throw new ImportError("League not found. Check the league ID.", 404);
  const notes: string[] = [];
  const roster = emptyRoster();
  for (const slot of lg.roster_positions ?? []) {
    switch (slot) {
      case "QB": case "RB": case "WR": case "TE": case "K": roster[slot] += 1; break;
      case "DEF": roster.DST += 1; break;
      case "FLEX": roster.FLEX += 1; break;
      case "SUPER_FLEX": roster.SUPERFLEX += 1; break;
      case "WRRB_FLEX": case "REC_FLEX": case "WRRB_WRT":
        roster.FLEX += 1; notes.push(`${slot} slot treated as a regular RB/WR/TE FLEX`); break;
      case "BN": roster.BENCH += 1; break;
      case "IR": case "TAXI": break;
      default: notes.push(`${slot} slots (IDP or other) aren't supported and were skipped`);
    }
  }
  const scoring: Scoring = { ...BASE_SCORING, te_premium: 0 };
  const ss = lg.scoring_settings ?? {};
  for (const [k, field] of Object.entries(SLEEPER_SCORING)) if (k in ss) scoring[field] = Number(ss[k]) || 0;
  for (const [k, label] of Object.entries(SLEEPER_UNMODELED)) if (ss[k]) notes.push(`Not modeled: ${label} (${ss[k]} pts)`);

  // Managers (current season) + drafts for this season and up to two previous seasons
  const users = await getJson<{ user_id: string; display_name: string }[]>(
    `https://api.sleeper.app/v1/league/${lg.league_id}/users`).catch(() => []);
  const managers = users.map((u) => ({ id: u.user_id, name: u.display_name }));
  const sleeperRosters = await getJson<{
    roster_id: number; owner_id: string | null; players: string[] | null; starters?: string[] | null; reserve?: string[] | null;
    settings?: { wins?: number; losses?: number; ties?: number; fpts?: number; fpts_decimal?: number; waiver_budget_used?: number };
  }[]>(
    `https://api.sleeper.app/v1/league/${lg.league_id}/rosters`).catch(() => []);
  const weekly = await sleeperWeekly(lg, new Map(sleeperRosters.filter((r) => r.owner_id).map((r) => [r.roster_id, String(r.owner_id)])))
    .catch(() => new Map<string, { weekly: number[]; opponents: (string | null)[] }>());
  const rosters = sleeperRosters
    .filter((r) => r.owner_id)
    .map((r) => ({
      managerId: String(r.owner_id), playerIds: (r.players ?? []).map(String), idType: "sleeper" as const,
      starters: (r.starters ?? []).filter((id) => id && id !== "0").map(String),
      reserve: (r.reserve ?? []).map(String),
      ...weekly.get(String(r.owner_id)),
      record: {
        wins: r.settings?.wins ?? 0, losses: r.settings?.losses ?? 0, ties: r.settings?.ties ?? 0,
        pointsFor: (r.settings?.fpts ?? 0) + (r.settings?.fpts_decimal ?? 0) / 100,
      },
      faabLeft: lg.settings?.waiver_budget ? Number(lg.settings.waiver_budget) - (r.settings?.waiver_budget_used ?? 0) : undefined,
    }));
  const drafts: LeagueDraft[] = [];
  let leagueId: string | null = lg.league_id;
  for (let hop = 0; hop < 3 && leagueId; hop++) {
    const cur: SleeperLeague | null = hop === 0 ? lg :
      await getJson<SleeperLeague>(`https://api.sleeper.app/v1/league/${leagueId}`).catch(() => null);
    if (!cur) break;
    const ds = await getJson<SleeperDraft[]>(`https://api.sleeper.app/v1/league/${cur.league_id}/drafts`).catch(() => []);
    for (const d of ds) {
      if (d.status !== "complete" || d.type === "auction") continue;
      const picks = await getJson<SleeperPick[]>(`https://api.sleeper.app/v1/draft/${d.draft_id}/picks`).catch(() => []);
      drafts.push({
        season: d.season, type: d.type,
        picks: picks.filter((p) => p.picked_by).map((p) => ({
          round: p.round, pick: p.pick_no, managerId: p.picked_by, pos: p.metadata?.position ?? "",
          name: `${p.metadata?.first_name ?? ""} ${p.metadata?.last_name ?? ""}`.trim(),
        })),
      });
    }
    leagueId = cur.previous_league_id && cur.previous_league_id !== "0" ? cur.previous_league_id : null;
  }
  // A redraft draft fills every roster spot. Dynasty / keeper leagues run short rookie drafts, so mock the
  // full startup-style draft and learn tendencies only from drafts long enough to look like one.
  const slotsTotal = (lg.roster_positions ?? []).filter((s) => s !== "IR" && s !== "TAXI").length;
  const leagueType = Number(lg.settings?.type ?? 0); // 0 redraft, 1 keeper, 2 dynasty
  if (leagueType === 2) notes.push("Dynasty league: the mock runs a full startup-length redraft, and short rookie drafts are ignored");
  if (leagueType === 1) notes.push("Keeper league: keepers aren't removed from the mock draft pool yet");
  const fullDrafts = drafts.filter((d) => Math.max(0, ...d.picks.map((p) => p.round)) >= Math.min(8, slotsTotal / 2));
  return {
    rosters, fetchedAt: new Date().toISOString(),
    provider: "sleeper", leagueId: lg.league_id, season: lg.season, name: lg.name,
    teams: lg.total_rosters, roster, scoring, draftRounds: slotsTotal,
    notes: Array.from(new Set(notes)), managers, drafts: fullDrafts,
    kind: leagueType === 2 ? "dynasty" : leagueType === 1 ? "keeper" : "redraft",
    schedule: sleeperSchedule(lg.settings ?? {}),
  };
}

// ------------------------------------------------------------------ ESPN
interface EspnLeague {
  /** the NFL week ESPN is on */
  scoringPeriodId?: number;
  settings?: {
    name: string; size: number;
    rosterSettings: { lineupSlotCounts: Record<string, number> };
    scoringSettings: { scoringItems: { statId: number; points: number; pointsOverrides?: Record<string, number> }[] };
    draftSettings?: { type?: string; keeperCount?: number };
    scheduleSettings?: { matchupPeriodCount?: number; playoffTeamCount?: number; playoffMatchupPeriodLength?: number };
    tradeSettings?: { deadlineDate?: number };
  };
  teams?: {
    id: number; name?: string; location?: string; nickname?: string; owners?: string[];
    roster?: { entries?: {
      playerId: number; lineupSlotId?: number;
      playerPoolEntry?: { player?: { injuryStatus?: string;
        fullName?: string; defaultPositionId?: number;
        stats?: { scoringPeriodId: number; statSourceId: number; statSplitTypeId: number; appliedTotal?: number }[];
      } };
    }[] };
    record?: { overall?: { wins?: number; losses?: number; ties?: number; pointsFor?: number } };
    transactionCounter?: { acquisitionBudgetSpent?: number };
  }[];
  members?: { id: string; displayName: string }[];
  draftDetail?: { drafted?: boolean; picks?: { overallPickNumber: number; roundId: number; teamId: number; playerId: number }[] };
  schedule?: {
    matchupPeriodId: number; playoffTierType?: string; winner?: string;
    home?: { teamId: number; totalPoints?: number }; away?: { teamId: number; totalPoints?: number };
  }[];
}

// ESPN lineup slot ids
const ESPN_SLOTS: Record<string, keyof ReturnType<typeof emptyRoster> | null> = {
  "0": "QB", "2": "RB", "4": "WR", "6": "TE", "23": "FLEX", "7": "SUPERFLEX", "16": "DST", "17": "K",
  "20": "BENCH", "21": null, "3": "FLEX", "5": "FLEX",
};
const ESPN_SCORING: Record<number, keyof Scoring> = {
  3: "pass_yd", 4: "pass_td", 20: "pass_int", 19: "pass_2pt", 24: "rush_yd", 25: "rush_td", 26: "rush_2pt",
  53: "rec", 42: "rec_yd", 43: "rec_td", 44: "rec_2pt", 72: "fum_lost",
  0: "pass_att", 1: "pass_cmp", 2: "pass_inc", 23: "rush_att", 58: "target",
};
/** "X points every N yards / catches" rules: stat id -> the per-unit field and N */
const ESPN_EVERY: Record<number, [keyof Scoring, number]> = {
  5: ["pass_yd", 5], 6: ["pass_yd", 10], 7: ["pass_yd", 20], 8: ["pass_yd", 25], 9: ["pass_yd", 50], 10: ["pass_yd", 100],
  11: ["pass_cmp", 5], 12: ["pass_cmp", 10], 13: ["pass_inc", 5], 14: ["pass_inc", 10],
  27: ["rush_yd", 5], 28: ["rush_yd", 10], 29: ["rush_yd", 20], 30: ["rush_yd", 25], 31: ["rush_yd", 50], 32: ["rush_yd", 100],
  33: ["rush_att", 5], 34: ["rush_att", 10],
  47: ["rec_yd", 5], 48: ["rec_yd", 10], 49: ["rec_yd", 20], 50: ["rec_yd", 25], 51: ["rec_yd", 50], 52: ["rec_yd", 100],
  54: ["rec", 5], 55: ["rec", 10],
};
const ZERO_SCORING: Scoring = {
  pass_yd: 0, pass_td: 0, pass_int: 0, pass_2pt: 0, rush_yd: 0, rush_td: 0, rush_2pt: 0,
  rec: 0, rec_yd: 0, rec_td: 0, rec_2pt: 0, fum_lost: 0, te_premium: 0,
};
const ESPN_POS: Record<number, string> = { 1: "QB", 2: "RB", 3: "WR", 4: "TE", 5: "K", 16: "DEF" };

/** Playoff weeks and trade deadline from ESPN league settings. */
function espnSchedule(s: NonNullable<EspnLeague["settings"]>): ImportedLeague["schedule"] {
  const regular = s.scheduleSettings?.matchupPeriodCount || 14;
  const rounds = Math.max(1, Math.ceil(Math.log2(Math.max(2, s.scheduleSettings?.playoffTeamCount || 4))));
  const length = Math.max(1, s.scheduleSettings?.playoffMatchupPeriodLength || 1);
  const deadline = s.tradeSettings?.deadlineDate;
  return {
    playoffStart: regular + 1, lastWeek: Math.min(18, regular + rounds * length),
    tradeDeadlineAt: deadline && deadline > 0 ? deadline : null,
    playoffTeams: s.scheduleSettings?.playoffTeamCount || 4,
  };
}

/** This week's roster as ESPN shows it: projections and points already scored with the league's exact rules. */
function espnWeek(t: NonNullable<EspnLeague["teams"]>[number], w: number | undefined) {
  if (!w) return undefined;
  const players = (t.roster?.entries ?? []).map((e) => {
    const p = e.playerPoolEntry?.player;
    const pts = (source: number) => {
      const v = p?.stats?.find((x) => x.scoringPeriodId === w && x.statSourceId === source && x.statSplitTypeId === 1)?.appliedTotal;
      return v == null ? null : Math.round(v * 100) / 100;
    };
    return { id: String(e.playerId), name: p?.fullName ?? "", pos: ESPN_POS[p?.defaultPositionId ?? 0] ?? "", slot: e.lineupSlotId ?? 20, proj: pts(1), act: pts(0),
      inj: p?.injuryStatus && p.injuryStatus !== "ACTIVE" ? p.injuryStatus : null };
  });
  return players.some((p) => p.proj != null) ? { w, players } : undefined;
}

async function importEspn(id: string, season: number, auth?: EspnAuth): Promise<ImportedLeague> {
  const base = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${season}/segments/0/leagues/${encodeURIComponent(id)}`;
  let lg: EspnLeague;
  try {
    lg = await getJson<EspnLeague>(`${base}?view=mSettings&view=mTeam&view=mDraftDetail&view=mRoster&view=mMatchupScore`, { headers: cookieHeader(auth) });
  } catch (e) {
    if (e instanceof ImportError && e.message === "PRIVATE") {
      throw new ImportError(auth?.espnS2
        ? "ESPN rejected those cookies. They expire when you log out of ESPN; log in again and copy fresh values."
        : "This ESPN league is private.", 403);
    }
    throw e;
  }
  const s = lg.settings;
  if (!s) throw new ImportError("ESPN returned no settings for this league.", 502);
  const notes: string[] = [];
  const roster = emptyRoster();
  for (const [slot, n] of Object.entries(s.rosterSettings?.lineupSlotCounts ?? {})) {
    if (!n) continue;
    if (!(slot in ESPN_SLOTS)) { notes.push(`ESPN slot ${slot} (IDP or other) isn't supported and was skipped`); continue; }
    const key = ESPN_SLOTS[slot];
    if (key) roster[key] += n;
    if (slot === "3" || slot === "5") notes.push("RB/WR or WR/TE flex treated as a regular RB/WR/TE FLEX");
  }
  // ESPN only lists the rules a league uses: anything missing is worth 0 (a standard league simply has no "reception" item)
  const items = s.scoringSettings?.scoringItems ?? [];
  const scoring: Scoring = items.length ? { ...ZERO_SCORING } : { ...BASE_SCORING, te_premium: 0 };
  let unmodeled = 0;
  for (const item of items) {
    const field = ESPN_SCORING[item.statId];
    const every = ESPN_EVERY[item.statId];
    if (field) {
      scoring[field] = (scoring[field] ?? 0) + item.points;
      if (item.statId === 53) {
        const o = item.pointsOverrides ?? {}; // per-position catches, keyed by lineup slot (2 RB, 4 WR, 6 TE)
        if (o["6"] != null) scoring.te_premium = o["6"] - item.points;
        if (o["2"] != null) scoring.rec_rb = o["2"] - item.points;
        if (o["4"] != null) scoring.rec_wr = o["4"] - item.points;
      }
    } else if (every) {
      scoring[every[0]] = (scoring[every[0]] ?? 0) + item.points / every[1];
    } else if (item.points && !(item.pointsOverrides && "16" in item.pointsOverrides)) {
      unmodeled += 1;
    }
  }
  if (unmodeled) notes.push(`${unmodeled} scoring rules for kickers, return TDs or bonuses aren't modeled. Kickers aren't projected, and return TDs are too rare to change QB/RB/WR/TE values`);

  const members = new Map((lg.members ?? []).map((m) => [m.id, m.displayName]));
  const managers = (lg.teams ?? []).map((t) => ({
    id: String(t.id),
    name: t.name || `${t.location ?? ""} ${t.nickname ?? ""}`.trim() || members.get(t.owners?.[0] ?? "") || `Team ${t.id}`,
  }));

  const drafts: LeagueDraft[] = [];
  const picks = lg.draftDetail?.drafted ? lg.draftDetail.picks ?? [] : [];
  // Auction "rounds" are just nomination order, so they say nothing about who takes which position early
  if (picks.length && s.draftSettings?.type !== "AUCTION") {
    // Look up drafted players' names and positions in one request. (ESPN rejects a `limit` inside this filter,
    // so use the lightweight players endpoint with a top-level filterIds.)
    const ids = Array.from(new Set(picks.map((p) => p.playerId)));
    const pool = await getJson<{ id: number; fullName: string; defaultPositionId: number }[]>(
      `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${season}/players?view=players_wl`,
      { headers: { "X-Fantasy-Filter": JSON.stringify({ filterIds: { value: ids } }) } }).catch(() => []);
    const info = new Map((Array.isArray(pool) ? pool : []).map((p) => [p.id, p]));
    if (info.size < ids.length * 0.8) notes.push("Some past draft picks couldn't be matched to players, so leaguemate habits are partly learned");
    drafts.push({
      season: String(season), type: s.draftSettings?.type ?? "snake",
      picks: picks.map((p) => ({
        round: p.roundId, pick: p.overallPickNumber, managerId: String(p.teamId),
        pos: ESPN_POS[info.get(p.playerId)?.defaultPositionId ?? 0] ?? "", name: info.get(p.playerId)?.fullName ?? "",
      })),
    });
  }
  const starters = roster.QB + roster.RB + roster.WR + roster.TE + roster.FLEX + roster.SUPERFLEX + roster.K + roster.DST;
  // Completed regular-season matchups, grouped by matchup period, for the luck meter
  const regular = (lg.schedule ?? []).filter((m) => (m.playoffTierType ?? "NONE") === "NONE");
  const periods = Array.from(new Set(regular.map((m) => m.matchupPeriodId))).sort((a, b) => a - b);
  const played = periods.filter((p) => regular.some((m) => m.matchupPeriodId === p) && regular.filter((m) => m.matchupPeriodId === p).every((m) => m.winner && m.winner !== "UNDECIDED")).length;
  const weekly = weeklyFrom(periods.map((p) => regular.filter((m) => m.matchupPeriodId === p).flatMap((m, i) => {
    const key = `${p}-${i}`;
    const side = (s: { teamId: number; totalPoints?: number } | undefined, paired: boolean) =>
      s ? [{ team: String(s.teamId), points: s.totalPoints ?? 0, matchup: paired ? key : null }] : [];
    return [...side(m.home, !!m.away), ...side(m.away, !!m.home)];
  })), played);
  return {
    rosters: (lg.teams ?? []).map((t) => ({
      managerId: String(t.id), playerIds: (t.roster?.entries ?? []).map((e) => String(e.playerId)), idType: "espn" as const,
      // lineup slot 20 = bench, 21 = IR; everything else is a starting slot
      starters: (t.roster?.entries ?? []).filter((e) => e.lineupSlotId != null && e.lineupSlotId !== 20 && e.lineupSlotId !== 21).map((e) => String(e.playerId)),
      reserve: (t.roster?.entries ?? []).filter((e) => e.lineupSlotId === 21).map((e) => String(e.playerId)),
      ...weekly.get(String(t.id)),
      week: espnWeek(t, lg.scoringPeriodId),
      record: {
        wins: t.record?.overall?.wins ?? 0, losses: t.record?.overall?.losses ?? 0, ties: t.record?.overall?.ties ?? 0,
        pointsFor: t.record?.overall?.pointsFor ?? 0,
      },
    })),
    fetchedAt: new Date().toISOString(),
    provider: "espn", leagueId: id, season: String(season), name: s.name, teams: s.size,
    roster, scoring, draftRounds: starters + roster.BENCH, notes: Array.from(new Set(notes)), managers, drafts,
    mine: auth?.swid ? (lg.teams ?? []).filter((t) => t.owners?.some((o) => o.toUpperCase() === auth.swid.trim().toUpperCase())).map((t) => String(t.id))[0] : undefined,
    kind: (s.draftSettings?.keeperCount ?? 0) > 0 ? "keeper" : "redraft",
    schedule: espnSchedule(s),
  };
}

export async function importLeague(provider: string, id: string, season: number, auth?: EspnAuth): Promise<ImportedLeague> {
  if (!/^[A-Za-z0-9_-]{3,40}$/.test(id)) throw new ImportError("That doesn't look like a league ID.");
  if (provider === "sleeper") return importSleeper(id);
  if (provider === "espn") return importEspn(id, season, auth);
  throw new ImportError("Supported platforms: Sleeper and ESPN.");
}
