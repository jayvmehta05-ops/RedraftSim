"""Next-August draft model: where will each player be drafted next season, given what we know today?

Learns from 2013-2026 real drafts: Fantasy Football Calculator's late-August 12-team PPR ADP
(https://fantasyfootballcalculator.com, free API, credit required) matched to nflverse stats from the season
before. ESPN's own ADP can't be used for this: it keeps moving during the season, so its archive shows
injuries and hot streaks rather than draft day.

Outputs per veteran (as of any week): predicted ADP, plus two season-point estimates (a direct model, and the
points players drafted there have actually scored). Rookies use a curve of real rookie ADP by NFL draft pick.

    python scripts/adp_model.py --build      # rebuild data/ffc_adp.csv + data/adp_training.csv.gz
    python scripts/adp_model.py --if-new     # the same, only when a new August's drafts exist (weekly job)
    python scripts/adp_model.py --backtest   # walk-forward test: train on earlier years only
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import warnings
from functools import lru_cache
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import DATA_DIR, WEB_DATA_DIR, merge_name  # noqa: E402

FFC_URL = "https://fantasyfootballcalculator.com/api/v1/adp/ppr?teams=12&year={season}"
FFC_CSV = DATA_DIR / "ffc_adp.csv"
TRAIN_CSV = DATA_DIR / "adp_training.csv.gz"
STATS_URL = "https://github.com/nflverse/nflverse-data/releases/download/stats_player/stats_player_week_{season}.csv"
PLAYERS_URL = "https://github.com/nflverse/nflverse-data/releases/download/players/players.csv"
POS = ["QB", "RB", "WR", "TE"]
FIRST = 2013
UNDRAFTED = 215.0
PREV_UNDRAFTED = 230.0
ALIAS = {"hollywood brown": "marquise brown"}

FEATURES = [
    "isQB", "isRB", "isWR", "isTE", "g", "gr", "ppg", "xpg", "tdpg", "tpg", "cpg", "apg", "ts", "wopr", "sd",
    "ppg5", "xpg5", "since", "total", "ppg_1", "g_1", "xpg_1", "ppg_2", "g_2", "missed_all", "age", "exp", "dp",
    "adp_prev", "bestppg", "frac", "blend", "r_ppg", "r_blend", "r_ppg5", "r_xpg", "r_total", "tmate", "qbpts",
]


def key_of(name: str, pos: str) -> str:
    k = merge_name(str(name))
    return f"{ALIAS.get(k, k)}|{pos}"


# --------------------------------------------------------------------------- inputs
def fetch_ffc(season: int) -> pd.DataFrame | None:
    """One season's August ADP, or None when it doesn't exist yet."""
    import requests
    r = requests.get(FFC_URL.format(season=season), timeout=60, headers={"User-Agent": "future-fantasy/1.0 (ADP API)"})
    if r.status_code != 200:
        return None
    d = r.json()
    meta = d.get("meta") or {}
    if not str(meta.get("start_date", "")).startswith(str(season)) or int(meta.get("total_drafts") or 0) < 100:
        return None
    df = pd.DataFrame(d.get("players") or [])
    if df.empty:
        return None
    df = df[df["position"].isin(POS)]
    return pd.DataFrame({"season": season, "name": df["name"], "position": df["position"], "adp": df["adp"],
                         "stdev": df["stdev"], "drafts": df["times_drafted"]})


@lru_cache(maxsize=1)
def ffc_table() -> pd.DataFrame:
    df = pd.read_csv(FFC_CSV)
    df["key"] = [key_of(n, p) for n, p in zip(df["name"], df["position"])]
    return df.drop_duplicates(["season", "key"])


def ffc(season: int) -> pd.DataFrame:
    t = ffc_table()
    return t[t["season"] == season].set_index("key")


@lru_cache(maxsize=1)
def nfl_players() -> pd.DataFrame:
    return pd.read_csv(PLAYERS_URL, low_memory=False).drop_duplicates("gsis_id").set_index("gsis_id")


@lru_cache(maxsize=20)
def weekly(season: int) -> pd.DataFrame:
    """Regular-season game lines with PPR points and a usage-only points estimate."""
    d = pd.read_csv(STATS_URL.format(season=season), low_memory=False)
    d = d[(d["season_type"] == "REG") & d["position"].isin(POS)].copy()

    def f(c: str) -> pd.Series:
        return d[c].fillna(0) if c in d else pd.Series(0.0, index=d.index)
    d["pts"] = (f("passing_yards") * .04 + f("passing_tds") * 4 - 2 * f("passing_interceptions")
                + f("rushing_yards") * .1 + f("rushing_tds") * 6 + f("receptions") + f("receiving_yards") * .1
                + f("receiving_tds") * 6
                - 2 * (f("rushing_fumbles_lost") + f("receiving_fumbles_lost") + f("sack_fumbles_lost"))
                + 2 * (f("passing_2pt_conversions") + f("rushing_2pt_conversions") + f("receiving_2pt_conversions")))
    d["opp"] = f("attempts") + f("carries") + f("targets")
    d["xp"] = f("targets") * 1.75 + f("carries") * .62 + f("attempts") * .42
    d["td"] = f("passing_tds") + f("rushing_tds") + f("receiving_tds")
    for c in ("targets", "carries", "attempts", "target_share", "wopr"):
        d[c] = f(c)
    return d[["player_id", "player_display_name", "position", "team", "week", "pts", "opp", "xp", "td",
              "targets", "carries", "attempts", "target_share", "wopr"]]


# --------------------------------------------------------------------------- features
def features(t: int, wk: int) -> pd.DataFrame:
    """Everything known after week `wk` of season `t`, for the draft before season t+1."""
    cur = weekly(t)
    cur = cur[cur["week"] <= wk]
    last = cur["week"].max()
    med = cur.groupby("player_id")["opp"].transform("median")
    full = cur[~((med >= 8) & (cur["opp"] < .3 * med))]  # drop injury exits
    g = full.groupby("player_id")
    o = pd.DataFrame({"g": g.size(), "ppg": g["pts"].mean(), "xpg": g["xp"].mean(), "tdpg": g["td"].mean(),
                      "tpg": g["targets"].mean(), "cpg": g["carries"].mean(), "apg": g["attempts"].mean(),
                      "ts": g["target_share"].mean(), "wopr": g["wopr"].mean(), "sd": g["pts"].std().fillna(6)})
    l5 = full.sort_values("week").groupby("player_id").tail(5).groupby("player_id")
    o["ppg5"], o["xpg5"] = l5["pts"].mean(), l5["xp"].mean()
    o["since"] = last - cur.groupby("player_id")["week"].max()
    o["team"] = cur.sort_values("week").groupby("player_id")["team"].last()
    o["total"] = cur.groupby("player_id")["pts"].sum()
    p1, p2 = weekly(t - 1).groupby("player_id"), weekly(t - 2).groupby("player_id")
    o = o.join(pd.DataFrame({"ppg_1": p1["pts"].mean(), "g_1": p1.size(), "xpg_1": p1["xp"].mean()}), how="outer")
    o = o.join(pd.DataFrame({"ppg_2": p2["pts"].mean(), "g_2": p2.size()}))
    meta = pd.concat([weekly(t - 2), weekly(t - 1), cur]).drop_duplicates("player_id", keep="last").set_index("player_id")
    o["name"], o["position"] = meta["player_display_name"].reindex(o.index), meta["position"].reindex(o.index)
    o = o[o["position"].isin(POS)].copy()
    o["missed_all"] = o["g"].isna().astype(int)
    o["g"], o["since"] = o["g"].fillna(0), o["since"].fillna(last)
    pl = nfl_players()
    born = pd.to_datetime(pl["birth_date"].reindex(o.index), errors="coerce")
    o["age"] = (pd.Timestamp(f"{t + 1}-09-05") - born).dt.days / 365.25
    o["exp"] = t + 1 - pl["rookie_season"].reindex(o.index)
    o["dp"] = np.log(pl["draft_pick"].reindex(o.index).fillna(280))
    o["key"] = [key_of(n, p) for n, p in zip(o["name"], o["position"])]
    o["adp_prev"] = np.log(o["key"].map(ffc(t)["adp"]).fillna(PREV_UNDRAFTED))
    o["bestppg"] = o[["ppg", "ppg_1", "ppg_2"]].max(axis=1)
    o["frac"], o["gr"] = wk / 17, o["g"] / last
    w1 = .4 * o["g_1"].fillna(0)
    o["blend"] = (o["g"] * o["ppg"].fillna(0) + w1 * o["ppg_1"].fillna(0)) / (o["g"] + w1).clip(lower=1)
    for c in ("ppg", "blend", "ppg5", "xpg", "total"):
        o[f"r_{c}"] = np.log(o.groupby("position")[c].rank(ascending=False).fillna(150))
    o["tmate"] = 0.0  # best same-position teammate
    for _, ix in o[o["g"] >= 3].groupby(["team", "position"]).groups.items():
        v = o.loc[ix, "ppg"]
        for i in ix:
            rest = v.drop(i)
            o.at[i, "tmate"] = rest.max() if len(rest) else 0.0
    qb = cur[cur["position"] == "QB"].groupby("team")
    o["qbpts"] = o["team"].map(qb["pts"].sum() / qb["week"].nunique())
    for p in POS:
        o[f"is{p}"] = (o["position"] == p).astype(int)
    o["t"], o["wk"] = t, wk
    relevant = (o["adp_prev"] < np.log(200)) | (o["ppg"].fillna(0) > 5) | (o["ppg_1"].fillna(0) > 7)
    nxt = ffc(t + 1)
    if len(nxt):
        o["adp_next"] = o["key"].map(nxt["adp"])
        relevant |= o["adp_next"].notna()
    return o[relevant].reset_index(names="gsis")


def build() -> None:
    frames = []
    for y in range(FIRST, 2100):
        d = fetch_ffc(y)
        if d is None:
            break
        frames.append(d)
        time.sleep(1.5)
    pd.concat(frames).to_csv(FFC_CSV, index=False)
    ffc_table.cache_clear()
    last = int(ffc_table()["season"].max())
    out = pd.concat([features(t, wk) for t in range(FIRST, last) for wk in (10, 13, 18)], ignore_index=True)
    pts = {}
    for y in range(FIRST + 1, last + 1):
        w = weekly(y)
        if w["week"].max() >= 17:  # finished seasons only
            pts[y] = w.groupby("player_id")["pts"].sum()
    out["next_pts"] = [pts[t + 1].get(g, 0.0) if t + 1 in pts else np.nan for g, t in zip(out["gsis"], out["t"])]
    cols = ["gsis", "name", "position", "t", "wk", "adp_next", "next_pts", *FEATURES]
    out[cols].round(4).to_csv(TRAIN_CSV, index=False, compression={"method": "gzip", "mtime": 0})
    print(f"[adp_model] {len(ffc_table())} ADP rows, {len(out)} training rows ({FIRST + 1}-{last} drafts)")


# --------------------------------------------------------------------------- models
def _trees(tr: pd.DataFrame, y: pd.Series, te: pd.DataFrame, w=None, iters=260, leaves=15, leaf=25, l2=3.0, et_leaf=3) -> np.ndarray:
    from sklearn.ensemble import ExtraTreesRegressor, HistGradientBoostingRegressor
    h = np.mean([HistGradientBoostingRegressor(max_iter=iters, learning_rate=.04, max_leaf_nodes=leaves,
                                               min_samples_leaf=leaf, l2_regularization=l2, max_features=.5,
                                               random_state=s).fit(tr[FEATURES], y, sample_weight=w).predict(te[FEATURES])
                 for s in range(4)], axis=0)
    e = ExtraTreesRegressor(400, min_samples_leaf=et_leaf, max_features=.5, n_jobs=-1, random_state=0) \
        .fit(tr[FEATURES].fillna(-1), y, sample_weight=w).predict(te[FEATURES].fillna(-1))
    return .5 * h + .5 * e


def fit_predict(tr: pd.DataFrame, te: pd.DataFrame) -> pd.DataFrame:
    """Predicted log ADP and season points for `te`, trained on `tr` (earlier seasons only)."""
    from sklearn.isotonic import IsotonicRegression
    y = np.log(tr["adp_next"].fillna(UNDRAFTED))
    out = pd.DataFrame({"gsis": te["gsis"], "log_adp": _trees(tr, y, te, w=1 / np.sqrt(np.exp(y)))}, index=te.index)
    fin = tr[tr["next_pts"].notna()]
    out["ml_pts"] = _trees(fin, fin["next_pts"], te, iters=160, leaves=10, leaf=40, l2=5.0, et_leaf=6)
    out["adp_pts"] = np.nan
    for p in POS:
        a, b = fin[(fin["position"] == p) & (fin["wk"] == 18)], (te["position"] == p)
        iso = IsotonicRegression(increasing=False, out_of_bounds="clip")
        iso.fit(np.log(a["adp_next"].fillna(UNDRAFTED)), a["next_pts"])
        out.loc[b, "adp_pts"] = iso.predict(out.loc[b, "log_adp"])
    return out


@lru_cache(maxsize=1)
def training() -> pd.DataFrame:
    return pd.read_csv(TRAIN_CSV)


@lru_cache(maxsize=32)
def predict(season: int, week: int) -> pd.DataFrame:
    """Live predictions as of `season` week `week`, indexed by gsis id: log_adp, ml_pts, adp_pts."""
    te = features(season, week)
    tr = training()
    return fit_predict(tr[tr["t"] < season], te).set_index("gsis")


def rookie_log_adp(pos: str, pick: float, grade: float = 1.0) -> float:
    """Typical August ADP (log) for a rookie drafted `pick`th overall, from real 2013+ rookies (recent years
    count more). `grade` > 1 marks a standout: Marvin Harrison Jr. and Bijan went far above their slot's average."""
    a, b = rookie_curve()[pos]
    return float(np.clip(a + b * np.log(pick + 4) - 5 * np.log(grade or 1.0), np.log(6), np.log(UNDRAFTED + 20)))


