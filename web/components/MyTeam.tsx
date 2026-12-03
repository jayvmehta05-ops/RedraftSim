"use client";

import { useMemo, useState } from "react";
import { powerRankings } from "@/lib/league";
import { boardMaps, lockedSet, toggleLock } from "@/lib/rosters";
import type { LeaguemateProfile } from "@/lib/leaguemates";
import { SOURCE, TARGET } from "@/lib/season";
import { type Horizon, type Partner, type TradeEval as BaseTrade, type Valued, findTradesFor, lineupSlots, lineupValue, shopPlayer } from "@/lib/trade";
import type { ImportedLeague, LeagueConfig, Pos, RankedPlayer } from "@/lib/types";
import { POSITIONS } from "@/lib/types";
import { IconLock, IconUnlock } from "./icons";
import { TradeCard, tradeKey } from "./TradeAssistant";
import { LoanControls } from "./Loans";
import TradeReportSheet from "./TradeReportSheet";
import { afterLoans } from "@/lib/loans";
import { type LivePlayer, livePoints, useLiveWeek } from "@/lib/live";
import { statusLabel, teamPlan } from "@/lib/weekly";
import type { WeekState } from "@/lib/useWeek";
import { applyTradeRating, reportTradeRating } from "./RateTrade";
import { type Rating, boostMine } from "@/lib/tradeTuning";
import { type LeagueTeam, useLeagueTeams } from "./useLeagueTeams";
import { HorizonToggle, horizonLabel as labelFor } from "./Waivers";
import { Flags, PosBadge, fmt, thumb } from "./ui";

const POS_NAME: Record<Pos, string> = { QB: "quarterback", RB: "running back", WR: "receiver", TE: "tight end" };
type Mode = "trade" | "week" | "shop";
type TradeEval = BaseTrade & { partnerName?: string };

/** Rest-of-season points per game: ESPN's projection when available, else this season's average. */
const rosPpg = (p: RankedPlayer) => p.cur.espnRosPpg ?? (p.g26 > 0 ? p.cur.ppg26 : null);

