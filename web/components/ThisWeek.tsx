"use client";

import { useMemo } from "react";
import type { LeagueSection } from "@/lib/help";
import { findPickups } from "@/lib/league";
import { boardMaps } from "@/lib/rosters";
import type { ImportedLeague, LeagueConfig, RankedPlayer } from "@/lib/types";
import type { WeekState } from "@/lib/useWeek";
import { type TeamPlan, type WeeklyPlayer, eligibleFor, statusLabel, teamPlan, weeklyValue } from "@/lib/weekly";
import { PosBadge, fmt, thumb } from "./ui";
import { useLeagueTeams } from "./useLeagueTeams";

const last = (p: RankedPlayer) => p.name.replace(/ (Jr\.|Sr\.|II|III|IV)$/, "").split(" ").slice(1).join(" ") || p.name;
const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }) : "kickoff");

type Tone = "do" | "warn" | "add";
interface Todo { key: string; tone: Tone; p: RankedPlayer; title: string; why: string; go: LeagueSection; cta: string }
const TONE: Record<Tone, { tag: string; cls: string }> = {
  do: { tag: "Change", cls: "bg-emerald-500 text-slate-950" },
  warn: { tag: "Watch", cls: "bg-amber-400 text-slate-950" },
  add: { tag: "Pick up", cls: "bg-sky-400 text-slate-950" },
};

/** Pair each player to start with the one he replaces: same position first, then anyone left. */
export function pairSwaps(plan: Pick<TeamPlan, "start" | "sit">): { start: WeeklyPlayer | null; sit: WeeklyPlayer | null }[] {
  const sit = [...plan.sit];
  const take = (ok: (w: WeeklyPlayer) => boolean) => { const i = sit.findIndex(ok); return i >= 0 ? sit.splice(i, 1)[0] : null; };
  const rows = plan.start.map((start) => ({ start, sit: take((w) => w.p.pos === start.p.pos) }));
  for (const r of rows) r.sit ??= take(() => true);
  return [...rows, ...sit.map((w) => ({ start: null, sit: w }))];
}

