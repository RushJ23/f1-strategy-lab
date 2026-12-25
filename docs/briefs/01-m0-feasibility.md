# Brief: M0 feasibility spike: validated race re-simulator (go/kill)

**Repo:** RushJ23/f1-strategy-lab   **Base branch:** main   **Branch to create:** devin/m0-feasibility
**Project kind:** resume   **ACU cap:** 50

## Context
f1-strategy-lab is a "what if" re-simulator for real F1 races: user changes a driver's strategy, the race is
re-simulated with Monte Carlo, a ghost car shows the alternative. Read `docs/PLAN.md` (esp. "M0 go/kill criteria")
and `docs/INTERFACE.md` first. The repo is an empty Python/uv scaffold with CI (ruff + pytest).
The whole project lives or dies on one question: **can a per-race fitted model reproduce real results when fed the
real strategies?** This milestone answers it honestly. A clear negative result is a valid, useful outcome.

## Task
Build the Python package `f1sim/` and a validation harness:
1. **Ingest** (FastF1, with on-disk cache dir gitignored; OpenF1 if useful): lap times, positions, pit in/out, compounds,
   tyre life, track status (SC/VSC/red flag laps), results/status, grid, car position telemetry for the track outline.
2. **Fit per race**: fuel-corrected tyre degradation per compound (linear or quadratic in tyre age; cliffs if evident),
   fuel effect, driver/car pace offsets from clean-air laps, pit-lane time loss (green and under SC/VSC), lap noise,
   lap-1 / start effects as you see fit, overtaking difficulty (e.g. probability of passing as a function of pace
   delta and gap, fitted or calibrated per track), dirty-air penalty when following within ~1 s.
3. **Simulate** lap-by-lap with all cars interacting (gaps, traffic, overtakes, pit stops, SC bunching / VSC slow
   laps, retirements at real lap). Inputs: race model + strategy per driver + neutralisation schedule (actual, or
   randomly generated for what-if mode) + RNG seed. Outputs: per-lap positions, cumulative times, per-lap times
   (needed later for ghost car), final classification. Monte Carlo wrapper -> finishing-position distribution.
4. **Validate** on >= 8 dry 2023-2024 races (suggested list in PLAN.md) using actual strategies and actual SC laps.
   Report the metrics in PLAN.md's go/kill section: median abs position error, mean Spearman rho, median abs gap-to-
   winner error (top 10), per race and pooled. Include the leakage-guard variant described in PLAN.md.
   Include a baseline for context (e.g. "predict finish = grid" and "predict finish = position after lap 1").
5. **Famous calls check**: >= 2 well-documented strategy decisions in the chosen races; run the counterfactual
   (e.g. driver X pits N laps later / no undercut) and show the sim moves in the expected direction.
6. **Export**: CLI `uv run python -m f1sim export <season> <round>` writing the JSON in `docs/INTERFACE.md` to
   `web/public/data/races/`, and update `docs/INTERFACE.md` with the exact `model` fields you chose. Commit exports
   for the validated races (keep each file reasonably small; downsample outline; no raw telemetry dumps).
7. Write `docs/M0_REPORT.md`: method, metrics tables, plots (PNG in docs/img/: predicted vs actual position scatter,
   one race's position-chart real vs sim), famous-calls results, failure analysis, and an explicit
   **GO / PIVOT / KILL recommendation** against the criteria.

Iterate on the model honestly if first results miss: that's expected. But do not tune per race to the answer.

## Acceptance criteria
- [ ] `uv run python -m f1sim validate --races <list>` reproduces the metrics table in M0_REPORT.md
- [ ] `uv run python -m f1sim export 2023 13` (or similar) writes valid JSON matching INTERFACE.md
- [ ] Unit tests: fitting on synthetic data recovers known deg/fuel params; sim invariants (lap count, pit stop
      count matches strategy, deterministic with fixed seed, SC compresses gaps); tests run offline (no network in CI:
      use small fixtures, mark network tests and skip them in CI)
- [ ] CI green (`uv run ruff check .`, `uv run pytest`)
- [ ] README updated with what exists and the headline validation numbers
- [ ] AGENTS.md Commands section updated

## Constraints & preferences
- Python 3.11+, uv, numpy/pandas/scipy, fastf1, matplotlib for report plots. No paid APIs, no LLM APIs.
- Keep the simulator core pure and fast (vectorise MC where it helps); it will later be ported to TypeScript, so
  keep the logic simple and documented (`docs/SIM_SPEC.md`: the per-lap algorithm in pseudocode).
- Don't build the web app; only write export JSON into `web/public/data/races/`.

## Testing in your environment
Actually run the full validation on the real races and paste the metrics table and plots into the PR. Run the
famous-calls counterfactuals and paste results. Run the export and validate the JSON loads.

## Deliverable
Open ONE PR against `main` titled "M0: feasibility spike: validated race re-simulator". PR description must contain:
1. Summary of changes
2. How you tested (exact commands + output snippets, metrics table)
3. Decisions you made where the brief was ambiguous
4. Known limitations / suggested follow-ups
5. Your GO / PIVOT / KILL recommendation with evidence

You may spawn child Devin sessions to parallelize clearly independent subtasks (e.g. ingest/export vs. simulator
core vs. tests). Consolidate their work into the single PR above.

If you're blocked (missing secret, contradictory requirement), say so clearly and stop rather than guessing.
Otherwise don't wait for confirmation: make reasonable choices and keep going.
