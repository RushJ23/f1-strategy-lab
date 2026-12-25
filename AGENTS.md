# f1-strategy-lab

> Instructions for any coding agent (Devin, Claude Code subagents) working in this repo.

## What this is
What-if race re-simulator for real F1 races: change a driver's strategy, Monte Carlo re-sim, ghost-car track animation

- **Kind:** resume   (resume = polished portfolio piece · learn = teaching project, explain as you go · tool = something Rushabh actually uses · explore = spike / research)
- **Owner:** Rushabh (CMU). Orchestrated by Claude Code; implemented mostly by Devin.

## Ground rules
- Work on a feature branch and open a PR against `main`. Never push to `main` directly.
- One PR per brief / milestone. Keep PRs reviewable (< ~600 changed lines when possible).
- Every PR must: pass CI, include/update tests for new behaviour, update README if usage changed.
- In the PR description include: summary, how you tested it (exact commands + results), screenshots for UI, known limitations / follow-ups.
- If the brief is ambiguous, make a reasonable choice, note it in the PR under "Decisions", and keep going. Only stop to ask when blocked.
- Don't add secrets to the repo. Ask for them via session secrets.
- For `learn` projects: write clear comments explaining *why*, and add a `docs/LEARNING.md` section for each concept introduced.

## Commands
<!-- keep these up to date: Devin and CI rely on them -->
- install: `uv sync`
- test:    `uv run pytest`
- lint:    `uv run ruff check .`
- validate: `uv run python -m f1sim validate` (all M0 races; `--races 2023-11,2024-1` for a subset; needs `.cache/` or network)
- calls:    `uv run python -m f1sim calls` (famous strategy calls)
- whatif:   `uv run python -m f1sim whatif 2023-2 --driver SAI --stints "MEDIUM:1-17,HARD:18-50" --sc actual|none|random --runs 500 [--from-lap 14]`
- fixtures: `uv run python -m f1sim fixtures` (golden outputs for the TS port -> `web/src/sim/__fixtures__/`; rerun after any simulator change)
- web:      `cd web && npm ci && npm run dev` / `npm test` / `npm run build`
- add race: `uv run python -m f1sim add <season> <round>` (or `--latest`, `--race "abu dhabi 2026"`): fetch, check conditions, fit, validate, export, pit lane, index, fixtures
- export:   `uv run python -m f1sim export <season> <round>` (or `--all`) -> `web/public/data/races/`
- plots:    `uv run python -m f1sim plots` -> `docs/img/`
- network tests: `F1SIM_NETWORK=1 uv run pytest -m network` (skipped by default and in CI)

## Layout
- `f1sim/` — Python simulator: `ingest` (OpenF1 + Jolpica), `fit`, `sim` (pure core, spec in `docs/SIM_SPEC.md`), `validate`, `calls`, `whatif`, `export`
- `tests/` — offline tests; `tests/fixtures/` holds one processed race
- `web/public/data/races/` — exported race JSON (schema in `docs/INTERFACE.md`)
- `docs/PLAN.md` — milestones and status (orchestrator keeps this current)
- `docs/briefs/` — the task briefs given to Devin, one per session
