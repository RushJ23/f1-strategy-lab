# Data interface: Python export -> web app (v0, may be extended additively)

One file per race: `web/public/data/races/<season>-<round>-<slug>.json`, plus `web/public/data/races/index.json`
(list of `{id, season, round, name, country, date}`, plus `fit` and `warnings` for races written by `f1sim add`).

```jsonc
{
  "schema_version": 0,
  "id": "2023-13-hungary",
  "season": 2023, "round": 13, "name": "Hungarian Grand Prix", "total_laps": 70,
  "track": {
    "outline": [[x, y], ...],          // ~500-1500 points, one lap, normalised to [0,1] box keeping aspect ratio
    "pit_lane": [[x, y], ...],         // optional
    "rotation_deg": 0,
    "sector_marks": [0.0, 0.33, 0.66]  // fraction of lap distance
  },
  "drivers": [
    { "code": "VER", "number": 1, "name": "Max Verstappen", "team": "Red Bull Racing", "color": "#3671C6",
      "grid": 1, "finish": 1, "status": "Finished",
      "actual_strategy": { "stints": [ {"compound": "SOFT", "start_lap": 1, "end_lap": 22, "tyre_age_start": 0}, ... ] },
      "laps": [ {"lap": 1, "time_s": 92.1, "position": 1, "pit_in": false, "pit_out": false, "compound": "SOFT", "tyre_age": 1}, ... ]
    }
  ],
  "neutralisations": [
    // one per SC / VSC / red-flag period. "laps" is the per-lap schedule the simulator consumes (docs/SIM_SPEC.md):
    // lead_factor = leader's lap time / green lap, catchup_factor = pace of cars catching the queue.
    // The first lap of an SC period may carry deploy_time_s (race time the SC was called) and deploy_factor.
    {"type": "SC" | "VSC" | "RED", "start_lap": 18, "end_lap": 20,
     "laps": [ {"lap": 18, "type": "SC", "lead_factor": 1.36, "catchup_factor": 1.36,
                "deploy_time_s": 1639.3, "deploy_factor": 1.36}, ... ] }
  ],
  "model": { /* see below */ },
  // written by `f1sim add` only; the app treats a race without `fit` as "not rated"
  "fit": {"badge": "good" | "fair" | "poor", "pos_err_median": 1.0, "rho": 0.94,
          "gap_err_median_s": 3.2,       // null if no top-10 gap could be scored
          "n_scored": 19, "sims": 500},
  "conditions": {"wet_lap_frac": 0.0, "rain_frac": 0.0, "safety_cars": 0, "vscs": 2, "red_flag_laps": [],
                 "sprint_weekend": false, "starters": 22, "finishers": 19, "penalties_announced": 3,
                 "post_race_penalties": [{"driver": "NOR", "seconds": 5, "on_track": 4, "official": 5}],
                 "disqualified": [], "warnings": ["..."]}   // warnings: sentences shown in the app as they are
}
```

Badge thresholds and the condition policy are in the README ("Adding a race"). `index.json` rows repeat `fit`
(`badge`, `pos_err_median`, `rho`, `gap_err_median_s`) and `warnings` so the race picker needs no race file.

Driver objects also carry `laps_completed`, `classified` (official classification) and `gap_s` (gap to the winner at
the flag; `null` for lapped cars and retirements). `track.outline` has 600 points; `pit_lane` (60 points, same unit box, in driving direction) is added by `f1sim pitlane` from OpenF1 car positions during one pit stop and kept by later exports.

### `model` (exact fields, as written by `f1sim export`; mirrors `f1sim/model.py`)

