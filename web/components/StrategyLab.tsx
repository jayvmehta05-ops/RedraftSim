"use client";

import { loadBotTuning } from "@/lib/botTuning";
import { useRef, useState } from "react";
import type { LeaguemateProfile } from "@/lib/leaguemates";
import { STRATEGIES, type DraftOutcome, type StrategyResult, simulateDraft, summarize } from "@/lib/strategyLab";
import type { LeagueConfig, RankedPlayer } from "@/lib/types";
import { fmt } from "./ui";

const WEEKS = 17;
const POS_NAME: Record<string, string> = { QB: "Quarterback", RB: "Running back", WR: "Wide receiver", TE: "Tight end" };
const POS_CLS: Record<string, string> = {
  QB: "bg-rose-500/15 text-rose-300", RB: "bg-emerald-500/15 text-emerald-300", WR: "bg-sky-500/15 text-sky-300", TE: "bg-amber-500/15 text-amber-300",
};

/** How sure we are a strategy beats "best available": paired difference vs its standard error. */
function confidence(r: StrategyResult): { tag: string; cls: string; sure: boolean } {
  if (!r.vsBpa || r.strategy.id === "bpa") return { tag: "", cls: "text-slate-500", sure: false };
  const z = r.vsBpa.gain / Math.max(r.vsBpa.se, 1e-6);
  if (z >= 2) return { tag: "clearly better", cls: "text-emerald-300", sure: true };
  if (z <= -2) return { tag: "clearly worse", cls: "text-rose-300", sure: true };
  return { tag: "could be luck", cls: "text-slate-400", sure: false };
}

const perWeek = (seasonPts: number) => seasonPts / WEEKS;