function PlayerRow({ slot, x, dim, selected, onClick, rosRank, keeper, locked, live, loanTag, platformTag }: {
  slot?: string; x: Valued | null; dim?: boolean; selected?: boolean; onClick?: () => void; rosRank?: number; keeper?: boolean; locked?: boolean;
  /** this week's live points and game status (undefined until live scores load) */
  live?: LivePlayer;
  /** "YOURS · LOAN" / "LOAN from Team 5" when he's on a 1-week trade */
  loanTag?: string;
  /** where the manager actually has him on ESPN/Sleeper when it differs from the best lineup */
  platformTag?: { text: string; tone: "start" | "bench" };
}) {
  if (!x) {
    return (
      <div className="flex items-center gap-3 border-b border-slate-800/70 bg-slate-950 px-4 py-2.5 last:border-0">
        <span className="w-12 text-[11px] font-bold text-slate-500">{slot}</span>
        <span className="text-sm italic text-rose-300">Empty: no one healthy can play here</span>
      </div>
    );
  }
  const p = x.p;
  const img = thumb(p.headshot, 64);
  const ros = rosPpg(p);
  const hurt = p.injury && p.injury !== "Active";
  return (
    <button type="button" onClick={onClick} aria-expanded={selected}
      className={`flex w-full flex-wrap items-center gap-x-2 gap-y-1 border-b border-slate-800/70 px-3 py-2.5 sm:gap-x-3 sm:px-4 text-left transition last:border-0 hover:bg-slate-900 ${selected ? "bg-slate-900 ring-1 ring-emerald-500/40 ring-inset" : dim ? "bg-slate-950/60" : "bg-slate-950"}`}>
      {slot && <span className="w-9 text-[11px] font-bold text-slate-400 sm:w-12">{slot}</span>}
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        {img ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={img} alt="" loading="lazy" className="hidden h-8 w-8 shrink-0 rounded-full bg-slate-800 object-cover sm:block" />
        ) : (
          <span className="hidden h-8 w-8 shrink-0 rounded-full bg-slate-800 sm:block" />
        )}
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className={`truncate font-semibold ${dim ? "text-slate-300" : "text-white"}`}>{p.name}</span>
            {hurt && <span className="shrink-0 rounded bg-red-500/20 px-1 text-[10px] font-bold text-red-300" title={[p.injury, p.injuryPart].filter(Boolean).join(": ")}>{statusLabel(p.injury)}</span>}
            {locked && <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1 text-[10px] font-bold text-amber-300" title="Can't be traded right now"><IconLock className="h-2.5 w-2.5" />LOCKED</span>}
            {loanTag && <span className="shrink-0 rounded bg-sky-500/15 px-1 text-[10px] font-bold whitespace-nowrap text-sky-300" title="On a 1-week trade: trade ideas count him on his owner's team">{loanTag}</span>}
            {platformTag && <span className={`shrink-0 rounded px-1 text-[10px] font-bold whitespace-nowrap ${platformTag.tone === "start" ? "bg-violet-500/15 text-violet-300" : "bg-amber-500/15 text-amber-300"}`} title="Where the manager has him in their real lineup this week">{platformTag.text}</span>}
            <Flags flags={p.flags.filter((f) => f !== "rookie")} notes={p.notes} />
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
            {/* phones: the rank badge sits here so the name keeps its room */}
            <span className="sm:hidden"><PosBadge pos={p.pos} rank={rosRank} /></span>
            <span className="truncate">{p.team || "FA"}{p.age ? ` · ${p.age.toFixed(0)} yo` : ""}</span>
          </div>
        </div>
      </div>
      <span className="hidden sm:inline" title={`Rank at ${p.pos} for the rest of ${SOURCE}`}><PosBadge pos={p.pos} rank={rosRank} /></span>
      <div className="w-14 text-right sm:w-16" title={`Projected points per game for the rest of ${SOURCE}`}>
        <div className="text-sm tabular-nums text-slate-200">{fmt(ros)}</div>
        <div className="text-[10px] text-slate-500">ROS PPG</div>
      </div>
      {live && (
        <div className="w-16 text-right sm:w-[4.5rem]" title={live.state === "in" ? "Fantasy points so far in this game, with your league's scoring (updates every minute)" : live.state === "post" ? "Fantasy points this week, with your league's scoring" : live.state === "bye" ? "On bye this week" : "Kickoff time"}>
          <div className={`text-sm font-semibold tabular-nums ${live.state === "in" ? "text-emerald-300" : live.pts != null ? "text-white" : "text-slate-500"}`}>{live.pts != null ? fmt(live.pts) : "—"}</div>
          <div className="flex items-center justify-end gap-1 text-[10px] text-slate-500">
            {live.state === "in" && <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-emerald-400" aria-label="live" />}
            <span className="truncate">{live.label}</span>
          </div>
        </div>
      )}
      <div className={`${live ? "hidden sm:block" : ""} w-16 text-right`} title={`Points per game so far in ${SOURCE}`}>
        <div className="text-sm tabular-nums text-slate-200">{p.g26 > 0 ? fmt(p.cur.ppg26) : "—"}</div>
        <div className="text-[10px] text-slate-500">{SOURCE} PPG</div>
      </div>
      <div className="hidden w-14 text-right sm:block" title={`Games played in ${SOURCE}`}>
        <div className="text-sm tabular-nums text-slate-200">{p.g26}</div>
        <div className="text-[10px] text-slate-500">games</div>
      </div>
      {keeper && (
        <div className="hidden w-16 text-right sm:block" title={`Projected points per game in ${TARGET} (keeper value)`}>
          <div className="text-sm tabular-nums text-slate-200">{fmt(p.cur.ppg)}</div>
          <div className="text-[10px] text-slate-500">{TARGET} PPG</div>
        </div>
      )}
    </button>
  );
}

/** Actions for a clicked player: trade for them (or a 1-week trade), or shop your own player. */
function PlayerActions({ loanControls, onRate, onReport, cfg, player, owner, isMine, weekTrades, weeksLeft, onOpenEditor, ideas, isLocked, onToggleLock, tradesOpen }: {
  /** "He's mine (1-week loan)" / "On loan from…" (leagues with 1-week trades) */
  loanControls?: React.ReactNode;
  onRate: (t: TradeEval, r: Rating) => void; onReport: (t: TradeEval) => void; cfg: LeagueConfig; player: RankedPlayer; owner: LeagueTeam; isMine: boolean; weekTrades: boolean; weeksLeft: number; onOpenEditor: () => void;
  ideas: (mode: Mode) => TradeEval[]; isLocked: boolean; onToggleLock: () => void; tradesOpen: boolean;
}) {
  const [mode, setMode] = useState<Mode | null>(null);
  const results = useMemo(() => (mode && !isLocked ? ideas(mode) : []), [mode, ideas, isLocked]);
  const longShot = results.length > 0 && results.every((t) => t.accept < 0.4);
  const btn = (m: Mode, label: string, sub: string) => (
    <button onClick={() => setMode(m)}
      className={`rounded-lg px-3 py-2 text-left text-xs ring-1 transition ${mode === m ? "bg-emerald-500 text-slate-950 ring-emerald-500" : "bg-slate-900 text-slate-200 ring-slate-700 hover:ring-emerald-500/60"}`}>
      <div className="font-bold">{label}</div>
      <div className={mode === m ? "text-slate-900/80" : "text-slate-500"}>{sub}</div>
    </button>
  );
  return (
    <div className="space-y-3 border-b border-slate-800/70 bg-slate-900/70 px-4 py-3">
      <div className="flex flex-wrap gap-2">
        {!tradesOpen ? (
          <p className="self-center text-xs text-slate-400">Your league&apos;s trade deadline has passed, so trades are closed for the season.</p>
        ) : isLocked ? (
          <p className="self-center text-xs text-amber-200">
            {player.name} is locked, so he can&apos;t be traded and won&apos;t appear in any trade idea. He still counts in {isMine ? "your" : "their"} lineup.
          </p>
        ) : isMine ? (
          btn("shop", `Shop ${player.name.split(" ").slice(-1)[0]}`, "Best offers from every team")
        ) : (
          <>
            {btn("trade", `Trade for ${player.name.split(" ").slice(-1)[0]}`, `Offers ${owner.name} might take`)}
            {weekTrades && weeksLeft > 0 && btn("week", "1-week trade", "Borrow him for this week")}
          </>
        )}
        {tradesOpen && <button onClick={() => { setMode(null); onToggleLock(); }}
          className={`ml-auto inline-flex items-center gap-1.5 self-center rounded-lg px-2.5 py-1.5 text-xs font-semibold ring-1 ${isLocked ? "bg-amber-500/15 text-amber-200 ring-amber-500/40 hover:bg-amber-500/25" : "text-slate-400 ring-slate-700 hover:text-white"}`}
          title="For players on a 1-week trade or otherwise not tradeable">
          {isLocked ? <><IconUnlock className="h-3.5 w-3.5" /> Unlock</> : <><IconLock className="h-3.5 w-3.5" /> Can&apos;t be traded</>}
        </button>}
        {loanControls}
        {tradesOpen && !isMine && !isLocked && !weekTrades && weeksLeft > 0 && (
          <button onClick={onOpenEditor} className="self-center text-[11px] text-slate-500 hover:text-slate-300">League allows 1-week trades? Turn it on →</button>
        )}
      </div>
      {mode && (
        results.length === 0 ? (
          <p className="text-xs text-slate-400">
            {mode === "shop" ? `No team has an offer for ${player.name} that clearly helps your lineup right now.` : `No offer found. ${owner.name}'s roster may not fit anything you can send.`}
          </p>
        ) : (
          <>
            {longShot && <p className="text-xs text-amber-300">Nothing here is likely to be accepted. These are the closest offers, so you can see the gap.</p>}
            <div className="grid gap-3 md:grid-cols-2">
              {results.map((t) => (
                <TradeCard key={tradeKey(t)} t={t} cfg={cfg} onRate={(r) => onRate(t, r)} onReport={mode === "week" ? undefined : () => onReport(t)} partnerName={mode === "shop" ? (t.partnerName ?? "Team") : owner.name}
                  note={mode === "week" ? "1-week trade: values are this week's projected points, and everyone goes back after the week." : undefined} />
              ))}
            </div>
          </>
        )
      )}
    </div>
  );
}

/** Rosters: any team's best lineup and bench. Click a player to trade for them, or to shop your own. */
export default function MyTeam({ board, cfg, league, myManager, leaguemates, weeksLeft, tradesOpen, keeper, onGo, onOpenEditor, onLeagueEdit, week, weekState }: {
  /** this week's projections, so "Best lineup" here is the same one Start/Sit picks */
  weekState: WeekState;
  /** current NFL week (for 1-week loans) */
  week: number;
  board: RankedPlayer[]; cfg: LeagueConfig; league: ImportedLeague; myManager: string; leaguemates: LeaguemateProfile[];
  weeksLeft: number; tradesOpen: boolean; keeper: boolean; onGo: (section: "trades" | "waivers" | "power") => void; onOpenEditor: () => void;
  onLeagueEdit: (l: ImportedLeague) => void;
}) {
  const [picked, setHorizon] = useState<Horizon>("ros");
  const horizon: Horizon = keeper ? (weeksLeft > 0 ? picked : "both") : "ros"; // offseason keeper leagues look ahead
  const [teamId, setTeamId] = useState(myManager);
  const [selected, setSelected] = useState<string | null>(null);
  const { teams } = useLeagueTeams(board, league, horizon, weeksLeft);
  const { teams: weekTeams } = useLeagueTeams(board, league, "week", weeksLeft);
  // Rosters as they'll be once 1-week loans end (trade ideas); 1-week trades use this week's rosters
  const loans = league.rules?.loans;
  const tuningForTrades = league.rules?.tradeTuning;
  const [reportFor, setReportFor] = useState<TradeEval | null>(null); // trade whose full report is open
  const tradeTeams = useMemo(() => boostMine(afterLoans(teams, loans), myManager, tuningForTrades), [teams, loans, myManager, tuningForTrades]);
  const leans = useMemo(() => new Map(leaguemates.map((l) => [l.managerId, l])), [leaguemates]);
  const locked = useMemo(() => lockedSet(league), [league]);
  // Rest-of-season rank at each position across the whole board
  const rosRanks = useMemo(() => {
    const out = new Map<string, number>();
    for (const pos of POSITIONS) {
      board.filter((p) => p.pos === pos && !p.rookie).sort((a, b) => (rosPpg(b) ?? -1) - (rosPpg(a) ?? -1)).forEach((p, i) => out.set(p.id, i + 1));
    }
    return out;
  }, [board]);
  const me = teams.find((t) => t.id === myManager);
  const viewing = teams.find((t) => t.id === teamId) ?? me;
  const isMine = viewing?.id === myManager;
  // "YOURS · LOAN" / "LOAN from Team 5" tags for players on a 1-week trade, for the team being viewed
  const viewingId = viewing?.id;
  const loanTags = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of loans ?? []) {
      if (l.holder !== viewingId) continue;
      m.set(l.playerId, l.owner === myManager ? "YOURS · LOAN" : `LOAN from ${league.managers.find((x) => x.id === l.owner)?.name ?? "another team"}`);
    }
    return m;
  }, [loans, viewingId, myManager, league.managers]);
  // This week's live points (refreshes every minute while games are on)
  const liveWeek = useLiveWeek(tradesOpen || weeksLeft > 0);
  const liveFor = (p: RankedPlayer) => (liveWeek ? livePoints(p, liveWeek, cfg) : undefined);
  // The lineup actually set on Sleeper/ESPN for the team being viewed, for its live score this week
  const setLineup = useMemo(() => {
    const r = league.rosters?.find((x) => x.managerId === viewing?.id);
    if (!r?.starters?.length || !viewing) return null;
    const ids = new Set(r.starters);
    return viewing.roster.filter((x) => ids.has(r.idType === "espn" ? String(x.p.espnId ?? "") : x.p.id)).map((x) => x.p);
  }, [league.rosters, viewing]);
  const liveTotal = liveWeek && setLineup
    ? setLineup.reduce((s, p) => s + (livePoints(p, liveWeek, cfg).pts ?? 0), 0) : null;
  const anyLive = !!liveWeek && !!setLineup?.some((p) => livePoints(p, liveWeek, cfg).state === "in");
  const power = useMemo(() => powerRankings(teams, cfg), [teams, cfg]);
  const view = useMemo(() => {
    if (!viewing) return null;
    const { bench, total } = lineupValue(viewing.roster, cfg);
    const { data, now } = weekState;
    const plan = data && !data.offseason && now ? teamPlan(league, viewing.id, boardMaps(board), data, cfg, now) : null;
    if (!plan) return { slots: lineupSlots(viewing.roster, cfg), bench, total };
    // In season the lineup shown is this week's: same numbers and same injury rules as Start/Sit
    const valued = new Map(viewing.roster.map((x) => [x.p.id, x]));
    return {
      slots: plan.slots.map((s) => ({ slot: s.slot, x: s.x ? valued.get(s.x.p.id) ?? null : null })),
      bench: plan.bench.flatMap((w) => valued.get(w.p.id) ?? []), total,
    };
  }, [viewing, cfg, weekState, league, board]);

  // The real lineup on the platform vs the best lineup: who's started over whom
  const platformName = league.provider === "espn" ? "ESPN" : league.provider === "sleeper" ? "Sleeper" : null;
  const lineupDiff = useMemo(() => {
    if (!setLineup || !view || !platformName) return null;
    const real = new Set(setLineup.map((p) => p.id));
    const best = new Set(view.slots.flatMap((s) => (s.x ? [s.x.p.id] : [])));
    const startedInstead = view.bench.map((x) => x.p).filter((p) => real.has(p.id)); // on our bench, starting for real
    const sitting = view.slots.flatMap((s) => (s.x && !real.has(s.x.p.id) ? [s.x.p] : [])); // in our best lineup, benched for real
    const pairs: { start: RankedPlayer; over: RankedPlayer | null }[] = startedInstead.map((p) => {
      const i = sitting.findIndex((q) => q.pos === p.pos);
      const over = i >= 0 ? sitting.splice(i, 1)[0] : sitting.length ? sitting.shift()! : null;
      return { start: p, over };
    });
    return { real, best, pairs };
  }, [setLineup, view, platformName]);
  const platformTagFor = (p: RankedPlayer, inBest: boolean): { text: string; tone: "start" | "bench" } | undefined => {
    if (!lineupDiff || !platformName) return undefined;
    if (inBest && !lineupDiff.real.has(p.id)) return { text: `BENCHED on ${platformName}`, tone: "bench" };
    if (!inBest && lineupDiff.real.has(p.id)) return { text: `STARTING on ${platformName}`, tone: "start" };
    return undefined;
  };
  const whyOut = (p: RankedPlayer) => {
    const l = liveWeek ? livePoints(p, liveWeek, cfg) : null;
    if (l?.state === "bye") return "on bye";
    if (p.injury && p.injury !== "Active") return p.injury === "Questionable" ? "questionable" : `${p.injury}${p.injuryPart ? `, ${p.injuryPart}` : ""}`;
    return null;
  };

  // Trade ideas for the clicked player, computed on demand
  const ideas = useMemo(() => {
    return (mode: Mode, player: RankedPlayer): TradeEval[] => {
      const pool = mode === "week" ? weekTeams : tradeTeams;
      const mine = pool.find((t) => t.id === myManager);
      if (!mine || !viewing) return [];
      const asPartner = (t: LeagueTeam): Partner => ({ id: t.id, name: t.name, roster: t.roster, lean: leans.get(t.id) });
      if (mode === "shop") {
        const names = new Map(pool.map((t) => [t.id, t.name]));
        return shopPlayer(player, mine.roster, pool.filter((t) => t.id !== myManager && t.roster.length).map(asPartner), cfg, 4, locked, league.rules?.tradeTuning)
          .map((t) => ({ ...t, partnerName: names.get(t.partnerId) }));
      }
      const owner = pool.find((t) => t.id === viewing.id);
      return owner ? findTradesFor(player, mine.roster, asPartner(owner), cfg, 4, locked, league.rules?.tradeTuning) : [];
    };
  }, [tradeTeams, weekTeams, myManager, viewing, leans, cfg, locked, league.rules?.tradeTuning]);

  if (!me || !viewing || !view) return null;

  const row = power.find((r) => r.id === viewing.id);
  const horizonLabel = labelFor(horizon);
  const sorted = row ? POSITIONS.map((p) => [p, row.strengths[p]] as const).sort((a, b) => a[1] - b[1]) : [];
  const weakest = sorted[0];

  // A few plain-English takeaways (your team only)
  const notes: { text: string; go?: "trades" | "waivers" }[] = [];
  if (isMine) {
    if (weakest && weakest[1] < -0.05) {
      notes.push({ text: `Your ${POS_NAME[weakest[0]]}s are ${Math.round(-weakest[1] * 100)}% below the league-average starter, your biggest weakness.`, go: tradesOpen ? "trades" : "waivers" });
    }
    const hurtStarters = view.slots.filter((s) => s.x && ["IR", "Out", "PUP", "Doubtful"].includes(s.x.p.injury ?? "")); // only a player whose game has started, or no weekly data
    if (hurtStarters.length) {
      notes.push({ text: `${hurtStarters.map((s) => s.x!.p.name).join(", ")} ${hurtStarters.length === 1 ? "is" : "are"} injured. Check Start/Sit before kickoff.`, go: "waivers" });
    }
    const emptySlots = view.slots.filter((s) => !s.x).length;
    if (emptySlots) notes.push({ text: `${emptySlots} starting spot${emptySlots === 1 ? " has" : "s have"} no eligible player.`, go: "waivers" });
    const stash = [...view.bench].sort((a, b) => b.p.cur.points - a.p.cur.points)[0];
    const worstSame = stash && view.slots.filter((s) => s.x && s.x.p.pos === stash.p.pos).map((s) => s.x!).sort((a, b) => a.p.cur.points - b.p.cur.points)[0];
    if (keeper && stash && worstSame && stash.p.cur.points > worstSame.p.cur.points) {
      notes.push({ text: `${stash.p.name} sits on your bench but projects better than ${worstSame.p.name} for ${TARGET}. Worth keeping in mind for your keepers.` });
    }
  }

  const rowFor = (x: Valued | null, slot: string, dim?: boolean, key?: string) => (
    <div key={key ?? x?.p.id ?? slot}>
      <PlayerRow slot={slot} x={x} dim={dim} selected={!!x && selected === x.p.id} rosRank={x ? rosRanks.get(x.p.id) : undefined} keeper={keeper} locked={!!x && locked.has(x.p.id)}
        live={x ? liveFor(x.p) : undefined}
        loanTag={x ? loanTags.get(x.p.id) : undefined}
        platformTag={x ? platformTagFor(x.p, !dim) : undefined}
        onClick={x ? () => setSelected(selected === x.p.id ? null : x.p.id) : undefined} />
      {x && selected === x.p.id && (
        <PlayerActions key={`${viewing.id}-${x.p.id}`} cfg={cfg} player={x.p}
          loanControls={league.rules?.weekTrades && myManager ? <LoanControls player={x.p} holderId={viewing.id} myManager={myManager} league={league} week={week} onLeagueEdit={onLeagueEdit} /> : undefined}
          onRate={(t, r) => { onLeagueEdit(applyTradeRating(league, t, r)); reportTradeRating(t, r, league.provider); }}
          onReport={(t) => setReportFor(t)} owner={viewing} isMine={isMine}
          weekTrades={!!league.rules?.weekTrades} weeksLeft={weeksLeft} onOpenEditor={onOpenEditor}
          isLocked={locked.has(x.p.id)} onToggleLock={() => onLeagueEdit(toggleLock(league, x.p.id))} tradesOpen={tradesOpen}
          ideas={(m) => ideas(m, x.p)} />
      )}
    </div>
  );

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 rounded-xl bg-slate-900 px-4 py-3 ring-1 ring-slate-800">
        <div className="min-w-0">
          <select value={viewing.id} onChange={(e) => { setTeamId(e.target.value); setSelected(null); }} aria-label="Team to view"
            className="max-w-[16rem] truncate rounded-md bg-slate-800 py-1 pr-7 pl-2 text-sm font-semibold text-white ring-1 ring-slate-700">
            {teams.filter((t) => t.roster.length).map((t) => <option key={t.id} value={t.id}>{t.id === myManager ? `${t.name} (you)` : t.name}</option>)}
          </select>
          <div className="mt-1 text-[11px] text-slate-500">
            {viewing.record ? `${viewing.record.wins}-${viewing.record.losses}${viewing.record.ties ? `-${viewing.record.ties}` : ""} · ${fmt(viewing.record.pointsFor, 0)} PF · ` : ""}
            {row ? <>#{row.rank} of {power.length} by projected lineup ({horizonLabel})</> : null}
          </div>
        </div>
        <HorizonToggle horizon={horizon} setHorizon={setHorizon} keeper={keeper} />
        <div className="ml-auto flex gap-4 text-right">
          {liveTotal != null && (
            <div title={`Live points this week for the lineup ${isMine ? "you have" : "they have"} set on ${league.provider === "espn" ? "ESPN" : "Sleeper"}, with your league's scoring`}>
              <div className={`flex items-center justify-end gap-1.5 text-lg font-black tabular-nums ${anyLive ? "text-emerald-300" : "text-white"}`}>
                {anyLive && <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" aria-label="live" />}{fmt(liveTotal)}
              </div>
              <div className="text-[10px] text-slate-500">week {liveWeek?.week} {anyLive ? "· live" : "pts"}</div>
            </div>
          )}
          <div>
            <div className="text-lg font-black tabular-nums text-white">{fmt(view.total, 0)}</div>
            <div className="text-[10px] text-slate-500">projected lineup pts</div>
          </div>
        </div>
      </div>

      {row && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {POSITIONS.map((pos) => {
            const s = row.strengths[pos];
            const w = Math.min(50, Math.abs(s) * 100);
            return (
              <div key={pos} className="rounded-xl bg-slate-900 px-3 py-2.5 ring-1 ring-slate-800">
                <div className="flex items-center justify-between">
                  <PosBadge pos={pos} />
                  <span className={`text-sm font-bold tabular-nums ${s >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{s >= 0 ? "+" : ""}{Math.round(s * 100)}%</span>
                </div>
                <div className="relative mt-2 h-1.5 rounded-full bg-slate-800" aria-hidden>
                  <span className="absolute top-0 left-1/2 h-1.5 w-px bg-slate-600" />
                  <span className={`absolute top-0 h-1.5 rounded-full ${s >= 0 ? "left-1/2 bg-emerald-400" : "right-1/2 bg-rose-400"}`} style={{ width: `${w}%` }} />
                </div>
                <div className="mt-1 text-[10px] text-slate-500">vs league-average starters</div>
              </div>
            );
          })}
        </div>
      )}

      {notes.length > 0 && (
        <ul className="space-y-1.5 rounded-xl bg-slate-900/60 p-3 ring-1 ring-slate-800">
          {notes.map((n) => (
            <li key={n.text} className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
              <span className="text-emerald-400">●</span>
              <span className="min-w-0 flex-1">{n.text}</span>
              {n.go && (
                <button onClick={() => onGo(n.go!)} className="rounded-md bg-slate-800 px-2 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-slate-700">
                  {n.go === "trades" ? "Find trades" : "Check waivers"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <p className="text-xs text-slate-400">
        {!tradesOpen ? "Trades are closed for the season, so this is a view of every roster." : isMine ? "Click one of your players to see what he'd bring back in a trade." : `Click any of ${viewing.name}'s players to see offers they might accept.`}
      </p>

      {lineupDiff && lineupDiff.pairs.length > 0 && (
        <div className="rounded-xl bg-violet-500/5 px-4 py-3 text-xs ring-1 ring-violet-500/20">
          <div className="font-semibold text-white">{isMine ? "Your" : `${viewing.name}'s`} lineup on {platformName} this week</div>
          <ul className="mt-1 space-y-0.5 text-slate-300">
            {lineupDiff.pairs.map(({ start, over }) => {
              const why = over ? whyOut(over) : null;
              const startWhy = whyOut(start);
              const deadSpot = !!startWhy && startWhy !== "questionable"; // starting someone who won't play
              return (
                <li key={start.id}>
                  • {isMine ? "You're" : "They're"} starting <b className="text-white">{start.name}</b>{over ? <> over <b className="text-white">{over.name}</b>{why ? <span className="text-slate-400"> ({over.name.split(" ").slice(-1)[0]} is {why})</span> : null}</> : null}.
                  {deadSpot && <span className="ml-1 font-semibold text-rose-300">⚠ {start.name.split(" ").slice(-1)[0]} is {startWhy}{isMine ? ": fix this in Start/Sit." : "."}</span>}
                </li>
              );
            })}
          </ul>
          {isMine && <p className="mt-1 text-slate-400">Check Start/Sit for this week&apos;s call (it uses matchups, byes and injuries).</p>}
        </div>
      )}
      <div>
        <h3 className="mb-2 text-xs font-bold tracking-wide text-slate-400 uppercase">Best lineup this week</h3>
        <div className="overflow-hidden rounded-xl ring-1 ring-slate-800">
          {view.slots.map((s, i) => rowFor(s.x, s.slot, false, `${s.slot}-${i}`))}
        </div>
      </div>

      {view.bench.length > 0 && (
        <div>
          <h3 className="mb-2 text-xs font-bold tracking-wide text-slate-400 uppercase">Bench</h3>
          <div className="overflow-hidden rounded-xl ring-1 ring-slate-800">
            {view.bench.map((x) => rowFor(x, "BN", true))}
          </div>
        </div>
      )}

      <p className="text-[11px] text-slate-500">
        Best lineup is this week&apos;s, the same one Start/Sit picks: nobody who is out or on bye. The totals and position bars are for the {horizonLabel}.
        {lineupDiff ? ` Tags show where each player actually is in the lineup set on ${platformName}.` : ""}
        {viewing.unmatched > 0 && ` ${viewing.unmatched} rostered player${viewing.unmatched === 1 ? " isn't" : "s aren't"} shown (kickers, defenses or players outside our board).`}
        {" "}Wrong players? Refresh rosters in Trades or edit them in the league editor.
      </p>
      {reportFor && myManager && (() => {
        const pt = tradeTeams.find((x) => x.id === reportFor.partnerId);
        if (!pt) return null;
        return (
          <TradeReportSheet onClose={() => setReportFor(null)} ctx={{
            t: reportFor, cfg, league, myId: myManager, teams: tradeTeams,
            partner: { id: pt.id, name: pt.name, roster: pt.roster, lean: leans.get(pt.id) },
            weeksLeft, week, tuning: tuningForTrades,
          }} />
        );
      })()}
    </section>
  );
}