@lru_cache(maxsize=1)
def rookie_curve() -> dict:
    pl = nfl_players()
    t = ffc_table()
    r = pl[pl["rookie_season"].between(FIRST, t["season"].max()) & pl["position"].isin(POS) & (pl["draft_pick"] <= 150)]
    adp = t.set_index(["season", "key"])["adp"]
    y = np.log([adp.get((int(s), key_of(n, p)), UNDRAFTED) for s, n, p in zip(r["rookie_season"], r["display_name"], r["position"])])
    x = np.log(r["draft_pick"].to_numpy(float) + 4)
    wt = np.exp(.15 * (r["rookie_season"].to_numpy(float) - float(t["season"].max())))
    out = {}
    for p in POS:
        m = (r["position"] == p).to_numpy()
        b, a = np.polyfit(x[m], y[m], 1, w=np.sqrt(wt[m]))
        out[p] = (float(a), float(max(b, 0.05)))
    return out


def draft_shape() -> dict:
    """What real drafts look like, for calibrating the mock-draft bots (web/data/draft_shape.json)."""
    t = ffc_table()
    t = t[(t["drafts"] >= 20)]
    edges = [0, 3, 6, 12, 18, 24, 36, 48, 60, 84, 108, 132, 160]
    sd = [[round(float(g["adp"].mean()), 1), round(float(g["stdev"].median()), 2)]
          for _, g in t.groupby(pd.cut(t["adp"], edges), observed=True)]
    r = t[t["season"] >= t["season"].max() - 3].copy()
    r["rd"] = np.ceil(r.groupby("season")["adp"].rank(method="first") / 12).astype(int)
    share = r[r["rd"] <= 13].groupby(["rd", "position"]).size().unstack(fill_value=0)
    share = share.div(share.sum(axis=1), axis=0).round(3)
    return {"source": "Fantasy Football Calculator 12-team PPR", "seasons": [int(t["season"].min()), int(t["season"].max())],
            "spread": sd, "posShare": {str(k): v for k, v in share.to_dict("index").items()}}


