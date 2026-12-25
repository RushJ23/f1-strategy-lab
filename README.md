# f1-strategy-lab

What-if race re-simulator for real F1 races: change a driver's strategy, Monte Carlo re-sim, ghost-car track animation

## Status: M0 (feasibility) done, recommendation GO

`f1sim/` is a Python package that ingests a race (OpenF1 + Jolpica-F1), fits a per-race model (tyre degradation,
fuel, driver pace, pit loss, overtaking, dirty air, safety cars), and re-simulates it lap by lap with all cars
interacting. Replaying 10 dry 2023-2024 races with the real strategies and safety cars (500 runs each):

| | Median position error | Mean Spearman rho | Median gap-to-winner error (top 10) |
|---|---|---|---|
| Target | <= 1.5 | >= 0.80 | <= 10 s |
| Simulator, pace from the race's clean-air laps | 1.0 | 0.97 | 4.3 s |
| Simulator, pace from first-half laps only | 1.0 | 0.91 | 11.4 s |
| Simulator, whole model refitted on first-half laps | 1.0 | 0.91 | 10.2 s |
| Baseline: finish = grid | 2.0 | 0.79 | |
| Baseline: finish = order after lap 1 | 2.0 | 0.82 | |

78% of finishers are predicted within one place. Two famous strategy calls (Hungary 2023, Saudi Arabia 2023) move in
the expected direction, though by small margins. Full method, plots and caveats: [docs/M0_REPORT.md](docs/M0_REPORT.md).

## Quickstart
```bash
uv sync
uv run pytest                              # offline
uv run ruff check .
uv run python -m f1sim validate            # metrics table for the 10 M0 races (downloads + caches on first run)
uv run python -m f1sim validate --races 2023-11,2024-1
uv run python -m f1sim calls               # famous strategy calls
uv run python -m f1sim whatif 2023-2 --driver SAI --stints "MEDIUM:1-17,HARD:18-50" --sc random --runs 500
uv run python -m f1sim export 2023 11      # web/public/data/races/2023-11-hungarian.json
uv run python -m f1sim plots               # docs/img/*.png
```
The first run of a race fetches from api.openf1.org and api.jolpi.ca (rate-limited, a few minutes per race) and
caches under `.cache/`. No credentials are needed.

```python
from f1sim.ingest import load_race
from f1sim.fit import fit_model
from f1sim.validate import replay
from f1sim.calls import move_stop

race = load_race(2023, 11)
model = fit_model(race)
what_if = move_stop(race.strategies(), "NOR", 0, 19)       # Norris's first stop on lap 19
res = replay(race, model, n_sims=500, strategies=what_if, from_lap=16)
print(res.position_distribution()["NOR"])
```

## Docs
- [docs/M0_REPORT.md](docs/M0_REPORT.md): validation results and the GO / PIVOT / KILL call
- [docs/SIM_SPEC.md](docs/SIM_SPEC.md): the per-lap algorithm (reference for the TypeScript port)
- [docs/INTERFACE.md](docs/INTERFACE.md): exported race JSON, including the model fields
- [docs/PLAN.md](docs/PLAN.md): milestones and decisions
