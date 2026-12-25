import numpy as np
import pytest

from f1sim.model import CompoundModel, RaceModel
from f1sim.sim import RETIRED, random_schedule, simulate, strategy_arrays

DRIVERS = ["AAA", "BBB", "CCC", "DDD", "EEE", "FFF"]
LAPS = 40


def model():
    m = RaceModel(base_lap_s=90.0, fuel_effect_s_per_lap=0.03)
    m.compounds = {"MEDIUM": CompoundModel(-0.4, 0.08), "HARD": CompoundModel(0.0, 0.04)}
    m.driver_pace_s = {d: 0.25 * i for i, d in enumerate(DRIVERS)}
    return m


def strategies(stops=None):
    out = {}
    for i, d in enumerate(DRIVERS):
        stop = (stops or {}).get(d, 15 + i)
        out[d] = [
            {"compound": "MEDIUM", "start_lap": 1, "end_lap": stop, "tyre_age_start": 0},
            {"compound": "HARD", "start_lap": stop + 1, "end_lap": LAPS, "tyre_age_start": 0},
        ]
    return out


def run(**kw):
    args = {"model": model(), "drivers": DRIVERS, "grid": {d: i + 1 for i, d in enumerate(DRIVERS)},
            "strategies": strategies(), "total_laps": LAPS, "n_sims": 50, "seed": 1}
    args.update(kw)
    return simulate(**args)


def test_shapes_and_lap_count():
    res = run()
    assert res.lap_times.shape == res.cum_times.shape == res.positions.shape == (50, len(DRIVERS), LAPS)
    assert np.isfinite(res.lap_times).all()
    assert np.allclose(res.lap_times.cumsum(axis=2), res.cum_times)
    assert (np.diff(res.cum_times, axis=2) > 0).all()


def test_positions_are_a_permutation_of_time_order():
    res = run()
    n = len(DRIVERS)
    assert (np.sort(res.positions, axis=1) == np.arange(1, n + 1)[None, :, None]).all()
    order = np.argsort(res.cum_times[:, :, -1], axis=1)
    assert (np.take_along_axis(res.final_pos, order, axis=1) == np.arange(1, n + 1)).all()
    assert (res.final_pos == res.positions[:, :, -1]).all()


def test_pit_stop_count_matches_strategy():
    m = model()
    strat = strategies()
    strat["CCC"] = [
        {"compound": "MEDIUM", "start_lap": 1, "end_lap": 10, "tyre_age_start": 0},
        {"compound": "HARD", "start_lap": 11, "end_lap": 25, "tyre_age_start": 0},
        {"compound": "MEDIUM", "start_lap": 26, "end_lap": LAPS, "tyre_age_start": 3},
    ]
    strat["FFF"] = [{"compound": "HARD", "start_lap": 1, "end_lap": LAPS, "tyre_age_start": 0}]
    _, pit_in, pit_out = strategy_arrays(m, DRIVERS, strat, LAPS)
    assert pit_in.sum(axis=1).tolist() == [1, 1, 2, 1, 1, 0]
    assert pit_out.sum(axis=1).tolist() == [1, 1, 2, 1, 1, 0]
    # each stop costs about pit_loss_s of race time in a noise-free, traffic-free race
    solo = {"drivers": ["CCC"], "grid": {"CCC": 1}, "total_laps": LAPS, "n_sims": 1, "noise": False}
    two = simulate(m, strategies={"CCC": strat["CCC"]}, **solo)
    in_laps = two.lap_times[0, 0, [9, 24]] - two.lap_times[0, 0, [8, 23]]
    out_laps = two.lap_times[0, 0, [10, 25]] - two.lap_times[0, 0, [11, 26]]
    assert np.allclose(in_laps, m.pit_in_loss_s, atol=0.3)
    assert np.allclose(out_laps, m.pit_out_loss_s, atol=0.3)


def test_deterministic_with_fixed_seed():
    a, b, c = run(seed=7), run(seed=7), run(seed=8)
    assert np.array_equal(a.cum_times, b.cum_times) and np.array_equal(a.positions, b.positions)
    assert not np.array_equal(a.cum_times, c.cum_times)


def test_noise_free_run_orders_by_pace():
    res = run(noise=False, n_sims=3)
    assert (res.final_pos == np.arange(1, len(DRIVERS) + 1)).all()
    assert np.allclose(res.cum_times[0], res.cum_times[1])


def test_safety_car_compresses_gaps():
    sc = [{"lap": lap, "type": "SC", "lead_factor": 1.6, "catchup_factor": 1.3} for lap in range(26, 31)]
    green, neutral = run(), run(schedule=sc)

    def spread(res, lap):
        t = res.cum_times[:, :, lap - 1]
        return (t.max(axis=1) - t.min(axis=1)).mean()

    assert spread(green, 25) == pytest.approx(spread(neutral, 25))
    assert spread(green, 30) > 10
    m = model()
    assert spread(neutral, 30) <= (len(DRIVERS) - 1) * m.sc.sc_gap_s + 1e-6
    assert spread(neutral, 30) < 0.3 * spread(green, 30)
    # the order is frozen behind the safety car
    assert (neutral.positions[:, :, 27] == neutral.positions[:, :, 29]).all()
    # and SC laps are slow
    assert neutral.lap_times[:, :, 27].mean() > 1.25 * green.lap_times[:, :, 27].mean()


