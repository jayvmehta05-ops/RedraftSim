"use client";

import { useEffect, useMemo, useState } from "react";
import { type FormData, type ReportContext, type Tone, buildTradeReport } from "@/lib/tradeReport";
import type { WeekData } from "@/lib/weekly";
import { IconClose } from "./icons";
import { LineupDiff } from "./TradeAssistant";
import { PosBadge, fmt } from "./ui";

let weekCache: Promise<WeekData | null> | null = null;
// Recent games + defense-vs-position: a separate file, loaded only when a report opens
let formCache: Promise<FormData | null> | null = null;
const loadForm = () => (formCache ??= import("@/data/form.json").then((m) => (m.default ?? m) as unknown as FormData).catch(() => null));
const loadWeek = () => (weekCache ??= fetch("/api/week").then((r) => (r.ok ? r.json() : null)).catch(() => null));

const TONE: Record<Tone, { icon: string; cls: string }> = {
  good: { icon: "✓", cls: "text-emerald-300" },
  bad: { icon: "✕", cls: "text-rose-300" },
  warn: { icon: "!", cls: "text-amber-300" },
  info: { icon: "•", cls: "text-slate-300" },
};

/** The full pro-style report for one trade, in a side sheet: verdict, numbers, lineup, partner view, risks, ladder, message. */
export default function TradeReportSheet({ ctx, onClose }: { ctx: Omit<ReportContext, "weekData" | "form">; onClose: () => void }) {
  const [weekData, setWeekData] = useState<WeekData | null>(null);
  const [form, setForm] = useState<FormData | null>(null);
  useEffect(() => { void loadForm().then(setForm); }, []);
  const [copied, setCopied] = useState(false);
  useEffect(() => { void loadWeek().then((w) => setWeekData(w && !("error" in w) ? w : null)); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  const r = useMemo(() => buildTradeReport({ ...ctx, weekData, form }), [ctx, weekData, form]);
  const verdictCls = r.verdict === "accept" ? "bg-emerald-500 text-slate-950" : r.verdict === "counter" ? "bg-amber-400 text-slate-950" : "bg-rose-500 text-white";
  const groups = Array.from(new Set(r.findings.map((f) => f.check)));
  const h = "text-[11px] font-bold uppercase tracking-wide text-slate-400";

  return (
    <div className="ff-fade fixed inset-0 z-50 flex justify-end bg-black/50" onClick={onClose}>
      <aside role="dialog" aria-modal="true" aria-label="Trade report" onClick={(e) => e.stopPropagation()}
        className="ff-sheet-right flex h-full w-full max-w-xl flex-col bg-slate-950 ring-1 ring-slate-800">
        <div className="flex items-center gap-3 border-b border-slate-800 px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold text-white">Trade report · with {ctx.partner.name}</h2>
            <p className="truncate text-xs text-slate-400">{ctx.t.give.map((p) => p.name).join(" + ")} → {ctx.t.get.map((p) => p.name).join(" + ")}</p>
          </div>
          <button onClick={onClose} className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white" aria-label="Close"><IconClose className="h-4 w-4" /></button>
        </div>
        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-sm">
          {/* 1. Verdict */}
          <div className="flex items-start gap-3">
            <span className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-black uppercase ${verdictCls}`}>{r.verdict}</span>
            <p className="font-semibold text-white">{r.headline}</p>
          </div>

          {/* The 3-question test */}
          <div className="rounded-xl bg-slate-900/60 p-3 ring-1 ring-slate-800">
            <div className={h}>3-question test</div>
            <ul className="mt-2 space-y-1.5">
              {r.test.map((q) => (
                <li key={q.q} className="flex gap-2 text-xs">
                  <span className={q.pass ? "text-emerald-300" : "text-rose-300"}>{q.pass ? "✓" : "✕"}</span>
                  <span className="text-slate-200">{q.q} <span className="text-slate-400">{q.note}</span></span>
                </li>
              ))}
            </ul>
          </div>

          {/* 2. Players in/out */}
          <div>
            <div className={h}>Players</div>
            <div className="mt-2 overflow-hidden rounded-xl ring-1 ring-slate-800">
              <table className="w-full text-xs">
                <thead className="bg-slate-900 text-[10px] uppercase text-slate-500">
                  <tr><th className="px-2 py-1.5 text-left">Player</th><th className="px-1 py-1.5 text-right">ROS pts</th><th className="px-1 py-1.5 text-right">PPG</th><th className="px-1 py-1.5 text-right" title="ESPN rest-of-season points per game">ROS/g</th><th className="px-1 py-1.5 text-right" title="Average of the last 3 games, with your league's scoring">Last 3</th><th className="hidden px-2 py-1.5 text-right sm:table-cell">Usage</th></tr>
                </thead>
                <tbody>
                  {r.rows.map((row) => (
                    <tr key={row.p.id} className="border-t border-slate-800/70">
                      <td className="px-2 py-1.5">
                        <div className="flex items-center gap-1.5">
                          <span className={`text-[10px] font-bold ${row.side === "in" ? "text-emerald-300" : "text-rose-300"}`}>{row.side === "in" ? "IN" : "OUT"}</span>
                          <PosBadge pos={row.p.pos} /><span className="min-w-0 truncate font-semibold text-white">{row.p.name}</span>
                        </div>
                        <div className={`pl-7 text-[10px] ${row.status === "Healthy" ? "text-slate-500" : "text-amber-300"}`}>{row.status}</div>
                      </td>
                      <td className="px-1 py-1.5 text-right tabular-nums text-slate-200">{fmt(row.ros, 0)}</td>
                      <td className="px-1 py-1.5 text-right tabular-nums text-slate-300">{fmt(row.ppg)}</td>
                      <td className="px-1 py-1.5 text-right tabular-nums text-slate-300">{fmt(row.rosPpg)}</td>
                      <td className="px-1 py-1.5 text-right tabular-nums" title={row.last.length ? `Last games: ${row.last.map((x) => x.toFixed(1)).join(", ")}` : "No recent games"}>
                        <span className={row.lastAvg != null && row.ppg != null ? (row.lastAvg >= row.ppg * 1.2 ? "text-emerald-300" : row.lastAvg <= row.ppg * 0.75 ? "text-rose-300" : "text-slate-300") : "text-slate-500"}>{fmt(row.lastAvg)}</span>
                      </td>
                      <td className="hidden px-2 py-1.5 text-right text-slate-400 sm:table-cell">{row.usage}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-1 text-[10px] text-slate-500">ROS pts = projected points for the rest of the season (ESPN&apos;s projection when available, else this season&apos;s average; late in the season the last 4 games count for 30%; adjusted for injuries). PPG = this season. Last 3 = average of the last 3 games with your scoring{form ? ` (through week ${form.throughWeek})` : ""}: green = hot, red = cold.</p>
          </div>

          {/* 3. Lineup before vs after */}
          <div>
            <div className={h}>Your lineup before → after · {r.perWeek >= 0 ? "+" : ""}{r.perWeek.toFixed(1)} pts/week</div>
            <LineupDiff t={ctx.t} cfg={ctx.cfg} />
          </div>

          {/* Checks */}
          <div>
            <div className={h}>What a sharp manager would check</div>
            <div className="mt-2 space-y-2">
              {groups.map((g) => (
                <div key={g}>
                  <div className="text-[11px] font-semibold text-slate-300">{g}</div>
                  <ul className="mt-0.5 space-y-0.5">
                    {r.findings.filter((f) => f.check === g).map((f) => (
                      <li key={f.text} className="flex gap-2 text-xs"><span className={`w-3 shrink-0 text-center ${TONE[f.tone].cls}`}>{TONE[f.tone].icon}</span><span className="text-slate-300">{f.text}</span></li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>

          {/* 4. Their view */}
          <div>
            <div className={h}>{ctx.partner.name}&apos;s view</div>
            <ul className="mt-1 space-y-0.5 text-xs text-slate-300">{r.partnerView.map((x) => <li key={x}>• {x}</li>)}</ul>
          </div>

          {/* 6. Negotiation ladder */}
          {r.verdict !== "decline" && r.ladder.length > 0 && (
            <div>
              <div className={h}>Negotiation ladder</div>
              <ol className="mt-2 space-y-2">
                {r.ladder.map((l, i) => (
                  <li key={l.label} className="rounded-lg bg-slate-900/60 p-2.5 text-xs ring-1 ring-slate-800">
                    <div className="font-semibold text-white">{i + 1}. {l.label}</div>
                    <div className="mt-0.5 text-slate-300">{l.t.give.map((p) => p.name).join(" + ")} → {l.t.get.map((p) => p.name).join(" + ")}</div>
                    <div className="mt-0.5 text-slate-500">{l.t.myGain >= 0 ? "+" : ""}{(l.t.myGain / Math.max(ctx.weeksLeft, 1)).toFixed(1)} pts/week for you · {Math.round(l.t.accept * 100)}% chance they say yes</div>
                  </li>
                ))}
              </ol>
              <p className="mt-1 text-[10px] text-slate-500">If the max offer gets turned down, walk away. Standing pat is a valid answer.</p>
            </div>
          )}

          {/* 7. Message */}
          <div>
            <div className={h}>Message to send</div>
            <div className="mt-1 rounded-lg bg-slate-900 p-3 text-xs text-slate-200 ring-1 ring-slate-800">{r.message}</div>
            {r.verdict !== "decline" && (
              <button onClick={() => { void navigator.clipboard.writeText(r.message).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }).catch(() => {}); }}
                className="mt-2 rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400">{copied ? "Copied ✓" : "Copy message"}</button>
            )}
          </div>

          {/* Honest about gaps */}
          {r.missing.length > 0 && (
            <div className="rounded-lg bg-slate-900/40 p-3 text-[11px] text-slate-400 ring-1 ring-slate-800">
              <div className="font-semibold text-slate-300">Not checked (no data yet)</div>
              <ul className="mt-1 space-y-0.5">{r.missing.map((m) => <li key={m}>• {m}</li>)}</ul>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
