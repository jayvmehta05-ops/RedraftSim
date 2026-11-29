/**
 * Seasonal touches: a small badge and (on the landing page) a light falling-particle effect that change with
 * the calendar. Decided in the browser from today's date, so the static page never shows a stale season.
 *
 * Preview any season with ?season=thanksgiving|holiday|playoffs|superbowl|draft|kickoff (or ?season=off).
 */
export type SeasonEffect = "leaves" | "snow" | "confetti" | null;
export interface Season {
  id: string;
  label: string;
  emoji: string;
  effect: SeasonEffect;
}

const SEASONS: Record<string, Season> = {
  kickoff: { id: "kickoff", label: "Kickoff week", emoji: "🏈", effect: "confetti" },
  thanksgiving: { id: "thanksgiving", label: "Thanksgiving week", emoji: "🦃", effect: "leaves" },
  holiday: { id: "holiday", label: "Holiday season", emoji: "❄️", effect: "snow" },
  playoffs: { id: "playoffs", label: "Fantasy playoffs", emoji: "❄️", effect: "snow" },
  nflPlayoffs: { id: "nflPlayoffs", label: "NFL playoffs", emoji: "🏈", effect: null },
  superbowl: { id: "superbowl", label: "Super Bowl week", emoji: "🏆", effect: "confetti" },
  draft: { id: "draft", label: "NFL Draft week", emoji: "📋", effect: "confetti" },
};

/** The season for a date (local time), or null for ordinary weeks. */
export function seasonFor(d: Date): Season | null {
  const m = d.getMonth() + 1; // 1-12
  const day = d.getDate();
  if (m === 9 && day <= 12) return SEASONS.kickoff;
  if (m === 11 && day >= 20) return SEASONS.thanksgiving;
  if (m === 12 && day < 13) return SEASONS.holiday;
  if ((m === 12 && day >= 13) || (m === 1 && day <= 6)) return SEASONS.playoffs; // fantasy playoffs, weeks 15-17/18
  if (m === 2 && day <= 12) return SEASONS.superbowl;
  if (m === 1) return SEASONS.nflPlayoffs;
  if ((m === 4 && day >= 20) || (m === 5 && day <= 2)) return SEASONS.draft;
  return null;
}

const FX_KEY = "redraft27.seasonFx";

/** Today's season in the browser, honoring a ?season= preview and the visitor's "hide effects" choice. */
export function currentSeason(): { season: Season | null; effectsOff: boolean } {
  let effectsOff = false;
  try { effectsOff = localStorage.getItem(FX_KEY) === "off"; } catch { /* storage unavailable */ }
  const forced = new URLSearchParams(window.location.search).get("season");
  if (forced === "off") return { season: null, effectsOff };
  if (forced && SEASONS[forced]) return { season: SEASONS[forced], effectsOff };
  return { season: seasonFor(new Date()), effectsOff };
}

export function setEffectsOff(off: boolean) {
  try { if (off) localStorage.setItem(FX_KEY, "off"); else localStorage.removeItem(FX_KEY); } catch { /* storage unavailable */ }
}
