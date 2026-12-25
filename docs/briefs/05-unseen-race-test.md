# Brief 05: test the simulator on races it has never seen

## Goal
The owner wants to see how the simulator does on races outside the 14 already in the app. Measure honestly and report; do not tune the model to make these races look good.

## Races (none are in web/public/data/races/)
1. 2024 round 4, Japanese GP (Suzuka)
2. 2024 round 15, Dutch GP (Zandvoort; overtaking is hard)
3. One 2025 race of your choice that was dry, ideally a strategy-heavy one (e.g. two-stop races). This tests whether the per-race fit generalises to a new season (2025 cars and tyres). If OpenF1/Jolpica data for 2025 is incomplete, say so and pick a different 2025 race.

If any race turns out to be wet or red-flagged in a way the sim can't handle, say so, explain, and substitute another dry race.

## What to do
1. Run `uv run python -m f1sim validate --races <ids>` for these races, in both modes used in docs/M0_REPORT.md: pace fitted from the race's clean-air laps, and the out-of-sample first-half-only fit. Report median position error, Spearman rho, top-10 gap error, and the per-driver predicted vs real finishing table for each race.
2. Pick one interesting real strategy decision per race (e.g. a contested undercut, or a one-stop vs two-stop choice), run `whatif` with 1000 runs, and report the predicted change with its spread, and whether it agrees with what pundits said about that call at the time. Cite sources for the pundit view.
3. Export the races into the web app (`f1sim export`, `pitlane`), run the web app locally, and use the browser to:
    - load each new race;
    - try your what-if in the strategy editor;
    - check the ghost car, Monte Carlo panel and share link work.
   Take screenshots and attach them in your final message.
4. Note any bugs or crashes. Fix only real bugs, not fit quality.
5. Open one PR that adds the races (data files + index) and any bug fixes, and appends a section "Unseen-race test (Dec 2026)" to docs/M0_REPORT.md with the results table, good or bad. CI must pass. Do NOT re-enable GitHub Pages or the pages workflow; the owner wants everything private for now.

## Final message
Results table per race (both modes) vs the targets (median error ≤1.5, rho ≥0.80, top-10 gap error ≤10 s), the what-if findings, screenshots, PR link, and your honest one-paragraph assessment of how well the sim generalises.
