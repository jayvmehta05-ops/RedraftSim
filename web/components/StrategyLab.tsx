"use client";

import { useEffect, useRef, useState } from "react";
import { loadBotTuning } from "@/lib/botTuning";
import { simRounds } from "@/lib/draft";
import type { LeaguemateProfile } from "@/lib/leaguemates";
import type { SeasonModel } from "@/lib/seasonSim";
import { type DraftOutcome, type LabSetup, type Strategy, type StrategyResult, isReal, rankStrategies, seasonFor, simulateDraft, strategiesFor } from "@/lib/strategyLab";
import type { LeagueConfig, RankedPlayer } from "@/lib/types";
import { fmt } from "./ui";

const POS_NAME: Record<string, string> = { QB: "Quarterback", RB: "Running back", WR: "Wide receiver", TE: "Tight end" };
const POS_CLS: Record<string, string> = {
  QB: "bg-rose-500/15 text-rose-300", RB: "bg-emerald-500/15 text-emerald-300", WR: "bg-sky-500/15 text-sky-300", TE: "bg-amber-500/15 text-amber-300",
};
const FRAME_MS = 24; // work in short bursts so the page stays smooth
const pct = (x: number) => `${Math.round(x * 100)}%`;
const slotLabel = (s: number) => `1.${String(s).padStart(2, "0")}`;
const listNames = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

interface Results {
  slot: number; sims: number; teams: number; rounds: number; rows: StrategyResult[]; league: boolean; model: SeasonModel;
  board: RankedPlayer[]; cfg: LeagueConfig;
}

/** The last finished run, kept while you look at another tab. Gone on a page reload. */
const memory: { last: Results | null } = { last: null };

/**
 * Drafts and plays every plan `sims` times in short bursts, so the page stays responsive. Null if stopped.
 * Every plan in simulation i shares a seed: same seats, same bot randomness, same player seasons.
 */
async function runPlans(setup: LabSetup, plans: Strategy[], sims: number, stopped: () => boolean,
  onProgress: (done: number, secondsLeft: number) => void): Promise<Map<string, DraftOutcome[]> | null> {
  const outcomes = new Map<string, DraftOutcome[]>(plans.map((s) => [s.id, []]));
  const began = performance.now();
  let t = began;
  for (let i = 0; i < sims; i++) {
    const seed = 1000 + i * 7919;
    const season = seasonFor(setup, seed);
    for (const s of plans) {
      outcomes.get(s.id)!.push(simulateDraft(setup, s, seed, season));
      if (performance.now() - t > FRAME_MS) {
        onProgress((i + 1) / sims, ((performance.now() - began) / (i + 1)) * (sims - i - 1) / 1000);
        await new Promise((r) => setTimeout(r, 0));
        if (stopped()) return null;
        t = performance.now();
      }
    }
  }
  return outcomes;
}

