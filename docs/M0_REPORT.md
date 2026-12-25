# M0 report: can a per-race fitted model reproduce real races?

**Recommendation: GO, with two caveats** (gap accuracy depends on in-race pace; close two-car battles are near
coin-flips). Details and evidence below. Everything here is reproduced by `uv run python -m f1sim validate`,
`uv run python -m f1sim calls` and `uv run python -m f1sim plots` (500 Monte Carlo runs, seed 0).

## Result against the criteria (docs/PLAN.md)

| Criterion | Threshold | Race-fitted pace | First-half pace (leakage guard) | First-half refit (stricter guard) |
|---|---|---|---|---|
| Median abs finishing-position error | <= 1.5 | **1.0** pass | **1.0** pass | **1.0** pass |
| Mean per-race Spearman rho | >= 0.80 | **0.97** pass | **0.91** pass | **0.91** pass |
| Median abs gap-to-winner error, top 10 | <= 10 s | **4.3 s** pass | **11.4 s** fail | **10.2 s** fail |
| Famous calls move in the expected direction | >= 2 | 2 of 2, small effects | | |

Seeds 1-3 give the same picture for race pace (1.0 / 0.96 / 3.9 s) and first-half pace (1.0 / 0.91 / 10.6-11.3 s).
The first-half refit sits on the 10 s line: 10.2 s on seed 0 and 9.5, 8.8 and 10.0 s on seeds 1-3, so its gap result
is a marginal fail, not a clear one in either direction.

## Method

**Data.** 10 dry races, 2023-2024: Bahrain, Saudi Arabia, Spain, Austria, Hungary, Abu Dhabi 2023; Bahrain, Spain,
Austria, Mexico City 2024. FastF1's timing archive now needs an F1 account, so ingest uses Jolpica-F1 (lap times,
positions, pit stops, grid, results, qualifying) and OpenF1 (stints and compounds, race control, car location for the
outline). `f1sim/ingest.py` caches raw responses under `.cache/`.

**Fit (`f1sim/fit.py`), per race, never looking at the finishing order.**
- One least-squares regression on clean-air green-flag laps (no in/out laps, no lap 1, no restart lap, more than
  1.5 s behind the car ahead at the start of the lap, one outlier-rejection pass):
  `lap = base + driver + compound offset + deg * tyre age - fuel * lap`. Fuel and tyre age are nearly collinear in a
  single race, so fuel has a prior (3.3 s over a race distance, sd 35%). A quadratic term or a cliff is added per
  compound only if it improves a BIC-style score; it was selected for 3 of 30 compound fits.
- Pit loss: in-lap and out-lap time minus the regression's expected lap, median over green-flag stops.
- Lap 1: time from pole plus a linear grid-slot term plus noise, fitted on the real first lap.
- Overtaking: every lap a car starts within 1 s of the car ahead is an attempt; logistic fit of "ahead one lap later"
  against the expected pace advantage, with weak priors (16-47 passes in 130-228 attempts per race).
- Dirty air: lap-time residual of laps started 0.4-1.5 s behind another car against clean-air laps (0.0-0.37 s).
- Neutralised laps: lap ranges from race control; for each lap the leader's slow-down factor and the catch-up pace
  of the field are read from the real laps, plus the race time the SC was called.

**Simulate (`f1sim/sim.py`, spec in `docs/SIM_SPEC.md`).** Lap by lap, all cars and all Monte Carlo runs together:
expected lap + noise, dirty air, pit losses, then a traffic pass that stops cars driving through each other and
draws overtakes, an SC queue on safety-car laps, retirements at the real lap.

**Validate (`f1sim/validate.py`).** Real grid, real strategies, real SC/VSC laps, real retirement laps. The point
prediction is the ranking by mean finishing position over the runs and the median gap to the winner. Scored on
drivers who completed at least 95% of the distance (188 driver-races).

## Leakage guard: what is fitted from what

Finishing positions and final gaps are never fitted. The risk is subtler: driver pace fitted on a race's own laps
already contains most of the result, because the sum of a driver's lap times *is* his race time. So five
variants are reported:

| Variant | Driver pace comes from |
|---|---|
| race pace | clean-air laps of the whole race (the M0 criterion as written in PLAN.md) |
| 1st-half pace | clean-air laps of the first half only. Only driver pace is held out: base lap, fuel, tyres, noise, pit loss, overtaking and dirty air are still fitted on the whole race |
| 1st-half refit | the stricter guard: **every** fitted parameter comes from laps <= total_laps // 2 (no quadratic or cliff tyre terms, since half a race rarely supports them) |
| quali pace | qualifying gaps to pole (best of Q1-Q3), no race laps |
| no pace | all drivers equal: only grid, strategy, tyres, traffic and safety cars |

Every variant, including the first-half refit, replays the real pit laps, retirement laps and per-lap SC/VSC
slow-down, so gaps across neutralised laps are partly in sample for all of them. The first-half refit also takes the
median pit-lane duration from the whole race (it is exported but not used by the simulator).

