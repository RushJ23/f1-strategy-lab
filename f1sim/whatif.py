"""What-if mode: change one driver's strategy and re-simulate under the actual, no, or randomly drawn SC/VSC."""

from __future__ import annotations

import itertools

import numpy as np

from .fit import actual_schedule, fit_model
from .ingest import RaceData, load_race
from .model import RaceModel
from .sim import RETIRED, random_schedule
from .validate import replay

SC_MODES = ("actual", "none", "random")


def parse_stints(text: str) -> list[dict]:
    """``"MEDIUM:1-17,HARD:18-50"`` -> stint dicts. Stints must start at lap 1 and be contiguous."""
    stints = []
    for item in text.split(","):
        compound, _, span = item.strip().partition(":")
        a, _, b = span.partition("-")
        stints.append({"compound": compound.strip().upper(), "start_lap": int(a), "end_lap": int(b),
                       "tyre_age_start": 0})
    if not stints or stints[0]["start_lap"] != 1:
        raise ValueError("stints must start at lap 1")
    for prev, cur in itertools.pairwise(stints):
        if cur["start_lap"] != prev["end_lap"] + 1:
            raise ValueError(f"stints must be contiguous: {prev['end_lap']} then {cur['start_lap']}")
    return stints


def schedules(race: RaceData, model: RaceModel, sc: str, runs: int, seed: int, max_draws: int = 50):
    """List of (schedule, n_sims). 'random' draws up to ``max_draws`` schedules and splits ``runs`` between them."""
    if sc == "actual":
        return [(actual_schedule(race, model), runs)]
    if sc == "none":
        return [([], runs)]
    if sc != "random":
        raise ValueError(f"sc must be one of {SC_MODES}")
    rng = np.random.default_rng(seed)
    n = min(runs, max_draws)
    sizes = [runs // n + (i < runs % n) for i in range(n)]
    return [(random_schedule(model, race.total_laps, rng), size) for size in sizes]


def _run(race, model, strategies, plan, seed):
    """Final positions [runs, drivers] and finish times, concatenated over the schedule draws."""
    pos, end = [], []
    for k, (sched, n) in enumerate(plan):
        res = replay(race, model, n_sims=n, seed=seed + k, strategies=strategies, schedule=sched)
        pos.append(res.final_pos)
        end.append(res.cum_times[:, :, -1])
    return np.concatenate(pos), np.concatenate(end)


def run_whatif(race: RaceData | tuple[int, int], driver: str, stints: list[dict], sc: str = "actual",
               runs: int = 500, seed: int = 0, model: RaceModel | None = None) -> dict:
    """Compare ``driver`` on the real strategy and on ``stints``; same schedule draws and seeds for both."""
    if not isinstance(race, RaceData):
        race = load_race(*race)
    model = model or fit_model(race)
    codes = [d["code"] for d in race.drivers]
    if driver not in codes:
        raise ValueError(f"unknown driver {driver}; have {', '.join(codes)}")
    unknown = {s["compound"] for s in stints} - set(model.compounds)
    if unknown:
        raise ValueError(f"unknown compound(s) {sorted(unknown)}; have {sorted(model.compounds)}")
    if stints[-1]["end_lap"] > race.total_laps:
        raise ValueError(f"race has {race.total_laps} laps")
    i = codes.index(driver)
    plan = schedules(race, model, sc, runs, seed)
    base = race.strategies()
    out = {"race": race.id, "driver": driver, "sc": sc, "runs": runs,
           "sc_draws": len(plan), "draws_with_neutralisation": sum(bool(s) for s, _ in plan)}
    for name, strat in (("actual", base), ("whatif", {**base, driver: stints})):
        pos, end = _run(race, model, strat, plan, seed)
        gap = np.where(end[:, i] < RETIRED / 2, end[:, i] - end.min(axis=1), np.nan)
        out[name] = {
            "stints": strat[driver],
            "mean_pos": float(pos[:, i].mean()),
            "median_pos": float(np.median(pos[:, i])),
            "dist": (np.bincount(pos[:, i], minlength=len(codes) + 1)[1:] / len(pos)).tolist(),
            "median_gap_s": float(np.nanmedian(gap)) if np.isfinite(gap).any() else float("nan"),
            "pos": pos[:, i],
        }
    out["p_better"] = float((out["whatif"]["pos"] < out["actual"]["pos"]).mean())
    out["p_worse"] = float((out["whatif"]["pos"] > out["actual"]["pos"]).mean())
    for name in ("actual", "whatif"):
        del out[name]["pos"]
    return out


def whatif_table(r: dict) -> str:
    def stints(ss):
        return ", ".join(f"{s['compound']}:{s['start_lap']}-{s['end_lap']}" for s in ss)

    def dist(d):
        top = sorted(range(len(d)), key=lambda p: -d[p])[:4]
        return ", ".join(f"P{p + 1} {d[p]:.0%}" for p in sorted(top) if d[p] > 0)

    sc = r["sc"]
    if sc == "random":
        sc += f" ({r['sc_draws']} schedule draws, {r['draws_with_neutralisation']} with an SC/VSC)"
    lines = [f"{r['race']}  {r['driver']}  SC: {sc}  runs: {r['runs']}", "",
             "| | Stints | Mean pos | Median pos | Median gap to winner | Most likely finishes |",
             "|---|---|---|---|---|---|"]
    for name in ("actual", "whatif"):
        v = r[name]
        lines.append(f"| {name} | {stints(v['stints'])} | {v['mean_pos']:.2f} | {v['median_pos']:.0f} | "
                     f"{v['median_gap_s']:.1f} s | {dist(v['dist'])} |")
    lines += ["", (f"what-if finishes ahead of actual in {r['p_better']:.0%} of paired runs, "
                  f"behind in {r['p_worse']:.0%}")]
    return "\n".join(lines)
