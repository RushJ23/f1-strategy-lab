# Brief: M1a web shell: race picker + animated track map with real and ghost cars

**Repo:** RushJ23/f1-strategy-lab   **Base branch:** main   **Branch to create:** devin/m1a-web-shell
**Project kind:** resume   **ACU cap:** 40

## Context
f1-strategy-lab is a "what if" re-simulator for real F1 races (read `docs/PLAN.md`). A parallel session is building
the Python simulator and an exporter that writes per-race JSON in the format of `docs/INTERFACE.md`. You build the
**frontend shell** now, against that interface, so the two meet later. Visual quality matters a lot: this is a portfolio
piece that will be shown as a 20-second LinkedIn clip.

## Task
Create `web/` (Vite + TypeScript; React or Svelte, your choice; Canvas or SVG for the track):
1. Generate realistic fixture data yourself: write a small script `web/scripts/make_fixture.py` (or similar) that uses
   FastF1 to build 2 race files matching `docs/INTERFACE.md` (real track outline from position telemetry, real lap
   times/positions/stints/SC laps; `model` can be placeholder values). Commit the fixture JSON under
   `web/public/data/races/` with an `index.json`. (The other session's exporter will later overwrite these with the same schema.)
2. Race picker (season / race), race header (name, laps, date), driver list styled with team colours.
3. **Animated track map**: all 20 cars as dots moving along the arc-length-parametrised outline using real
   cumulative lap times (interpolated within laps), play/pause/scrub timeline, speed control (1x..60x), lap counter,
   SC/VSC indication on the timeline, pit stops visible (car leaves the line / marker). Live timing tower beside it
   (positions + gaps, updating as it plays).
4. **Ghost car**: select a driver; a translucent "ghost" of the same colour follows a provided alternative lap-time
   trace. For now, define a TS interface `SimResult { driver, laps: {lap, time_s, position}[] }` and generate a fake
   ghost by shifting the real trace (e.g. pretend pit 5 laps later). Show the live time delta ghost vs real.
5. Placeholder panels (wired to typed interfaces, no logic yet) for: strategy editor (stints with compound + laps),
   Monte Carlo results (finishing position histogram). Make the layout final-looking.
6. Deployable static build; add a GitHub Actions workflow that builds `web/` and deploys to GitHub Pages on push to
   main (base path set correctly). Add a CI job building + type-checking + unit-testing the web app (vitest) alongside the
   existing Python job, without breaking it.

## Acceptance criteria
- [ ] `cd web && npm ci && npm run build` works; `npm test` passes (tests for arc-length interpolation, time->position mapping, gap calc)
- [ ] Animation is smooth (60fps target) with 20 cars on a real track outline; screenshots + a short GIF in the PR
- [ ] Data loading goes strictly through `docs/INTERFACE.md` types (single `types.ts`), tolerant of extra fields
- [ ] Pages deploy workflow present (it may not run until merged; that is fine)
- [ ] CI green; README gains a "Web app" section

## Constraints & preferences
- Dark, F1-broadcast-inspired aesthetic but original (no F1 logos/trademarked assets). Team colours as hex values are fine.
- Do not touch `f1sim/` or Python package files except adding the fixture script and CI job lines.
- No backend, no paid APIs.

## Testing in your environment
Run the dev server, open in a browser, play a race at 10x, screenshot the map + tower at a few points, record a short GIF
showing ghost vs real. Run `npm run build` and serve `dist/` to check paths work under a subpath.

## Deliverable
Open ONE PR against `main` titled "M1a: web shell: race picker, track animation, ghost car". PR description must contain:
1. Summary of changes  2. How you tested (commands, screenshots, GIF)  3. Decisions  4. Known limitations / follow-ups

You may spawn child Devin sessions for clearly independent subtasks. Consolidate into the single PR.
If blocked, say so and stop rather than guessing. Otherwise make reasonable choices and keep going.