and three baselines without the simulator: ranking the fitted race-pace offsets ("pace rank"), the grid, and the
order after lap 1.

## Metrics

Each cell: median abs position error / Spearman rho / median abs gap-to-winner error for the top 10.

Cells: median abs position error / Spearman rho (/ median abs gap-to-winner error, top 10).

| Race | n | sim (race pace) | sim (1st-half pace) | sim (1st-half refit) | sim (quali pace) | sim (no pace) | pace rank, no sim | grid | after lap 1 |
|---|---|---|---|---|---|---|---|---|---|
| 2023 Bahrain | 17 | 0.0 / 0.96 / 6.8 s | 1.0 / 0.95 / 29.9 s | 1.0 / 0.96 / 28.7 s | 1.0 / 0.85 / 12.6 s | 1.0 / 0.92 / 32.8 s | 2.0 / 0.80 | 2.0 / 0.71 | 2.0 / 0.80 |
| 2023 Saudi Arabian | 18 | 0.0 / 0.98 / 2.1 s | 1.0 / 0.93 / 6.1 s | 1.0 / 0.88 / 6.3 s | 1.0 / 0.93 / 8.1 s | 1.5 / 0.86 / 17.5 s | 1.0 / 0.93 | 2.0 / 0.68 | 2.0 / 0.82 |
| 2023 Spanish | 20 | 1.0 / 0.94 / 2.1 s | 2.0 / 0.82 / 8.7 s | 2.0 / 0.84 / 9.5 s | 2.5 / 0.72 / 16.0 s | 3.0 / 0.84 / 43.6 s | 2.0 / 0.86 | 2.5 / 0.60 | 3.0 / 0.77 |
| 2023 Austrian | 19 | 1.0 / 0.97 / 5.8 s | 1.0 / 0.95 / 12.3 s | 1.0 / 0.95 / 12.8 s | 2.0 / 0.89 / 15.4 s | 2.0 / 0.68 / 19.8 s | 1.0 / 0.97 | 3.0 / 0.78 | 1.0 / 0.75 |
| 2023 Hungarian | 18 | 1.0 / 0.94 / 2.0 s | 1.0 / 0.91 / 8.9 s | 1.0 / 0.94 / 6.2 s | 2.0 / 0.73 / 24.0 s | 2.0 / 0.72 / 24.9 s | 1.5 / 0.90 | 2.0 / 0.65 | 2.0 / 0.78 |
| 2023 Abu Dhabi | 20 | 0.0 / 0.99 / 2.2 s | 1.0 / 0.96 / 4.0 s | 1.0 / 0.95 / 3.7 s | 2.0 / 0.85 / 8.2 s | 2.0 / 0.80 / 11.3 s | 1.0 / 0.92 | 2.0 / 0.88 | 2.0 / 0.88 |
| 2024 Bahrain | 20 | 0.5 / 0.96 / 5.4 s | 1.0 / 0.95 / 16.9 s | 1.0 / 0.97 / 9.4 s | 2.0 / 0.92 / 13.9 s | 2.0 / 0.93 / 17.2 s | 1.0 / 0.93 | 2.0 / 0.89 | 2.0 / 0.86 |
| 2024 Spanish | 20 | 0.0 / 0.98 / 16.0 s | 1.0 / 0.95 / 5.3 s | 1.0 / 0.95 / 6.1 s | 1.0 / 0.97 / 12.1 s | 2.0 / 0.78 / 8.5 s | 1.0 / 0.97 | 2.0 / 0.95 | 1.0 / 0.93 |
| 2024 Austrian | 19 | 0.0 / 0.97 / 10.8 s | 1.0 / 0.95 / 19.7 s | 1.0 / 0.96 / 18.6 s | 1.0 / 0.95 / 8.5 s | 1.0 / 0.84 / 22.4 s | 1.0 / 0.92 | 2.0 / 0.89 | 1.0 / 0.86 |
| 2024 Mexico City | 17 | 1.0 / 0.97 / 2.1 s | 3.0 / 0.73 / 14.5 s | 3.0 / 0.69 / 12.2 s | 2.0 / 0.87 / 12.1 s | 1.0 / 0.80 / 30.0 s | 1.0 / 0.94 | 1.0 / 0.85 | 1.0 / 0.79 |
| **Pooled** | | **1.0 / 0.97 / 4.3 s** | **1.0 / 0.91 / 11.4 s** | **1.0 / 0.91 / 10.2 s** | **2.0 / 0.87 / 12.2 s** | **2.0 / 0.82 / 19.4 s** | **1.0 / 0.91** | **2.0 / 0.79** | **2.0 / 0.82** |

    | Pooled | mean abs pos err | within 1 place | mean lap-by-lap pos err |
    |---|---|---|---|
    | race | 0.91 | 78% | 1.18 |
    | half | 1.56 | 64% |  |
    | half_all | 1.60 | 60% |  |
    | quali | 2.03 | 49% |  |
    | none | 2.32 | 46% |  |
    | pace_rank | 1.55 | 57% |  |
    | grid | 2.48 | 39% |  |
    | lap1 | 2.32 | 46% |  |

