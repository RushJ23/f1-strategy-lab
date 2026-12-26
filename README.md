# F1 Strategy Lab

[![CI](https://github.com/RushJ23/f1-strategy-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/RushJ23/f1-strategy-lab/actions/workflows/ci.yml)

**What if they had pitted differently?** Pick a real F1 race, change one driver's strategy, re-simulate the race
1,000 times in your browser, and watch a ghost car run the alternative against the real one.

Runs entirely in the browser with no backend: `cd web && npm ci && npm run dev`, then open http://localhost:5173
(see [Run locally](#run-locally)). There is no public deploy while the repository is private.

![Pick a famous what-if, watch the ghost car diverge from the real one, read the Monte Carlo result](docs/media/hero.gif)

## What it does
- **Famous what-ifs**: seven documented strategy calls from 2023-2024 (Leclerc's one-stop at Monza, Norris and the
  Miami safety car, Mercedes' late stop in Singapore, ...), each one click away with the simulator's answer.
- **Strategy editor**: compound and pit lap per stint, add or remove stops, validated (lap ranges, two dry compounds).
  The real race is kept up to a lap you choose and simulated after it. Safety cars: the real ones, randomised, or none.
- **Monte Carlo**: 1,000 runs of the real strategy and 1,000 of yours, with the same random numbers. Shows both
  finishing-position distributions, P(gain places) and the race-time difference.
- **Ghost car**: the real car's lap times plus what the strategy change did, lap by lap, in the median run. It sits
  on the real car until the strategies diverge, and its final gap is the race-time difference in the results panel.
  It is ranked against the real cars in the timing tower.
- **Share links**: race, driver, strategy, options and seed live in the URL hash, so a link reproduces the numbers, e.g. Norris stops after Piastri, Hungary 2023:
  `http://localhost:5173/#r=2023-11-hungarian&d=NOR&s=M1.H20.M45&from=16&sc=actual&n=1000&seed=1`.

| Famous what-ifs | A what-if at the flag |
|---|---|
| ![Gallery of famous strategy calls](docs/media/gallery.png) | ![Norris pits on lap 19 in Hungary 2023](docs/media/what-if.png) |

## How it works
```
OpenF1 + Jolpica-F1 ──> f1sim ingest ──> f1sim fit ──> f1sim export ──> race JSON (laps + fitted model)
 laps, stints, pits,     one race         tyre deg, fuel, pace,                  │
 safety cars, positions                   pit loss, overtaking, SC               ▼
                                                                    browser: TypeScript simulator in a Web Worker
f1sim validate: replay real races, compare with real results          2 x 1,000 paired runs ──> distributions,
f1sim fixtures: golden outputs ──> vitest parity tests                P(gain), race-time delta, ghost car
```
1. **Ingest** (`f1sim/ingest.py`): lap times, positions, pit stops and results from Jolpica-F1; tyre stints, race
   control messages and car positions (track outline, pit lane) from OpenF1.
2. **Fit** (`f1sim/fit.py`): a model per race: tyre degradation per compound, fuel effect, driver pace, pit loss,
   overtaking difficulty, dirty air, safety-car behaviour.
3. **Simulate** (`f1sim/sim.py`, specified in [docs/SIM_SPEC.md](docs/SIM_SPEC.md)): all cars lap by lap, interacting
   through traffic, passes, pit stops and safety-car queues.
4. **Port** (`web/src/sim/`): the same algorithm in TypeScript with a seeded RNG. Python stays the source of truth:
   vitest checks the port against Python golden outputs for all 21 races (noise-free lap times within 1e-6 s and
   identical order; 2,000-run Monte Carlo means within 0.15 places).
5. **App** (`web/`): static Vite + React, no backend. Each race file carries its fitted model, so the browser needs
   nothing else. A what-if for a 70-lap, 20-car race (2 x 1,000 runs) takes about 0.45 s in Chrome, roughly 4,400
   simulated races per second.

## How accurate is it
Replaying 10 dry 2023-2024 races with the real strategies and safety cars (500 runs each) and comparing with the
real results:

| | Median position error | Mean Spearman rho | Median gap-to-winner error (top 10) |
|---|---|---|---|
| Target set before building | <= 1.5 | >= 0.80 | <= 10 s |
| **Simulator, pace from the race's clean-air laps** | **1.0** | **0.97** | **4.3 s** |
| Simulator, whole model fitted on first-half laps only | 1.0 | 0.91 | 10.2 s |
| Baseline: finish = grid | 2.0 | 0.79 | |
| Baseline: finish = order after lap 1 | 2.0 | 0.82 | |

78% of finishers land within one place of their real result. The four races added for the gallery score 1.0 / 0.89 /
4.3 s pooled. Method, per-race rows, plots and failure analysis: [docs/M0_REPORT.md](docs/M0_REPORT.md).

Limits: only one driver's strategy changes and rivals do not react; the model is fitted on the race it replays; wet
races are not covered. Small predicted gains are inside the model's error.

## Prior art, and how this differs
- **Team strategy software** runs this kind of Monte Carlo race simulation live, but it is proprietary.
- **Academic race simulators**, such as TUM's open-source [race-simulation](https://github.com/TUMFTM/race-simulation),
  are Python research tools without an interactive front end.
- **[FastF1](https://github.com/theOehrly/Fast-F1)** and **[OpenF1](https://openf1.org)** dashboards replay and plot
  what happened; they do not re-simulate a different strategy.

This project is the counterfactual, end to end and in the open: a model fitted per race, validated against real
results with the numbers published, running entirely in the browser, with a ghost car that isolates the strategy
effect from model error by pairing runs.

## Run locally
```bash
cd web
npm ci
npm run dev                       # http://localhost:5173
npm test                          # vitest: parity with Python, all-race smoke test, ghost, gallery numbers
npm run build && npx serve dist   # static build (relative base, works at / and under any subpath)
npm run gallery                   # recompute the gallery card numbers after changing cards, data or the simulator
```
Controls: Space plays/pauses, Left/Right seek a minute (Shift: five), Up/Down change speed (1x to 60x).
Click a car or a timing row to pick the driver.

### Python simulator
```bash
uv sync
uv run pytest                              # offline
uv run ruff check .
uv run python -m f1sim validate            # metrics table for the 10 validation races (downloads + caches on first run)
uv run python -m f1sim validate --races 2023-11,2024-1
uv run python -m f1sim calls               # famous strategy calls
uv run python -m f1sim whatif 2023-2 --driver SAI --stints "MEDIUM:1-17,HARD:18-50" --sc random --runs 500
uv run python -m f1sim add 2026 23         # add a race to the app in one step (see "Adding a race")
uv run python -m f1sim fixtures            # golden outputs for the TypeScript parity tests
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

## Adding a race
Any race from 2023 on (OpenF1 has no earlier data) can be added in one step. Three ways:

1. **By season and round** (or by name):
   ```bash
   uv run python -m f1sim add 2026 23
   uv run python -m f1sim add --race "abu dhabi 2026"
   ```
2. **The race that just happened:**
   ```bash
   uv run python -m f1sim add --latest
   ```
3. **Without a terminal:** on GitHub, Actions -> "Add race" -> Run workflow. Leave both inputs empty for the latest
   race, or give a season and a round. The workflow runs `f1sim add`, runs all the tests and opens a pull request
   with the race and its fit badge in the description; merging the PR adds the race. It also runs every Monday and
   adds the latest race if the app does not have it yet. **One-time setup (repository owner):** Settings -> Actions -> General -> Workflow
   permissions -> tick "Allow GitHub Actions to create and approve pull requests". Without it the workflow
   fetches and tests the race but fails at the "open pull request" step.

`add` fetches the race (OpenF1 + Jolpica, cached under `.cache/`), checks the race conditions below, fits the model,
replays the real race to score the fit, traces the pit lane, and then writes `web/public/data/races/<id>.json`,
`index.json` (sorted, one row per race) and the TypeScript parity fixtures. Nothing is written until every step has
succeeded, so a failed run leaves no partial files. Running it again for the same race replaces the race and
produces the same bytes. It ends in one of four ways:

| Output | Meaning |
|---|---|
| `Added ...` / `Replaced ...` | Done; the summary shows the fit badge and any warnings |
| `NOT READY: ...` | The race has not been run, or an API has not published all of it yet (results, lap times, tyre stints, car positions). Try again later |
| `REFUSED: ...` | The race is published but the model cannot represent it honestly (see the policy) |
| `FAILED: ...` | Bad arguments, or the export did not pass the schema check |

The first fetch of a race takes a few minutes (the APIs are rate-limited). OpenF1 usually has the full race within
a day; if the Monday run is too early it reports `NOT READY` and the next run picks the race up.

### Model fit badge
`add` replays the real race 500 times with the real strategies, safety cars and retirements and compares the
average result with the real one. The three numbers are stored in the race file (`fit`) and shown in the race picker.

| Badge | Median position error | Spearman rho | Median top-10 gap error |
|---|---|---|---|
| good | <= 1.5 | >= 0.80 | <= 10 s |
| fair | <= 2.0 | >= 0.70 | <= 20 s |
| poor | anything else | | |

A badge needs all three limits of its row. "Good" is exactly the M0 target set. The replay uses pace fitted on the
same race, so the badge says how well the model describes that race, not how well it would have predicted it; the
out-of-sample numbers are in [docs/M0_REPORT.md](docs/M0_REPORT.md).

### Race conditions
What `add` detects in a race and what it does about it. A warning is stored in the race file and `index.json` and
is shown in the app under the race title and in the race picker.

| Condition | Detected from | Decision |
|---|---|---|
| Safety car, VSC | race control messages | **Support**: replayed lap by lap from the real lap times; what-ifs can keep, remove or randomise them |
| Sprint weekend | Jolpica schedule | **Support**: only the Grand Prix is used; noted in the summary |
| Retirements | results | **Support**: replayed on the lap they happened |
| Heavy attrition (25% or more of the starters did not take the flag) | results | **Warn** |
| Fewer than 10 cars took the flag | results | **Refuse** |
| A few laps on intermediates or wets (under 10% of all laps) | tyre stints | **Warn**: those laps are simulated at dry pace |
| Wet or mixed race (10% or more of all laps on intermediates or wets) | tyre stints | **Refuse** |
| Rain during 10% or more of the race, all on slicks | OpenF1 weather | **Warn** |
| Red flag on lap 1 or 2 | race control messages | **Warn**: stoppage and standing restart are not simulated |
| One mid-race red flag | race control messages | **Warn** with the lap: stoppage, free tyre change and standing restart are not simulated |
| Two or more mid-race red flags | race control messages | **Refuse** |
| Fewer than half the laps under green | race control messages | **Refuse** |
| Post-race time penalty (official gap more than 1 s larger than the driver's lap times add up to) | results + lap times | **Warn** per driver, with seconds and places lost |
| Disqualification | results | **Warn** |
| No pit-lane path in the car positions | OpenF1 car positions | **Warn**: a generic pit lane is drawn |
| More than 5% of laps without a known compound, no track outline or frozen car positions (the circuit would be drawn as a coarse polygon), missing laps | all | **Not ready** (nothing written) |

Not detected: penalties served during a pit stop or as a drive-through (they are inside the real lap times, so the
replay has them, but a what-if cannot remove them), and damage or car problems that did not end a race.

### Race data and deploy
The race files in `web/public/data/races/` are written by `f1sim add` (schema: [docs/INTERFACE.md](docs/INTERFACE.md)).
21 dry races from 2023-2026 are included. `f1sim export` and `f1sim pitlane` are the older separate steps; they
still work but write no fit badge and run no condition checks.
GitHub Pages is switched off while the repository is private; `.github/workflows/pages.yml` is unchanged and unused.
Assets, race data and the simulator worker are resolved relative to the page, so a build works at a site root and
under a subpath.

## Docs
- [docs/M0_REPORT.md](docs/M0_REPORT.md): validation results and the GO / PIVOT / KILL call
- [docs/SIM_SPEC.md](docs/SIM_SPEC.md): the per-lap algorithm (reference for the TypeScript port)
- [docs/INTERFACE.md](docs/INTERFACE.md): exported race JSON, including the model fields
- [docs/PLAN.md](docs/PLAN.md): milestones and decisions
- [docs/RESUME.md](docs/RESUME.md): resume bullets
- [docs/DEMO_STORYBOARD.md](docs/DEMO_STORYBOARD.md): 20-second demo clip shot list ([rough cut](docs/media/demo.mp4))

## Credits
Data from [OpenF1](https://openf1.org) and [Jolpica-F1](https://github.com/jolpica/jolpica-f1) (the Ergast
successor). Both are free community APIs; thank you. This project is unofficial and is not associated with
Formula 1, the FIA or any team.