def test_vsc_slows_but_keeps_gaps():
    vsc = [{"lap": lap, "type": "VSC", "lead_factor": 1.4, "catchup_factor": 1.4} for lap in (26, 27)]
    green, neutral = run(noise=False, n_sims=1), run(noise=False, n_sims=1, schedule=vsc)
    assert neutral.lap_times[0, :, 25].mean() > 1.3 * green.lap_times[0, :, 25].mean()
    gap_before = np.ptp(neutral.cum_times[0, :, 24])
    gap_after = np.ptp(neutral.cum_times[0, :, 26])
    assert gap_after >= gap_before


def test_pitting_under_safety_car_is_cheaper():
    m = model()
    assert m.pit_loss_neutral(1.5) < m.pit_loss_s
    sc = [{"lap": lap, "type": "SC", "lead_factor": 1.6, "catchup_factor": 1.3} for lap in range(20, 24)]

    def gap_after_stop(stop_lap):
        strat = {
            "AAA": [{"compound": "HARD", "start_lap": 1, "end_lap": LAPS, "tyre_age_start": 0}],
            "BBB": [{"compound": "HARD", "start_lap": 1, "end_lap": stop_lap, "tyre_age_start": 0},
                    {"compound": "HARD", "start_lap": stop_lap + 1, "end_lap": LAPS, "tyre_age_start": stop_lap}],
        }
        res = simulate(m, ["AAA", "BBB"], {"AAA": 1, "BBB": 2}, strat, LAPS, schedule=sc, n_sims=1, noise=False)
        return res.cum_times[0, 1, 29] - res.cum_times[0, 0, 29]

    green, neutral = gap_after_stop(26), gap_after_stop(21)
    assert green > m.pit_loss_s - 1.0  # a green-flag stop costs the full pit loss
    assert neutral < 0.5 * green  # the same stop behind the safety car costs far less


def test_retirement_at_given_lap():
    res = run(retirements={"BBB": 12})
    i = DRIVERS.index("BBB")
    assert np.isfinite(res.lap_times[:, i, :12]).all() and np.isnan(res.lap_times[:, i, 12:]).all()
    assert (res.cum_times[:, i, 12:] >= RETIRED / 2).all()
    assert (res.final_pos[:, i] == len(DRIVERS)).all()


def test_slower_car_ahead_holds_up_faster_car():
    m = model()
    m.overtake.pace_delta_needed_s = 5.0  # effectively no passing
    m.driver_pace_s = {"AAA": 1.0, "BBB": 0.0}
    m.lap1_noise_sd_s, m.lap1_grid_slope_s = 0.0, 2.0
    one_stint = [{"compound": "HARD", "start_lap": 1, "end_lap": LAPS, "tyre_age_start": 0}]
    res = simulate(m, ["AAA", "BBB"], {"AAA": 1, "BBB": 2}, {"AAA": one_stint, "BBB": one_stint}, LAPS,
                   n_sims=20, seed=0)
    assert (res.final_pos[:, 0] == 1).mean() > 0.9
    gap = res.cum_times[:, 1, -1] - res.cum_times[:, 0, -1]
    assert np.median(gap) < 2.0  # stuck in the train rather than 40 s up the road


def test_history_start_reproduces_real_laps():
    hist = run(seed=3, n_sims=1).lap_times[0, :, :10]
    res = run(history=hist, n_sims=5)
    assert np.allclose(res.lap_times[:, :, :10], hist[None])
    assert res.lap_times.shape[2] == LAPS


def test_random_schedule_is_valid():
    m = model()
    m.sc.random_sc_prob_per_lap = 0.2
    sched = random_schedule(m, LAPS, np.random.default_rng(0))
    laps = [e["lap"] for e in sched]
    assert laps and len(set(laps)) == len(laps) and min(laps) >= 2 and max(laps) <= LAPS
    assert run(schedule=sched).lap_times.shape[2] == LAPS


def test_model_round_trips_through_json():
    import json

    m = model()
    again = RaceModel.from_dict(json.loads(json.dumps(m.to_dict())))
    assert again.to_dict() == m.to_dict()
    assert np.array_equal(run(model=again).cum_times, run().cum_times)


def test_noise_free_run_draws_nothing():
    """noise=False is the mode the TS port is checked against lap for lap: the seed must not matter."""
    stops = {d: 12 + (3 * i) % 7 for i, d in enumerate(DRIVERS)}
    grid = {d: len(DRIVERS) - i for i, d in enumerate(DRIVERS)}  # fastest car last: plenty of passing
    a = run(noise=False, n_sims=1, seed=1, grid=grid, strategies=strategies(stops))
    b = run(noise=False, n_sims=1, seed=99, grid=grid, strategies=strategies(stops))
    assert np.array_equal(a.lap_times, b.lap_times)
    assert np.array_equal(a.final_pos, b.final_pos)
    assert a.final_pos[0, 0] < grid["AAA"]  # the fast car did get through