![Predicted vs actual finishing position](img/pred_vs_actual.png)

![2023 Hungarian GP position chart, real vs simulated](img/position_chart.png)

What the numbers say:
- **The simulator adds information beyond pace.** Sorting drivers by fitted pace alone gets mean error 1.55 and 57%
  within one place; running the race with strategies, traffic and safety cars gets 0.91 and 78%.
- **Out of sample for pace it still orders the field well** (first-half pace: rho 0.91, 64% within one place, against
  0.82 and 46% for "order after lap 1"), but gaps degrade to 11.4 s, just outside the 10 s line.
- **Holding out the whole model changes little.** Refitting every parameter on first-half laps gives 1.0 / 0.91 /
  10.2 s (mean error 1.60, 60% within one place), about the same as holding out pace alone. So the in-sample
  advantage of the headline figure comes from driver pace, not from the tyre, fuel or overtaking parameters.
- **Without race pace it is not good enough.** Qualifying pace gives median error 2.0 (1.5 on some seeds) and no
  better gaps; with no pace at all the simulator is no better than the after-lap-1 baseline.
- Lap-by-lap, the median simulated position is on average 1.18 places from the real one.

## Races added in M2

Four more dry races were exported for the famous what-ifs gallery and validated the same way
(`uv run python -m f1sim validate --races 2023-15,2024-6,2024-13,2024-16`). They are not part of the 10-race
headline figures above. Cells as in the metrics table.

| Race | n | sim (race pace) | sim (1st-half pace) | sim (1st-half refit) | sim (quali pace) | sim (no pace) | pace rank, no sim | grid | after lap 1 |
|---|---|---|---|---|---|---|---|---|---|
| 2023 Singapore | 16 | 1.0 / 0.69 / 5.4 s | 1.5 / 0.44 / 14.1 s | 2.0 / 0.35 / 13.2 s | 3.0 / 0.34 / 19.1 s | 1.0 / 0.62 / 14.0 s | 2.5 / 0.61 | 4.0 / 0.34 | 3.5 / 0.43 |
| 2024 Miami | 19 | 2.0 / 0.95 / 4.1 s | 1.0 / 0.94 / 5.0 s | 1.0 / 0.94 / 6.6 s | 1.0 / 0.95 / 5.3 s | 2.0 / 0.86 / 10.1 s | 3.0 / 0.74 | 2.0 / 0.81 | 3.0 / 0.78 |
| 2024 Hungarian | 19 | 1.0 / 0.98 / 5.6 s | 0.0 / 0.91 / 8.6 s | 1.0 / 0.92 / 4.9 s | 2.0 / 0.79 / 17.0 s | 1.0 / 0.94 / 13.8 s | 1.0 / 0.95 | 2.0 / 0.79 | 2.0 / 0.75 |
| 2024 Italian | 19 | 1.0 / 0.95 / 3.6 s | 1.0 / 0.93 / 4.7 s | 2.0 / 0.92 / 8.9 s | 1.0 / 0.92 / 7.8 s | 3.0 / 0.65 / 13.3 s | 2.0 / 0.91 | 1.0 / 0.88 | 1.0 / 0.95 |
| **Pooled (these 4)** | | **1.0 / 0.89 / 4.3 s** | **1.0 / 0.80 / 6.9 s** | **1.0 / 0.78 / 7.6 s** | **1.0 / 0.75 / 10.3 s** | **2.0 / 0.77 / 11.7 s** | **2.0 / 0.80** | **2.0 / 0.71** | **2.0 / 0.73** |

With race pace: mean error 1.45 places, 67% within one place. Singapore is the weak one (rho 0.69, 16 scored cars). Miami is weaker for the winner specifically: Norris led after stopping under the safety car, and the
model puts his real strategy at P3.2 on average, so read that gallery card as a comparison of the two strategies,
not as a prediction of the win.

## Famous calls

`f1sim/calls.py` starts each run from the real race state just before the decision (real lap times up to that lap),
changes one stop, and compares against the same seeds with the real strategy.

| Call | Counterfactual | P(ahead of rival) after stops: actual -> what-if | Gap to rival (s, + = ahead) | P(ahead) at flag | Mean finish | Race time gained | Direction as expected | Real outcome reproduced |
|---|---|---|---|---|---|---|---|---|
| Hungary 2023: Norris undercuts Piastri at the first stops | NOR stops lap 19 instead of 17 | 46% -> 33% (vs PIA, lap 21) | -0.4 -> -0.9 | 60% -> 53% | 2.6 -> 2.8 | -1.1 s | yes | NO (really ahead) |
| Saudi Arabia 2023: Sainz stops three laps before the safety car | SAI stops lap 18 instead of 15 | 83% -> 99% (vs HAM, lap 22) | +1.2 -> +1.8 | 86% -> 99% | 5.3 -> 5.0 | +2.2 s | yes | NO (really behind) |

