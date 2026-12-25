"""Validation harness: replay real races with the real strategies and score against the real result."""

from __future__ import annotations

from concurrent.futures import ProcessPoolExecutor

import numpy as np
import pandas as pd
from scipy.stats import spearmanr

from .fit import actual_schedule, fit_model
from .ingest import RaceData, load_race
from .model import RaceModel
from .sim import SimResult, simulate

DEFAULT_RACES = [
    (2023, 1), (2023, 2), (2023, 7), (2023, 9), (2023, 11), (2023, 22),
    (2024, 1), (2024, 10), (2024, 11), (2024, 20),
]
VARIANTS = ("race", "half", "half_all", "quali", "none")
GO = {"pos_err": 1.5, "rho": 0.80, "gap_err": 10.0}


def replay(race: RaceData, model: RaceModel, n_sims: int = 200, seed: int = 0, strategies=None,
           from_lap: int = 0, schedule: list[dict] | None = None, **kw) -> SimResult:
    """Simulate ``race`` with its actual grid, retirements and neutralisations (and actual strategies by default).

    schedule=None replays the real neutralisations; an explicit list (including ``[]`` = no SC/VSC) is used as given.

    from_lap > 0 starts from the real race state at the end of that lap instead of from the grid.
    """
    drivers = [d["code"] for d in race.drivers]
    if from_lap > 0:
        wide = race.laps.pivot(index="driver", columns="lap", values="time_s")
        wide = wide.reindex(index=drivers, columns=range(1, from_lap + 1))
        kw["history"] = wide.to_numpy(float)
    return simulate(
        model, drivers,
        grid={d["code"]: d["grid"] for d in race.drivers},
        strategies=race.strategies() if strategies is None else strategies,
        total_laps=race.total_laps,
        schedule=actual_schedule(race, model) if schedule is None else schedule,
        retirements={d["code"]: d["laps_completed"] for d in race.drivers if not d["scored"]},
        n_sims=n_sims, seed=seed, **kw,
    )


def _rank(values: list[float]) -> np.ndarray:
    r = np.empty(len(values), dtype=int)
    r[np.argsort(values, kind="stable")] = np.arange(1, len(values) + 1)
    return r


def score(race: RaceData, pred_key: dict[str, float], pred_gap: dict[str, float] | None = None) -> dict:
    """Score a predicted ordering (lower key = better) on drivers who took the flag."""
    cls = [d for d in race.drivers if d["scored"]]
    actual = _rank([d["finish"] for d in cls])
    pred = _rank([pred_key[d["code"]] for d in cls])
    err = np.abs(pred - actual)
    out = {
        "n": len(cls),
        "pos_err_median": float(np.median(err)),
        "pos_err_mean": float(err.mean()),
        "rho": float(spearmanr(pred, actual).statistic),
        "pos_errs": err.tolist(),
        "pairs": [(d["code"], int(a), int(p)) for d, a, p in zip(cls, actual, pred)],
        "gap_errs": [],
    }
    if pred_gap is not None:
        top = [d for d, a in zip(cls, actual) if a <= 10 and d["gap_s"] is not None]
        out["gap_errs"] = [abs(pred_gap[d["code"]] - d["gap_s"]) for d in top if np.isfinite(pred_gap[d["code"]])]
    out["gap_err_median"] = float(np.median(out["gap_errs"])) if out["gap_errs"] else float("nan")
    return out


def baselines(race: RaceData) -> dict[str, dict]:
    n = len(race.drivers)
    grid = {d["code"]: (d["grid"] or n + 1) + d["finish"] * 1e-3 * (d["grid"] == 0) for d in race.drivers}
    l1 = race.laps[race.laps["lap"] == 1].set_index("driver")["position"].to_dict()
    lap1 = {d["code"]: l1.get(d["code"], n + grid[d["code"]]) for d in race.drivers}
    return {"grid": score(race, grid), "lap1": score(race, lap1)}


