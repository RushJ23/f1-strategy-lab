# Brief: M1b: in-browser simulator, strategy editor, Monte Carlo results, live deploy

**Repo:** RushJ23/f1-strategy-lab   **Base branch:** main   **Branch to create:** devin/m1b-sim-ui
**Project kind:** resume   **ACU cap:** 50

## Context
Read `docs/PLAN.md` (including the M0 verdict in the decisions log), `docs/SIM_SPEC.md`, `docs/INTERFACE.md`, `docs/M0_REPORT.md`.
`main` now has the validated Python simulator `f1sim/` (source of truth), 10 exported races in `web/public/data/races/`,
and the web shell in `web/` (race picker, track animation, ghost car on a fake trace, placeholder strategy/MC panels,
GitHub Pages workflow). This milestone turns it into the real product and puts it live.

## Task
1. **TypeScript port of the simulator** (`web/src/sim/`), following `docs/SIM_SPEC.md` exactly, run in a Web Worker.
   Mirror the semantics of `uv run python -m f1sim whatif` (stints, --sc random|actual|none, start-from-lap). Seeded RNG. **Parity test:** add a Python script that dumps golden outputs (deterministic mode: noise off, plus summary stats
   of a 2000-run MC for 2-3 races and strategies) to `web/src/sim/__fixtures__/`, and vitest tests asserting the TS port matches
   (deterministic: lap times within 1e-6 s and identical order; MC: mean finishing position per driver within 0.15, P(win) within 3 pts).
2. **Strategy editor**: pick a driver, edit stints (compound, pit lap), add/remove stops, with validation (two dry compounds rule,
   lap ranges). Option "start what-if from lap N" (state taken from the real race at lap N, as `f1sim calls` does) defaulting to
   the lap before the driver's first changed stop. Toggle: actual safety cars vs randomised safety cars.
3. **Monte Carlo results**: run N (default 1000) sims in the worker with a progress bar; show the driver's finishing-position
   distribution (actual strategy vs what-if, side by side), P(gain positions), expected race time delta, and how the result
   compares with the real finish. State the model's error honestly in the UI (one line plus a link to the validation report).
4. **Ghost car**: drive it from a real simulated lap-time trace: the median-outcome run of the what-if. Show the live delta and
   position on the timing tower (ghost shown as an extra row, styled distinctly). Real car keeps real data.
5. **Shareable URL state**: race + driver + strategy + options encoded in the URL hash, so a link reproduces the what-if.
6. **Deploy**: make sure the GitHub Pages workflow deploys `main` and the site works under the repo subpath. If Pages cannot be
   enabled from your side (private repo / permissions), say so precisely in the PR. Also produce a working
   `npm run build && npx serve dist` check. Mention the expected live URL.
7. Performance: 1000 MC runs of a 70-lap, 20-car race must finish in under ~3 s in a laptop browser; report the measured time.

## Acceptance criteria
- [ ] Parity tests pass in CI; `uv run pytest` and web tests both green
- [ ] Editing a strategy and running MC works end-to-end for all 10 races (smoke test that loops all races in vitest or Playwright)
- [ ] Screenshots + a short GIF of: edit strategy -> run -> distribution -> ghost vs real animation
- [ ] README updated (how to run, how it works, link to validation numbers)

## Constraints & preferences
- No backend, no paid or LLM APIs. Keep the Python sim the source of truth: if you find a spec ambiguity, fix the spec and the
  Python code in the same PR (with tests) rather than diverging.
- Keep the look polished and coherent with the existing shell.

## Testing in your environment
Run the app in a browser, do several what-ifs (e.g. Hungary 2023 Norris pit lap 19, Saudi 2023 Sainz lap 18, a one-stop vs
two-stop for the winner of Bahrain 2024), screenshot results, record the GIF, measure MC timing.

## Deliverable
ONE PR titled "M1b: in-browser simulator, strategy editor, Monte Carlo, deploy" with summary, how tested (commands, outputs,
screenshots, GIF, timing), decisions, limitations. You may spawn child sessions for independent parts (e.g. TS port + parity
tests vs. editor/results UI) and consolidate into this single PR. If blocked, say so and stop; otherwise keep going.
