"""``f1sim add``: fetch, check, fit, validate and export one race in one step.

Everything is computed in memory first and written at the end with atomic renames, so a refused or
unpublished race leaves no partial file behind. Re-adding a race rewrites the same bytes.
"""

from __future__ import annotations

import datetime as dt
import json
import math
import os
import re
from pathlib import Path

from .conditions import Conditions, RaceRefused, assess
from .export import OUT_DIR, check_export, index_entry, merge_index, race_json
from .fit import fit_model
from .ingest import JOLPICA, DataNotReady, RaceData, forget_new_cache, http_json, load_race
from .model import RaceModel
from .parity import FIXTURE_DIR, build_fixtures
from .pitlane import pit_lane_path
from .validate import GO, replay, score

FIT_SIMS = 500
FIT_SEED = 0
FAIR = {"pos_err": 2.0, "rho": 0.70, "gap_err": 20.0}  # "good" is the M0 target set (validate.GO)


class AddError(RuntimeError):
    """The race data is published but the export could not be completed."""


def badge(pos_err: float, rho: float, gap_err: float) -> str:
    """good: all three M0 targets met. fair: within the looser FAIR limits. poor: anything else (or no gaps)."""
    for name, lim in (("good", GO), ("fair", FAIR)):
        if pos_err <= lim["pos_err"] and rho >= lim["rho"] and gap_err <= lim["gap_err"]:
            return name
    return "poor"


def fit_quality(race: RaceData, model: RaceModel, n_sims: int = FIT_SIMS, seed: int = FIT_SEED) -> dict:
    """Replay the race with the real strategies and safety cars and score it against the real result."""
    summ = replay(race, model, n_sims=n_sims, seed=seed).summary()
    sc = score(race, {k: v["mean_pos"] for k, v in summ.items()}, {k: v["gap_s"] for k, v in summ.items()})
    gap = sc["gap_err_median"]
    return {
        "badge": badge(sc["pos_err_median"], sc["rho"], gap),
        "pos_err_median": round(sc["pos_err_median"], 2),
        "rho": round(sc["rho"], 3),
        "gap_err_median_s": None if math.isnan(gap) else round(gap, 1),
        "n_scored": sc["n"],
        "sims": n_sims,
    }


def _schedule(season: int | str) -> list[dict]:
    return http_json(f"{JOLPICA}/{season}.json?limit=100", cache=False)["MRData"]["RaceTable"]["Races"]

NO_PIT_LANE = "No pit-lane path could be traced from the car positions: pit stops are drawn on a generic pit lane"


def latest_round(today: dt.date | None = None) -> tuple[int, int]:
    """The most recent race whose date has passed (its data may still be unpublished: ``add`` then fails clearly)."""
    today = today or dt.datetime.now(dt.UTC).date()
    for season in (today.year, today.year - 1):
        done = [r for r in _schedule(season) if dt.date.fromisoformat(r["date"]) <= today]
        if done:
            last = max(done, key=lambda r: r["date"])
            return int(last["season"]), int(last["round"])
    raise DataNotReady(f"no completed race found in {today.year - 1}-{today.year}")


def find_race(text: str) -> tuple[int, int]:
    """Resolve e.g. "abu dhabi 2026" or "2024 monza" to (season, round)."""
    year = re.search(r"\b(19|20)\d\d\b", text)
    if not year:
        raise ValueError(f'--race needs a season, e.g. "abu dhabi 2026" (got "{text}")')
    words = [w for w in re.split(r"[^a-z0-9]+", text.lower().replace(year.group(), " ")) if w and w not in ("gp", "grand", "prix")]
    if not words:
        raise ValueError(f'--race needs a race name, e.g. "abu dhabi 2026" (got "{text}")')
    races = _schedule(year.group())

    def hay(r: dict) -> str:
        c = r["Circuit"]
        return " ".join([r["raceName"], c["circuitName"], c["Location"]["locality"], c["Location"]["country"]]).lower()

    hits = [r for r in races if all(w in hay(r) for w in words)]
    if len(hits) != 1:
        names = ", ".join(f"{r['round']}: {r['raceName']}" for r in (hits or races))
        raise ValueError(f'"{text}" matches {len(hits)} races of {year.group()}; ' + ("matches" if hits else "rounds") + f": {names}")
    return int(hits[0]["season"]), int(hits[0]["round"])


def _atomic_write(path: Path, text: str) -> None:
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text)
    os.replace(tmp, path)


def build(race: RaceData, cond: Conditions, pit_lane=None, n_sims: int = FIT_SIMS) -> dict:
    """The complete race document: export + pit lane + fit quality + conditions."""
    model = fit_model(race)
    doc = race_json(race, model)
    doc["fit"] = fit_quality(race, model, n_sims=n_sims)
    doc["conditions"] = cond.to_dict()
    lane = (pit_lane or pit_lane_path)(doc)
    if len(lane) >= 10:
        doc["track"]["pit_lane"] = lane
    else:
        doc["conditions"]["warnings"].append(NO_PIT_LANE)
    try:
        check_export(doc)
    except AssertionError as err:
        raise AddError(f"{race.id}: export does not match docs/INTERFACE.md ({err})") from err
    return doc


