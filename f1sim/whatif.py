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


def max_from_lap(actual: list[dict], stints: list[dict], total_laps: int) -> int:
    """Last lap a what-if may start from: the lap before the first stop that differs from the real strategy.

    A stop is (lap of the in-lap, compound fitted). 0 = the strategies differ from the start, so only a
    what-if from the grid is consistent with the real laps. Identical strategies give ``total_laps - 1``.
    """
    if not actual or actual[0]["compound"] != stints[0]["compound"]:
        return 0
    for k in range(max(len(actual), len(stints)) - 1):
        a = actual[k + 1] if k + 1 < len(actual) else None
        b = stints[k + 1] if k + 1 < len(stints) else None
        if a and b and a["start_lap"] == b["start_lap"] and a["compound"] == b["compound"]:
            continue
        return max(0, min(s["start_lap"] for s in (a, b) if s) - 2)
    return total_laps - 1


def align_to_history(actual: list[dict], stints: list[dict], from_lap: int, total_laps: int) -> list[dict]:
    """Check that ``stints`` agree with the real strategy up to ``from_lap`` and give the stints already
    started by then the real tyre age (the what-if continues the real race, tyres included)."""
    if from_lap <= 0:
        return stints
    limit = max_from_lap(actual, stints, total_laps)
    if from_lap > limit:
        raise ValueError(f"the what-if strategy differs from the real one before lap {from_lap}; "
                         f"start from lap {limit} or earlier")
    return [{**s, "tyre_age_start": a["tyre_age_start"]} if s["start_lap"] <= from_lap else s
            for s, a in zip(stints, actual + stints[len(actual):])]


def schedules(race: RaceData | None, model: RaceModel, sc: str, runs: int, seed: int, max_draws: int = 50,
              from_lap: int = 0, actual: list[dict] | None = None, total_laps: int | None = None):
    """List of (schedule, n_sims). 'random' draws up to ``max_draws`` schedules and splits ``runs`` between them.

    With ``from_lap`` the laps up to it are real, so drawn neutralisations on those laps are dropped.
    ``actual`` / ``total_laps`` replace ``race`` when the caller already has the real schedule (exported JSON).
    """
    if sc == "actual":
        return [(actual_schedule(race, model) if actual is None else actual, runs)]
    if sc == "none":
        return [([], runs)]
    if sc != "random":
        raise ValueError(f"sc must be one of {SC_MODES}")
    rng = np.random.default_rng(seed)
    n = min(runs, max_draws)
    sizes = [runs // n + (i < runs % n) for i in range(n)]
    total_laps = race.total_laps if total_laps is None else total_laps
    return [([e for e in random_schedule(model, total_laps, rng) if e["lap"] > from_lap], size) for size in sizes]


def _run(race, model, strategies, plan, seed, from_lap=0):
    """Final positions [runs, drivers] and finish times, concatenated over the schedule draws."""
    pos, end = [], []
    for k, (sched, n) in enumerate(plan):
        res = replay(race, model, n_sims=n, seed=seed + k, strategies=strategies, schedule=sched, from_lap=from_lap)
        pos.append(res.final_pos)
        end.append(res.cum_times[:, :, -1])
    return np.concatenate(pos), np.concatenate(end)


def run_whatif(race: RaceData | tuple[int, int], driver: str, stints: list[dict], sc: str = "actual",
               runs: int = 500, seed: int = 0, model: RaceModel | None = None, from_lap: int = 0) -> dict:
    """Compare ``driver`` on the real strategy and on ``stints``; same schedule draws and seeds for both.

    from_lap > 0 starts both from the real race state at the end of that lap (as ``f1sim calls`` does).
    """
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
    base = race.strategies()
    if not 0 <= from_lap < race.total_laps:
        raise ValueError(f"from-lap must be between 0 and {race.total_laps - 1}")
    stints = align_to_history(base[driver], stints, from_lap, race.total_laps)
    plan = schedules(race, model, sc, runs, seed, from_lap=from_lap)
    out = {"race": race.id, "driver": driver, "sc": sc, "runs": runs, "from_lap": from_lap,
           "sc_draws": len(plan), "draws_with_neutralisation": sum(bool(s) for s, _ in plan)}
    for name, strat in (("actual", base), ("whatif", {**base, driver: stints})):
        pos, end = _run(race, model, strat, plan, seed, from_lap)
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
    start = f"  from lap {r['from_lap']}" if r.get("from_lap") else ""
    lines = [f"{r['race']}  {r['driver']}  SC: {sc}  runs: {r['runs']}{start}", "",
             "| | Stints | Mean pos | Median pos | Median gap to winner | Most likely finishes |",
             "|---|---|---|---|---|---|"]
    for name in ("actual", "whatif"):
        v = r[name]
        lines.append(f"| {name} | {stints(v['stints'])} | {v['mean_pos']:.2f} | {v['median_pos']:.0f} | "
                     f"{v['median_gap_s']:.1f} s | {dist(v['dist'])} |")
    lines += ["", (f"what-if finishes ahead of actual in {r['p_better']:.0%} of paired runs, "
                  f"behind in {r['p_worse']:.0%}")]
    return "\n".join(lines)
