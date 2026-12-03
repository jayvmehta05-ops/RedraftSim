"use client";

import type { ImportedLeague } from "@/lib/types";

/** "Which team is yours?" as big buttons, with records to tell teams apart. */
export default function TeamPicker({ league, onPick }: { league: ImportedLeague; onPick: (managerId: string) => void }) {
  const record = new Map((league.rosters ?? []).map((r) => [r.managerId, r.record]));
  return (
    <div className="space-y-2">
      {league.managers.filter((m) => !record.size || record.has(m.id)).map((m) => {
        const r = record.get(m.id);
        return (
          <button key={m.id} onClick={() => onPick(m.id)}
            className="flex w-full items-center gap-3 rounded-xl bg-slate-900 px-4 py-3.5 text-left ring-1 ring-slate-800 transition hover:ring-emerald-500/60 active:bg-slate-800">
            <span className="min-w-0 flex-1 truncate text-base font-semibold text-white">{m.name}</span>
            {r && r.wins + r.losses + r.ties > 0 && <span className="text-sm tabular-nums text-slate-400">{r.wins}-{r.losses}{r.ties ? `-${r.ties}` : ""}</span>}
            <span className="text-emerald-400" aria-hidden>→</span>
          </button>
        );
      })}
    </div>
  );
}