/** The first screen during the season: the few things to do for your team this week, most important first. */
export default function ThisWeek({ board, cfg, league, myManager, weeksLeft, week, onGo, onRefresh, refreshing }: {
  board: RankedPlayer[]; cfg: LeagueConfig; league: ImportedLeague; myManager: string; weeksLeft: number; week: WeekState;
  onGo: (s: LeagueSection) => void; onRefresh: () => void; refreshing: boolean;
}) {
  const { data, error, now, reload } = week;
  const { teams, freeAgents } = useLeagueTeams(board, league, "ros", weeksLeft);
  const platform = league.provider === "espn" ? "ESPN" : league.provider === "sleeper" ? "Sleeper" : null;

  const view = useMemo(() => {
    if (!data || data.offseason || !now) return null;
    const maps = boardMaps(board);
    const plan = teamPlan(league, myManager, maps, data, cfg, now);
    if (!plan) return null;
    const todos: Todo[] = [];
    const set = plan.hasStarters;

    // Free agents by this week's points (healthy, with a game that hasn't started)
    const fas = freeAgents.map((x) => weeklyValue(x.p, data, cfg))
      .filter((w) => w.source === "espn" && !w.status && w.kickoff != null && w.kickoff > now).sort((a, b) => b.pts - a.pts);
    const me = teams.find((t) => t.id === myManager);
    const season = new Map(me?.roster.map((x) => [x.p.id, x.v]) ?? []);
    const drop = [...plan.bench].sort((a, b) => (season.get(a.p.id) ?? 0) - (season.get(b.p.id) ?? 0)).find((w) => !me?.parked.has(w.p.id) && !plan.slots.some((x) => x.backup?.p.id === w.p.id) && (season.get(w.p.id) ?? 0) < 45)?.p ?? null;
    const used = new Set<string>();
    let picked = false;

    // 1. Lineup changes
    for (const { start, sit } of set ? pairSwaps(plan) : []) {
      if (start) {
        todos.push({
          key: `s${start.p.id}`, tone: "do", p: start.p, title: sit ? `Start ${start.p.name} over ${last(sit.p)}` : `Start ${start.p.name}`,
          why: !sit ? "You have an empty spot he can fill." : sit.source === "out" ? `${last(sit.p)} is ${sit.outWhy}.` : `${fmt(start.pts)} projected points against ${fmt(sit.pts)}.`,
          go: "startsit", cta: "See lineup",
        });
      }
    }
    // 2. Spots nobody on your team can fill
    for (const s of plan.slots.filter((x) => !x.x)) {
      const fa = fas.find((w) => !used.has(w.p.id) && eligibleFor(s.slot, w.p, cfg));
      const hurt = (set ? plan.sit : plan.bench).find((w) => w.source === "out" && !used.has(w.p.id) && eligibleFor(s.slot, w.p, cfg));
      if (hurt) used.add(hurt.p.id);
      const because = hurt ? `${hurt.p.name} is ${hurt.outWhy}, and nobody on your bench can play ${s.slot}.` : `Nobody healthy on your team can play ${s.slot}.`;
      if (fa) {
        used.add(fa.p.id);
        picked = true;
        todos.push({ key: `a${fa.p.id}`, tone: "add", p: fa.p, title: `Pick up ${fa.p.name} for your ${s.slot} spot`, why: `${because} He projects ${fmt(fa.pts)}.`, go: "waivers", cta: "Waivers" });
      } else if (hurt) {
        todos.push({ key: `h${hurt.p.id}`, tone: "do", p: hurt.p, title: `Take ${hurt.p.name} out of your lineup`, why: because, go: "waivers", cta: "Waivers" });
      }
    }
    // 3. Questionable starters
    for (const s of plan.slots.filter((x) => x.risky && x.x && !x.locked)) {
      const x = s.x!;
      const b = s.backup;
      const early = b && x.kickoff && b.kickoff && b.kickoff < x.kickoff;
      todos.push({
        key: `w${x.p.id}`, tone: "warn", p: x.p, title: `Check ${x.p.name} before ${when(x.kickoff)}`,
        why: `${x.status}${x.part ? ` (${x.part.toLowerCase()})` : ""}. ${b ? `If he's ruled out, start ${b.p.name}${early ? `, but decide before ${last(b.p)} kicks off ${when(b.kickoff)}` : ""}.` : "You have no backup for him, so look at waivers."}`,
        go: b ? "startsit" : "waivers", cta: b ? "See lineup" : "Waivers",
      });
    }
    const backups = new Set(plan.slots.flatMap((x) => (x.backup ? [x.backup.p.id] : []))); // never suggest dropping someone just named as cover
    // 4. One pickup that helps for the rest of the season
    const mine = me;
    const best = !picked && mine ? findPickups(mine.roster, freeAgents, cfg, mine.parked).find((x) => x.gainPct >= 0.004 && !["IR", "PUP", "Out", "Doubtful", "Suspended", "NA"].includes(x.add.p.injury ?? "")) : null;
    if (best) {
      todos.push({
        key: `p${best.add.p.id}`, tone: "add", p: best.add.p, title: `Pick up ${best.add.p.name}`,
        why: `${best.starts && best.replaces ? `Better than ${best.replaces.p.name} the rest of the way.` : "Good backup for the rest of the season."}${best.drop && !backups.has(best.drop.p.id) ? ` You could drop ${best.drop.p.name}`.replace(/\.?$/, ".") : ""}`,
        go: "waivers", cta: "Waivers",
      });
    } else if (picked && drop && todos.some((t) => t.tone === "add")) {
      const t = todos.find((x) => x.tone === "add")!;
      t.why += ` You could drop ${drop.name}`.replace(/\.?$/, ".");
    }

    // This week's opponent
    const r = league.rosters?.find((x) => x.managerId === myManager);
    const oppId = r?.opponents?.[r.weekly?.length ?? -1] ?? null;
    const opp = oppId ? teamPlan(league, oppId, maps, data, cfg, now) : null;
    const oppName = league.managers.find((m) => m.id === oppId)?.name ?? null;
    return { plan, todos, opp: opp && oppName ? { name: oppName, pts: opp.currentTotal ?? opp.bestTotal } : null };
  }, [data, now, board, league, myManager, cfg, freeAgents, teams]);

  if (error && !data) {
    return (
      <div className="rounded-xl bg-slate-900/60 p-6 text-sm text-slate-400 ring-1 ring-slate-800">
        {error}
        <button onClick={reload} className="ml-3 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200">Try again</button>
      </div>
    );
  }
  if (!data || (!view && !data.offseason)) return <div className="rounded-xl bg-slate-900/60 p-6 text-sm text-slate-400 ring-1 ring-slate-800">Checking your team…</div>;
  if (!view) return <div className="rounded-xl bg-slate-900/60 p-6 text-sm text-slate-400 ring-1 ring-slate-800">There are no regular-season games this week, so there&apos;s nothing to do.</div>;

  const { plan, todos, opp } = view;
  const mineNow = plan.currentTotal ?? plan.bestTotal;
  const changes = todos.filter((t) => t.tone !== "warn").length;
  return (
    <section className="mx-auto max-w-2xl space-y-4">
      <h2 className="text-2xl font-bold tracking-tight text-white">
        {todos.length === 0 ? `You're all set for Week ${data.week}` : changes === 0 ? `Lineup's set. ${todos.length === 1 ? "One player" : `${todos.length} players`} to watch` : `${todos.length} thing${todos.length === 1 ? "" : "s"} to do for Week ${data.week}`}
      </h2>
      {opp && (
        <button onClick={() => onGo("odds")} className="flex w-full items-center gap-3 rounded-xl bg-slate-900 px-4 py-3 text-left ring-1 ring-slate-800 hover:ring-slate-600">
          <div className="min-w-0 flex-1"><div className="text-2xl font-black tabular-nums text-white">{fmt(mineNow)}</div><div className="text-xs text-slate-400">You, as set now</div></div>
          <div className="text-xs text-slate-500">projected</div>
          <div className="min-w-0 flex-1 text-right"><div className="text-2xl font-black tabular-nums text-slate-300">{fmt(opp.pts)}</div><div className="truncate text-xs text-slate-400">{opp.name}</div></div>
        </button>
      )}
      {todos.length === 0 && (
        <p className="rounded-xl bg-emerald-500/10 p-4 text-sm text-emerald-200 ring-1 ring-emerald-500/30">
          ✓ {plan.hasStarters ? "Your best lineup is already in, everyone in it is healthy, and no free agent would help much." : "Everyone in your best lineup is healthy, and no free agent would help much."} Check back before Sunday&apos;s games.
        </p>
      )}
      <ol className="space-y-2.5">
        {todos.map((t) => {
          const img = thumb(t.p.headshot, 64);
          return (
            <li key={t.key}>
              <button onClick={() => onGo(t.go)} className="flex w-full items-center gap-3 rounded-xl bg-slate-900 p-3.5 text-left ring-1 ring-slate-800 hover:ring-slate-600">
                {img
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={img} alt="" loading="lazy" className="h-11 w-11 shrink-0 rounded-full bg-slate-800 object-cover" />
                  : <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-slate-800"><PosBadge pos={t.p.pos} /></span>}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${TONE[t.tone].cls}`}>{TONE[t.tone].tag}</span>
                    {t.p.injury && t.tone === "warn" && <span className="text-xs font-bold text-amber-300">{statusLabel(t.p.injury)}</span>}
                  </div>
                  <div className="mt-1 font-semibold text-white">{t.title}</div>
                  <div className="mt-0.5 text-sm text-slate-400">{t.why}</div>
                </div>
                <span className="shrink-0 text-lg text-slate-500" aria-label={t.cta}>›</span>
              </button>
            </li>
          );
        })}
      </ol>
      {!plan.hasStarters && league.provider !== "manual" && (
        <button onClick={onRefresh} disabled={refreshing} className="rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-bold text-slate-950 disabled:bg-slate-700">
          {refreshing ? "Refreshing…" : `Check my ${platform} lineup`}
        </button>
      )}
      {platform && changes > 0 && <p className="text-sm text-slate-400">Make changes in the {platform} app. This list updates on its own after that.</p>}
      <p className="text-xs text-slate-500">
        Injuries and projections come from ESPN and refresh every few minutes. {plan.extras.length ? "" : "Kickers and defenses aren't included."} Players can be ruled out up to 90 minutes before kickoff, so look once more on game day.
      </p>
    </section>
  );
}
