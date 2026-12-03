/**
 * League links: one person shares their league, leaguemates open /l/<code> with no login.
 * The shared copy holds only what a leaguemate can already see (no ESPN login, no personal edits).
 */
import type { ImportedLeague } from "./types";

async function call<T>(method: string, body?: unknown, query = ""): Promise<T> {
  const r = await fetch(`/api/shared${query}`, body
    ? { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
    : { method, cache: "no-store" });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(out.error ?? "League links are unavailable right now.");
  return out as T;
}

export const getShared = (code: string) => call<{ league: ImportedLeague; updatedAt: string }>("GET", undefined, `?code=${code}`);
export const createShared = (league: ImportedLeague) => call<{ code: string; key: string }>("POST", { league });
export const removeShared = (s: { code: string; key?: string }) => call<{ ok: true }>("DELETE", s);

/** After a refresh on the sharer's device, pass the new rosters on to everyone using the link. Quiet on failure. */
export function pushShared(league: ImportedLeague) {
  if (!league.share?.key) return;
  call("PUT", { code: league.share.code, key: league.share.key, league }).catch(() => { /* next refresh tries again */ });
}

export type ImportTarget =
  | { kind: "link"; code: string }
  | { kind: "sleeper"; id: string }
  | { kind: "espn"; id: string }
  | { kind: "sleeperUser"; name: string }
  | { kind: "bad"; why: string };

/** What someone typed or pasted: a Sleeper username, a Sleeper/ESPN league link (or ID), or one of our league links. */
export function detectImport(text: string, tab: "sleeper" | "espn"): ImportTarget | null {
  const t = text.trim();
  if (!t) return null;
  const ours = t.match(/\/l\/([A-Za-z0-9]{12})(?![A-Za-z0-9])/);
  if (ours) return { kind: "link", code: ours[1] };
  if (/sleeper\.(com|app)/i.test(t)) {
    const m = t.match(/(\d{15,})/);
    return m ? { kind: "sleeper", id: m[1] } : { kind: "bad", why: "That Sleeper link has no league number in it. Type your Sleeper username instead." };
  }
  const espn = t.match(/leagueId=(\d+)/i);
  if (espn) return { kind: "espn", id: espn[1] };
  if (/espn\.(com|go)/i.test(t)) return { kind: "bad", why: "That ESPN link has no league number (leagueId=…) in it. Open your league's page first, then copy the address." };
  if (/^\d{15,}$/.test(t)) return { kind: "sleeper", id: t };
  if (tab === "espn") {
    return /^\d{3,12}$/.test(t) ? { kind: "espn", id: t } : { kind: "bad", why: "Enter your league ID: just the number from the ESPN app (League → League Info)." };
  }
  if (/^@?[A-Za-z0-9_]{2,40}$/.test(t)) return { kind: "sleeperUser", name: t.replace(/^@/, "") };
  return { kind: "bad", why: "Type your Sleeper username, or paste your league's link." };
}

export interface SleeperChoice { id: string; name: string; teams: number; season: string }

/** A Sleeper username's leagues (Sleeper's public API; no password involved). */
export async function sleeperLeagues(name: string, seasons: number[]): Promise<{ userId: string; leagues: SleeperChoice[] }> {
  const get = async (path: string) => {
    const r = await fetch(`https://api.sleeper.app/v1/${path}`);
    if (!r.ok && r.status !== 404) throw new Error("Sleeper isn't answering right now. Try again in a minute.");
    return r.ok ? r.json() : null;
  };
  const user = await get(`user/${encodeURIComponent(name)}`);
  if (!user?.user_id) throw new Error(`No Sleeper account is named “${name}”. Your username is in the Sleeper app under your profile picture.`);
  const lists = await Promise.all(seasons.map((s) => get(`user/${user.user_id}/leagues/nfl/${s}`)));
  const leagues = lists.flatMap((l) => (Array.isArray(l) ? l : [])).map((l: { league_id: string; name: string; total_rosters: number; season: string }) =>
    ({ id: l.league_id, name: l.name, teams: l.total_rosters, season: l.season }));
  return { userId: String(user.user_id), leagues };
}
