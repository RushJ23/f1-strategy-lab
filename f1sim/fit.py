"""Per-race model fitting from lap data. Nothing here looks at the finishing order.

What is fitted from what (see docs/M0_REPORT.md, "Leakage guard"):

* fuel effect, tyre offsets/degradation, driver pace: one least-squares regression on clean-air
  green-flag lap times of this race (driver pace optionally replaced by qualifying gaps or zero);
* pit loss: in-lap / out-lap times against the regression's expected lap;
* overtaking: logistic fit on "follower within 1 s at the line -> ahead one lap later" events;
* neutralisation schedule: observed slow-down factor on each SC / VSC lap.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
from scipy.optimize import minimize

from .ingest import RaceData
from .model import CompoundModel, NeutralModel, OvertakeModel, RaceModel

DRY = ("SOFT", "MEDIUM", "HARD")
FUEL_PRIOR_TOTAL_S = 3.3  # ~110 kg at ~0.03 s/kg: lap-time gain from full to empty tank
FUEL_PRIOR_SD_FRAC = 0.35


def annotate_laps(race: RaceData) -> pd.DataFrame:
    """Add cumulative time, gap to the car ahead (at lap start and end), track status and a clean flag."""
    laps = race.laps.sort_values(["driver", "lap"]).copy()
    laps["cum_s"] = laps.groupby("driver")["time_s"].cumsum()
    laps = laps.sort_values(["lap", "cum_s"])
    laps["gap_end"] = laps.groupby("lap")["cum_s"].diff().fillna(np.inf)
    laps = laps.sort_values(["driver", "lap"])
    laps["gap_start"] = laps.groupby("driver")["gap_end"].shift(1).fillna(np.inf)
    status = race.lap_status()
    laps["status"] = [status[lap - 1] for lap in laps["lap"]]
    prev_status = ["G"] + status[:-1]
    laps["restart"] = [(status[lap - 1] == "G") and (prev_status[lap - 1] != "G") for lap in laps["lap"]]
    green = (laps["status"] == "G") & ~laps["pit_in"] & ~laps["pit_out"] & (laps["lap"] > 1) & ~laps["restart"]
    med = laps[green].groupby("driver")["time_s"].transform("median")
    laps["green"] = green & laps["compound"].isin(DRY)
    laps["clean"] = laps["green"] & (laps["gap_start"] > 1.5) & (laps["gap_end"] > 1.0)
    laps.loc[laps["clean"] & (laps["time_s"] > 1.07 * med.reindex(laps.index)), "clean"] = False
    return laps.reset_index(drop=True)


def _design(df: pd.DataFrame, drivers: list[str], compounds: list[str], extra: dict[str, tuple[str, float]]):
    """Columns: [driver dummies | intercept] + compound offsets (vs reference) + age per compound + extras + fuel."""
    cols, names = [], []
    for d in drivers:
        cols.append((df["driver"] == d).to_numpy(float))
        names.append(f"drv:{d}")
    if not drivers:
        cols.append(np.ones(len(df)))
        names.append("base")
    age = df["tyre_age"].to_numpy(float)
    for i, c in enumerate(compounds):
        on = (df["compound"] == c).to_numpy(float)
        if i > 0:
            cols.append(on)
            names.append(f"off:{c}")
        cols.append(on * age)
        names.append(f"deg:{c}")
        if c in extra:
            kind, val = extra[c]
            cols.append(on * (age * age if kind == "quad" else np.clip(age - val, 0, None)))
            names.append(f"extra:{c}")
    cols.append(-(df["lap"].to_numpy(float) - 1.0))
    names.append("fuel")
    return np.column_stack(cols), names


def _solve(X, y, names, fuel_prior: float, fuel_sd: float, sigma: float):
    """Least squares with a Gaussian prior on the fuel coefficient (it is nearly collinear with tyre age)."""
    row = np.zeros(X.shape[1])
    row[names.index("fuel")] = sigma / fuel_sd
    Xa = np.vstack([X, row])
    ya = np.r_[y, fuel_prior * sigma / fuel_sd]
    beta, *_ = np.linalg.lstsq(Xa, ya, rcond=None)
    return beta, y - X @ beta


def fit_pace_model(
    laps: pd.DataFrame,
    total_laps: int,
    fixed_pace: dict[str, float] | None = None,
    fuel_prior: float | None = None,
    fuel_sd: float | None = None,
    allow_shape: bool = True,
) -> dict:
    """Regress clean lap times on driver, compound, tyre age and fuel.

    ``laps`` needs driver, lap, time_s, compound, tyre_age. If ``fixed_pace`` is given, driver offsets
    are held at those values and only a common intercept is fitted.
    Returns base_lap_s, fuel, compounds (dict of CompoundModel), pace (dict), sigma.
    """
    df = laps
    fuel_prior = FUEL_PRIOR_TOTAL_S / total_laps if fuel_prior is None else fuel_prior
    fuel_sd = FUEL_PRIOR_SD_FRAC * fuel_prior if fuel_sd is None else fuel_sd
    counts = df["compound"].value_counts()
    compounds = [c for c in counts.index if counts[c] >= 8] or list(counts.index[:1])
    df = df[df["compound"].isin(compounds)]
    drivers = [] if fixed_pace is not None else sorted(df["driver"].unique())
    y = df["time_s"].to_numpy(float)
    if fixed_pace is not None:
        y = y - df["driver"].map(fixed_pace).fillna(0.0).to_numpy(float)

    def run(extra, keep):
        X, names = _design(df[keep], drivers, compounds, extra)
        sigma = 0.5
        for _ in range(3):
            beta, res = _solve(X, y[keep], names, fuel_prior, fuel_sd, sigma)
            sigma = max(1.4826 * np.median(np.abs(res - np.median(res))), 0.05)
        return beta, names, res, sigma

    keep = np.ones(len(df), dtype=bool)
    beta, names, res, sigma = run({}, keep)
    keep[np.flatnonzero(keep)[np.abs(res) > 3.5 * sigma]] = False  # one outlier-rejection pass
    beta, names, res, sigma = run({}, keep)

    # Optional curvature per compound: quadratic term or a cliff (hinge), kept only if clearly better (BIC).
    extra: dict[str, tuple[str, float]] = {}
    if allow_shape:
        n = int(keep.sum())
        best_rss = float(res @ res)
        for c in compounds:
            ages = df.loc[keep & (df["compound"] == c).to_numpy(), "tyre_age"]
            if len(ages) < 40:
                continue
            cands = [("quad", 0.0)] + [("cliff", float(a)) for a in range(8, int(ages.quantile(0.9)) - 2, 2)]
            choice = None
            for cand in cands:
                b2, n2, r2, _ = run({**extra, c: cand}, keep)
                rss = float(r2 @ r2)
                gain = n * np.log(best_rss / rss) - np.log(n)
                if b2[n2.index(f"extra:{c}")] > 0 and gain > 10 and (choice is None or rss < choice[1]):
                    choice = (cand, rss)
            if choice:
                extra[c] = choice[0]
                best_rss = choice[1]
        if extra:
            beta, names, res, sigma = run(extra, keep)

    coef = dict(zip(names, beta))
    if drivers:
        eff = {d: coef[f"drv:{d}"] for d in drivers}
        base = float(np.mean(list(eff.values())))
        pace = {d: float(v - base) for d, v in eff.items()}
    else:
        base, pace = float(coef["base"]), dict(fixed_pace or {})
    comp = {}
    for c in compounds:
        cm = CompoundModel(
            base_offset_s=float(coef.get(f"off:{c}", 0.0)),
            deg_s_per_lap=float(coef[f"deg:{c}"]),
            n_laps_fitted=int((df.loc[keep, "compound"] == c).sum()),
        )
        if c in extra:
            kind, val = extra[c]
            if kind == "quad":
                cm.deg_quad = float(coef[f"extra:{c}"])
            else:
                cm.cliff_lap, cm.cliff_slope_s_per_lap = int(val), float(coef[f"extra:{c}"])
        comp[c] = cm
    return {"base_lap_s": base, "fuel": float(coef["fuel"]), "compounds": comp, "pace": pace, "sigma": float(sigma)}


def expected_lap(model: RaceModel, laps: pd.DataFrame) -> np.ndarray:
    """Model's green-flag, clean-air lap time for each row of ``laps``."""
    pace = laps["driver"].map(model.driver_pace_s).fillna(0.0).to_numpy(float)
    tyre = np.zeros(len(laps))
    age = laps["tyre_age"].to_numpy(float)
    for c in laps["compound"].unique():
        m = (laps["compound"] == c).to_numpy()
        tyre[m] = model.tyre_penalty(c, age[m])
    return model.base_lap_s + pace - model.fuel_effect_s_per_lap * (laps["lap"].to_numpy(float) - 1) + tyre


