"""How real seasons differ from preseason projections, for the Strategy Lab's season simulation.

For each past season with ESPN season projections in its archive, take the 170 players with the most projected
value over replacement and record what really happened: the share of games they played and their points per game
relative to the projection. The lab draws from these real (games, performance) pairs, so busts, breakouts and
injuries are as common as they have actually been, per position.

Also measures week-to-week scoring swings, and how much the next player on the depth chart scores when a team's
top RB / WR is out.

Writes web/data/season_model.json. Run by hand once a year after the season: python scripts/season_model.py
"""
from __future__ import annotations

import json
import os
import sys

import numpy as np
import pandas as pd

sys.path.insert(0, os.path.dirname(__file__))
from backtest import all_players, espn_preseason  # noqa: E402
from common import STAT_COMPONENTS, WEB_DATA_DIR, load_config, points_per_game  # noqa: E402
from update_data import attach_player_ids, fetch_nflverse_weekly  # noqa: E402

SEASONS = range(2018, 2026)
DRAFTED = 170
EARLY = 72  # first six rounds of a 12-team draft
REPLACEMENT = {"QB": 13, "RB": 31, "WR": 31, "TE": 13}  # nth-best projection = replacement level


def main() -> None:
    sc = load_config()["scoring"]
    players, e2s = all_players()
    pool, weekly, cuffs, used = [], [], [], []
    for season in SEASONS:
        e = espn_preseason(season, players, e2s)
        e = e[e["espn_comp"].map(lambda c: isinstance(c, dict))].copy()
        if len(e) < 300:  # 2023's projections are missing from ESPN's archive
            print(f"{season}: skipped, only {len(e)} projections")
            continue
        used.append(season)
        e["proj"] = [points_per_game(c, p, sc) for c, p in zip(e["espn_comp"], e["position"])]
        rep = {p: e.loc[e["position"] == p, "proj"].nlargest(n).min() for p, n in REPLACEMENT.items()}
        e["pick"] = (e["proj"] - e["position"].map(rep)).rank(ascending=False)
        e = e.set_index("player_id")

        w = attach_player_ids(fetch_nflverse_weekly(season).drop(columns=["headshot_url"], errors="ignore"), players)
        team_games = int(w["week"].max()) - 1  # one bye
        w = w[w["player_id"].notna()].copy()
        w["pts"] = [points_per_game(r, p, sc) for r, p in
                    zip(w[list(STAT_COMPONENTS)].fillna(0).to_dict("records"), w["position"])]

        d = e[e["pick"] <= DRAFTED].copy()
        g = w.groupby("player_id")["pts"].agg(["sum", "size"]).reindex(d.index).fillna(0)
        d["share"] = (g["size"] / team_games).clip(upper=1)
        d["ratio"] = np.where(g["size"] > 0, (g["sum"] / g["size"].clip(lower=1)) / (d["proj"] / team_games), 1.0)
        pool.append(d[["position", "pick", "share", "ratio"]])

        for pid, x in w[w["player_id"].isin(d.index)].groupby("player_id"):
            if len(x) >= 8:
                weekly.append((x["position"].iloc[0], x["pts"].mean(), x["pts"].std()))

        for pos in ("RB", "WR"):
            x = w[w["position"] == pos].assign(proj=lambda y: y["player_id"].map(e["proj"]).fillna(0))
            for _, t in x.groupby("team"):
                order = t.groupby("player_id")["proj"].max().sort_values(ascending=False)
                if len(order) < 2 or order.iloc[0] / team_games < 11:
                    continue
                top_weeks = set(t.loc[t["player_id"] == order.index[0], "week"])
                b = t[t["player_id"] == order.index[1]].set_index("week")["pts"]
                on, off = b[b.index.isin(top_weeks)], b[~b.index.isin(top_weeks)]
                if len(on) >= 4 and len(off):
                    cuffs.append((pos, (off.mean() - on.mean()) / (order.iloc[0] / team_games), len(off)))

    p = pd.concat(pool)
    wk = pd.DataFrame(weekly, columns=["pos", "mean", "sd"])
    cf = pd.DataFrame(cuffs, columns=["pos", "gain", "weeks"])
    out = {"seasons": used, "n": int(len(p)), "outcomes": {}, "weekSd": {}, "backupBoost": {}}
    for pos, x in p.groupby("position"):
        pairs = lambda y: [[round(float(a), 2), round(float(min(b, 3)), 2)] for a, b in zip(y["share"], y["ratio"])]  # noqa: E731
        out["outcomes"][pos] = {"early": pairs(x[x["pick"] <= EARLY]), "late": pairs(x[x["pick"] > EARLY])}
        y = wk[wk["pos"] == pos]
        out["weekSd"][pos] = [round(float(v), 2) for v in np.polyfit(np.sqrt(y["mean"].clip(lower=1)), y["sd"], 1)]
    for pos, x in cf.groupby("pos"):
        out["backupBoost"][pos] = round(float(np.average(x["gain"], weights=x["weeks"])), 2)
    path = WEB_DATA_DIR / "season_model.json"
    path.write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
    print(f"{out['n']} player seasons from {used}; weekSd {out['weekSd']}; backupBoost {out['backupBoost']}; "
          f"{path.stat().st_size / 1024:.0f} KB")
    print({k: (len(v["early"]), len(v["late"])) for k, v in out["outcomes"].items()})


if __name__ == "__main__":
    main()
