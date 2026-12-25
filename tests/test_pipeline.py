"""End-to-end on the offline fixture: fit -> replay -> score -> export. Plus opt-in network test."""

import json

import numpy as np
import pytest

from f1sim.calls import CALLS, move_stop, run_call
from f1sim.export import check_export, export_race, race_json
from f1sim.fit import fit_model
from f1sim.ingest import RaceData, _lap_seconds, _neutralisations
from f1sim.validate import baselines, replay, score, validate_race


def test_fixture_round_trip(race, tmp_path):
    race.save(tmp_path / "r.json.gz")
    again = RaceData.load(tmp_path / "r.json.gz")
    assert again.laps.equals(race.laps) and again.drivers == race.drivers


def test_replay_of_real_race_scores_well(race):
    model = fit_model(race)
    res = replay(race, model, n_sims=100, seed=0)
    assert res.lap_times.shape[2] == race.total_laps
    s = score(race, {d: v["mean_pos"] for d, v in res.summary().items()},
              {d: v["gap_s"] for d, v in res.summary().items()})
    base = baselines(race)
    assert s["rho"] > 0.9 and s["pos_err_median"] <= 1.0
    assert s["rho"] > base["grid"]["rho"]
    # retirements happen at the real lap
    for d in race.drivers:
        if not d["scored"]:
            i = res.drivers.index(d["code"])
            assert np.isnan(res.lap_times[:, i, d["laps_completed"]:]).all()


def test_score_is_perfect_for_the_real_order(race):
    s = score(race, {d["code"]: d["finish"] for d in race.drivers},
              {d["code"]: d["gap_s"] for d in race.drivers if d["gap_s"] is not None})
    assert s["pos_err_median"] == 0 and s["rho"] == pytest.approx(1.0) and s["gap_err_median"] == pytest.approx(0.0)


def test_validate_race_has_all_variants(race, monkeypatch):
    monkeypatch.setattr("f1sim.validate.load_race", lambda s, r: race)
    out = validate_race((2023, 2, 30, 0))
    assert set(out["variants"]) == {"race", "half", "quali", "none", "pace_rank", "grid", "lap1"}
    assert all(0 <= v["pos_err_median"] < 10 and -1 <= v["rho"] <= 1 for v in out["variants"].values())


def test_move_stop():
    strat = {"X": [{"compound": "M", "start_lap": 1, "end_lap": 10, "tyre_age_start": 0},
                   {"compound": "H", "start_lap": 11, "end_lap": 50, "tyre_age_start": 0}]}
    moved = move_stop(strat, "X", 0, 14)
    assert [(s["start_lap"], s["end_lap"]) for s in moved["X"]] == [(1, 14), (15, 50)]
    assert strat["X"][0]["end_lap"] == 10  # input untouched


def test_saudi_call_direction(race):
    call = next(c for c in CALLS if c["race"] == (2023, 2))
    out = run_call(call, n_sims=300, seed=0, race=race)
    assert out["counterfactual"]["p_ahead_check"] > out["baseline"]["p_ahead_check"] + 0.05


def test_export_matches_interface(race, tmp_path):
    path = export_race(2023, 2, tmp_path, race=race)
    doc = json.loads(path.read_text())
    check_export(doc)
    assert path.name == "2023-02-saudi-arabian.json" and path.stat().st_size < 400_000
    assert doc["total_laps"] == 50 and len(doc["drivers"]) == 20
    assert doc["neutralisations"][0]["type"] == "SC"
    assert len(doc["track"]["outline"]) <= 600
    index = json.loads((tmp_path / "index.json").read_text())
    assert [e["id"] for e in index] == ["2023-02-saudi-arabian"]
    export_race(2023, 2, tmp_path, race=race)  # idempotent index
    assert len(json.loads((tmp_path / "index.json").read_text())) == 1
    assert race_json(race)["model"] == doc["model"]


def test_lap_seconds():
    assert _lap_seconds("1:32.456") == pytest.approx(92.456)
    assert _lap_seconds("58.1") == pytest.approx(58.1)


def test_neutralisations_from_race_control():
    msgs = [
        {"lap_number": 5, "category": "SafetyCar", "message": "VIRTUAL SAFETY CAR DEPLOYED", "flag": None, "date": "x"},
        {"lap_number": 6, "category": "SafetyCar", "message": "VIRTUAL SAFETY CAR ENDING", "flag": None, "date": "x"},
        {"lap_number": 20, "category": "SafetyCar", "message": "SAFETY CAR DEPLOYED", "flag": None, "date": "x"},
        {"lap_number": 23, "category": "SafetyCar", "message": "SAFETY CAR IN THIS LAP", "flag": None, "date": "x"},
    ]
    out = _neutralisations(msgs, 50)
    assert [(n["type"], n["start_lap"], n["end_lap"]) for n in out] == [("VSC", 5, 6), ("SC", 20, 23)]


@pytest.mark.network
def test_ingest_live():
    from f1sim.ingest import load_race

    race = load_race(2023, 11, refresh=True)
    assert race.total_laps == 70 and len(race.drivers) == 20 and len(race.outline) > 100