export default function StrategyLab({ board, cfg, leaguemates, myManager, leagueName }: {
  board: RankedPlayer[]; cfg: LeagueConfig; leaguemates: LeaguemateProfile[]; myManager: string | null; leagueName: string | null;
}) {
  const teams = cfg.teams;
  const { rounds, reserved, cut } = simRounds(cfg, board.length);
  const plans = strategiesFor(cfg);
  // "League-sized": one simulated draft for every pick in a real draft of your league (teams x rounds)
  const leagueSized = teams * cfg.draft_rounds;
  const sizes = [
    { label: "Quick", n: Math.max(20, Math.round(leagueSized / 2)) },
    { label: "League-sized", n: leagueSized },
    { label: "Thorough", n: leagueSized * 4 },
  ];
  const opponentsAll = leaguemates.filter((m) => m.managerId !== myManager);
  const [slotPick, setSlot] = useState(1);
  const slot = Math.min(slotPick, teams); // the league may have shrunk since the slot was picked
  const [size, setSize] = useState(1);
  const sims = sizes[size].n;
  const [useLeague, setUseLeague] = useState(true);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState<number | null>(null);
  const [left, setLeft] = useState(0); // estimated seconds to go
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Results | null>(() => memory.last);
  useEffect(() => { memory.last = results; }, [results]);
  const runId = useRef(0); // bumping it stops whatever is running
  useEffect(() => () => { runId.current += 1; }, []);

  // Best available always runs: it's the yardstick every other plan is measured against
  const chosen = plans.filter((s) => s.id === "bpa" || !skipped.has(s.id));

  const run = async () => {
    const id = ++runId.current;
    setError(null);
    setProgress(0);
    setLeft(0);
    try {
      const model = (await import("@/data/season_model.json").then((m) => m.default ?? m)) as unknown as SeasonModel;
      const byAdp = [...board].sort((a, b) => a.cur.adp - b.cur.adp);
      const league = useLeague && opponentsAll.length > 0;
      const setup = { byAdp, cfg, teams, rounds, userTeam: slot - 1, opponents: league ? opponentsAll : [], tuning: loadBotTuning(), model };
      if (runId.current !== id) return;
      const outcomes = await runPlans(setup, chosen, sims, () => runId.current !== id, (done, secs) => { setProgress(done); setLeft(secs); });
      if (!outcomes) return;
      setResults({ slot, sims, teams, rounds, rows: rankStrategies(chosen, outcomes), league, model, board, cfg });
      setProgress(null);
      setTimeout(() => document.getElementById("lab-results")?.scrollIntoView({ block: "start" }), 60); // it's far below on a phone
    } catch {
      if (runId.current !== id) return;
      setProgress(null);
      setError("The simulation couldn't finish. Check your connection and try again.");
    }
  };
  const stop = () => { runId.current += 1; setProgress(null); };

  return (
    <section className="space-y-4" data-noswipe-page={progress != null ? "" : undefined}>
      <div className="rounded-2xl bg-slate-900 p-5 ring-1 ring-slate-800">
        <h2 className="text-lg font-semibold text-white">Draft strategy lab</h2>
        <p className="mt-1 text-sm text-slate-400">
          Drafts your league over and over from your slot, once per plan, then plays out each season week by week with busts,
          breakouts and injuries taken from real past seasons. Every plan faces the same opponents and the same luck.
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
              {sizes.map((o, i) => (
                <button key={o.label} onClick={() => setSize(i)}
                  className={`flex-1 rounded-md px-2.5 py-1 text-xs font-semibold ${size === i ? "bg-slate-600 text-white" : "text-slate-400"}`}>
                  <span className="whitespace-nowrap">{o.label}</span><span className="block text-[10px] font-normal tabular-nums opacity-70">{o.n}</span>
                </button>
              ))}
            </div>
            <p className="mt-1 max-w-[17rem] text-[10px] leading-snug text-slate-500">
              League-sized = {teams} teams × {cfg.draft_rounds} rounds. Thorough is best for telling close plans apart.
            </p>
          </div>
        </div>
        {opponentsAll.length > 0 && (
          <label className="mt-3 flex items-center gap-2 text-sm text-slate-300">
            <input type="checkbox" checked={useLeague} onChange={(e) => setUseLeague(e.target.checked)} className="accent-emerald-500" />
            Draft against my leaguemates{leagueName ? ` (${leagueName})` : ""}
          </label>
        )}
        {useLeague && opponentsAll.length > 0 && !myManager && (
          <p className="mt-1 text-xs text-amber-300/80">Tip: pick your own team in Settings → Your league so you aren&apos;t also drafting against yourself.</p>
        )}
        <div className="mt-4 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-5">
          {plans.map((s) => {
            const locked = s.id === "bpa";
            const on = chosen.includes(s);
            return (
              <label key={s.id} className={`flex items-start gap-2 rounded-lg px-3 py-2 text-xs ring-1 ${locked ? "" : "cursor-pointer"} ${on ? "bg-emerald-500/10 ring-emerald-500/30" : "bg-slate-950/60 ring-slate-800"}`}>
                <input type="checkbox" checked={on} disabled={locked} className="mt-0.5 accent-emerald-500"
                  onChange={() => setSkipped((c) => { const n = new Set(c); if (n.has(s.id)) n.delete(s.id); else n.add(s.id); return n; })} />
                <span><b className="block text-slate-200">{s.label}{locked && <span className="font-normal text-slate-500"> · yardstick</span>}</b><span className="text-slate-500">{s.desc}</span></span>
              </label>
            );
          })}
        </div>
        {error && <p role="alert" className="mt-3 text-sm text-rose-300">{error}</p>}
        {progress == null ? (
          <button onClick={() => void run()} className="mt-4 w-full rounded-xl bg-emerald-500 py-3 text-sm font-bold text-slate-950 hover:bg-emerald-400">
            Run {(sims * chosen.length).toLocaleString()} drafts from {slotLabel(slot)}
          </button>
        ) : (
          <div className="mt-4">
            <div className="h-2 overflow-hidden rounded-full bg-slate-800"><div className="h-full bg-emerald-400 transition-all" style={{ width: pct(progress) }} /></div>
            <div className="mt-1 flex justify-between text-[11px] text-slate-500">
              <span>Drafting and playing out seasons… {pct(progress)}{progress > 0.03 && ` · about ${left < 90 ? `${Math.ceil(left)} sec` : `${Math.round(left / 60)} min`} left`}</span>
              <button onClick={stop} className="text-slate-400 hover:text-white">Cancel</button>
            </div>
          </div>
        )}
      </div>
      {results && <LabResults r={results} stale={results.cfg !== cfg || results.board !== board} reserved={reserved} cut={cut} />}
    </section>
  );
}