| Field | Meaning |
|---|---|
| `base_lap_s` | Field-average lap on the reference compound at tyre age 0 with the lap-1 fuel load |
| `fuel_effect_s_per_lap` | Lap time gained per lap of fuel burnt |
| `compounds.<C>.base_offset_s` | Compound offset to the reference compound (most-used compound = 0) |
| `compounds.<C>.deg_s_per_lap`, `.deg_quad` | Linear and quadratic tyre-age terms (age 1 = first lap on the tyre) |
| `compounds.<C>.cliff_lap`, `.cliff_slope_s_per_lap` | Optional extra slope after `cliff_lap` (`null` = no cliff) |
| `compounds.<C>.n_laps_fitted` | Clean laps behind the fit (0 = compound not seen, average of the others) |
| `driver_pace_s.<CODE>` | Driver + car offset, negative = faster |
| `pace_source` | `race`, `half`, `half_all`, `quali` or `none` (exports use `race`) |
| `lap_noise_sd_s` | Lap-to-lap noise (residual sd of the pace fit) |
| `pit_loss_s`, `pit_in_loss_s`, `pit_out_loss_s`, `pit_loss_sd_s` | Green-flag stop cost: total, in-lap part, out-lap part, spread |
| `pit_lane_time_s` | Median pit-lane traversal incl. stationary time (from timing data) |
| `lap1_base_s`, `lap1_grid_slope_s`, `lap1_noise_sd_s` | Standing-start lap: time from pole, extra time per grid slot, spread |
| `overtake.min_gap_s` | Closest a car can follow at the line |
| `overtake.pace_delta_needed_s`, `.scale_s`, `.prob_model` | P(pass) = sigmoid((pace advantage - needed) / scale); `prob_model` is always `"logistic"` |
| `overtake.dirty_air_gap_s`, `.dirty_air_penalty_s` | Lap-time penalty when starting the lap within the gap of the car ahead |
| `overtake.n_attempts_fitted`, `.n_passes_fitted` | Sample behind the overtaking fit |
| `sc.lap_time_factor`, `.catchup_factor`, `.vsc_lap_time_factor` | Typical factors for generated (what-if) SC / VSC laps |
| `sc.sc_gap_s` | Spacing in the SC queue |
| `sc.pit_loss_under_sc_s` | Stop cost at `catchup_factor` (informational; the simulator recomputes it per lap) |
| `sc.random_sc_prob_per_lap`, `.random_vsc_prob_per_lap` | Rates for generated neutralisations (placeholders, not fitted) |

Example (2023 Hungary, abridged):

```json
{"base_lap_s": 85.97, "fuel_effect_s_per_lap": 0.047,
 "compounds": {"HARD": {"base_offset_s": 0.0, "deg_s_per_lap": 0.065, "deg_quad": 0.0, "cliff_lap": null,
                        "cliff_slope_s_per_lap": 0.0, "n_laps_fitted": 569}},
 "driver_pace_s": {"VER": -1.76, "NOR": -1.21}, "pace_source": "race", "lap_noise_sd_s": 0.37,
 "pit_loss_s": 21.5, "pit_in_loss_s": 2.5, "pit_out_loss_s": 19.0, "pit_loss_sd_s": 1.8, "pit_lane_time_s": 22.0,
 "lap1_base_s": 91.2, "lap1_grid_slope_s": 0.33, "lap1_noise_sd_s": 1.84,
 "overtake": {"min_gap_s": 0.4, "pace_delta_needed_s": 1.23, "scale_s": 0.28, "prob_model": "logistic",
              "dirty_air_gap_s": 1.0, "dirty_air_penalty_s": 0.37, "n_attempts_fitted": 130, "n_passes_fitted": 16},
 "sc": {"lap_time_factor": 1.6, "catchup_factor": 1.3, "vsc_lap_time_factor": 1.4, "sc_gap_s": 0.6,
        "pit_loss_under_sc_s": 19.5, "random_sc_prob_per_lap": 0.01, "random_vsc_prob_per_lap": 0.01}}
```

`f1sim.export.check_export(doc)` asserts this shape and that `model` loads back into the simulator.

Ghost-car animation: the web app maps cumulative race time -> lap fraction for each car, then lap fraction -> position
along `track.outline` (arc-length parametrised). Real car uses actual lap times; ghost uses a simulated lap-time trace.