def validate_race(args) -> dict:
    season, round_, n_sims, seed = args
    race = load_race(season, round_)
    out = {"id": race.id, "name": f"{race.season} {race.name.replace(' Grand Prix', '')}", "variants": {}}
    for variant in VARIANTS:
        model = fit_model(race, pace_source=variant)
        res = replay(race, model, n_sims=n_sims, seed=seed)
        summ = res.summary()
        sc = score(race, {k: v["mean_pos"] for k, v in summ.items()}, {k: v["gap_s"] for k, v in summ.items()})
        out["variants"][variant] = sc
        if variant == "race":  # no simulation at all: just sort the fitted pace offsets
            out["variants"]["pace_rank"] = score(race, model.driver_pace_s)
            out["variants"]["race"]["trace_err"] = trace_error(race, res)
    out["variants"].update(baselines(race))
    return out


def trace_error(race: RaceData, res: SimResult) -> float:
    """Mean |median simulated position - real position| over every (scored driver, lap)."""
    med = np.median(res.positions, axis=0)
    idx = {c: i for i, c in enumerate(res.drivers)}
    scored = {d["code"] for d in race.drivers if d["scored"]}
    laps = race.laps[race.laps["driver"].isin(scored)]
    sim = med[laps["driver"].map(idx).to_numpy(), laps["lap"].to_numpy() - 1]
    return float(np.mean(np.abs(sim - laps["position"].to_numpy())))


def pooled(results: list[dict], variant: str) -> dict:
    pos = [e for r in results for e in r["variants"][variant]["pos_errs"]]
    gaps = [e for r in results for e in r["variants"][variant]["gap_errs"]]
    return {
        "pos_err_median": float(np.median(pos)),
        "pos_err_mean": float(np.mean(pos)),
        "rho": float(np.mean([r["variants"][variant]["rho"] for r in results])),
        "gap_err_median": float(np.median(gaps)) if gaps else float("nan"),
        "within1": float(np.mean(np.array(pos) <= 1)),
    }


def run_validation(races=None, n_sims: int = 200, seed: int = 0, workers: int = 4) -> list[dict]:
    jobs = [(s, r, n_sims, seed) for s, r in (races or DEFAULT_RACES)]
    if workers <= 1 or len(jobs) == 1:
        return [validate_race(j) for j in jobs]
    with ProcessPoolExecutor(max_workers=workers) as pool:
        return list(pool.map(validate_race, jobs))


def metrics_table(results: list[dict]) -> str:
    """Markdown table: per race and pooled, sim variants and baselines."""
    cols = [("race", "sim (race pace)"), ("half", "sim (1st-half pace)"),
            ("half_all", "sim (1st-half refit)"), ("quali", "sim (quali pace)"),
            ("none", "sim (no pace)"), ("pace_rank", "pace rank, no sim"), ("grid", "grid"), ("lap1", "after lap 1")]
    lines = [
        "Cells: median abs position error / Spearman rho (/ median abs gap-to-winner error, top 10).",
        "",
        "| Race | n | " + " | ".join(label for _, label in cols) + " |",
        "|---|---|" + "---|" * len(cols),
    ]

    def cell(v, k):
        s = f"{v['pos_err_median']:.1f} / {v['rho']:.2f}"
        return s + (f" / {v['gap_err_median']:.1f} s" if k in VARIANTS else "")

    for r in results:
        lines.append(f"| {r['name']} | {r['variants']['race']['n']} | "
                     + " | ".join(cell(r["variants"][k], k) for k, _ in cols) + " |")
    lines.append("| **Pooled** | | " + " | ".join(f"**{cell(pooled(results, k), k)}**" for k, _ in cols) + " |")
    return "\n".join(lines)


def verdict(results: list[dict], variant: str = "race") -> dict:
    p = pooled(results, variant)
    checks = {
        "pos": p["pos_err_median"] <= GO["pos_err"],
        "rho": p["rho"] >= GO["rho"],
        "gap": p["gap_err_median"] <= GO["gap_err"],
    }
    if all(checks.values()):
        call = "GO"
    elif checks["pos"] and checks["rho"]:
        call = "PIVOT (positions fine, gaps poor)"
    else:
        call = "PIVOT/KILL (positions fail)"
    return {"pooled": p, "checks": checks, "call": call}


def pairs_frame(results: list[dict], variant: str = "race") -> pd.DataFrame:
    rows = [(r["name"], code, a, p) for r in results for code, a, p in r["variants"][variant]["pairs"]]
    return pd.DataFrame(rows, columns=["race", "driver", "actual", "pred"])
