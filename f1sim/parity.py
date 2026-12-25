"""Golden outputs for the TypeScript port (web/src/sim), computed from the exported race JSON.

Both sides read the same file, so the fixtures pin the port to this simulator: noise-free runs must match
lap for lap, Monte Carlo runs in distribution. ``uv run python -m f1sim fixtures`` rewrites them.
"""

from __future__ import annotations

import copy
import json
from pathlib import Path

import numpy as np

from .calls import move_stop
from .export import OUT_DIR
from .model import RaceModel
from .sim import RETIRED, SimResult, simulate
from .whatif import align_to_history, schedules

FIXTURE_DIR = Path("web/src/sim/__fixtures__")
MC_RUNS = 2000


def doc_inputs(doc: dict) -> dict:
    """``simulate`` arguments for an exported race (docs/INTERFACE.md): the same ones ``validate.replay`` builds."""
    drivers = doc["drivers"]
    total = doc["total_laps"]
    return {
        "model": RaceModel.from_dict(doc["model"]),
        "drivers": [d["code"] for d in drivers],
        "grid": {d["code"]: d["grid"] for d in drivers},
        "strategies": {d["code"]: copy.deepcopy(d["actual_strategy"]["stints"]) for d in drivers},
        "total_laps": total,
        "schedule": [e for n in doc["neutralisations"] for e in n["laps"]],
        # scored = took the flag (ingest.py); everyone else retires after laps_completed
        "retirements": {d["code"]: d["laps_completed"] for d in drivers
                        if not (d["classified"] and d["laps_completed"] >= 0.95 * total)},
    }


def doc_history(doc: dict, from_lap: int) -> np.ndarray:
    """Real lap times [drivers, from_lap], nan where a driver has no lap."""
    out = np.full((len(doc["drivers"]), from_lap), np.nan)
    for i, d in enumerate(doc["drivers"]):
        for lap in d["laps"]:
            if lap["lap"] <= from_lap:
                out[i, lap["lap"] - 1] = lap["time_s"]
    return out


def replay_doc(doc: dict, strategies: dict | None = None, from_lap: int = 0, schedule: list[dict] | None = None,
               **kw) -> SimResult:
    """``validate.replay`` for an exported race."""
    args = doc_inputs(doc)
    if strategies is not None:
        args["strategies"] = strategies
    if schedule is not None:
        args["schedule"] = schedule
    if from_lap > 0:
        kw["history"] = doc_history(doc, from_lap)
    return simulate(**args, **kw)


def _case_strategies(doc: dict, case: dict) -> dict:
    strategies = doc_inputs(doc)["strategies"]
    code = case.get("driver")
    if code and "move_stop" in case:
        strategies = move_stop(strategies, code, *case["move_stop"])
    elif code and "stints" in case:
        actual = strategies[code]
        strategies[code] = align_to_history(actual, case["stints"], case.get("from_lap", 0), doc["total_laps"])
    return strategies


def _stints(text: str) -> list[dict]:
    from .whatif import parse_stints

    return parse_stints(text)


DETERMINISTIC = [  # every exported race as raced, plus what-ifs covering from-lap starts and no safety car
    {"name": "hungary-norris-lap19-from16", "race": "2023-11-hungarian", "driver": "NOR", "move_stop": (0, 19),
     "from_lap": 16},
    {"name": "saudi-sainz-lap18-from14", "race": "2023-02-saudi-arabian", "driver": "SAI", "move_stop": (0, 18),
     "from_lap": 14},
    {"name": "saudi-sainz-lap18-no-sc", "race": "2023-02-saudi-arabian", "driver": "SAI", "move_stop": (0, 18),
     "sc": "none"},
    {"name": "bahrain24-verstappen-one-stop", "race": "2024-01-bahrain", "driver": "VER",
     "stints": _stints("SOFT:1-22,HARD:23-57")},
    {"name": "austria23-from-lap15", "race": "2023-09-austrian", "from_lap": 15},
    {"name": "mexico24-from-lap3", "race": "2024-20-mexico-city", "from_lap": 3},
]
MONTE_CARLO = [
    {"name": "hungary-norris-lap19-from16", "race": "2023-11-hungarian", "driver": "NOR", "move_stop": (0, 19),
     "from_lap": 16, "seed": 0},
    {"name": "saudi-sainz-lap18-from14", "race": "2023-02-saudi-arabian", "driver": "SAI", "move_stop": (0, 18),
     "from_lap": 14, "seed": 0},
    {"name": "bahrain24-verstappen-one-stop", "race": "2024-01-bahrain", "driver": "VER",
     "stints": _stints("SOFT:1-22,HARD:23-57"), "seed": 0},
    {"name": "bahrain24-verstappen-one-stop-random-sc", "race": "2024-01-bahrain", "driver": "VER",
     "stints": _stints("SOFT:1-22,HARD:23-57"), "sc": "random", "seed": 0},
]


