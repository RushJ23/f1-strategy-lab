# Simulator spec (per-lap algorithm)

Reference implementation: `f1sim/sim.py` (`simulate`, about 150 lines of numpy). This is what the TypeScript
port has to reproduce. All Monte Carlo runs are advanced together; every quantity below is per run unless noted.

## Inputs
- `model`: the fitted race model (fields in `docs/INTERFACE.md`).
- `drivers`, `grid` (grid slot per driver, 0 = pit-lane start).
- `strategies[driver]`: stints `{compound, start_lap, end_lap, tyre_age_start}`; a stop happens at the end of every
  stint but the last. The last stint always runs to the flag.
- `schedule`: one entry per neutralised lap, `{lap, type: "SC"|"VSC", lead_factor, catchup_factor}`, and on the first
  lap of an SC period optionally `{deploy_time_s, deploy_factor}`. Laps not listed are green.
- `retirements[driver]`: laps completed before retiring.
- `history` (optional): real lap times for laps 1..k; the simulation then starts at lap k+1 from the real state.
- `seed`, `n_sims`.

## State
`t[driver]`: cumulative race time at the end of the previous lap. Nothing else is carried between laps except
`sc_line` (the time the safety car crossed the line last lap).

## Per lap
```
for lap in 1..total_laps:
    # 1. expected green-flag lap, per driver (deterministic)
    exp[d] = base_lap_s + driver_pace_s[d] - fuel_effect_s_per_lap * (lap - 1) + tyre(compound, age)
    tyre(c, age) = base_offset_s + deg_s_per_lap*age + deg_quad*age^2 + cliff_slope_s_per_lap*max(0, age - cliff_lap)

    # 2. free-air lap time
    if lap == 1:      lap_t = lap1_base_s + lap1_grid_slope_s*(grid-1) + pace + tyre + N(0, lap1_noise_sd_s)
                      (+ (lead_factor-1)*exp if the first lap is neutralised)
    elif green:       lap_t = exp + N(0, lap_noise_sd_s)
                      + dirty_air_penalty_s if the car started the lap < dirty_air_gap_s behind another car
    elif VSC:         lap_t = exp * lead_factor + N(0, lap_noise_sd_s)
    else (SC):        lap_t = median(exp of running cars) * catchup_factor          # same for everyone

    # 3. pit stops: in-lap gets pit_in_loss_s (+ N(0, pit_loss_sd_s)), out-lap gets pit_out_loss_s.
    #    Under SC/VSC the total is pit_loss_s - (f-1) * 0.3 * pit_lane_time_s (f = catchup or VSC factor),
    #    split in the same in/out proportion.

    free_t = t + lap_t
    # 4. SC called during this (green) lap: the part of the lap after deploy_time_s is stretched
    if next lap starts an SC with deploy_time_s:
        free_t += clip(free_t - deploy_time_s, 0, lap_t) * (deploy_factor - 1)

    # 5. traffic
    if lap == 1:   new_t = free_t                       # the start shuffle is the lap-1 noise
    elif green:    new_t = resolve(t, free_t, passing allowed)
    elif VSC:      new_t = resolve(t, free_t, no passing)
    else (SC):     sc_line = (sc_line or leader's t) + lead_factor * exp[leader]
                   new_t = queue: sort by free_t; first car >= sc_line; each next car >= car ahead + sc_gap_s

    retired cars (lap > retirements[d]) get t = +inf
    record lap_time = new_t - t, cum_time = new_t;  t = new_t
positions[lap] = rank of cum_time (retired cars behind, ordered by laps completed)
```