- **Hungary 2023.** Norris stopped a lap before Piastri and came out ahead. Stopping two laps later instead lowers
  P(Norris ahead after the stops) from 46% to 33% and costs him about 1 s of race time: the expected direction.
- **Saudi Arabia 2023.** Sainz stopped under green on lap 15; the safety car on lap 18 gave Hamilton a cheap stop and
  the place. Holding Sainz out until the safety car raises P(Sainz ahead) from 83% to 99% and gains 2.2 s: the
  expected direction.

Both move the right way, so the criterion as written is met. Two things should temper that:
1. **The effects are small and the baselines are wrong about what actually happened.** With the real strategies the
   simulator has Norris ahead only 46% of the time (he was ahead) and Sainz ahead 83% of the time (he was behind).
   These fights were decided by 1-2 s, which is inside the model's error.
2. **Saudi initially went the wrong way.** The first version had no notion of *when* during a lap the safety car was
   called, so cars that had already stopped lost nothing. Adding the deployment time from race control (a general
   mechanism, applied to every race, which also slightly improved the pooled metrics) fixed the direction. That is
   one iteration on a call I was checking, so treat Saudi as weaker evidence than Hungary.

## Failure analysis

Largest misses (race-pace variant, places off):

| Race | Driver | Actual | Sim | Likely cause |
|---|---|---|---|---|
| 2024 Bahrain | HUL | 16 | 11 | Lap-1 contact and an extra stop for a front wing: time lost outside the model |
| 2023 Spain | LEC | 11 | 6 | Pit-lane start, stuck in traffic all race; too few clean laps, sim passes too easily |
| 2023 Spain | ALO | 7 | 12 | Pace estimated from few clean laps |
| 2024 Austria | VER | 5 | 1 | Collision with Norris, puncture and penalty |
| 2023 Spain | TSU | 12 | 8 | Time penalty applied after the flag |
| 2024 Mexico | VER | 6 | 3 | Two 10 s penalties served at his stop |

The causes are my reading of the races, not something derived from the data; only the extra stops and the lack of
clean laps are visible in the timing.

Patterns:
- **Incidents and penalties** (collisions, punctures, time penalties, slow stops) are not inputs. They are the
  biggest single source of large errors and are fine to leave out of a strategy what-if tool.
- **Cars that spend the race in traffic** have few clean laps, so their pace is poorly estimated and the gap to the
  car that held them up is wrong. Spain 2023 is the weakest race for this reason.
- **Gap errors grow with anything out of sample**: 4 s with full-race pace, 10-11 s with first-half pace or a
  first-half refit. Pace evolves
  through a race (track evolution, engine modes, lift-and-coast, cars managed to the flag once positions are set), and
  one constant offset per driver cannot follow that.
- **Lap 1** is a noise term with a grid trend; real first laps have position changes the model can only reproduce on
  average.
- **Overtaking is fitted on 16-47 passes per race**, so the per-track parameters are noisy.
- The actual safety-car laps use the real per-lap slow-down; generated safety cars (what-if mode, below) use generic
  factors, and the SC/VSC rates are placeholders (0.01 per lap each, the same for every track). Not validated here.
- `sc.pit_loss_under_sc_s` in the export is informational: the simulator derives the cost of a stop under SC from
  the pit loss and the lap's slow-down factor, so editing that field changes nothing.

## What-if mode

`uv run python -m f1sim whatif <season-round> --driver X --stints "MEDIUM:1-17,HARD:18-50" --sc actual|none|random
--runs N` replaces one driver's strategy and compares it with the real one over paired runs (same seeds, same
schedules). `--sc none` runs with no neutralisation. `--sc random` draws up to 50 schedules from the model's SC/VSC
rates and splits the runs between them, because `simulate` shares one schedule across its runs. Real retirements are
kept in all three modes.

Example, 2023 Saudi Arabia, Sainz stopping on lap 17 instead of 15 (500 runs, seed 0):

| SC mode | Mean finish, real strategy | Mean finish, what-if | What-if ahead / behind in paired runs |
|---|---|---|---|
| actual (SC called on lap 18) | 5.66 | 5.17 | 49% / 11% |
| none | 5.13 | 5.20 | 19% / 23% |
| random (50 draws, 37 with an SC or VSC) | 5.02 | 5.21 | 20% / 27% |

This shows the mode runs and that the three options differ; it is not a validation. The random rates are
placeholders, so the share of runs with a safety car (37 of 50 draws here) is not calibrated to any track.

Before this section was added, `replay(..., schedule=[])` fell back to the real neutralisations because an empty list
is falsy. Nothing in the validation, calls or exports passed an empty schedule, and all their numbers are unchanged.

## Recommendation: GO

The question was whether a per-race fitted model, fed the real strategies, reproduces real results. On the criteria
as written it does, with margin (1.0 / 0.97 / 4.3 s against 1.5 / 0.80 / 10 s), and the simulator beats every
baseline including a ranking by the same fitted pace.

