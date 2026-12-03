"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { getShared } from "@/lib/sharedLeague";
import type { ImportedLeague } from "@/lib/types";
import TeamPicker from "./TeamPicker";

const JOIN_KEY = "redraft.joinLeague"; // picked up by the app on load (components/App.tsx)

/** A league link: show the league, ask which team is yours, open the app with it loaded. */
export default function JoinLeague({ code }: { code: string }) {
  const router = useRouter();
  const [league, setLeague] = useState<ImportedLeague | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    getShared(code).then((r) => { if (live) setLeague(r.league); }, (e) => { if (live) setError(e instanceof Error ? e.message : "Couldn't open this link."); });
    return () => { live = false; };
  }, [code]);
  const join = (me: string | null) => {
    if (!league) return;
    try {
      sessionStorage.setItem(JOIN_KEY, JSON.stringify({ league: { ...league, share: { code } }, me }));
      router.push("/app#league");
    } catch {
      setError("This browser is blocking storage. Turn off private browsing and open the link again.");
    }
  };
  if (error) return <p role="alert" className="rounded-xl bg-rose-500/10 p-4 text-rose-200 ring-1 ring-rose-500/25">{error}</p>;
  if (!league) return <p className="text-slate-400">Loading the league…</p>;
  return (
    <>
      <p className="text-sm font-semibold text-emerald-400">You&apos;re invited</p>
      <h1 className="mt-1 text-3xl font-bold tracking-tight text-white">{league.name}</h1>
      <p className="mt-2 text-slate-300">Tap your team. You&apos;ll get lineup help, trade ideas and playoff odds. No login or codes.</p>
      <div className="mt-5"><TeamPicker league={league} onPick={join} /></div>
      <button onClick={() => join(null)} className="mt-4 text-sm text-slate-400 underline hover:text-white">I&apos;m just looking</button>
    </>
  );
}
