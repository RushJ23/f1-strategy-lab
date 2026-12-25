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

## Web app
**Live: https://rushj23.github.io/f1-strategy-lab/**

`web/` is a static Vite + React + TypeScript app with no backend. Pick a race and a driver, change the strategy,
and the simulator re-runs the race in your browser:

- **Strategy editor**: compound and pit lap per stint, add/remove stops, validated (lap ranges, two dry compounds).
  "Start what-if from lap N" keeps the real race up to lap N (default: the lap before the first changed stop, as
  `f1sim calls` does) and simulates the rest. Safety cars: the real ones, randomised, or none.
- **Monte Carlo**: 1000 runs by default in a Web Worker. Shows the driver's finishing-position distribution for the
  real strategy and the what-if side by side, P(gain places), the expected race-time change and how the what-if
  compares with the real finish.
- **Ghost car**: the median-outcome run of the what-if, drawn on the track and as an extra row in the timing
  tower with its live gap to the real car. Every other car replays the real race.
- **Share**: race, driver, strategy and options live in the URL hash, e.g.
  [`#r=2023-11-hungarian&d=NOR&s=M1.H20.M45&sc=actual&n=1000&seed=1`](https://rushj23.github.io/f1-strategy-lab/#r=2023-11-hungarian&d=NOR&s=M1.H20.M45&sc=actual&n=1000&seed=1)
  (`s` lists each stint as compound letter + first lap). The same link reproduces the same numbers.

![What-if: Norris pits on lap 19 in Hungary 2023](docs/img/m1b-what-if.png)

```bash
cd web
npm ci
npm run dev                       # http://localhost:5173
npm test                          # vitest: parity with the Python simulator, all-race smoke test, UI logic
npm run build && npx serve dist   # static build (relative base, works at / and under any subpath)
```

Controls: Space plays/pauses, Left/Right seek a minute (Shift: five), Up/Down change speed (1x to 60x).
Click a car or a timing row to pick the driver.

### How it works
`web/src/sim/` is a TypeScript port of the Python simulator (`f1sim/sim.py`, specified in
[`docs/SIM_SPEC.md`](docs/SIM_SPEC.md)); Python stays the source of truth. Each race file carries its fitted model,
so the browser needs nothing else. `uv run python -m f1sim fixtures` writes golden outputs to
`web/src/sim/__fixtures__/`, and vitest checks the port against them: noise-free runs lap by lap (within 1e-6 s,
identical order) for all 10 races, and 2000-run Monte Carlo summaries (mean finishing position within 0.15,
P(win) within 3 points). A pytest test fails if the fixtures are stale.

Both arms of a what-if (real strategy, edited strategy) use the same random numbers, so their difference is the
strategy and not the noise. 1000 runs of a 70-lap, 20-car race take about 0.2 s in Node and a full what-if (both
arms) about 0.5 s in Chrome.

**How much to trust it:** replaying the real strategies, the simulator's median finishing-position error is 1 place
and 78% of finishers land within one place of their real result
([validation report](docs/M0_REPORT.md)). Small predicted gains are inside that error.

### Race data
The race files are written by the simulator's exporter (`uv run python -m f1sim export <season> <round>`), which also
maintains `index.json`. The app loads them through `web/src/lib/data.ts` and ignores fields it does not know.
The exporter has no pit-lane geometry yet, so the map draws a stand-in pit lane beside the start/finish straight.

### Deploy
`.github/workflows/pages.yml` builds `web/` and deploys it to GitHub Pages on every push to `main`:
https://rushj23.github.io/f1-strategy-lab/. Assets, race data and the simulator worker are all resolved relative to
the page, so the build also works at the site root.

## Docs
- [docs/M0_REPORT.md](docs/M0_REPORT.md): validation results and the GO / PIVOT / KILL call
- [docs/SIM_SPEC.md](docs/SIM_SPEC.md): the per-lap algorithm (reference for the TypeScript port)
- [docs/INTERFACE.md](docs/INTERFACE.md): exported race JSON, including the model fields
- [docs/PLAN.md](docs/PLAN.md): milestones and decisions