def _plan(doc: dict, case: dict, runs: int) -> list[tuple[list[dict], int]]:
    args = doc_inputs(doc)
    return schedules(None, args["model"], case.get("sc", "actual"), runs, case.get("seed", 0),
                     from_lap=case.get("from_lap", 0), actual=args["schedule"], total_laps=doc["total_laps"])


def _header(doc: dict, case: dict, strategies: dict) -> dict:
    out = {"name": case["name"], "race": doc["id"], "from_lap": case.get("from_lap", 0), "sc": case.get("sc", "actual")}
    if case.get("driver"):
        out["driver"] = case["driver"]
        out["stints"] = strategies[case["driver"]]
    return out


def deterministic_case(doc: dict, case: dict) -> dict:
    strategies = _case_strategies(doc, case)
    (schedule, _), = _plan(doc, case, 1)
    res = replay_doc(doc, strategies, case.get("from_lap", 0), schedule, n_sims=1, noise=False)
    laps = res.lap_times[0]
    return {**_header(doc, case, strategies),
            "lap_times": [[None if np.isnan(v) else float(v) for v in row] for row in laps],
            "final_pos": res.final_pos[0].tolist()}


def monte_carlo_case(doc: dict, case: dict, runs: int = MC_RUNS) -> dict:
    strategies = _case_strategies(doc, case)
    plan = _plan(doc, case, runs)
    pos, end = [], []
    for k, (schedule, n) in enumerate(plan):
        res = replay_doc(doc, strategies, case.get("from_lap", 0), schedule, n_sims=n, seed=case.get("seed", 0) + k)
        pos.append(res.final_pos)
        end.append(res.cum_times[:, :, -1])
    pos, end = np.concatenate(pos), np.concatenate(end)
    finished = end < RETIRED / 2
    out = {**_header(doc, case, strategies), "runs": runs, "seed": case.get("seed", 0),
           "mean_pos": pos.mean(axis=0).tolist(), "p_win": (pos == 1).mean(axis=0).tolist(),
           "mean_time_s": [float(end[finished[:, i], i].mean()) if finished[:, i].any() else None
                           for i in range(pos.shape[1])]}
    if case.get("sc") == "random":  # the port cannot reproduce numpy's draws, so it is given the schedules
        out["plan"] = [{"schedule": s, "runs": n} for s, n in plan]
    if case.get("driver"):
        i = doc_inputs(doc)["drivers"].index(case["driver"])
        out["dist"] = (np.bincount(pos[:, i], minlength=pos.shape[1] + 1)[1:] / len(pos)).tolist()
    return out


def build_fixtures(race_dir: Path = OUT_DIR, runs: int = MC_RUNS, docs: dict[str, dict] | None = None) -> dict[str, dict]:
    if docs is None:
        docs = {p.stem: json.loads(p.read_text()) for p in sorted(race_dir.glob("*.json")) if p.name != "index.json"}
    as_raced = [{"name": f"{rid}-as-raced", "race": rid} for rid in docs]
    return {
        "deterministic.json": {"cases": [deterministic_case(docs[c["race"]], c) for c in as_raced + DETERMINISTIC]},
        "montecarlo.json": {"cases": [monte_carlo_case(docs[c["race"]], c, runs) for c in MONTE_CARLO]},
    }


def write_fixtures(out_dir: Path = FIXTURE_DIR, race_dir: Path = OUT_DIR) -> list[Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    paths = []
    for name, doc in build_fixtures(race_dir).items():
        path = out_dir / name
        path.write_text(json.dumps(doc, separators=(",", ":")) + "\n")
        paths.append(path)
    return paths
