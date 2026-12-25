# f1-strategy-lab

What-if race re-simulator for real F1 races: change a driver's strategy, Monte Carlo re-sim, ghost-car track animation

## Quickstart
```bash
uv sync
uv run python -m app
```

## Web app
`web/` is a static Vite + React + TypeScript app: pick a race, watch all 20 cars replay on the real track outline
with a live timing tower, and compare a driver against a translucent ghost car running an alternative strategy.
It reads the per-race JSON described in [`docs/INTERFACE.md`](docs/INTERFACE.md) from `web/public/data/races/`.

```bash
cd web
npm ci
npm run dev        # http://localhost:5173
npm test           # vitest: arc-length interpolation, time -> position, gaps, fixture schema
npm run build      # type-check + static build in web/dist (relative base, works under any subpath)
```

Controls: Space plays/pauses, Left/Right seek a minute (Shift: five), Up/Down change speed (1x to 60x).
Click a car or a timing row to pick the driver whose ghost is shown. `?race=<id>` opens a specific race.

The ghost trace, the strategy editor and the Monte Carlo panel are placeholders until the simulator lands:
the ghost is the real trace with the first stop moved.

### Fixture data
The committed race files are real data built by `web/scripts/make_fixture.py` (standard library only) from
[OpenF1](https://openf1.org) (laps, stints, pits, race control, car positions) and
[Jolpica-F1](https://github.com/jolpica/jolpica-f1) (grid, results, status). Responses are cached in
`web/scripts/.cache/` (gitignored) and requests are throttled. The simulator's exporter will overwrite these files
with the same schema.

```bash
python3 web/scripts/make_fixture.py                 # the default races
python3 web/scripts/make_fixture.py 2024:Mexico     # season:country
```

### Deploy
`.github/workflows/pages.yml` builds `web/` and deploys it to GitHub Pages on every push to `main`
(enable Pages with the "GitHub Actions" source in the repo settings).
