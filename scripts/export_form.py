"""Export recent form and defense-vs-position for the trade report (web/data/form.json).

  * recent:  each player's last 4 games this season as raw stat lines (the app scores them with each
             league's own rules), with the week and opponent.
  * defense: for every NFL defense, the average stat line it has allowed per game to QBs, RBs, WRs and TEs
             this season (summed across all players at that position in each game). The app scores these with
             the league's rules and ranks the 32 defenses, labeled "through week X".

Run on its own (python scripts/export_form.py) or from project_2027.py's export step.
"""
from __future__ import annotations

import json
import sqlite3

import pandas as pd

from common import STAT_COMPONENTS, WEB_DATA_DIR, connect

TEAM_FIX = {"LA": "LAR"}  # nflverse -> board (Sleeper) abbreviations
RECENT_GAMES = 4


def export_form(con: sqlite3.Connection, season: int, week: int) -> dict:
    cols = list(STAT_COMPONENTS)
    df = pd.read_sql_query(
        f"SELECT player_id, week, team, opponent, position, {','.join(cols)} FROM weekly_stats "
        "WHERE season = ? AND player_id IS NOT NULL AND position IN ('QB','RB','WR','TE')",
        con, params=(season,))
    df[cols] = df[cols].fillna(0.0)
    df["opponent"] = df["opponent"].map(lambda t: TEAM_FIX.get(t, t))

    recent: dict[str, list] = {}
    for pid, g in df.sort_values("week").groupby("player_id"):
        recent[str(pid)] = [[int(r.week), r.opponent or "", *[round(float(getattr(r, c)), 2) for c in cols]]
                            for r in g.tail(RECENT_GAMES).itertuples()]

    # Points allowed: everything a defense gave up to a position in one game, averaged over its games
    per_game = df.groupby(["opponent", "week", "position"])[cols].sum().reset_index()
    avg = per_game.groupby(["opponent", "position"])[cols].mean().reset_index()
    games = per_game.groupby("opponent")["week"].nunique()
    defense: dict[str, dict] = {}
    for r in avg.itertuples():
        d = defense.setdefault(r.opponent, {"games": int(games[r.opponent])})
        d[r.position] = [round(float(getattr(r, c)), 2) for c in cols]

    out = {"season": season, "throughWeek": week, "keys": cols, "recent": recent, "defense": defense}
    (WEB_DATA_DIR / "form.json").write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
    print(f"[form] {len(recent)} players' last {RECENT_GAMES} games, {len(defense)} defenses through week {week}")
    return out


if __name__ == "__main__":
    con = connect()
    season = con.execute("SELECT MAX(season) FROM weekly_stats").fetchone()[0]
    week = con.execute("SELECT MAX(week) FROM weekly_stats WHERE season = ?", (season,)).fetchone()[0]
    export_form(con, season, week)