The caveats that should shape M1:
1. **Use full-race pace in the product**, which is legitimate for a re-simulator of a finished race, and present
   outcomes as distributions. With pace held out of sample the gap criterion fails (11.4 s; 10.2 s when the whole model is refitted on
   first-half laps), so the 4.3 s figure
   partly reflects pace being fitted on the laps being replayed.
2. **Do not sell single-position precision in close fights.** In both famous calls the effect has the right sign
   but the baseline probability disagrees with what happened. Counterfactuals worth about 1-2 s read as "55/45", and
   the UI should say so. Calls worth 5 s or more (a safety-car stop, a badly timed stop into traffic) are where the
   tool is informative.
3. Had the position criterion failed under the leakage guard as well, this would be a PIVOT. It did not: ordering is
   robust (rho 0.91, median error 1.0) with pace taken only from the first half.

Suggested follow-ups: simulate from the real state at the decision lap by default (already supported through
`history`, and it removes lap-1 and early-race error from every what-if); per-stint pace drift; penalties and slow
stops as optional inputs; fit SC/VSC rates per track from several seasons; validate generated safety cars; add wet
races only after an intermediate/wet crossover model exists.

## 2026 races

2026 changed the cars, the power units and the tyres, and the grid grew to 11 teams and 22 cars. Nothing in the
model, the fit or the simulator was changed or tuned for 2026: the four races below went through
`uv run python -m f1sim add` with the code as it was for 2023-2025. The pipeline needed no 2026-specific handling:
the driver and team lists come from the APIs, the compounds are still SOFT / MEDIUM / HARD / INTERMEDIATE / WET,
and no new field is required.

**Which races.** Abu Dhabi (round 23) is the most recent completed race. Australia (1) and Japan (3) were the first
dry non-sprint rounds; Austria (8) was added after those three, chosen from the condition survey (dry, no sprint,
no wet laps) before its fit numbers were known. No race was dropped because of its fit numbers.
Of the 14 rounds surveyed, three are `NOT READY`. For Monaco (6) and round 13, OpenF1 has no car positions for a
track outline. Hungary (11) was added at first (fit 1.0 / 0.97 / 7.1 s, "good") and then removed: OpenF1's car
positions for that race are frozen for seconds at a time (26 distinct points in a 315-sample lap), so the track map
came out as a coarse polygon and the pit lane cut across it. An independent browser test caught it; `add` now
rejects such a feed, and a traced pit lane that strays from the track is replaced by the generic one with a warning.

```
uv run python -m f1sim add 2026 1    # and 3, 8, 23
uv run python -m f1sim validate --races 2026-1,2026-3,2026-8,2026-23   # 500 runs per race and variant
```

Cells are median finishing-position error / Spearman rho / median top-10 gap error. Targets: <= 1.5, >= 0.80,
<= 10 s. **Bold** marks a missed target in a simulator column.

| Race | n | sim (race pace) | sim (1st-half pace) | sim (1st-half refit) | sim (quali pace) | sim (no pace) | pace rank, no sim | grid | after lap 1 |
|---|---|---|---|---|---|---|---|---|---|
| 2026 Australian | 15 | 0.0 / 0.98 / 4.1 s | 0.0 / 0.95 / **11.3 s** | 1.0 / 0.96 / 7.0 s | 1.0 / 0.89 / **11.5 s** | 1.0 / 0.88 / **11.7 s** | 1.0 / 0.96 | 1.0 / 0.78 | 2.0 / 0.75 |
| 2026 Japanese | 20 | 1.0 / 0.97 / 3.3 s | 1.0 / 0.95 / 9.7 s | 1.0 / 0.96 / 7.1 s | 1.0 / 0.93 / 2.6 s | 1.0 / 0.92 / 8.4 s | 2.0 / 0.95 | 1.5 / 0.92 | 1.0 / 0.88 |
| 2026 Austrian | 18 | 0.0 / 0.99 / 2.6 s | 0.0 / 1.00 / 6.1 s | 0.0 / 0.99 / 8.4 s | 1.0 / 0.95 / **16.4 s** | 1.5 / 0.82 / **12.7 s** | 1.0 / 0.98 | 1.0 / 0.92 | 1.0 / 0.91 |
| 2026 Abu Dhabi | 19 | 1.0 / 0.94 / 3.2 s | 1.0 / 0.96 / **16.3 s** | 1.0 / 0.86 / **12.3 s** | 1.0 / 0.91 / 9.0 s | **2.0** / 0.86 / **15.7 s** | 2.0 / 0.90 | 1.0 / 0.91 | 1.0 / 0.90 |
| **Pooled** | | 1.0 / 0.97 / 3.2 s | 0.5 / 0.96 / **10.1 s** | 1.0 / 0.94 / 8.1 s | 1.0 / 0.92 / 8.4 s | 1.0 / 0.87 / **11.2 s** | 1.0 / 0.95 | 1.0 / 0.88 | 1.5 / 0.86 |

The badge in the app is the "race pace" column (in sample: pace fitted on the same race).

