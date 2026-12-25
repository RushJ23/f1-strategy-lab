"""Write the per-race JSON consumed by the web app (schema: docs/INTERFACE.md)."""

from __future__ import annotations

import json
from pathlib import Path

from .fit import actual_schedule, fit_model
from .ingest import RaceData, load_race
from .model import RaceModel

OUT_DIR = Path("web/public/data/races")
SCHEMA_VERSION = 0


def _round(obj, nd: int = 4):
    if isinstance(obj, float):
        return round(obj, nd)
    if isinstance(obj, dict):
        return {k: _round(v, nd) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_round(v, nd) for v in obj]
    return obj


def race_json(race: RaceData, model: RaceModel | None = None) -> dict:
    model = model or fit_model(race)
    strategies = race.strategies()
    drivers = []
    for d in race.drivers:
        laps = race.laps[race.laps["driver"] == d["code"]].sort_values("lap")
        drivers.append(
            {
                "code": d["code"], "number": d["number"], "name": d["name"], "team": d["team"], "color": d["color"],
                "grid": d["grid"], "finish": d["finish"], "status": d["status"],
                "laps_completed": d["laps_completed"], "classified": d["classified"], "gap_s": d["gap_s"],
                "actual_strategy": {"stints": strategies[d["code"]]},
                "laps": [
                    {"lap": int(r.lap), "time_s": round(float(r.time_s), 3), "position": int(r.position),
                     "pit_in": bool(r.pit_in), "pit_out": bool(r.pit_out), "compound": r.compound,
                     "tyre_age": int(r.tyre_age)}
                    for r in laps.itertuples()
                ],
            }
        )
    schedule = actual_schedule(race, model)
    neutral = []
    for n in race.neutralisations:
        laps_ = [e for e in schedule if n["start_lap"] <= e["lap"] <= n["end_lap"]]
        if laps_:
            neutral.append({"type": n["type"], "start_lap": laps_[0]["lap"], "end_lap": laps_[-1]["lap"], "laps": laps_})
        elif n["type"] == "RED":
            # A stoppage has no simulator schedule (every car is in the pit lane), but playback must still show it.
            # The flagged lap ends in the pit lane; the wait itself is in the lap(s) every car starts from there.
            end = n["end_lap"]
            while end < race.total_laps and (nxt := race.laps[race.laps["lap"] == end + 1]).shape[0] and nxt["pit_out"].all():
                end += 1
            neutral.append({"type": "RED", "start_lap": n["start_lap"], "end_lap": end, "laps": []})
    return _round(
        {
            "schema_version": SCHEMA_VERSION,
            "id": race.id, "season": race.season, "round": race.round, "name": race.name,
            "country": race.country, "date": race.date, "total_laps": race.total_laps,
            "track": {"outline": race.outline, "rotation_deg": 0, "sector_marks": [0.0, 0.33, 0.66]},
            "drivers": drivers,
            "neutralisations": neutral,
            "model": model.to_dict(),
        }
    )


def export_race(season: int, round_: int, out_dir: Path = OUT_DIR, race: RaceData | None = None) -> Path:
    race = race or load_race(season, round_)
    doc = race_json(race)
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"{race.id}.json"
    if path.exists():  # keep the pit-lane path added by `f1sim pitlane`
        lane = json.loads(path.read_text())["track"].get("pit_lane")
        if lane:
            doc["track"]["pit_lane"] = lane
    path.write_text(json.dumps(doc, separators=(",", ":")))
    index_path = out_dir / "index.json"
    index = json.loads(index_path.read_text()) if index_path.exists() else []
    index_path.write_text(json.dumps(merge_index(index, index_entry(doc)), indent=1) + "\n")
    return path


def index_entry(doc: dict) -> dict:
    """index.json row for a race document; fit badge and warnings are present for races written by `f1sim add`."""
    entry = {k: doc[k] for k in ("id", "season", "round", "name", "country", "date")}
    if "fit" in doc:
        entry["fit"] = {k: doc["fit"][k] for k in ("badge", "pos_err_median", "rho", "gap_err_median_s")}
    if "conditions" in doc:
        entry["warnings"] = doc["conditions"]["warnings"]
    return entry


def merge_index(index: list[dict], entry: dict) -> list[dict]:
    """Sorted by (season, round), one row per race: the same id or the same season and round is replaced."""
    same = lambda e: e["id"] == entry["id"] or (e["season"], e["round"]) == (entry["season"], entry["round"])
    return sorted([e for e in index if not same(e)] + [entry], key=lambda e: (e["season"], e["round"]))


def check_export(doc: dict) -> None:
    """Raise AssertionError if ``doc`` does not have the INTERFACE.md v0 shape."""
    for key in ("schema_version", "id", "season", "round", "name", "total_laps", "track", "drivers",
                "neutralisations", "model"):
        assert key in doc, f"missing {key}"
    assert all(len(p) == 2 and 0 <= p[0] <= 1 and 0 <= p[1] <= 1 for p in doc["track"]["outline"])
    for d in doc["drivers"]:
        for key in ("code", "number", "name", "team", "color", "grid", "finish", "status", "actual_strategy", "laps"):
            assert key in d, f"driver missing {key}"
        for lap in d["laps"]:
            assert set(lap) >= {"lap", "time_s", "position", "pit_in", "pit_out", "compound", "tyre_age"}
        for st in d["actual_strategy"]["stints"]:
            assert set(st) >= {"compound", "start_lap", "end_lap", "tyre_age_start"}
    m = doc["model"]
    for key in ("base_lap_s", "fuel_effect_s_per_lap", "compounds", "pit_loss_s", "overtake", "driver_pace_s",
                "lap_noise_sd_s", "sc"):
        assert key in m, f"model missing {key}"
    RaceModel.from_dict(m)  # must round-trip into the simulator
