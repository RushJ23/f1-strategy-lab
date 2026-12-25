# Data interface: Python export -> web app (v0, may be extended additively)

One file per race: `web/public/data/races/<season>-<round>-<slug>.json`, plus `web/public/data/races/index.json`
(list of `{id, season, round, name, country, date}`).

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
  "neutralisations": [ {"type": "SC" | "VSC" | "RED", "start_lap": 34, "end_lap": 37} ],
  "model": {
    // everything the simulator needs; fitted by f1sim. Exact fields defined by M0 and documented here.
    "fuel_effect_s_per_lap": 0.03,
    "compounds": { "SOFT": {"base_offset_s": 0.0, "deg_s_per_lap": 0.08, "deg_quad": 0.001, "cliff_lap": null}, "...": {} },
    "pit_loss_s": 21.5,
    "overtake": { "min_gap_s": 0.5, "pace_delta_needed_s": 0.8, "prob_model": "..." },
    "driver_pace_s": { "VER": -0.6, "...": 0.0 },
    "lap_noise_sd_s": 0.35,
    "sc": { "lap_time_factor": 1.4, "pit_loss_under_sc_s": 11.0, "random_sc_prob_per_lap": 0.01 }
  }
}
```

Ghost-car animation: the web app maps cumulative race time -> lap fraction for each car, then lap fraction -> position
along `track.outline` (arc-length parametrised). Real car uses actual lap times; ghost uses a simulated lap-time trace.
