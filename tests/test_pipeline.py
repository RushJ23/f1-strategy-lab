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
    assert set(out["variants"]) == {"race", "half", "half_all", "quali", "none", "pace_rank", "grid", "lap1"}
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


def test_empty_schedule_means_no_safety_car(race):
    model = fit_model(race)
    actual = replay(race, model, n_sims=20, seed=0)
    none = replay(race, model, n_sims=20, seed=0, schedule=[])
    assert not np.array_equal(none.cum_times, actual.cum_times)
    sc_lap = next(n["start_lap"] for n in race.neutralisations if n["type"] == "SC") + 1  # first full SC lap
    i = next(k for k, d in enumerate(race.drivers) if d["scored"])
    assert np.nanmedian(none.lap_times[:, i, sc_lap - 1]) < 0.85 * np.nanmedian(actual.lap_times[:, i, sc_lap - 1])
    assert np.nanmax(none.lap_times[:, :, 1:]) < model.base_lap_s * 1.15 + model.pit_loss_s + 15  # no slow lap at all


def test_empty_random_draw_is_not_replaced_by_the_real_schedule(race):
    from f1sim.sim import random_schedule
    from f1sim.whatif import schedules

    model = fit_model(race)
    model.sc.random_sc_prob_per_lap = model.sc.random_vsc_prob_per_lap = 0.0
    assert random_schedule(model, race.total_laps, np.random.default_rng(0)) == []
    plan = schedules(race, model, "random", runs=20, seed=0)
    assert all(s == [] for s, _ in plan) and sum(n for _, n in plan) == 20
    drawn = replay(race, model, n_sims=20, seed=0, schedule=plan[0][0])
    assert np.array_equal(drawn.cum_times, replay(race, model, n_sims=20, seed=0, schedule=[]).cum_times)


def test_whatif_modes(race):
    from f1sim.whatif import parse_stints, run_whatif, whatif_table

    model = fit_model(race)
    stints = parse_stints("medium:1-20, HARD:21-50")
    assert [s["compound"] for s in stints] == ["MEDIUM", "HARD"] and stints[1]["start_lap"] == 21
    with pytest.raises(ValueError):
        parse_stints("MEDIUM:1-20,HARD:25-50")
    out = {sc: run_whatif(race, "SAI", stints, sc=sc, runs=40, seed=1, model=model) for sc in ("actual", "none", "random")}
    for r in out.values():
        assert r["whatif"]["stints"] == stints and sum(r["whatif"]["dist"]) == pytest.approx(1.0)
        assert "what-if finishes ahead" in whatif_table(r)
    assert out["random"]["sc_draws"] == 40
    assert out["none"]["actual"]["median_gap_s"] != out["actual"]["actual"]["median_gap_s"]
    again = run_whatif(race, "SAI", stints, sc="random", runs=40, seed=1, model=model)
    assert again == out["random"]
    with pytest.raises(ValueError):
        run_whatif(race, "XXX", stints, model=model)


def test_first_half_refit_uses_no_second_half_laps(race):
    import dataclasses

    cut = dataclasses.replace(race, laps=race.laps[race.laps["lap"] <= race.total_laps // 2].copy())
    a, b = fit_model(race, "half_all").to_dict(), fit_model(cut, "half_all").to_dict()
    assert a == b
