# Brief: Independent review of PR #2 (M0 simulator) and PR #1 (M1a web shell)

**Repo:** RushJ23/f1-strategy-lab   **Project kind:** resume   **ACU cap:** 20
You are an independent reviewer. Do NOT push commits to these branches and do NOT open PRs. Your output is review comments.

## Context
Read `docs/PLAN.md`, `docs/INTERFACE.md`, `docs/briefs/01-m0-feasibility.md`, `docs/briefs/02-m1a-web-shell.md`.
PR #2 (`devin/m0-feasibility`) claims a validated race re-simulator (GO verdict). PR #1 (`devin/m1a-web-shell`) is the
frontend. Another session wrote both; your job is to catch what it missed. Devin Review skipped PR #2 (diff too large).

## Task
For PR #2:
1. Check out the branch, `uv sync`, `uv run ruff check .`, `uv run pytest`. Run `uv run python -m f1sim validate` and
   `uv run python -m f1sim calls` and confirm the pooled metrics in the PR body are reproduced (within MC noise).
2. **Leakage audit (most important):** verify that nothing fitted for the "race pace" / "first half" / "quali" variants
   uses final positions, final gaps, or the classification. Check the scoring set and that DNFs are handled as claimed.
   Check there is no per-race hand tuning. Check whether lap-1 / start handling secretly copies real positions beyond lap 1.
3. Check the simulator against `docs/SIM_SPEC.md` (does code match spec?), correctness bugs (off-by-one laps, pit
   loss double counting, SC logic), and that what-if mode (changed strategy + random SC) actually works for an arbitrary
   driver/strategy, not only the two famous calls.
4. Check exports conform to `docs/INTERFACE.md` and that PR #1's `web/src` types can load them (try loading one exported
   file in PR #1's app if practical).
For PR #1:
5. `cd web && npm ci && npm run build && npm test`; run the app, load races, check animation, ghost, picker; check the
   Pages workflow base path; check CI config won't break once both PRs merge (they both may touch `.github/workflows/ci.yml`,
   `.gitignore`, `README.md`, `web/public/data/races/`: identify merge conflicts and which version should win).

## Deliverable
Post ONE review comment on each PR (`gh pr comment` or GitHub review) with sections **Blocking**, **Non-blocking**,
**Verified** (what you ran and the outputs). Blocking = wrong results, leakage, crashes, broken build/CI, or claims in the PR
body that you could not reproduce. Then end your session with a short summary message listing the blocking items per PR.
