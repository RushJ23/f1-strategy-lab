# f1-strategy-lab: Plan

## Goal
A "what if" race re-simulator for real F1 races. Pick a past race (FastF1/OpenF1 public data), change a driver's
strategy (pit laps, compounds, number of stops), re-simulate with Monte Carlo, and watch a ghost car run the
alternative strategy beside the real car on an animated track map. No paid AI APIs.

**Differentiator vs prior art** (f1-dash, F1ReplayTiming, F1 Race Replay = replays; BoxBox / Chaos Engine = toys;
coderask/f1racesim = ignores other cars): a sim that is **validated** (reproduces real results when fed the real
strategies) and models the field (traffic, overtaking difficulty, SC), plus great visuals.

## Architecture (initial; may be revised by M0/M1 findings)
- `f1sim/` Python package = source of truth: data ingest (FastF1, cached), per-race model fitting, simulator, validation.
- Export step writes per-race static JSON (see `docs/INTERFACE.md`) consumed by the web app.
- `web/`: static frontend (Vite + TypeScript). Monte Carlo runs in the browser (Web Worker) using a TS port of the
  simulator, parity-tested against the Python sim. Deployed free (GitHub Pages / Vercel / Cloudflare Pages).

## Milestones
| # | Milestone | Status | Devin session | PR |
|---|-----------|--------|---------------|----|
| M0 | Feasibility spike: ingest + fit + sim + validation harness (go/kill) | done (GO) | 72443327 | #2 |
| M1a | Web shell: race picker, track map + real/ghost car animation from mock/real export JSON | done, live | 544f083e | #1 |
| M1b | TS sim port (Web Worker), strategy editor, MC results panel, deploy | done | 648e7a3c | #3 |
| M2 | Honest ghost, famous what-ifs gallery, README GIF, LinkedIn storyboard | done, live | 648e7a3c | #4 |

## M0 go/kill criteria (finalised)
Evaluate on >= 8 dry races from 2023-2024 (e.g. Bahrain 23, Saudi 23, Spain 23, Austria 23, Hungary 23, Abu Dhabi 23,
Bahrain 24, Spain 24, Austria 24, Mexico 24). Replay each race with the *actual* strategies (actual pit laps, compounds)
and the *actual* SC/VSC laps injected, model fitted only from that race's data (+ qualifying pace if needed).
Classified finishers only (exclude DNFs from scoring; DNFs are kept in the sim as retirements at their real lap).

- **GO** if, pooled over races, deterministic (median-of-MC) replay gives:
  - median absolute finishing-position error <= 1.5, and
  - mean per-race Spearman rho >= 0.80, and
  - median absolute error in gap-to-winner at the flag <= 10 s for top-10 finishers.
- Plus a sanity check on >= 2 famous strategy calls (e.g. Hungary 2023 / Abu Dhabi 2021-style undercut, or any well
  documented undercut/overcut in the chosen set): the counterfactual must move in the direction the paddock consensus says.
- **Leakage guard:** report metrics also for a "no driver-specific pace offsets fitted from the race result" variant, or
  explain clearly what is fitted from what, so we are not just memorising finishing order. Driver pace from clean-air
  stint laps is fine; fitting to final positions is not.
- **PIVOT** if position error is fine but gaps are poor -> ship with position-distribution focus. If both fail ->
  pivot to single-driver vs-field delta model / undercut calculator scope.

## Decisions log
- 2026-12-25: Python sim is source of truth; web uses static JSON + TS port (no backend, free hosting). Revisit if parity is painful.
- 2026-12-25 (M0): ingest uses OpenF1 + Jolpica-F1 instead of FastF1. FastF1's live-timing archive needs an F1 account
  (401 without credentials). Jolpica gives lap times, positions, pit stops, grid, results, qualifying; OpenF1 gives
  stints/compounds, race control (SC/VSC/red), team colours and car location for the outline. Responses are cached under
  `.cache/` (gitignored); tests run offline on a fixture.
- 2026-12-25 (M0): validation scores drivers who completed >= 95% of the distance; cars that retired but are officially
  classified are simulated as retirements, not scored.
- 2026-12-25 (M0): result is GO on the in-race pace model, with gap accuracy failing under the first-half-pace
  leakage guard. See `docs/M0_REPORT.md`.
- 2026-12-25: Data source is OpenF1 + Jolpica, not FastF1 (FastF1 archive now needs an F1 login).
- 2026-12-25: **M0 verdict: GO (with caveats).** 10 races, pace fitted from the race's clean-air laps: median position error 1.0,
  Spearman 0.97, top-10 gap error 4.3 s (baselines: grid 2.0 / 0.79). Out-of-sample (whole model refit on first-half laps):
  1.0 / 0.91 / 10.2 s, so positions hold and gaps narrowly miss. In-race pace is legitimate for what-ifs (the counterfactual
  changes strategy, not car speed). Famous calls move the expected way but sit within model error, so M1 shows
  **distributions**, and what-ifs start from the decision lap. Independent review (Devin 9324b406): metrics reproduce exactly,
  no leakage found; one blocking bug (an empty SC schedule replays the real SCs) sent back for a fix.
- 2026-12-25: GitHub Pages enabled (workflow build). Live: https://rushj23.github.io/f1-strategy-lab/ (site is public; repo stays private).
- 2026-12-25: v1 live. 14 races, 7 gallery what-ifs. Known gaps: rivals don't react, no browser e2e in CI, demo.mp4 is a choppy rough cut.
- 2026-12-26 (QA): GitHub Pages is off (repo private); README/RESUME no longer link to the dead live URL. Counts refreshed
  from a clean clone: 21 races, 302 vitest + 55 pytest, build green. `web/index.html` canonical/og URLs still name the
  old Pages site; harmless while undeployed, update them if a deploy target is chosen.