### resolve (green / VSC laps)
```
process cars in start-of-lap order (k = 2nd, 3rd, ...), skipping cars in the pit lane this lap (in- or out-lap):
    for each car j that started the lap ahead of k, nearest first (also skipping pit-lane cars):
        if free_t[k] >= free_t[j] + min_gap_s: continue            # not close enough to matter
        if free_t[k] < free_t[j] and passing allowed:
            p = sigmoid((exp[j] - exp[k] - pace_delta_needed_s) / scale_s)
            with probability p: pass j, keep looking at the next car up the road
        otherwise: free_t[k] = free_t[j] + min_gap_s; stop        # held up behind j
```
Because cars are processed front to back, `free_t[j]` is already j's resolved time, so trains form naturally.
Pass probability uses the *expected* pace difference (tyres, fuel, driver), not the noisy lap, so a pass needs a real
pace advantage. Pit-lane cars neither block nor are blocked: undercuts and overcuts happen through `free_t` ordering.

### Why the SC lap looks like this
A full safety-car lap is not "everyone is slow": the leader is held to the SC's pace (`lead_factor`, observed about
1.5-2.0) while everyone else drives at the delta time (`catchup_factor`, about 1.3) until they reach the queue. That
difference is what bunches the field and what makes a stop cheap: a car that pits loses the (slightly reduced) pit
loss against cars still driving at catch-up pace, then rejoins a queue it would have been stuck in anyway.

## Random neutralisations (what-if mode)
`random_schedule(model, total_laps, rng)`: walking laps 2..N-2, start an SC with probability
`random_sc_prob_per_lap` (3-5 laps, first lap partial) or a VSC with `random_vsc_prob_per_lap` (2 laps).
These two rates are placeholders in M0 (0.01 each), not fitted.

`simulate` takes one schedule shared by all of its runs. A Monte Carlo over safety cars is therefore an outer loop
(`f1sim/whatif.py`, CLI `whatif --sc random`): draw `D = min(runs, 50)` schedules, run `runs / D` simulations on each
with seed `seed + k`, and concatenate. An empty schedule (`[]`) means no neutralisation at all; only `None` means
"use the real one".

### Starting a what-if from lap k (`whatif --from-lap k`)
The race is the real one up to the end of lap `k` (`history` = every driver's real lap times for laps 1..k) and is
simulated from lap `k+1`. Rules, the same in `f1sim/whatif.py` and `web/src/sim/whatif.ts`:
- `0 <= k < total_laps`; `k = 0` simulates from the grid.
- The what-if strategy must agree with the real one up to lap `k`: `k` can be at most the lap before the first stop
  that differs (a stop is its in-lap and the compound fitted), `max_from_lap`. A different starting compound allows
  only `k = 0`. The web editor defaults to that latest lap.
- Stints already under way at lap `k` keep the real `tyre_age_start` (the car carries its real tyres into the what-if).
- Random neutralisations drawn on laps `<= k` are dropped: those laps already happened.
- A car with no real time for lap `k` has retired and stays retired.

## Outputs
`lap_times[sim, driver, lap]`, `cum_times[...]`, `positions[...]`, `final_pos[sim, driver]`.
`SimResult.summary()` gives the point prediction used in validation: drivers ranked by mean finishing position, and
the median gap to the winner. `position_distribution()` gives P(finish = p).

## Determinism
All randomness comes from one `numpy.random.default_rng(seed)`, drawn in a fixed order (lap noise, pit noise, pass
draws). Same seed and inputs give bit-identical output. The TS port needs its own seeded generator; parity should be
checked on `noise=False` runs and on distributions, not on individual noisy runs.

`noise=False` removes every random draw from the result: lap, lap-1 and pit noise are zero, and a pass succeeds
exactly when its probability is above 0.5 (no draw). Two implementations must then agree lap for lap.

The TS port (`web/src/sim`) uses sfc32 streams keyed by (seed, purpose, run): run `r` gets the same lap, pit and pass
streams whatever the strategies, so the two arms of a what-if share their noise (common random numbers). The golden
outputs it is tested against are written by `uv run python -m f1sim fixtures` (`f1sim/parity.py`) to
`web/src/sim/__fixtures__/`: noise-free lap times for all 10 races and six what-ifs (TS must match within 1e-6 s with
identical order) and 2000-run summaries (mean finishing position within 0.15, P(win) within 3 points).

## Cost
10 races x 4 model variants x 500 runs takes about 5 s on 4 cores.