export default function StrategyLab({ board, cfg, leaguemates, myManager, leagueName }: {
  board: RankedPlayer[]; cfg: LeagueConfig; leaguemates: LeaguemateProfile[]; myManager: string | null; leagueName: string | null;
}) {
  const teams = cfg.teams;
  const reserved = (cfg.roster.K ?? 0) + (cfg.roster.DST ?? 0);
  const totalRounds = cfg.draft_rounds;
  const rounds = Math.max(1, totalRounds - reserved);
  // "League-sized": one simulated draft for every pick in a real draft of your league (teams x rounds)
  const leagueSized = teams * totalRounds;
  const simOptions = [
    { n: Math.max(20, Math.round(leagueSized / 2)), label: "Quick" },
    { n: leagueSized, label: "League-sized" },
    { n: leagueSized * 2, label: "Thorough" },
  ];
  const opponentsAll = leaguemates.filter((m) => m.managerId !== myManager);
  const [slot, setSlot] = useState(1);
  const [sims, setSims] = useState(leagueSized);
  const [useLeague, setUseLeague] = useState(true);
  const [chosen, setChosen] = useState<Set<string>>(new Set(STRATEGIES.map((s) => s.id)));
  const [progress, setProgress] = useState<number | null>(null);
  const [results, setResults] = useState<{ slot: number; sims: number; rows: StrategyResult[]; league: boolean; ms: number } | null>(null);
  const cancel = useRef(false);
  const simsNow = simOptions.some((o) => o.n === sims) ? sims : leagueSized; // league size changed since

  const run = () => {
    // Best available always runs: it's the yardstick every other plan is measured against
    const strategies = STRATEGIES.filter((s) => s.id === "bpa" || chosen.has(s.id));
    const byAdp = [...board].sort((a, b) => a.cur.adp - b.cur.adp);
    const leagueMode = useLeague && opponentsAll.length > 0;
    const setup = { byAdp, cfg, teams, rounds, userTeam: slot - 1, opponents: leagueMode ? opponentsAll : [], tuning: loadBotTuning() };
    const outcomes = new Map<string, DraftOutcome[]>(strategies.map((s) => [s.id, []]));
    const total = simsNow;
    const t0 = performance.now();
    let i = 0;
    cancel.current = false;
    setProgress(0);
    const step = () => {
      if (cancel.current) { setProgress(null); return; }
      const until = Math.min(total, i + 3);
      for (; i < until; i++) {
        // same seed for every strategy in simulation i: same seats, same bot randomness, same player seasons
        for (const s of strategies) outcomes.get(s.id)!.push(simulateDraft(setup, s, 1000 + i * 7919));
      }
      setProgress(i / total);
      if (i < total) setTimeout(step, 0);
      else {
        const base = outcomes.get("bpa")!;
        const rows = strategies.map((s) => summarize(s, outcomes.get(s.id)!, base)).sort((a, b) => b.avgPoints - a.avgPoints);
        setResults({ slot, sims: total, rows, league: leagueMode, ms: performance.now() - t0 });
        setProgress(null);
      }
    };
    setTimeout(step, 0);
  };

  const bpa = results?.rows.find((r) => r.strategy.id === "bpa");
  const best = results?.rows[0];
  const bestConf = best ? confidence(best) : null;
  // If the top plan isn't clearly better than best available, say so instead of overselling it
  const tooClose = best && best.strategy.id !== "bpa" && !bestConf?.sure;
  const slotLabel = (s: number) => `1.${String(s).padStart(2, "0")}`;
  const runCount = simsNow * (chosen.has("bpa") ? chosen.size : chosen.size + 1);

  return (
    <section className="space-y-4">
      <div className="rounded-2xl bg-slate-900 p-5 ring-1 ring-slate-800">
        <h2 className="text-lg font-semibold text-white">Draft strategy lab</h2>
        <p className="mt-1 text-sm text-slate-400">
          Pick your draft slot and the lab drafts your league over and over, once for each plan, against bots that draft
          like your leaguemates. Then it plays out each season, with busts, breakouts and injuries, and shows which plan
          finished best. Every plan faces the same opponents and the same luck, so the plan is the only difference.
        </p>
        <div className="mt-4 grid gap-4 md:grid-cols-[1fr_auto]">
          <div>
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Your draft slot</div>
            <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-12">
              {Array.from({ length: teams }, (_, i) => i + 1).map((s) => (
                <button key={s} onClick={() => setSlot(s)}
                  className={`rounded-md py-1.5 text-xs font-semibold tabular-nums ${slot === s ? "bg-emerald-500 text-slate-950" : "bg-slate-800 text-slate-300 hover:bg-slate-700"}`}>
                  {slotLabel(s)}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Drafts per plan</div>
            <div className="flex rounded-lg bg-slate-800 p-1">
              {simOptions.map((o) => (
                <button key={o.label} onClick={() => setSims(o.n)}
                  className={`flex-1 rounded-md px-3 py-1 text-xs font-semibold ${simsNow === o.n ? "bg-slate-600 text-white" : "text-slate-400"}`}>
                  {o.label}<span className="block text-[10px] font-normal tabular-nums opacity-70">{o.n}</span>
                </button>
              ))}
            </div>
            <p className="mt-1 max-w-[16rem] text-[10px] leading-snug text-slate-500">
              League-sized = {teams} teams × {totalRounds} rounds = {leagueSized} drafts per plan, one for every pick in your real draft.
            </p>
          </div>
        </div>
        {opponentsAll.length > 0 && (
          <label className="mt-3 flex items-center gap-2 text-sm text-slate-300">
            <input type="checkbox" checked={useLeague} onChange={(e) => setUseLeague(e.target.checked)} className="accent-emerald-500" />
            Draft against my leaguemates{leagueName ? ` (${leagueName})` : ""}
          </label>
        )}
        <div className="mt-4 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-5">
          {STRATEGIES.map((s) => {
            const locked = s.id === "bpa";
            const on = locked || chosen.has(s.id);
            return (
              <label key={s.id} className={`flex items-start gap-2 rounded-lg px-3 py-2 text-xs ring-1 ${locked ? "" : "cursor-pointer"} ${on ? "bg-emerald-500/10 ring-emerald-500/30" : "bg-slate-950/60 ring-slate-800"}`}>
                <input type="checkbox" checked={on} disabled={locked} className="mt-0.5 accent-emerald-500"
                  onChange={() => setChosen((c) => { const n = new Set(c); if (n.has(s.id)) n.delete(s.id); else n.add(s.id); return n; })} />
                <span><b className="block text-slate-200">{s.label}{locked && <span className="font-normal text-slate-500"> · yardstick</span>}</b><span className="text-slate-500">{s.desc}</span></span>
              </label>
            );
          })}
        </div>
        {progress == null ? (
          <button onClick={run} className="mt-4 w-full rounded-xl bg-emerald-500 py-3 text-sm font-bold text-slate-950 hover:bg-emerald-400">
            Run {runCount.toLocaleString()} drafts from {slotLabel(slot)}
          </button>
        ) : (
          <div className="mt-4">
            <div className="h-2 overflow-hidden rounded-full bg-slate-800"><div className="h-full bg-emerald-400 transition-all" style={{ width: `${Math.round(progress * 100)}%` }} /></div>
            <div className="mt-1 flex justify-between text-[11px] text-slate-500">
              <span>Drafting and playing out seasons… {Math.round(progress * 100)}%</span>
              <button onClick={() => (cancel.current = true)} className="text-slate-400 hover:text-white">Cancel</button>
            </div>
          </div>
        )}
      </div>

      {results && best && bpa && (
        <div className="space-y-3">
          {/* The answer, in words */}
          <div className="rounded-xl bg-emerald-500/10 p-4 ring-1 ring-emerald-500/30">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-300">
              Your best plan from pick {slotLabel(results.slot)}{results.league ? " against your leaguemates" : ""}
            </div>
            <div className="mt-1 text-lg font-semibold text-white">{best.strategy.label}</div>
            <p className="mt-0.5 text-sm text-slate-300">{best.strategy.plan}</p>

            <div className="mt-3 text-[11px] font-semibold uppercase tracking-wide text-slate-400">What your first 4 picks usually look like</div>
            <ol className="mt-1.5 grid gap-1.5 sm:grid-cols-4">
              {best.rounds.map((r, i) => (
                <li key={i} className="rounded-lg bg-slate-950/50 px-3 py-2 text-xs ring-1 ring-slate-800">
                  <div className="text-[10px] text-slate-500">Round {i + 1}</div>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${POS_CLS[r.pos] ?? "bg-slate-800 text-slate-300"}`}>{r.pos}</span>
                    <span className="font-semibold text-white">{POS_NAME[r.pos] ?? r.pos}</span>
                  </div>
                  <div className="mt-0.5 truncate text-slate-400" title={`Most often ${r.name}; this position in ${Math.round(r.posShare * 100)}% of drafts`}>
                    often {r.name} · {Math.round(r.posShare * 100)}% of drafts
                  </div>
                </li>
              ))}
            </ol>

            <div className="mt-3 text-sm text-slate-200">
              {best.strategy.id === "bpa" ? (
                <>No plan beat simply taking the best player each pick. Draft the board and don&apos;t force a position.</>
              ) : tooClose ? (
                <>It came out on top, but only by <b>{fmt(perWeek(best.vsBpa?.gain ?? 0), 1)} points a week</b> over taking the best player each pick.
                  That&apos;s <b>{bestConf?.tag}</b>, so treat the top few plans as a tie and draft whatever falls to you.</>
              ) : (
                <>It beat taking the best player each pick by <b className="text-emerald-300">{fmt(perWeek(best.vsBpa?.gain ?? 0), 1)} points a week</b>,
                  and the gap held up across the simulations (<b>{bestConf?.tag}</b>).</>
              )}
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2 text-center">
              <Stat label="Points / week" value={fmt(perWeek(best.avgPoints), 1)} />
              <Stat label="Average finish" value={`${fmt(best.avgRank, 1)} of ${teams}`} />
              <Stat label="Won the league" value={`${Math.round(best.wins * 100)}%`} sub={`top 3: ${Math.round(best.top3 * 100)}%`} />
            </div>
          </div>

          {/* Every plan, ranked */}
          <div className="overflow-hidden rounded-xl ring-1 ring-slate-800">
            <table className="w-full text-sm">
              <thead className="bg-slate-900 text-left text-[10px] uppercase tracking-wide text-slate-400">
                <tr>
                  <th className="px-3 py-2">Plan</th>
                  <th className="px-2 py-2 text-right" title="Average points per week your starting lineup actually scored">Pts/wk</th>
                  <th className="px-2 py-2 text-right" title="Points per week vs taking the best player each pick, simulation by simulation">vs best avail.</th>
                  <th className="hidden px-2 py-2 text-right sm:table-cell" title="Average finish in your league">Finish</th>
                  <th className="hidden px-2 py-2 text-right sm:table-cell">Won league</th>
                  <th className="hidden px-3 py-2 md:table-cell">First 4 picks</th>
                </tr>
              </thead>
              <tbody>
                {results.rows.map((r, i) => {
                  const c = confidence(r);
                  const d = perWeek(r.vsBpa?.gain ?? 0);
                  return (
                    <tr key={r.strategy.id} className={`border-t border-slate-800 ${i === 0 ? "bg-emerald-500/5" : ""}`}>
                      <td className="px-3 py-2">
                        <div className="font-medium text-white">{i + 1}. {r.strategy.label}</div>
                        <div className="text-[10px] text-slate-500 md:hidden">{r.rounds.map((x) => x.pos).join(" → ")}</div>
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums text-slate-200">{fmt(perWeek(r.avgPoints), 1)}</td>
                      <td className="px-2 py-2 text-right tabular-nums">
                        {r.strategy.id === "bpa" ? <span className="text-slate-500">yardstick</span> : (
                          <>
                            <span className={d >= 0 ? "text-emerald-300" : "text-rose-300"}>{d >= 0 ? "+" : ""}{fmt(d, 1)}</span>
                            <div className={`text-[10px] ${c.cls}`}>{c.tag}</div>
                          </>
                        )}
                      </td>
                      <td className="hidden px-2 py-2 text-right tabular-nums text-slate-300 sm:table-cell">{fmt(r.avgRank, 1)}</td>
                      <td className="hidden px-2 py-2 text-right tabular-nums text-slate-300 sm:table-cell">{Math.round(r.wins * 100)}%</td>
                      <td className="hidden px-3 py-2 text-xs text-slate-400 md:table-cell">{r.rounds.map((x) => x.pos).join(" → ")}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <details className="rounded-xl bg-slate-900/50 px-4 py-3 text-xs text-slate-400 ring-1 ring-slate-800">
            <summary className="cursor-pointer font-semibold text-slate-300">How to read this</summary>
            <ul className="mt-2 list-disc space-y-1 pl-4">
              <li><b className="text-slate-300">Pts/wk</b>: what your best starting lineup scored per week once the season played out. Injured starters get replaced by your bench, so depth counts.</li>
              <li><b className="text-slate-300">vs best avail.</b>: points per week gained or lost compared with simply taking the best player each pick, in the exact same drafts.
                &quot;Clearly better&quot; means the gap held up across the simulations; &quot;could be luck&quot; means it&apos;s too small to trust.</li>
              <li><b className="text-slate-300">First 4 picks</b>: the positions you most often took in rounds 1–4 (QB quarterback, RB running back, WR wide receiver, TE tight end).</li>
              <li>Each draft is {teams} teams × {rounds} rounds of QB/RB/WR/TE{reserved ? ` (your other ${reserved} round${reserved > 1 ? "s are" : " is"} kicker/defense, which everyone takes last, so they're skipped)` : ""}.
                {" "}{results.sims} drafts per plan, {results.rows.length * results.sims} in all, in {(results.ms / 1000).toFixed(1)}s. They run fast because each pick is a quick calculation, not because corners were cut.</li>
              <li>Seasons are random but fair: running backs get hurt and bust more often than receivers, quarterbacks the least, and a given player has the same season in every plan&apos;s copy of a draft.</li>
            </ul>
          </details>
        </div>
      )}
    </section>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg bg-slate-950/50 px-2 py-2 ring-1 ring-slate-800">
      <div className="text-base font-bold tabular-nums text-white">{value}</div>
      <div className="text-[10px] text-slate-400">{label}</div>
      {sub && <div className="text-[10px] text-slate-500">{sub}</div>}
    </div>
  );
}
