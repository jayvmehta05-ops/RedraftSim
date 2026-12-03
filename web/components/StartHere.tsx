"use client";

import type { ImportedLeague } from "@/lib/types";
import ImportLeague from "./ImportLeague";

/** First screen for anyone without a league: one question, one box. Everything else is a quiet link below. */
export default function StartHere({ onImport, onOpenEditor, onBoard, onMock }: {
  onImport: (l: ImportedLeague) => void; onOpenEditor: () => void; onBoard: () => void; onMock: () => void;
}) {
  return (
    <div className="mx-auto max-w-md">
      <h2 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">Where&apos;s your league?</h2>
      <p className="mt-1.5 text-slate-300">Add it once. You&apos;ll get your best lineup, pickups and trades every week.</p>
      <ImportLeague open bare adding={false} onImport={onImport} onCancel={() => {}} onOpenEditor={onOpenEditor} />
      <div className="mt-2 border-t border-slate-800 pt-5">
        <div className="text-sm text-slate-400">No league? Look around first:</div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <button onClick={onBoard} className="rounded-xl bg-slate-900 px-3 py-3 text-sm font-semibold text-slate-100 ring-1 ring-slate-800 hover:ring-slate-600">Player rankings</button>
          <button onClick={onMock} className="rounded-xl bg-slate-900 px-3 py-3 text-sm font-semibold text-slate-100 ring-1 ring-slate-800 hover:ring-slate-600">Mock draft</button>
        </div>
      </div>
    </div>
  );
}
