import numpy as np
import pandas as pd

from f1sim.fit import actual_schedule, fit_model, fit_overtake_params, fit_pace_model

TOTAL = 60
FUEL = 0.055
DEG = {"MEDIUM": 0.09, "HARD": 0.04}
OFFSET = {"MEDIUM": -0.5, "HARD": 0.0}
PACE = {"AAA": -0.6, "BBB": -0.2, "CCC": 0.0, "DDD": 0.3, "EEE": 0.5, "FFF": 0.8}


def synthetic_laps(seed=0, noise=0.25, quad=0.0):
    """Six drivers, staggered two-stint strategies so fuel and tyre age are not collinear."""
    rng = np.random.default_rng(seed)
    rows = []
    for k, (code, pace) in enumerate(PACE.items()):
        stop = 14 + 6 * k
        first, second = ("MEDIUM", "HARD") if k % 2 == 0 else ("HARD", "MEDIUM")
        for lap in range(2, TOTAL + 1):
            comp, age = (first, lap) if lap <= stop else (second, lap - stop)
            t = 90.0 + pace + OFFSET[comp] + DEG[comp] * age + FUEL * (TOTAL - lap) + rng.normal(0, noise)
            if comp == "MEDIUM":
                t += quad * age**2
            rows.append({"driver": code, "lap": lap, "time_s": t, "compound": comp, "tyre_age": age})
    return pd.DataFrame(rows)


def test_recovers_deg_fuel_and_pace():
    # a wide fuel prior so the data, not the prior, has to identify the fuel effect
    fit = fit_pace_model(synthetic_laps(), TOTAL, fuel_prior=0.03, fuel_sd=1.0)
    assert abs(fit["fuel"] - FUEL) < 0.01
    for comp, deg in DEG.items():
        assert abs(fit["compounds"][comp].deg_s_per_lap - deg) < 0.01
    medium_vs_hard = fit["compounds"]["MEDIUM"].base_offset_s - fit["compounds"]["HARD"].base_offset_s
    assert abs(medium_vs_hard - (OFFSET["MEDIUM"] - OFFSET["HARD"])) < 0.15
    for a, b in [("AAA", "FFF"), ("BBB", "EEE"), ("CCC", "DDD")]:
        assert abs((fit["pace"][a] - fit["pace"][b]) - (PACE[a] - PACE[b])) < 0.12
    assert abs(fit["sigma"] - 0.25) < 0.05


def test_default_fuel_prior_still_close():
    fit = fit_pace_model(synthetic_laps(seed=1), TOTAL)
    assert abs(fit["fuel"] - FUEL) < 0.015
    assert abs(fit["compounds"]["MEDIUM"].deg_s_per_lap - DEG["MEDIUM"]) < 0.02


def test_outliers_do_not_move_the_fit():
    laps = synthetic_laps(seed=2)
    laps.loc[laps.sample(12, random_state=0).index, "time_s"] += 6.0
    fit = fit_pace_model(laps, TOTAL, fuel_prior=0.03, fuel_sd=1.0)
    assert abs(fit["compounds"]["HARD"].deg_s_per_lap - DEG["HARD"]) < 0.012


def test_fixed_pace_is_respected():
    fit = fit_pace_model(synthetic_laps(seed=3), TOTAL, fixed_pace=PACE, fuel_prior=0.03, fuel_sd=1.0)
    assert abs(fit["compounds"]["MEDIUM"].deg_s_per_lap - DEG["MEDIUM"]) < 0.01
    # base_lap_s is the full-tank (lap 1) reference lap
    assert abs(fit["base_lap_s"] + fit["compounds"]["HARD"].base_offset_s - (90.0 + FUEL * (TOTAL - 1))) < 0.6


def test_recovers_overtake_curve():
    rng = np.random.default_rng(0)
    adv = rng.uniform(-0.5, 3.0, 4000)
    passed = rng.random(4000) < 1 / (1 + np.exp(-(adv - 1.4) / 0.4))
    needed, scale = fit_overtake_params(adv, passed, prior_sd=(5.0, 5.0))
    assert abs(needed - 1.4) < 0.12
    assert abs(scale - 0.4) < 0.1


def test_fit_on_real_fixture(race):
    model = fit_model(race)
    assert 85 < model.base_lap_s < 100
    assert 0.0 < model.fuel_effect_s_per_lap < 0.12
    assert 15 < model.pit_loss_s < 30
    assert 0.1 < model.lap_noise_sd_s < 1.5
    assert set(model.driver_pace_s) == {d["code"] for d in race.drivers}
    assert model.driver_pace_s["VER"] < model.driver_pace_s["SAR"]
    sched = actual_schedule(race, model)
    assert [e["lap"] for e in sched] == [18, 19, 20] and all(e["type"] == "SC" for e in sched)
    assert all(e["lead_factor"] >= e["catchup_factor"] >= 1.0 for e in sched)


def test_leakage_variants_use_different_pace(race):
    quali = fit_model(race, "quali")
    none = fit_model(race, "none")
    half = fit_model(race, "half")
    assert set(none.driver_pace_s.values()) == {0.0}
    assert quali.pace_source == "quali" and half.pace_source == "half"
    assert quali.driver_pace_s != fit_model(race).driver_pace_s