def quali_pace(race: RaceData) -> dict[str, float]:
    """Pre-race pace estimate: qualifying gap to the field mean (drivers without a time get the slowest gap)."""
    q = {d["code"]: race.quali_s.get(d["code"]) for d in race.drivers}
    known = [v for v in q.values() if v is not None]
    if not known:
        return {c: 0.0 for c in q}
    best = min(known)
    worst = min(max(known), best * 1.03)
    gaps = {c: (min(v, worst) if v is not None else worst) - best for c, v in q.items()}
    mean = float(np.mean(list(gaps.values())))
    return {c: g - mean for c, g in gaps.items()}


def fit_model(race: RaceData, pace_source: str = "race") -> RaceModel:
    """Fit the full RaceModel. pace_source: 'race' (clean-air race laps), 'half' (first-half laps only),
    'half_all' (every parameter fitted on first-half laps only), 'quali' (qualifying gaps) or 'none' (all equal)."""
    laps = annotate_laps(race)
    if pace_source == "half_all":  # stricter guard: nothing in the model sees the second half
        laps = laps[laps["lap"] <= race.total_laps // 2].copy()
    codes = [d["code"] for d in race.drivers]
    clean = laps[laps["clean"]]
    if pace_source in ("race", "half_all"):
        fit = fit_pace_model(clean, race.total_laps, allow_shape=pace_source == "race")
    elif pace_source == "half":
        # Out-of-sample guard: driver pace from the first half only, then everything else with pace held fixed.
        half = race.total_laps // 2
        first = fit_pace_model(clean[clean["lap"] <= half], race.total_laps, allow_shape=False)
        tmp = RaceModel(base_lap_s=first["base_lap_s"], fuel_effect_s_per_lap=first["fuel"],
                        compounds=first["compounds"], driver_pace_s=dict(first["pace"]))
        _fill_sparse_drivers(tmp, laps[laps["lap"] <= half], race)
        fit = fit_pace_model(clean, race.total_laps, fixed_pace=tmp.driver_pace_s)
    else:
        fixed = quali_pace(race) if pace_source == "quali" else {c: 0.0 for c in codes}
        fit = fit_pace_model(clean, race.total_laps, fixed_pace=fixed)
    model = RaceModel(
        base_lap_s=fit["base_lap_s"], fuel_effect_s_per_lap=fit["fuel"], compounds=fit["compounds"],
        driver_pace_s=dict(fit["pace"]), pace_source=pace_source, lap_noise_sd_s=fit["sigma"],
    )
    if pace_source in ("race", "half_all"):
        _fill_sparse_drivers(model, laps, race)
    for c in codes:
        model.driver_pace_s.setdefault(c, 0.0)
    for c in DRY:  # compounds never seen in clean air: fall back to the average fitted compound
        if c not in model.compounds and model.compounds:
            vals = list(model.compounds.values())
            model.compounds[c] = CompoundModel(
                base_offset_s=float(np.mean([v.base_offset_s for v in vals])),
                deg_s_per_lap=float(np.mean([v.deg_s_per_lap for v in vals])),
            )
    laps["exp_s"] = expected_lap(model, laps)
    _fit_pit_loss(model, laps, race)
    _fit_lap1(model, laps, race)
    _fit_overtake(model, laps)
    _fit_neutral(model, laps, race)
    return model


def _fill_sparse_drivers(model: RaceModel, laps: pd.DataFrame, race: RaceData, min_laps: int = 6) -> None:
    """Drivers with almost no clean-air laps: use all their green laps (biased slow by traffic), else team-mate."""
    n_clean = laps[laps["clean"]].groupby("driver").size()
    tmp = RaceModel.from_dict(model.to_dict())
    tmp.driver_pace_s = {}
    for d in race.drivers:
        code = d["code"]
        if n_clean.get(code, 0) >= min_laps:
            continue
        g = laps[(laps["driver"] == code) & laps["green"]]
        g = g[g["compound"].isin(list(model.compounds))]
        if len(g) >= 3:
            model.driver_pace_s[code] = float(np.median(g["time_s"] - expected_lap(tmp, g)))
        else:
            mates = [model.driver_pace_s[m["code"]] for m in race.drivers
                     if m["team"] == d["team"] and m["code"] != code and n_clean.get(m["code"], 0) >= min_laps]
            model.driver_pace_s[code] = float(mates[0]) if mates else 0.5


def _fit_pit_loss(model: RaceModel, laps: pd.DataFrame, race: RaceData) -> None:
    nxt = laps.groupby("driver")[["time_s", "exp_s", "status", "pit_out", "pit_in"]].shift(-1)
    nxt_out = nxt["pit_out"].fillna(False).astype(bool)
    nxt_in = nxt["pit_in"].fillna(False).astype(bool)
    stops = laps[laps["pit_in"] & (laps["status"] == "G") & (nxt["status"] == "G") & nxt_out & ~nxt_in
                 & (laps["lap"] > 1)]
    if len(stops) >= 3:
        loss_in = (stops["time_s"] - stops["exp_s"]).to_numpy()
        loss_out = (nxt.loc[stops.index, "time_s"] - nxt.loc[stops.index, "exp_s"]).to_numpy()
        total = loss_in + loss_out
        ok = total < np.median(total) + 15  # drop botched stops / penalties served
        model.pit_in_loss_s = float(np.median(loss_in[ok]))
        model.pit_out_loss_s = float(np.median(loss_out[ok]))
        model.pit_loss_s = model.pit_in_loss_s + model.pit_out_loss_s
        model.pit_loss_sd_s = float(np.clip(1.4826 * np.median(np.abs(total[ok] - np.median(total[ok]))), 0.3, 3.0))
    durations = [x for v in race.pit_lane_s.values() for x in v if x < 60]
    model.pit_lane_time_s = float(np.median(durations)) if durations else model.pit_loss_s + 1.0


def _fit_lap1(model: RaceModel, laps: pd.DataFrame, race: RaceData) -> None:
    grid = {d["code"]: d["grid"] for d in race.drivers}
    l1 = laps[(laps["lap"] == 1) & ~laps["pit_in"]].copy()
    l1["grid"] = l1["driver"].map(grid)
    l1 = l1[l1["grid"] > 0]
    green_start = race.lap_status()[0] == "G"
    if green_start and len(l1) >= 8:
        y = (l1["time_s"] - (l1["exp_s"] - model.base_lap_s)).to_numpy()  # remove pace + tyre
        ok = y < np.median(y) + 8
        slope, icpt = np.polyfit(l1["grid"].to_numpy(float)[ok] - 1, y[ok], 1)
        res = y[ok] - (icpt + slope * (l1["grid"].to_numpy(float)[ok] - 1))
        model.lap1_base_s, model.lap1_grid_slope_s = float(icpt), float(np.clip(slope, 0.05, 0.8))
        model.lap1_noise_sd_s = float(np.clip(np.std(res), 0.3, 2.5))
    else:
        model.lap1_base_s = model.base_lap_s + 5.0


def overtake_events(laps: pd.DataFrame) -> pd.DataFrame:
    """One row per (lap, follower within 1 s of the car ahead at the line): pace advantage and pass outcome."""
    ok = laps[(laps["status"] == "G") & ~laps["pit_in"] & ~laps["pit_out"] & (laps["lap"] > 2) & ~laps["restart"]]
    prev = laps.assign(lap=laps["lap"] + 1)[["driver", "lap", "cum_s"]].rename(columns={"cum_s": "start_s"})
    ok = ok.merge(prev, on=["driver", "lap"])
    rows = []
    for _, g in ok.groupby("lap"):
        g = g.sort_values("start_s")
        s, e, x = g["start_s"].to_numpy(), g["cum_s"].to_numpy(), g["exp_s"].to_numpy()
        for i in range(1, len(g)):
            if s[i] - s[i - 1] < 1.0:
                rows.append((x[i - 1] - x[i], e[i] < e[i - 1]))
    return pd.DataFrame(rows, columns=["adv", "passed"])


def fit_overtake_params(adv: np.ndarray, passed: np.ndarray, prior=(1.0, 0.5), prior_sd=(0.6, 0.5)):
    """MAP logistic fit of P(pass) = sigmoid((adv - needed) / scale) with weak priors on (needed, log scale)."""
    def nll(p):
        needed, scale = p[0], np.exp(p[1])
        z = np.clip((adv - needed) / scale, -30, 30)
        ll = np.where(passed, -np.log1p(np.exp(-z)), -np.log1p(np.exp(z))).sum()
        pen = ((needed - prior[0]) / prior_sd[0]) ** 2 / 2 + ((p[1] - np.log(prior[1])) / prior_sd[1]) ** 2 / 2
        return -ll + pen

    r = minimize(nll, [prior[0], np.log(prior[1])], method="Nelder-Mead")
    return float(r.x[0]), float(np.exp(r.x[1]))


def _fit_overtake(model: RaceModel, laps: pd.DataFrame) -> None:
    ev = overtake_events(laps)
    ot = OvertakeModel()
    if len(ev) >= 20:
        ot.pace_delta_needed_s, ot.scale_s = fit_overtake_params(ev["adv"].to_numpy(), ev["passed"].to_numpy(bool))
        ot.n_attempts_fitted, ot.n_passes_fitted = len(ev), int(ev["passed"].sum())
    # Dirty air: laps spent 0.4-1.5 s behind a car that was not slower than the follower's own expected lap.
    f = laps[laps["green"] & laps["gap_start"].between(0.4, 1.5)].copy()
    if len(f) >= 15:
        res = (f["time_s"] - f["exp_s"]).to_numpy()
        res = res[np.abs(res) < 2.0]
        clean_res = laps.loc[laps["clean"], "time_s"] - laps.loc[laps["clean"], "exp_s"]
        ot.dirty_air_penalty_s = float(np.clip(np.percentile(res, 25) - np.percentile(clean_res, 25), 0.0, 0.5))
    model.overtake = ot


def _fit_neutral(model: RaceModel, laps: pd.DataFrame, race: RaceData) -> None:
    sched = actual_schedule(race, model, laps)
    sc = NeutralModel()
    full_sc = [s["lead_factor"] for s in sched if s["type"] == "SC" and s["lead_factor"] > 1.3 and s["lap"] > 1]
    catch = [s["catchup_factor"] for s in sched if s["type"] == "SC" and s["lead_factor"] > 1.3 and s["lap"] > 1]
    vsc = [s["lead_factor"] for s in sched if s["type"] == "VSC" and s["lead_factor"] > 1.2]
    if full_sc:
        sc.lap_time_factor, sc.catchup_factor = float(np.median(full_sc)), float(np.median(catch))
    if vsc:
        sc.vsc_lap_time_factor = float(np.median(vsc))
    sc.pit_loss_under_sc_s = round(model.pit_loss_neutral(sc.catchup_factor), 2)
    model.sc = sc


def actual_schedule(race: RaceData, model: RaceModel, laps: pd.DataFrame | None = None) -> list[dict]:
    """The real neutralisation schedule: per SC/VSC lap, how much slower the field actually went.

    lead_factor = front-of-train (SC) or field-median (VSC) lap time / expected green lap;
    catchup_factor = fastest non-pitting cars' ratio (how quickly cars may close up to the train).
    """
    if laps is None:
        laps = annotate_laps(race)
    if "exp_s" not in laps:
        laps = laps.assign(exp_s=expected_lap(model, laps))
    out = []
    front = laps.groupby("lap")["cum_s"].min()  # race time at which the head of the field completes each lap
    for lap, kind in enumerate(race.lap_status(), start=1):
        if kind == "G":
            continue
        g = laps[(laps["lap"] == lap) & ~laps["pit_in"] & ~laps["pit_out"]].sort_values("cum_s")
        if g.empty:
            continue
        ratio = (g["time_s"] / g["exp_s"]).to_numpy()
        med = float(np.median(ratio))
        if kind == "VSC":
            lead, catch = med, med
        else:
            # SC pace = progress of the head of the field (whoever leads, pit stop or not) per lap.
            lead_exp = float(laps.loc[laps[laps["lap"] == lap]["cum_s"].idxmin(), "exp_s"])
            lead = float((front[lap] - (front[lap - 1] if lap > 1 else 0.0)) / lead_exp)
            catch = float(np.percentile(ratio, 10))
        if lap == 1:  # standing start is already in the lap-1 model
            base1 = model.lap1_base_s / model.base_lap_s
            lead, catch = lead - (base1 - 1), catch - (base1 - 1)
        if max(lead, med) < 1.03:
            continue
        out.append({"lap": lap, "type": "SC" if kind == "RED" else kind,
                    "lead_factor": round(max(lead, 1.0), 4), "catchup_factor": round(max(min(catch, lead), 1.0), 4)})
    # When the SC came out (race time): cars still finishing their previous lap are slowed from then on.
    by_lap = {e["lap"]: e for e in out}
    for n in race.neutralisations:
        if n["type"] == "SC" and n.get("start_time_s") is not None and n["start_lap"] in by_lap:
            by_lap[n["start_lap"]]["deploy_time_s"] = n["start_time_s"]
            by_lap[n["start_lap"]]["deploy_factor"] = sc_catch if (sc_catch := _full_catchup(out, n)) else 1.3
    return out


def _full_catchup(sched: list[dict], n: dict) -> float | None:
    """Median catch-up factor over the fully neutralised laps of one SC period."""
    vals = [e["catchup_factor"] for e in sched
            if n["start_lap"] <= e["lap"] <= n["end_lap"] and e["catchup_factor"] > 1.15]
    return float(np.median(vals)) if vals else None
