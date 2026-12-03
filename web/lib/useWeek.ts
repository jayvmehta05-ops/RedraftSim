"use client";
/**
 * This week's projections and injury news, kept fresh while the app is open: every 5 minutes, and right away
 * when you come back to the tab. Players get ruled out up to kickoff, so this can't be a one-time load.
 */
import { useCallback, useEffect, useState } from "react";
import type { WeekData } from "./weekly";

export interface WeekState {
  data: WeekData | null;
  error: string | null;
  /** current time, ticking each minute (0 until loaded) */
  now: number;
  reload: () => void;
}

export function useWeek(): WeekState {
  const [data, setData] = useState<WeekData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [n, setN] = useState(0);
  useEffect(() => {
    let stop = false;
    let last = 0;
    const load = async () => {
      last = Date.now();
      try {
        const r = await fetch("/api/week");
        const body = await r.json();
        if (stop) return;
        if (r.ok) { setData(body as WeekData); setError(null); } else setError(body.error ?? "Weekly projections are unavailable right now.");
      } catch {
        if (!stop) setError("Couldn't load this week's projections. Check your connection.");
      }
      if (!stop) setNow(Date.now());
    };
    const check = () => {
      if (document.visibilityState !== "visible") return;
      setNow(Date.now());
      if (Date.now() - last > 5 * 60_000) void load();
    };
    const onBack = () => { if (document.visibilityState === "visible" && Date.now() - last > 60_000) void load(); };
    void load();
    const every = setInterval(check, 60_000);
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("focus", onBack);
    return () => {
      stop = true;
      clearInterval(every);
      document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("focus", onBack);
    };
  }, [n]);
  const reload = useCallback(() => setN((x) => x + 1), []);
  return { data, error, now, reload };
}
