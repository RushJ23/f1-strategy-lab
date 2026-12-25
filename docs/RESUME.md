# Resume bullets

**F1 Strategy Lab** (Python, TypeScript, React, Web Workers) · [live](https://rushj23.github.io/f1-strategy-lab/) · [code](https://github.com/RushJ23/f1-strategy-lab)

- Built a what-if simulator for real Formula 1 races: a per-race model (tyre degradation, fuel, pit loss, overtaking,
  safety cars) fitted from public timing data, validated on 10 races at a median finishing-position error of 1 place
  (Spearman rho 0.97, 78% of finishers within one place, 4.3 s median gap error for the top 10), against 2 places and
  rho 0.79 for the grid-order baseline.
- Ported the simulator from Python to TypeScript and ran it in a Web Worker with no backend: about 4,400 full-race
  simulations per second in Chrome (2 x 1,000 paired Monte Carlo runs of a 70-lap, 20-car race in 0.45 s), kept
  equal to the Python reference by golden-output parity tests (lap times within 1e-6 s) across 14 races in CI.
- Designed a paired-run "ghost car" that shows a strategy change against the real race without model error (identical
  strategy reproduces the real car exactly), and shipped a gallery of 7 documented strategy calls with shareable,
  reproducible links.

Where the numbers come from:
- Validation: [M0_REPORT.md](M0_REPORT.md), `uv run python -m f1sim validate` (10 dry 2023-2024 races, 500 runs each).
- Speed: timing shown in the app's results panel for Hungary 2023 (0.43-0.46 s over three runs, Chrome on a cloud VM,
  not a laptop). Node: 1,000 runs in 0.19 s.
- Coverage: 14 exported races; 208 web tests and 37 Python tests.

Shorter variant (one line): Built and validated (median error 1 place over 10 races) an F1 race-strategy what-if
simulator that runs 4,400 Monte Carlo race simulations per second in the browser.