# --------------------------------------------------------------------------- backtest
def backtest() -> dict:
    tr = training()
    res = {}
    for wk in (13, 18):
        rows = []
        for t in range(2018, int(tr["t"].max()) + 1):
            te = tr[(tr["t"] == t) & (tr["wk"] == wk)].copy()
            p = fit_predict(tr[tr["t"] < t], te)
            te["pr"], te["ar"] = p["log_adp"].rank(method="first"), te["adp_next"].rank(method="first")
            k = te[te["ar"] <= 120]
            rows.append({"rank_corr": k["pr"].corr(k["ar"], method="spearman"),
                         "top12": len(te[(te["ar"] <= 12) & (te["pr"] <= 12)]) / 12,
                         "top36": len(te[(te["ar"] <= 36) & (te["pr"] <= 36)]) / 36,
                         "top100": len(te[(te["ar"] <= 100) & (te["pr"] <= 100)]) / 100})
        res[str(wk)] = {k: round(float(v), 3) for k, v in pd.DataFrame(rows).mean().items()}
    return res


def main() -> None:
    warnings.filterwarnings("ignore")
    ap = argparse.ArgumentParser()
    ap.add_argument("--build", action="store_true")
    ap.add_argument("--backtest", action="store_true")
    ap.add_argument("--if-new", action="store_true")
    a = ap.parse_args()
    if a.if_new:
        nxt = int(ffc_table()["season"].max()) + 1
        # wait for the real thing: late-August drafts, not early-summer ones
        a.build = pd.Timestamp.today() >= pd.Timestamp(f"{nxt}-09-05") and fetch_ffc(nxt) is not None
        print(f"[adp_model] {nxt} drafts {'found: retraining' if a.build else 'not ready yet'}")
    if a.build:
        build()
        (WEB_DATA_DIR / "draft_shape.json").write_text(json.dumps(draft_shape(), separators=(",", ":")), encoding="utf-8")
    if a.backtest:
        print(json.dumps(backtest(), indent=1))


if __name__ == "__main__":
    main()
