/**
 * League links (supabase/shared_leagues.sql).
 *   GET    /api/shared?code=…            open a shared league
 *   POST   /api/shared {league}          share a league -> {code, key}   (key lets that person update or remove it)
 *   PUT    /api/shared {code, key, league}
 *   DELETE /api/shared {code, key}
 * Only league data a leaguemate can already see is stored. ESPN logins are never sent here.
 */
import type { NextRequest } from "next/server";
import type { ImportedLeague } from "@/lib/types";

const recent = new Map<string, number[]>();
function limited(request: Request, max: number) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const now = Date.now();
  const hits = (recent.get(ip) ?? []).filter((t) => now - t < 60_000);
  hits.push(now);
  recent.set(ip, hits);
  return hits.length > max;
}
const fail = (error: string, status: number) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

async function rpc<T>(fn: string, args: Record<string, string>): Promise<T | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim().replace(/\/$/, "");
  const key = (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)?.trim();
  if (!url || !key) return null;
  const r = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: "POST", headers: { apikey: key, "Content-Type": "application/json" }, body: JSON.stringify(args), cache: "no-store",
  }).catch(() => null);
  if (!r?.ok) {
    console.warn("[shared]", fn, r?.status, r ? (await r.text().catch(() => "")).slice(0, 200) : "no response");
    return null;
  }
  return (await r.json()) as T;
}

/** Keep only real league fields (never personal edits, keys or anything login-like). */
function clean(l: unknown): string | null {
  const x = l as ImportedLeague | null;
  if (!x || typeof x !== "object" || !Array.isArray(x.managers) || !x.managers.length || !x.roster || !x.scoring) return null;
  // Anyone can post here, so insist on the shapes the app relies on: a broken copy must not break a leaguemate's app
  if (!["sleeper", "espn"].includes(x.provider) || typeof x.name !== "string" || !/^[A-Za-z0-9_-]{3,40}$/.test(String(x.leagueId))) return null;
  if (x.managers.length > 40 || !x.managers.every((m) => typeof m?.id === "string" && typeof m.name === "string")) return null;
  if (!Array.isArray(x.drafts) || !x.drafts.every((d) => Array.isArray(d?.picks)) || !Array.isArray(x.notes) || !(x.teams >= 2 && x.teams <= 40)) return null;
  if (x.rosters && !(Array.isArray(x.rosters) && x.rosters.every((r) => typeof r?.managerId === "string" && Array.isArray(r.playerIds)))) return null;
  if (![...Object.values(x.roster), ...Object.values(x.scoring)].every((v) => typeof v === "number")) return null;
  const keep: Record<string, unknown> = {};
  for (const k of ["provider", "leagueId", "season", "name", "teams", "roster", "scoring", "draftRounds", "notes", "managers", "drafts",
    "rosters", "fetchedAt", "kind", "schedule", "week"] as const) if (k in x) keep[k] = (x as unknown as Record<string, unknown>)[k];
  if (x.rosters) keep.rosters = x.rosters.map((r) => ({ ...r, manualIds: undefined, removedIds: undefined })); // your own edits stay yours
  const s = JSON.stringify(keep);
  return s.length <= 900_000 ? s : null;
}
const token = (n: number) => {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  return Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => abc[b % abc.length]).join("");
};
const okCode = (c: unknown): c is string => typeof c === "string" && /^[A-Za-z0-9]{12}$/.test(c);

export async function GET(request: NextRequest) {
  if (limited(request, 40)) return fail("Too many requests. Give it a minute.", 429);
  const code = request.nextUrl.searchParams.get("code");
  if (!okCode(code)) return fail("That league link isn't valid.", 400);
  const rows = await rpc<{ data: string; updated_at: string }[]>("shared_league_get", { p_code: code });
  if (!rows) return fail("League links are unavailable right now. Try again in a minute.", 503);
  if (!rows.length) return fail("That league link has expired or was removed. Ask for a new one.", 404);
  return Response.json({ league: JSON.parse(rows[0].data), updatedAt: rows[0].updated_at }, { headers: { "Cache-Control": "no-store" } });
}

async function body(request: Request): Promise<Record<string, unknown> | null> {
  try { return await request.json(); } catch { return null; }
}

export async function POST(request: Request) {
  if (limited(request, 6)) return fail("Too many tries. Give it a minute.", 429);
  const data = clean((await body(request))?.league);
  if (!data) return fail("Couldn't read that league.", 400);
  const code = token(12), key = token(32);
  const ok = await rpc<boolean>("shared_league_create", { p_code: code, p_key: key, p_data: data });
  return ok ? Response.json({ code, key }) : fail("Couldn't make a league link right now. Try again in a minute.", 503);
}

export async function PUT(request: Request) {
  if (limited(request, 20)) return fail("Too many tries. Give it a minute.", 429);
  const b = await body(request);
  const data = clean(b?.league);
  if (!okCode(b?.code) || typeof b?.key !== "string" || !data) return fail("Bad request", 400);
  const ok = await rpc<boolean>("shared_league_update", { p_code: b.code, p_key: b.key, p_data: data });
  return ok ? Response.json({ ok: true }) : fail("Couldn't update the league link.", ok === false ? 403 : 503);
}

export async function DELETE(request: Request) {
  if (limited(request, 20)) return fail("Too many tries. Give it a minute.", 429);
  const b = await body(request);
  if (!okCode(b?.code) || typeof b?.key !== "string") return fail("Bad request", 400);
  const ok = await rpc<boolean>("shared_league_delete", { p_code: b.code, p_key: b.key });
  return ok ? Response.json({ ok: true }) : fail("Couldn't remove the league link.", ok === false ? 403 : 503);
}