| Race | Badge | Median position error | Rho | Top-10 gap error | Warnings |
|---|---|---|---|---|---|
| 2026 Australian | good | 0.0 | 0.98 | 4.1 s | heavy attrition (7 of 22 out), no pit-lane path |
| 2026 Japanese | good | 1.0 | 0.97 | 3.3 s | none |
| 2026 Austrian | good | 0.0 | 0.99 | 2.6 s | none |
| 2026 Abu Dhabi | good | 1.0 | 0.94 | 3.2 s | NOR and LAW 5 s post-race penalties |

How to read this honestly:
- **In sample, all four meet all three targets.** That is the weakest claim: the pace comes from the race itself.
- **Out of sample (first-half pace), positions and rho hold, gaps do not always.** Australia (11.3 s) and Abu Dhabi
  (16.3 s) miss the gap target, and pooled it is 10.1 s against a 10 s limit: a miss. Abu Dhabi also
  misses with the first-half refit (12.3 s). This is the same weakness as in 2023-2025: second-half pace changes
  that first-half laps do not show.
- **The baselines are strong in 2026.** Starting grid alone gives 1.0 / 0.88 pooled and pace rank without a
  simulator 1.0 / 0.95, against 1.0 / 0.97 for the simulator. These four races had little reordering, so they are
  an easy test for finishing order; the simulator's measurable advantage here is the gaps (the baselines have none).
- **Small samples.** Australia scores only 15 cars; a median over 15 is coarse.
- **Not checked:** the post-race penalties are inferred from the difference between the official gap and the summed
  lap times, not read from the stewards' documents. Whether 2026 tyre degradation or energy deployment differs in a
  way the per-stint model misses was not studied; the metrics above are the only evidence.
- **Not covered:** no wet, red-flagged or sprint-weekend 2026 race was added. Canada (7 intermediate laps, 8 cars
  out) and the Netherlands (rain on slicks) would be added with warnings; none of the surveyed rounds is refused.

## Unseen-race test (Dec 2026)

Three races that were not in the app and were never used while building or checking the model: 2024 Japan (round 4),
2024 Netherlands (round 15) and 2025 Hungary (round 14, picked as a dry 2025 race with a real one-stop against
two-stop split at the front). Nothing in the model, the fit or the simulator was changed for them.

```
uv run python -m f1sim validate --races 2024-4,2024-15,2025-14 --json val.json   # 500 runs per race and variant
```

Each cell is median finishing-position error / Spearman rho / median top-10 gap error. Targets: ≤ 1.5, ≥ 0.80,
≤ 10 s. **Bold** marks a missed target. "Race-fit pace" and "first-half pace" are the two modes of the main table
above; "first-half refit" is the stricter guard where the whole model is fitted on first-half laps.

| Race | Race-fit pace | First-half pace (out of sample) | First-half refit |
|---|---|---|---|
| 2024 Japan | 1.0 / 0.94 / 5.6 s | 1.0 / 0.93 / 7.3 s | 1.0 / 0.96 / 9.7 s |
| 2024 Netherlands | 1.0 / 0.98 / 4.1 s | 1.0 / 0.98 / **15.4 s** | 1.0 / 0.98 / **14.5 s** |
| 2025 Hungary | **2.0** / 0.89 / 4.5 s | **2.0** / 0.84 / 3.3 s | 1.0 / 0.82 / 3.0 s |
| Pooled (3 races) | 1.0 / 0.94 / 4.7 s | 1.0 / 0.92 / 7.7 s | 1.0 / 0.92 / 7.6 s |

Pooled, all three variants meet the criteria. Per race, two do not: Hungary 2025 misses the position target in both
required modes, and the Netherlands misses the gap target once pace is taken from the first half only.

What went wrong, without fixing it:
- **Hungary 2025, positions.** With race-fit pace the model puts Antonelli 3rd (really 10th), Leclerc 7th (really
  4th) and Verstappen 12th (really 9th). A likely cause, not checked further: Antonelli and Hamilton spent most of the race in traffic, so their few
  clean-air laps flatter them, and Leclerc lost pace in his last stint, which a single per-driver pace cannot
  represent. With first-half pace the errors move to other drivers (Antonelli 15th, Hadjar 17th, Hamilton 18th,
  Colapinto 11th instead of 18th). The top two are right in both modes. Rho stays above 0.80.
- **Netherlands, gaps.** The order is nearly exact (rho 0.98), but with first-half pace the top-10 gaps to the
  winner are off by 15 s. The likely cause is the same as in the M0 leakage guard: pace differences in the second half that first-half laps do not show.
- **Japan, red flag.** The race was red-flagged on lap 1 (Ricciardo/Albon) and restarted from the grid. The
  simulator does not model the stoppage: every car is in the pit lane for it, so no safety-car schedule is derived
  and a run from the grid treats laps 1-3 as ordinary green laps. The result still holds up because the 28-minute
  wait (lap 2 is 1,711 s) is the same for every car and the restart was a standing start in grid order, so nothing
  the model cares about was lost; a mid-race red flag with a tyre change would not be handled this way. No
  substitute race was used. The what-if below starts from the real race state after lap 3, so it is unaffected.
  Three cars do not finish (RIC, ALB, ZHO) and are excluded from the table as in the other races.

