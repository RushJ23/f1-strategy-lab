"""Famous strategy calls: paired counterfactuals (same seeds) from the real race state before the call."""

from __future__ import annotations

import copy

import numpy as np

from .fit import fit_model
from .ingest import RaceData, load_race
from .validate import replay

CALLS = [
    {
        "id": "hungary-2023-norris-undercut",
        "race": (2023, 11),
        "title": "Hungary 2023: Norris undercuts Piastri at the first stops",
        "consensus": "Piastri ran P2 ahead of Norris; McLaren stopped Norris first (lap 17, Piastri lap 18) and the "
                     "undercut put Norris ahead. Had Norris stopped after Piastri he would have stayed behind.",
        "from_lap": 16,
        "driver": "NOR", "rival": "PIA", "stop": 0, "new_lap": 19, "check_lap": 21,
        "expect": "P(NOR ahead of PIA) falls in the counterfactual",
        "direction": -1,
    },
    {
        "id": "saudi-2023-sainz-safety-car",
        "race": (2023, 2),
        "title": "Saudi Arabia 2023: Sainz stops three laps before the safety car",
        "consensus": "Sainz pitted under green on lap 15; the lap-18 safety car then gave Hamilton (and the leaders) a "
                     "cheap stop and Hamilton jumped him. Staying out until the safety car would have kept Sainz ahead.",
        "from_lap": 14,
        "driver": "SAI", "rival": "HAM", "stop": 0, "new_lap": 18, "check_lap": 22,
        "expect": "P(SAI ahead of HAM) rises in the counterfactual",
        "direction": +1,
    },
]


def move_stop(strategies: dict[str, list[dict]], driver: str, stop: int, new_lap: int) -> dict[str, list[dict]]:
    """Return strategies with ``driver``'s stop number ``stop`` (0-based) moved to the end of ``new_lap``."""
    out = copy.deepcopy(strategies)
    stints = out[driver]
    stints[stop]["end_lap"] = new_lap
    stints[stop + 1]["start_lap"] = new_lap + 1
    return out


def run_call(call: dict, n_sims: int = 500, seed: int = 0, race: RaceData | None = None) -> dict:
    race = race or load_race(*call["race"])
    model = fit_model(race)
    base = replay(race, model, n_sims=n_sims, seed=seed, from_lap=call["from_lap"])
    alt_strat = move_stop(race.strategies(), call["driver"], call["stop"], call["new_lap"])
    alt = replay(race, model, n_sims=n_sims, seed=seed, from_lap=call["from_lap"], strategies=alt_strat)
    i, j = base.drivers.index(call["driver"]), base.drivers.index(call["rival"])
    li = call["check_lap"] - 1

    def stats(res):
        return {
            "p_ahead_check": float(np.mean(res.cum_times[:, i, li] < res.cum_times[:, j, li])),
            "p_ahead_flag": float(np.mean(res.final_pos[:, i] < res.final_pos[:, j])),
            "gap_check_s": float(np.median(res.cum_times[:, j, li] - res.cum_times[:, i, li])),
            "mean_finish": float(res.final_pos[:, i].mean()),
        }

    b, a = stats(base), stats(alt)
    real = race.laps[race.laps["lap"] == call["check_lap"]].set_index("driver")["position"]
    moved = (a["p_ahead_check"] - b["p_ahead_check"]) * call["direction"]
    return {
        "id": call["id"], "title": call["title"], "consensus": call["consensus"], "expect": call["expect"],
        "driver": call["driver"], "rival": call["rival"], "check_lap": call["check_lap"],
        "actual_stop_lap": race.strategies()[call["driver"]][call["stop"]]["end_lap"], "new_lap": call["new_lap"],
        "real_ahead_at_check": bool(real[call["driver"]] < real[call["rival"]]),
        "baseline": b, "counterfactual": a,
        "race_time_gain_s": float(np.median(base.cum_times[:, i, -1] - alt.cum_times[:, i, -1])),
        "matches_consensus": bool(moved > 0.1),
    }


def calls_table(results: list[dict]) -> str:
    lines = [
        (
            "| Call | Counterfactual | P(ahead of rival) after stops: actual -> what-if | Gap to rival (s, + = ahead) | "
            "P(ahead) at flag | Mean finish | Race time gained | Direction as expected | Real outcome reproduced |"
        ),
        "|---|---|---|---|---|---|---|---|---|",
    ]
    for r in results:
        b, a = r["baseline"], r["counterfactual"]
        lines.append(
            f"| {r['title']} | {r['driver']} stops lap {r['new_lap']} instead of {r['actual_stop_lap']} "
            f"| {b['p_ahead_check']:.0%} -> {a['p_ahead_check']:.0%} (vs {r['rival']}, lap {r['check_lap']}) "
            f"| {b['gap_check_s']:+.1f} -> {a['gap_check_s']:+.1f} "
            f"| {b['p_ahead_flag']:.0%} -> {a['p_ahead_flag']:.0%} | {b['mean_finish']:.1f} -> {a['mean_finish']:.1f} "
            f"| {r['race_time_gain_s']:+.1f} s | {'yes' if r['matches_consensus'] else 'NO'} "
            f"| {'yes' if (b['p_ahead_check'] > 0.5) == r['real_ahead_at_check'] else 'NO'} "
            f"(really {'ahead' if r['real_ahead_at_check'] else 'behind'}) |"
        )
    return "\n".join(lines)
