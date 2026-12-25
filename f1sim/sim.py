"""Lap-by-lap race simulator, vectorised over Monte Carlo runs. Algorithm: docs/SIM_SPEC.md.

The core is pure: (model, strategies, grid, schedule, retirements, seed) -> arrays. No I/O.
State per run is one cumulative race time per car; everything else derives from it.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .model import RaceModel

RETIRED = 1e9  # cumulative time given to a car that has retired


@dataclass
class SimResult:
    drivers: list[str]
    lap_times: np.ndarray  # [sims, drivers, laps] seconds (nan after retirement)
    cum_times: np.ndarray  # [sims, drivers, laps] seconds (RETIRED after retirement)
    positions: np.ndarray  # [sims, drivers, laps] 1-based
    final_pos: np.ndarray  # [sims, drivers] 1-based classification

    def position_distribution(self) -> dict[str, list[float]]:
        """P(finish = p) for p = 1..n, per driver."""
        n = len(self.drivers)
        return {
            d: (np.bincount(self.final_pos[:, i], minlength=n + 1)[1:] / self.final_pos.shape[0]).tolist()
            for i, d in enumerate(self.drivers)
        }

    def summary(self) -> dict[str, dict]:
        """Median-of-MC point prediction: rank of mean finishing position, median gap to the winner."""
        mean_pos = self.final_pos.mean(axis=0)
        rank = np.empty(len(self.drivers), dtype=int)
        rank[np.argsort(mean_pos, kind="stable")] = np.arange(1, len(self.drivers) + 1)
        end = self.cum_times[:, :, -1]
        gap = np.where(end < RETIRED / 2, end - end.min(axis=1, keepdims=True), np.nan)
        med_gap = np.array([np.median(g[np.isfinite(g)]) if np.isfinite(g).any() else np.nan for g in gap.T])
        return {
            d: {"pred_pos": int(rank[i]), "mean_pos": float(mean_pos[i]), "gap_s": float(med_gap[i])}
            for i, d in enumerate(self.drivers)
        }


def strategy_arrays(model: RaceModel, drivers: list[str], strategies: dict[str, list[dict]], total_laps: int):
    """Expand stints into per-lap tyre penalty and pit flags, each [drivers, laps]."""
    n = len(drivers)
    tyre = np.zeros((n, total_laps))
    pit_in = np.zeros((n, total_laps), dtype=bool)
    pit_out = np.zeros((n, total_laps), dtype=bool)
    for i, code in enumerate(drivers):
        stints = sorted(strategies.get(code, []), key=lambda s: s["start_lap"])
        for k, st in enumerate(stints):
            a, b = st["start_lap"], min(st["end_lap"], total_laps)
            if k == len(stints) - 1:
                b = total_laps  # the last stint always runs to the flag
            laps = np.arange(a, b + 1)
            tyre[i, a - 1 : b] = model.tyre_penalty(st["compound"], st.get("tyre_age_start", 0) + laps - a + 1)
            if k > 0:
                pit_out[i, a - 1] = True
            if k < len(stints) - 1:
                pit_in[i, b - 1] = True
    return tyre, pit_in, pit_out


def _resolve(t_start, t_free, exp, transparent, alive, model: RaceModel, rng, allow_pass: bool, gap: float,
             noise: bool = True):
    """Turn free-air lap-end times into actual ones: cars cannot drive through the car ahead.

    Cars are processed in start-of-lap order. Car k looks at each car j that started the lap ahead of
    it (nearest first). If k's time would put it within ``gap`` of j: when it would be clear ahead and
    a pass is allowed it passes with probability sigmoid((exp_j - exp_k - needed) / scale); otherwise
    it is held ``gap`` behind j and stops climbing. Cars in the pit lane this lap are transparent.
    With ``noise`` off nothing is drawn: a pass succeeds exactly when its probability is above 0.5.
    """
    ot = model.overtake
    order = np.argsort(t_start, axis=1, kind="stable")
    tf = np.take_along_axis(t_free, order, axis=1)
    ex = np.take_along_axis(exp, order, axis=1)
    tr = np.take_along_axis(transparent, order, axis=1)
    al = np.take_along_axis(alive, order, axis=1)
    n = tf.shape[1]
    for k in range(1, n):
        active = al[:, k] & ~tr[:, k]
        for j in range(k - 1, -1, -1):
            if not active.any():
                break
            caught = active & al[:, j] & ~tr[:, j] & (tf[:, k] < tf[:, j] + gap)
            if not caught.any():
                continue
            ahead = caught & (tf[:, k] < tf[:, j])
            if allow_pass and ahead.any():
                p = 1.0 / (1.0 + np.exp(-((ex[:, j] - ex[:, k]) - ot.pace_delta_needed_s) / ot.scale_s))
                success = ahead & ((rng.random(tf.shape[0]) if noise else 0.5) < p)
            else:
                success = np.zeros_like(caught)
            held = caught & ~success
            tf[:, k] = np.where(held, tf[:, j] + gap, tf[:, k])
            active &= ~held
    out = np.empty_like(tf)
    np.put_along_axis(out, order, tf, axis=1)
    return out


def simulate(
    model: RaceModel,
    drivers: list[str],
    grid: dict[str, int],
    strategies: dict[str, list[dict]],
    total_laps: int,
    schedule: list[dict] | None = None,
    retirements: dict[str, int] | None = None,
    n_sims: int = 200,
    seed: int = 0,
    noise: bool = True,
    history: np.ndarray | None = None,
) -> SimResult:
    """Simulate ``n_sims`` races.

    history: optional real lap times [drivers, k]; the race is then simulated from the end of lap k
    (what-if from a known race state) instead of from the grid.

    schedule: neutralised laps, ``{"lap", "type": "SC"|"VSC", "lead_factor", "catchup_factor"}``; the first
    lap of an SC period may add ``deploy_time_s`` (race time of deployment) and ``deploy_factor``.
    retirements: driver -> number of laps completed before retiring (missing = finishes).
    """
    rng = np.random.default_rng(seed)
    n = len(drivers)
    sched = {s["lap"]: s for s in (schedule or [])}
    tyre, pit_in, pit_out = strategy_arrays(model, drivers, strategies, total_laps)
    pace = np.array([model.driver_pace_s.get(d, 0.0) for d in drivers])
    # pit-lane starters (grid 0) line up behind the field
    gridpos = np.array([grid.get(d, 0) or n + 1 for d in drivers], dtype=float)
    last_lap = np.array([(retirements or {}).get(d, total_laps) for d in drivers])
    ot, sc = model.overtake, model.sc
    sd = model.lap_noise_sd_s if noise else 0.0

    t = np.zeros((n_sims, n))
    lap_times = np.full((n_sims, n, total_laps), np.nan)
    cum = np.full((n_sims, n, total_laps), RETIRED)
    sc_line = None
    start = 0
    if history is not None and history.shape[1] > 0:
        start = history.shape[1]
        done = np.cumsum(np.nan_to_num(history), axis=1)
        done = np.where(np.isnan(history) | (last_lap[:, None] < np.arange(1, start + 1)), RETIRED, done)
        lap_times[:, :, :start] = history
        cum[:, :, :start] = done
        t = np.broadcast_to(done[:, -1], (n_sims, n)).copy()
        last_lap = np.where(np.isnan(history[:, -1]), np.minimum(last_lap, start), last_lap)
    for lap in range(start + 1, total_laps + 1):
        li = lap - 1
        alive = np.broadcast_to(last_lap >= lap, (n_sims, n))
        exp = model.base_lap_s + pace - model.fuel_effect_s_per_lap * li + tyre[:, li]  # [drivers]
        exp_b = np.broadcast_to(exp, (n_sims, n))
        eps = rng.standard_normal((n_sims, n))
        entry = sched.get(lap)
        kind = entry["type"] if entry else "G"
        transparent = np.broadcast_to(pit_in[:, li] | pit_out[:, li], (n_sims, n))
        n_pit = int(pit_in[:, li].sum())
        pit_eps = rng.standard_normal((n_sims, n)) * (model.pit_loss_sd_s if noise else 0.0)

        if lap == 1:
            free = model.lap1_base_s + model.lap1_grid_slope_s * (gridpos - 1) + pace + tyre[:, 0]
            lap_t = free + eps * (model.lap1_noise_sd_s if noise else 0.0)
            if kind != "G":  # neutralised first lap: stretch it to the observed pace
                lap_t = lap_t + (entry["lead_factor"] - 1.0) * exp
        elif kind == "G":
            lap_t = exp + eps * sd
            gap_ahead = _gap_to_car_ahead(t, alive)
            lap_t = lap_t + ot.dirty_air_penalty_s * (gap_ahead < ot.dirty_air_gap_s)
        elif kind == "VSC":
            lap_t = exp * entry["lead_factor"] + eps * sd
        else:  # SC or RED: everyone closes up to the train at one common catch-up pace (order is frozen)
            lap_t = np.broadcast_to(np.median(exp[last_lap >= lap]) * entry["catchup_factor"], (n_sims, n))

        if n_pit or pit_out[:, li].any():
            if kind == "G" or lap == 1:
                loss_in, loss_out = model.pit_in_loss_s, model.pit_out_loss_s
            else:
                f = entry["lead_factor"] if kind == "VSC" else entry["catchup_factor"]
                total = model.pit_loss_neutral(f)
                share = model.pit_in_loss_s / max(model.pit_loss_s, 1e-6)
                loss_in, loss_out = total * share, total * (1 - share)
            lap_t = lap_t + pit_in[:, li] * (loss_in + pit_eps) + pit_out[:, li] * loss_out

        free_t = np.where(alive, t + lap_t, RETIRED)
        nxt = sched.get(lap + 1)
        if kind == "G" and nxt and nxt.get("deploy_time_s") is not None:
            # SC called while slower cars are still on this lap: the rest of their lap is at SC catch-up pace.
            late = np.clip(free_t - nxt["deploy_time_s"], 0.0, lap_t)
            free_t = np.where(alive, free_t + late * (nxt.get("deploy_factor", sc.catchup_factor) - 1.0), RETIRED)
        if lap == 1:
            new_t = free_t
        elif kind == "G":
            new_t = _resolve(t, free_t, exp_b, transparent, alive, model, rng, True, ot.min_gap_s, noise)
        elif kind == "VSC":
            new_t = _resolve(t, free_t, exp_b, transparent, alive, model, rng, False, ot.min_gap_s, noise)
        else:
            lead = np.argmin(np.where(alive, t, RETIRED), axis=1)
            if sc_line is None:  # the SC picks up the leader where he is
                sc_line = t[np.arange(n_sims), lead]
            sc_line = sc_line + entry["lead_factor"] * exp[lead]
            new_t = _sc_train(free_t, sc_line, sc.sc_gap_s)
        if kind in ("G", "VSC"):
            sc_line = None

        new_t = np.where(alive, new_t, RETIRED)
        lap_times[:, :, li] = np.where(alive, new_t - t, np.nan)
        cum[:, :, li] = new_t
        t = new_t

    # Positions: running cars by time, retired cars behind them by laps completed.
    key = np.where(cum < RETIRED / 2, cum, RETIRED + (total_laps - last_lap)[None, :, None] * 1e3 + gridpos[None, :, None])
    positions = np.argsort(np.argsort(key, axis=1, kind="stable"), axis=1, kind="stable") + 1
    return SimResult(drivers, lap_times, cum, positions, positions[:, :, -1].copy())


def _sc_train(t_free: np.ndarray, sc_line: np.ndarray, gap: float) -> np.ndarray:
    """Queue behind the safety car: nobody finishes the lap before the SC line, and cars sit ``gap`` apart
    in the order of their free times (so only pit stops change the order)."""
    order = np.argsort(t_free, axis=1, kind="stable")
    tf = np.take_along_axis(t_free, order, axis=1)
    tf[:, 0] = np.maximum(tf[:, 0], sc_line)
    for k in range(1, tf.shape[1]):
        running = tf[:, k] < RETIRED / 2
        tf[:, k] = np.where(running, np.maximum(tf[:, k], tf[:, k - 1] + gap), tf[:, k])
    out = np.empty_like(tf)
    np.put_along_axis(out, order, tf, axis=1)
    return out


def _gap_to_car_ahead(t: np.ndarray, alive: np.ndarray) -> np.ndarray:
    """Gap (s) from each car to the next car ahead in race time; inf for the leader."""
    tt = np.where(alive, t, RETIRED)
    order = np.argsort(tt, axis=1, kind="stable")
    st = np.take_along_axis(tt, order, axis=1)
    gaps = np.concatenate([np.full((t.shape[0], 1), np.inf), np.diff(st, axis=1)], axis=1)
    out = np.empty_like(gaps)
    np.put_along_axis(out, order, gaps, axis=1)
    return out


def random_schedule(model: RaceModel, total_laps: int, rng: np.random.Generator) -> list[dict]:
    """What-if mode: draw SC / VSC periods at the model's per-lap rates."""
    sc = model.sc
    out: list[dict] = []
    lap = 2
    while lap <= total_laps - 2:
        u = rng.random()
        if u < sc.random_sc_prob_per_lap:
            n = int(rng.integers(3, 6))
            for k in range(n):
                if lap + k <= total_laps:
                    partial = k == 0
                    out.append({"lap": lap + k, "type": "SC",
                                "lead_factor": 1.25 if partial else sc.lap_time_factor,
                                "catchup_factor": 1.15 if partial else sc.catchup_factor})
            lap += n + 3
        elif u < sc.random_sc_prob_per_lap + sc.random_vsc_prob_per_lap:
            for k in range(2):
                if lap + k <= total_laps:
                    f = 1.0 + (sc.vsc_lap_time_factor - 1.0) * (0.5 if k == 0 else 1.0)
                    out.append({"lap": lap + k, "type": "VSC", "lead_factor": f, "catchup_factor": f})
            lap += 5
        else:
            lap += 1
    return out