### Per-driver finishing positions (predicted = rank of mean simulated finish)

**2024 Japanese GP (Suzuka)**

| Driver | Real | Race-fit pace | First-half pace | First-half refit |
|---|---:|---:|---:|---:|
| VER | 1 | 1 | 1 | 1 |
| PER | 2 | 3 | 4 | 3 |
| SAI | 3 | 5 | 6 | 5 |
| LEC | 4 | 2 | 2 | 2 |
| NOR | 5 | 4 | 3 | 4 |
| ALO | 6 | 9 | 9 | 9 |
| RUS | 7 | 7 | 7 | 6 |
| PIA | 8 | 6 | 5 | 7 |
| HAM | 9 | 8 | 8 | 8 |
| TSU | 10 | 11 | 11 | 11 |
| HUL | 11 | 12 | 10 | 10 |
| STR | 12 | 14 | 13 | 12 |
| MAG | 13 | 13 | 14 | 14 |
| BOT | 14 | 10 | 12 | 13 |
| OCO | 15 | 16 | 16 | 16 |
| GAS | 16 | 17 | 17 | 17 |
| SAR | 17 | 15 | 15 | 15 |

**2024 Dutch GP (Zandvoort)**

| Driver | Real | Race-fit pace | First-half pace | First-half refit |
|---|---:|---:|---:|---:|
| NOR | 1 | 1 | 1 | 1 |
| VER | 2 | 2 | 2 | 3 |
| LEC | 3 | 4 | 5 | 5 |
| PIA | 4 | 3 | 3 | 2 |
| SAI | 5 | 6 | 6 | 6 |
| PER | 6 | 5 | 4 | 4 |
| RUS | 7 | 8 | 8 | 8 |
| HAM | 8 | 7 | 7 | 7 |
| GAS | 9 | 11 | 9 | 9 |
| ALO | 10 | 10 | 10 | 10 |
| HUL | 11 | 9 | 11 | 11 |
| RIC | 12 | 13 | 13 | 12 |
| STR | 13 | 12 | 12 | 13 |
| ALB | 14 | 15 | 15 | 14 |
| OCO | 15 | 14 | 16 | 16 |
| SAR | 16 | 16 | 14 | 15 |
| TSU | 17 | 18 | 18 | 18 |
| MAG | 18 | 17 | 17 | 17 |
| BOT | 19 | 19 | 19 | 19 |
| ZHO | 20 | 20 | 20 | 20 |

**2025 Hungarian GP (Hungaroring)**

| Driver | Real | Race-fit pace | First-half pace | First-half refit |
|---|---:|---:|---:|---:|
| NOR | 1 | 1 | 1 | 2 |
| PIA | 2 | 2 | 2 | 3 |
| RUS | 3 | 4 | 4 | 4 |
| LEC | 4 | 7 | 3 | 1 |
| ALO | 5 | 6 | 5 | 5 |
| BOR | 6 | 9 | 7 | 7 |
| STR | 7 | 5 | 6 | 6 |
| LAW | 8 | 10 | 9 | 8 |
| VER | 9 | 12 | 8 | 9 |
| ANT | 10 | 3 | 15 | 16 |
| HAD | 11 | 8 | 17 | 14 |
| HAM | 12 | 11 | 18 | 18 |
| HUL | 13 | 13 | 10 | 10 |
| SAI | 14 | 16 | 12 | 13 |
| ALB | 15 | 15 | 13 | 15 |
| OCO | 16 | 17 | 14 | 17 |
| TSU | 17 | 19 | 19 | 19 |
| COL | 18 | 14 | 11 | 11 |
| GAS | 19 | 18 | 16 | 12 |

### One real strategy call per race (1,000 paired runs, race-fit model, real safety cars)

Commands (the last column of the table repeats them with the first-half-refit model as a robustness check):

```
uv run python -m f1sim whatif 2024-4  --driver LEC --stints "MEDIUM:1-1,MEDIUM:2-15,MEDIUM:16-36,HARD:37-53" --runs 1000 --from-lap 3
uv run python -m f1sim whatif 2024-15 --driver PIA --stints "MEDIUM:1-25,HARD:26-72" --runs 1000 --from-lap 23
uv run python -m f1sim whatif 2025-14 --driver NOR --stints "MEDIUM:1-20,HARD:21-46,HARD:47-70" --runs 1000 --from-lap 17
```