function LabResults({ r, stale, reserved, cut }: { r: Results; stale: boolean; reserved: number; cut: number }) {
  // The headline goes to the top plan only if it beat Best available by more than luck. Otherwise the answer is
  // "don't force anything", not whichever tied plan happened to land on top this time.
  const best = isReal(r.rows[0].vsBpa) ? r.rows[0] : r.rows.find((x) => x.strategy.id === "bpa")!;
  const gap = (x: StrategyResult) => (best.strategy.id === "bpa" ? x.vsBpa : x.vsBest);
  const ties = r.rows.filter((x) => x !== best && !isReal(gap(x)));
  const worse = r.rows.filter((x) => x !== best && isReal(gap(x)));
  const years = r.model.seasons;
  const missing = Array.from({ length: years[years.length - 1] - years[0] }, (_, i) => years[0] + i).filter((y) => !years.includes(y));
  const names = (xs: StrategyResult[]) => listNames(xs.map((x) => x.strategy.label));
  return (
    <div id="lab-results" className="scroll-mt-24 space-y-3">
      {stale && <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-200 ring-1 ring-amber-500/30">Your league settings or the player board changed after this run. Run it again for up-to-date results.</p>}

      {/* The answer, in words */}
      <div className="rounded-xl bg-emerald-500/10 p-4 ring-1 ring-emerald-500/30">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-300">
          Best plan from pick {slotLabel(r.slot)}{r.league ? " against your leaguemates" : ""}
        </div>
        <div className="mt-1 text-lg font-semibold text-white">{best.strategy.label}{ties.length > 0 && <span className="text-sm font-normal text-slate-400"> · nothing clearly beat it</span>}</div>
        <p className="mt-0.5 text-sm text-slate-300">{best.strategy.plan}</p>
        <ul className="mt-3 space-y-1 text-sm text-slate-200">
          {ties.length > 0
            ? <li>• <b>About as good:</b> {names(ties)}. The gaps are small enough to be luck, so pick the one that fits who falls to you.</li>
            : r.rows.length > 1 && <li>• It beat every other plan by more than luck explains.</li>}
          {worse.length > 0 && <li>• <b>Worse from this slot:</b> {names(worse)}.</li>}
        </ul>

        <div className="mt-3 text-[11px] font-semibold uppercase tracking-wide text-slate-400">What its first {best.rounds.length} picks usually look like</div>
        <ol className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {best.rounds.map((x, i) => (
            <li key={i} className="min-w-0 rounded-lg bg-slate-950/50 px-3 py-2 text-xs ring-1 ring-slate-800">
              <div className="text-[10px] text-slate-500">Round {i + 1} · {pct(x.posShare)} of drafts</div>
              <div className="mt-0.5 flex items-center gap-1.5">
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${POS_CLS[x.pos] ?? "bg-slate-800 text-slate-300"}`}>{x.pos}</span>
                <span className="truncate font-semibold text-white">{POS_NAME[x.pos] ?? x.pos}</span>
              </div>
              <div className="mt-0.5 truncate text-slate-400">often {x.name}</div>
            </li>
          ))}
        </ol>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          <Stat label="Points a week" value={fmt(best.avgPoints, 1)} />
          <Stat label="Made the playoffs" value={pct(best.playoffs)} sub={`average finish ${fmt(best.avgRank, 1)} of ${r.teams}`} />
          <Stat label="Won the title" value={pct(best.titles)} sub={`even odds: ${pct(1 / r.teams)}`} />
        </div>
      </div>

      {/* Every plan, ranked */}
      <div className="overflow-hidden rounded-xl ring-1 ring-slate-800">
        <table className="w-full text-sm">
          <thead className="bg-slate-900 text-left text-[10px] uppercase tracking-wide text-slate-400">
            <tr>
              <th className="px-3 py-2">Plan</th>
              <th className="px-2 py-2 text-right">Pts/wk</th>
              <th className="px-2 py-2 text-right">vs best avail.</th>
              <th className="hidden px-2 py-2 text-right sm:table-cell">Playoffs</th>
              <th className="hidden px-2 py-2 text-right sm:table-cell">Title</th>
              <th className="hidden px-3 py-2 md:table-cell">First 4 rounds</th>
            </tr>
          </thead>
          <tbody>
            {r.rows.map((x, i) => {
              const real = isReal(x.vsBpa);
              const up = x.vsBpa.gain > -0.05; // never show "-0.0"
              return (
                <tr key={x.strategy.id} className={`border-t border-slate-800 ${x === best ? "bg-emerald-500/5" : ""}`}>
                  <td className="px-3 py-2">
                    <div className="font-medium text-white">{i + 1}. {x.strategy.label}</div>
                    <div className="text-[10px] text-slate-500 md:hidden">{x.rounds.map((y) => y.pos).join(" → ")}</div>
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums text-slate-200">{fmt(x.avgPoints, 1)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">
                    {x.strategy.id === "bpa" ? <span className="text-slate-500">yardstick</span> : (
                      <>
                        <span className={!real ? "text-slate-300" : up ? "text-emerald-300" : "text-rose-300"}>{up ? "+" : ""}{fmt(up ? Math.max(0, x.vsBpa.gain) : x.vsBpa.gain, 1)}</span>
                        <div className={`text-[10px] ${!real ? "text-slate-500" : up ? "text-emerald-300" : "text-rose-300"}`}>{!real ? "could be luck" : up ? "better" : "worse"}</div>
                      </>
                    )}
                  </td>
                  <td className="hidden px-2 py-2 text-right tabular-nums text-slate-300 sm:table-cell">{pct(x.playoffs)}</td>
                  <td className="hidden px-2 py-2 text-right tabular-nums text-slate-300 sm:table-cell">{pct(x.titles)}</td>
                  <td className="hidden px-3 py-2 text-xs text-slate-400 md:table-cell">{x.rounds.map((y) => y.pos).join(" → ")}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <details className="rounded-xl bg-slate-900/50 px-4 py-3 text-xs text-slate-400 ring-1 ring-slate-800">
        <summary className="cursor-pointer font-semibold text-slate-300">How to read this, and what it can&apos;t tell you</summary>
        <ul className="mt-2 list-disc space-y-1 pl-4">
          <li><b className="text-slate-300">Pts/wk:</b> what your lineup scored per week. Lineups are set before each game from what a manager would expect, hurt and bye-week players sit, and the bench or a waiver pickup fills in.</li>
          <li><b className="text-slate-300">&quot;Could be luck&quot;:</b> the gap is too small for {r.sims} drafts to tell apart. Title and playoff percentages swing more than points, so trust points first.</li>
          <li><b className="text-slate-300">Busts and injuries</b> come from {r.model.n.toLocaleString()} real player seasons ({years[0]}–{years[years.length - 1]}{missing.length > 0 && `, without ${listNames(missing.map(String))}`}) compared with ESPN&apos;s projections for them. A backup running back also scores more while the starter is out, by the amount real ones have.</li>
          <li><b className="text-slate-300">Home-field edge:</b> the seasons average out to this site&apos;s projections, and Best available drafts from those same projections. If the projections are off, another plan could do better than shown here.</li>
          <li><b className="text-slate-300">Not included:</b> trades, next year&apos;s real bye weeks (they&apos;re random here), and playoff rules that differ from 14 weeks plus a bracket.</li>
          <li>Each draft is {r.teams} teams × {r.rounds} rounds of QB/RB/WR/TE.{reserved > 0 && ` The other ${reserved} round${reserved > 1 ? "s are" : " is"} kicker and defense, which aren't projected.`}{cut > 0 && ` Your last ${cut} rounds are left out because the projected player pool runs out.`}</li>
        </ul>
      </details>
    </div>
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
