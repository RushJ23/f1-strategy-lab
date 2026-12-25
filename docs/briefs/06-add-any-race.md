# Brief 06: add any race, including one that just happened, in one step

## Goal
Adding a new race to the app is currently a multi-step manual process: run `export`, run `pitlane`, hand-check `index.json`, rerun tests. The owner wants to add any race, including the one that happened last weekend, with one command, and ideally without touching a terminal. Make this easy, robust and honest about races the model can't handle well.

## Requirements
1. **One command:** `uv run python -m f1sim add <season> <round>`, with `--latest` for the most recent completed race (and a race name like `--race "abu dhabi 2026"` if easy). It should:
    - fetch the data (OpenF1 + Jolpica, with caching);
    - fit the model, export the race JSON and pit-lane paths, and update `index.json` (sorted, no duplicates; re-adding a race replaces it);
    - run the validation replay for that race and store its metrics (median position error, Spearman rho, top-10 gap error) in the race file, so the app can show a "model fit quality" badge (good / fair / poor, with thresholds documented);
    - print a short summary.
    It must be idempotent and fail clearly (no partial files) if the data isn't published yet.
2. **Race conditions:** detect wet or mixed-tyre races (intermediate/wet laps), red flags (with timing: lap 1 vs mid-race), safety cars and VSCs, sprint weekends, and races with heavy retirements or penalties. Decide per case:
    - support;
    - support with a visible warning in the app (e.g. "red flag on lap 34 is not simulated");
    - or refuse with a clear message.
    Never silently produce a misleading race. Document the policy in the README.
3. **2026 season:** the 2026 regulations changed the cars, power units and tyres. Make sure the pipeline works on 2026 data (driver/team lists, compounds, any new fields). Add and validate at least 3 dry 2026 races, including the most recent completed race. Report fit quality honestly in a new "2026 races" section of docs/M0_REPORT.md, without tuning to flatter the results.
4. **No terminal needed:** a GitHub Actions workflow (`workflow_dispatch` with season/round inputs, "latest" by default, plus an optional weekly schedule on Mondays that adds the latest race if it is missing). It runs `f1sim add`, runs the tests, and opens a PR with the new race and its fit badge in the PR body. The repo stays private: do NOT re-enable GitHub Pages or the pages workflow.
5. **In the app:** the race picker shows the fit-quality badge and any warnings, and new races just work (track map, pit-lane paths, ghost car, gallery unaffected). Verify with the local dev server in a browser and attach screenshots of a 2026 race loaded and a what-if run.
6. Tests for the add command (idempotency, refusal cases, index update) using cached fixtures, with no network access in CI. Update README "Adding a race" with the three ways: CLI, `--latest`, and the GitHub Action.

## Final message
The PR link with CI green; the exact commands; the policy table (condition → support / warn / refuse); the 2026 validation table versus targets (median error ≤1.5, rho ≥0.80, top-10 gap error ≤10 s); screenshots; and anything the owner must do (e.g. approving the workflow).