| Call | What-if | Mean finish, real → what-if | Race time change (mean, SD, 5-95%) | What-if better / worse | First-half-refit model |
|---|---|---|---|---|---|
| Japan: Leclerc's one-stop (25 laps on the restart mediums, P8 to P4) | two stops, laps 15 and 36 | P2.88 → P4.17 | 3.2 s slower, SD 7.0 s, 15.4 s slower to 7.9 s faster | 9% / 70% | P3.12 → P3.30, 32% / 38% |
| Netherlands: McLaren left Piastri out to lap 33 and Leclerc undercut him | stop on lap 25, the lap after Leclerc | P3.69 → P3.50 | 0.8 s faster, SD 6.3 s, 9.9 s slower to 11.5 s faster | 34% / 22% | P2.96 → P3.02, 5% / 12% |
| Hungary 2025: Norris's one-stop (stop on lap 31) | two stops, laps 20 and 46, like the cars around him | P1.09 → P2.54 | 13.6 s slower, SD 11.6 s, 30.8 s slower to 5.7 s faster | 0% / 83% | P2.46 → P3.83, 1% / 79% |

Against what was said at the time:
- **Japan: agrees, with low confidence.** Ferrari and the press credited the one-stop for Leclerc's P8 to P4
  ([Ferrari race report](https://www.ferrari.com/en-EN/formula1/articles/japanese-grand-prix-2024-race-report),
  [RaceFans](https://www.racefans.net/2024/04/13/am-i-in-a-race-here-or-what-how-ferrari-aced-their-suzuka-strategies/),
  [Motorsport Week](https://www.motorsportweek.com/2024/04/07/leclerc-denies-suzuka-f1-grid-position-influenced-one-stop-race/)).
  The model also prefers the one-stop (ahead of Norris in 81% of runs against 42% with two stops). The time
  difference is only 3 s with a 7 s spread, and the first-half-refit model calls it even, so this is the right sign
  rather than a confident call. The model also flatters Leclerc (it expects P3, he finished P4).
- **Netherlands: right sign, too small to count as agreement.** Piastri and the F1 reports said staying out let
  Russell and Leclerc undercut him and that he then could not pass Leclerc in dirty air
  ([Formula1.com, Piastri](https://www.formula1.com/en/latest/article/piastri-admits-mclaren-need-to-review-key-area-after-dutch-gp-as-he-reflects.1sE5K5Wh0mD6PKWiLo2pzI),
  [Formula1.com, team quotes](https://www.formula1.com/en/latest/article/what-the-teams-said-race-day-at-the-2024-dutch-grand-prix-from-zandvoort-2024.r3lsMQExazpZeNk8w13y)).
  The model gives the earlier stop 0.2 places and moves "ahead of Leclerc" only from 45% to 48%; the first-half
  refit gives the opposite sign. The model's real-strategy baseline already has Piastri passing Leclerc on fresher
  tyres about half the time, which did not happen: the overtaking model is too easy for Zandvoort, so it
  undervalues track position there.
- **Hungary 2025: agrees.** The one-stop was seen as unlikely before the race and as the winning move afterwards
  ([Autosport](https://www.autosport.com/f1/news/how-norris-converted-his-nothing-to-lose-hungarian-gp-one-stop-into-victory-over-piastri/10748308/),
  [Formula1.com debrief](https://www.formula1.com/en/latest/article/monday-morning-debrief-how-norris-successfully-used-the-one-stop-to-triumph-in-hungary.1R6pngz1ry3VrPwNmGYAUR),
  [ESPN](https://www.espn.co.uk/racing/f1/story/_/id/45893386/how-norris-successfully-used-the-one-stop-to-upset-oscar-piastri-hungarian-grand-prix)).
  The model has Norris ahead of Piastri in 91% of runs on the one-stop and 15% on two stops. The size is probably
  overstated: Piastri's real two-stop finished 0.7 s behind.

### Web app

All three races were exported with pit lanes and loaded in the browser; the three what-ifs above were entered in the
strategy editor, run with 1,000 runs, replayed with the ghost car, and reopened from their share links with identical
results. No crashes or console errors. Real bugs found and fixed in this PR:
- The header's race list could not wrap, so the page was wider than the window below about 1,500 px (already true
  for 2023) and below about 1,650 px with nine races in 2024. The list now wraps.
- The export dropped a red flag that has no simulator schedule, so playback showed "Green" through Suzuka's
  stoppage. The period is now exported (laps 1-2, empty schedule), playback shows the red flag, and the editor says
  it is not simulated. Simulation results are unchanged.
- Two web tests assumed 14 races and that no real lap is longer than 400 s (Suzuka's red-flag lap is 1,711 s).

Noted, not changed: playback through Suzuka's red-flag lap takes 28 s even at 60x (use the scrubber or
"Watch from lap"); the Monte Carlo panel's "replaying the 10 real races" sentence still describes the original
M0 validation set.

### Assessment

On three unseen races the model orders the field about as well as on the races it was built with (pooled 1.0 /
0.94 / 4.7 s; rho ≥ 0.82 in every race and variant), and it did so on a 2025 race with no changes. It is not uniformly
inside the targets: Hungary 2025 misses the position target in both required modes, and Zandvoort misses the gap
target out of sample, the same weakness the M0 leakage guard showed. The what-ifs repeat caveat 2 above: a call
worth 10 s or more (Hungary) comes out clearly and correctly, calls worth a few seconds come out with the right
sign but inside the noise, and on a track where passing is hard the model undervalues track position.
