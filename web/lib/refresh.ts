/**
 * Re-import a league's latest rosters/records from its platform, from the user's own browser.
 * ESPN private leagues use the cookies remembered on this device (never stored on our server).
 */
import { getShared } from "./sharedLeague";
import type { ImportedLeague } from "./types";

export const ESPN_AUTH_KEY = "redraft27.espnAuth";
/** Rosters older than this refresh automatically (on opening My League, returning to the tab, and every so often). */
export const AUTO_REFRESH_MS = 10 * 60 * 1000;

export interface EspnAuth {
  espnS2: string;
  swid: string;
}

export function savedEspnAuth(): EspnAuth | null {
  try {
    const a = JSON.parse(localStorage.getItem(ESPN_AUTH_KEY) ?? "null");
    return a?.espnS2 && a?.swid ? a : null;
  } catch {
    return null;
  }
}

export function rememberEspnAuth(a: EspnAuth | null) {
  try {
    if (a) localStorage.setItem(ESPN_AUTH_KEY, JSON.stringify(a));
    else localStorage.removeItem(ESPN_AUTH_KEY);
  } catch {
    /* storage unavailable */
  }
}

export interface RefreshResult {
  league?: ImportedLeague;
  error?: string;
  /** ESPN needs (fresh) login cookies for this private league */
  needsLogin?: boolean;
  notFound?: boolean;
}

/** Load a league from its platform. */
export async function importFrom(provider: string, id: string, season: number, auth: EspnAuth | null): Promise<RefreshResult> {
  try {
    const r = await fetch("/api/league", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, id, season, ...(provider === "espn" && auth ? auth : {}) }),
    });
    const body = await r.json();
    if (r.ok) return { league: body as ImportedLeague };
    return { error: body.error ?? `Import failed (${r.status})`, needsLogin: provider === "espn" && (r.status === 401 || r.status === 403), notFound: r.status === 404 };
  } catch {
    return { error: "Couldn't reach the server. Check your connection and try again." };
  }
}

export async function fetchLatest(league: ImportedLeague, auth?: EspnAuth | null): Promise<RefreshResult> {
  if (league.provider === "manual") return { error: "Hand-made leagues have nothing to refresh." };
  const saved = savedEspnAuth();
  let direct = await importFrom(league.provider, league.leagueId, Number(league.season), auth ?? saved);
  // An expired saved login shouldn't block a league that has since been made public
  if (direct.needsLogin && saved && !auth) {
    const open = await importFrom(league.provider, league.leagueId, Number(league.season), null);
    if (open.league) direct = open;
  }
  // Private ESPN league opened from a leaguemate's link: the shared copy is as fresh as the sharer's last visit
  if (direct.needsLogin && league.share && !auth) {
    try {
      const shared = (await getShared(league.share.code)).league;
      // never swap newer rosters for an older shared copy
      return Date.parse(shared.fetchedAt ?? "") >= Date.parse(league.fetchedAt ?? "") || !league.fetchedAt ? { league: shared } : { league };
    } catch (e) {
      if (!league.share.key) return { error: e instanceof Error ? e.message : "Couldn't refresh from the league link." };
    }
  }
  return direct;
}

export function isStale(league: ImportedLeague | null, now: number): boolean {
  if (!league || league.provider === "manual") return false;
  const t = league.fetchedAt ? Date.parse(league.fetchedAt) : 0;
  return !t || now - t > AUTO_REFRESH_MS;
}