def add_race(season: int, round_: int, out_dir: Path = OUT_DIR, fixture_dir: Path | None = FIXTURE_DIR,
             loader=None, pit_lane=None, n_sims: int = FIT_SIMS) -> dict:
    """Add (or replace) one race. Returns {"doc", "replaced", "path"}; raises DataNotReady, RaceRefused or AddError."""
    try:
        race = (loader or load_race)(season, round_)
    except DataNotReady:
        forget_new_cache()  # do not keep a half-published race in the cache
        raise
    cond = assess(race)
    if cond.refusal:
        raise RaceRefused(f"{race.season} {race.name} refused: {cond.refusal}")
    doc = build(race, cond, pit_lane, n_sims)

    # Everything that can fail has run; what follows only writes.
    path = out_dir / f"{race.id}.json"
    index_path = out_dir / "index.json"
    index = json.loads(index_path.read_text()) if index_path.exists() else []
    replaced = any(e["id"] == race.id for e in index)
    index = merge_index(index, index_entry(doc))
    writes = [(path, json.dumps(doc, separators=(",", ":"))), (index_path, json.dumps(index, indent=1) + "\n")]
    if fixture_dir is not None:  # the TypeScript parity tests need an as-raced golden run for every race
        docs = {p.stem: json.loads(p.read_text()) for p in sorted(out_dir.glob("*.json")) if p.name != "index.json"}
        docs[race.id] = json.loads(writes[0][1])
        docs = dict(sorted(docs.items()))
        writes += [(fixture_dir / name, json.dumps(fx, separators=(",", ":")) + "\n")
                   for name, fx in build_fixtures(docs=docs).items()]
    for target, _ in writes:
        target.parent.mkdir(parents=True, exist_ok=True)
    for target, text in writes:
        _atomic_write(target, text)
    return {"doc": doc, "replaced": replaced, "path": path}


def _fit_line(fit: dict) -> str:
    gap = "n/a" if fit["gap_err_median_s"] is None else f"{fit['gap_err_median_s']:.1f} s"
    return (f"{fit['badge'].upper()}: median position error {fit['pos_err_median']:.1f} (target <= {GO['pos_err']}), "
            f"Spearman rho {fit['rho']:.2f} (>= {GO['rho']:.2f}), top-10 gap error {gap} (<= {GO['gap_err']:.0f} s); "
            f"{fit['n_scored']} cars scored, {fit['sims']} runs")


def summary(result: dict) -> str:
    doc = result["doc"]
    c = doc["conditions"]
    lines = [
        (f"{'Replaced' if result['replaced'] else 'Added'} {doc['id']}: {doc['season']} {doc['name']} "
        f"({doc['date']}, {doc['total_laps']} laps, {len(doc['drivers'])} cars) -> {result['path']}"),
        f"Model fit  {_fit_line(doc['fit'])}",
        f"Conditions {c['safety_cars']} SC, {c['vscs']} VSC, red flags: {c['red_flag_laps'] or 'none'}, "
        f"wet laps {c['wet_lap_frac']:.0%}, {c['finishers']}/{c['starters']} finishers"
        + (", sprint weekend (only the Grand Prix is used)" if c["sprint_weekend"] else ""),
    ]
    lines += [f"WARNING    {w}" for w in c["warnings"]] or ["Warnings   none"]
    return "\n".join(lines)


def summary_md(result: dict) -> str:
    """Pull-request body for the add-race workflow."""
    doc = result["doc"]
    fit, c = doc["fit"], doc["conditions"]
    gap = "n/a" if fit["gap_err_median_s"] is None else f"{fit['gap_err_median_s']:.1f} s"
    ok = lambda good: "pass" if good else "MISS"
    warnings = "\n".join(f"- {w}" for w in c["warnings"]) or "None."
    return f"""## {'Replace' if result['replaced'] else 'Add'} {doc['season']} {doc['name']} (`{doc['id']}`)

**Model fit quality: {fit['badge'].upper()}** (replay of the real race, {fit['sims']} runs, {fit['n_scored']} cars scored)

| Metric | This race | Target | |
|---|---|---|---|
| Median position error | {fit['pos_err_median']:.1f} | <= {GO['pos_err']} | {ok(fit['pos_err_median'] <= GO['pos_err'])} |
| Spearman rho | {fit['rho']:.2f} | >= {GO['rho']:.2f} | {ok(fit['rho'] >= GO['rho'])} |
| Top-10 gap error (median) | {gap} | <= {GO['gap_err']:.0f} s | {ok(fit['gap_err_median_s'] is not None and fit['gap_err_median_s'] <= GO['gap_err'])} |

**Conditions:** {c['safety_cars']} SC, {c['vscs']} VSC, red flags: {c['red_flag_laps'] or 'none'}, wet laps {c['wet_lap_frac']:.0%}, {c['finishers']}/{c['starters']} finishers{', sprint weekend' if c['sprint_weekend'] else ''}.

**Warnings shown in the app:**
{warnings}

Written by `uv run python -m f1sim add {doc['season']} {doc['round']}`; tests ran in the workflow before this PR was opened.
"""
