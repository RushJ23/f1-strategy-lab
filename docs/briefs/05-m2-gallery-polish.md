# Brief: M2: honest ghost, famous what-ifs gallery, README + GIF, LinkedIn storyboard

**Repo:** RushJ23/f1-strategy-lab   **Base branch:** main   **Branch to create:** devin/m2-gallery-polish
**Project kind:** resume   **ACU cap:** 40

## Context
M0 (validated sim), M1a (shell) and M1b (in-browser MC, editor, share links, PR #3) are merged; the site deploys to
https://rushj23.github.io/f1-strategy-lab/ on push to main. Read `docs/PLAN.md`. This milestone makes it portfolio-ready.

## Task
1. **Honest ghost (top priority).** Today the ghost is a full simulated race, so its gap to the real car mixes model
   error with the strategy effect (Hungary NOR: ghost ends ~10 s behind while the like-for-like MC effect is +1.4 s).
   Change it so ghost lap time = real lap time + (what-if sim lap time - actual-strategy sim lap time) from the *paired* runs
   (same random numbers), using the median-outcome pair. Then the ghost and the real car coincide until the strategies diverge,
   and the final gap matches the MC race-time delta. Position for the ghost row comes from re-ranking the ghost's
   cumulative time against the real cars. Unit tests: identical strategy -> ghost == real car exactly; final gap == paired delta.
2. **Famous what-ifs gallery**: a landing section/cards with >= 5 iconic, well-documented strategy calls *within data the app
   has* (export more 2023-2024 races with `f1sim export` if needed; dry races only, and validate each added race with
   `f1sim validate`, adding the rows to M0_REPORT.md). Each card: one-line story, the call, the counterfactual, the sim's
   answer (P(gain)/expected places), and a deep link that opens it pre-loaded and auto-plays the ghost. Precompute the
   card numbers at build time or on first open; keep them consistent with what the link shows (same seed).
   Write the story lines carefully and factually; if unsure about a real-world detail, leave it out.
3. **Pit lane**: the stand-in pit lane is always on the infield side; export the real pit lane path from OpenF1 location data if
   feasible (cars in pit lane), else pick the side per track from data. Small thing; don't sink time.
4. **Share polish**: Open Graph/Twitter meta + a static preview image; a "copy link" button; a favicon; a small "How it works /
   how accurate is it" modal summarising the validation (numbers from M0_REPORT.md).
5. **README**: hero GIF (record from the production build: pick gallery card -> ghost diverging -> MC distribution), live link,
   CI badge, what it does, how it works (diagram or short pipeline list), validation table, prior art and how this differs,
   run locally, credits (OpenF1, Jolpica). Put media in `docs/media/`, keep GIF < 8 MB.
6. `docs/RESUME.md`: 2-3 resume bullets with concrete numbers (validation metrics, MC runs/sec in browser, races covered).
7. `docs/DEMO_STORYBOARD.md`: a 20-second LinkedIn clip shot list (timestamps, what's on screen, captions/overlays, end
   card), and record a rough cut `docs/media/demo.mp4` (or webm) following it from the live/production build if you can.

## Acceptance criteria
- [ ] Ghost tests above pass; Hungary NOR lap-19 ghost final gap matches the panel's race-time delta (paste numbers)
- [ ] >= 5 gallery cards, each deep link works on the production build under the subpath
- [ ] README renders on GitHub with GIF, badge, live link; RESUME.md and DEMO_STORYBOARD.md present
- [ ] CI green (Python + web), no paid/LLM APIs

## Testing in your environment
Build with the Pages base path and serve under `/f1-strategy-lab/`; click through every gallery card; record the GIF and clip.

## Deliverable
ONE PR titled "M2: honest ghost, famous what-ifs gallery, README + demo" with summary, how tested (screens, numbers),
decisions, limitations. Child sessions allowed for independent parts; consolidate into this PR. If blocked, say so and stop.
