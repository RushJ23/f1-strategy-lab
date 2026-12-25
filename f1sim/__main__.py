"""CLI: ``uv run python -m f1sim {add,validate,calls,whatif,export,plots}``."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from .validate import DEFAULT_RACES, VARIANTS


def _races(text: str | None) -> list[tuple[int, int]]:
    if not text:
        return list(DEFAULT_RACES)
    return [tuple(int(x) for x in item.split("-")[:2]) for item in text.split(",")]


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(prog="f1sim")
    sub = ap.add_subparsers(dest="cmd", required=True)
    v = sub.add_parser("validate", help="replay races with real strategies and print the metrics table")
    v.add_argument("--races", help="comma-separated season-round list, e.g. 2023-1,2023-11 (default: the M0 set)")
    v.add_argument("--sims", type=int, default=500)
    v.add_argument("--seed", type=int, default=0)
    v.add_argument("--json", type=Path, help="also write raw results to this file")
    c = sub.add_parser("calls", help="famous strategy calls: counterfactual direction check")
    c.add_argument("--sims", type=int, default=500)
    c.add_argument("--seed", type=int, default=0)
    w = sub.add_parser("whatif", help="change one driver's strategy and re-simulate")
    w.add_argument("race", help="season-round, e.g. 2023-2")
    w.add_argument("--driver", required=True, help="three-letter code, e.g. SAI")
    w.add_argument("--stints", required=True, help='e.g. "MEDIUM:1-17,HARD:18-50"')
    w.add_argument("--sc", choices=("actual", "none", "random"), default="actual",
                   help="neutralisations: the real ones, none, or drawn at random per group of runs")
    w.add_argument("--runs", type=int, default=500)
    w.add_argument("--from-lap", type=int, default=0,
                   help="start from the real race state at the end of this lap (0 = from the grid)")
    w.add_argument("--seed", type=int, default=0)
    a = sub.add_parser("add", help="add a race to the app in one step: fetch, check, fit, validate, export")
    a.add_argument("season", type=int, nargs="?")
    a.add_argument("round", type=int, nargs="?")
    a.add_argument("--latest", action="store_true", help="the most recent race whose date has passed")
    a.add_argument("--race", help='race name and season, e.g. "abu dhabi 2026"')
    a.add_argument("--if-missing", action="store_true", help="do nothing if the race is already in index.json")
    a.add_argument("--out", type=Path, default=None, help="race data directory (default web/public/data/races)")
    a.add_argument("--summary-md", type=Path, help="also write a Markdown summary (used as the PR body)")
    e = sub.add_parser("export", help="write web/public/data/races/<id>.json")
    e.add_argument("season", type=int, nargs="?")
    e.add_argument("round", type=int, nargs="?")
    e.add_argument("--all", action="store_true", help="export the whole M0 validation set")
    e.add_argument("--out", type=Path, default=None)
    sub.add_parser("pitlane", help="add the real pit-lane path (OpenF1 car positions) to the exported races")
    f = sub.add_parser("fixtures", help="write the golden outputs the TypeScript port is tested against")
    f.add_argument("--out", type=Path, default=None)
    p = sub.add_parser("plots", help="write report plots to docs/img")
    p.add_argument("--sims", type=int, default=500)
    p.add_argument("--chart-race", default="2023-11")
    args = ap.parse_args(argv)

    if args.cmd == "validate":
        from .validate import metrics_table, pooled, run_validation, verdict

        results = run_validation(_races(args.races), n_sims=args.sims, seed=args.seed)
        print(metrics_table(results))
        print()
        print("| Pooled | mean abs pos err | within 1 place | mean lap-by-lap pos err |")
        print("|---|---|---|---|")
        for k in (*VARIANTS, "pace_rank", "grid", "lap1"):
            pl = pooled(results, k)
            trace = (f"{sum(r['variants']['race']['trace_err'] for r in results) / len(results):.2f}"
                     if k == "race" else "")
            print(f"| {k} | {pl['pos_err_mean']:.2f} | {pl['within1']:.0%} | {trace} |")
        print()
        for k in VARIANTS:
            vd = verdict(results, k)
            checks = ", ".join(f"{name} {'pass' if ok else 'FAIL'}" for name, ok in vd["checks"].items())
            print(f"verdict[{k}]: {vd['call']} ({checks})")
        if args.json:
            args.json.write_text(json.dumps(results, indent=1))
    elif args.cmd == "calls":
        from .calls import CALLS, calls_table, run_call

        print(calls_table([run_call(call, n_sims=args.sims, seed=args.seed) for call in CALLS]))
    elif args.cmd == "whatif":
        from .whatif import parse_stints, run_whatif, whatif_table

        try:
            print(whatif_table(run_whatif(_races(args.race)[0], args.driver.upper(), parse_stints(args.stints),
                                          sc=args.sc, runs=args.runs, seed=args.seed,
                                          from_lap=args.from_lap)))
        except ValueError as err:
            ap.error(str(err))
    elif args.cmd == "add":
        from .add import AddError, add_race, find_race, latest_round, summary, summary_md
        from .conditions import RaceRefused
        from .export import OUT_DIR
        from .ingest import DataNotReady
        from .parity import FIXTURE_DIR

        given = [args.latest, bool(args.race), args.season is not None]
        if sum(given) != 1 or (args.season is not None and args.round is None):
            ap.error("add needs exactly one of: <season> <round>, --latest, --race \"name season\"")
        try:
            season, round_ = (latest_round() if args.latest else find_race(args.race) if args.race
                              else (args.season, args.round))
            index = (args.out or OUT_DIR) / "index.json"
            if args.if_missing and index.exists() and any(
                    (e["season"], e["round"]) == (season, round_) for e in json.loads(index.read_text())):
                print(f"{season} round {round_} is already in the app. Nothing to do.")
                return
            # golden outputs live beside the default data directory only
            result = add_race(season, round_, args.out or OUT_DIR, fixture_dir=None if args.out else FIXTURE_DIR)
        except DataNotReady as err:
            sys.exit(f"NOT READY: {err}. Nothing was written; try again later.")
        except RaceRefused as err:
            sys.exit(f"REFUSED: {err}. Nothing was written.")
        except (AddError, ValueError) as err:
            sys.exit(f"FAILED: {err}. Nothing was written.")
        print(summary(result))
        if args.summary_md:
            args.summary_md.write_text(summary_md(result))
    elif args.cmd == "export":
        from .export import OUT_DIR, check_export, export_race

        todo = list(DEFAULT_RACES) if args.all else [(args.season, args.round)]
        if not args.all and (args.season is None or args.round is None):
            ap.error("export needs <season> <round> or --all")
        for season, round_ in todo:
            path = export_race(season, round_, args.out or OUT_DIR)
            check_export(json.loads(path.read_text()))
            print(f"wrote {path} ({path.stat().st_size / 1024:.0f} kB)")
    elif args.cmd == "pitlane":
        from .export import OUT_DIR
        from .pitlane import add_pit_lanes

        add_pit_lanes(OUT_DIR)
    elif args.cmd == "fixtures":
        from .parity import FIXTURE_DIR, write_fixtures

        for path in write_fixtures(args.out or FIXTURE_DIR):
            print(f"wrote {path} ({path.stat().st_size / 1024:.0f} kB)")
    elif args.cmd == "plots":
        from .plots import position_chart, scatter
        from .validate import run_validation

        out = Path("docs/img")
        out.mkdir(parents=True, exist_ok=True)
        scatter(run_validation(n_sims=args.sims), out / "pred_vs_actual.png")
        season, round_ = _races(args.chart_race)[0]
        position_chart(season, round_, out / "position_chart.png", n_sims=args.sims)
        print(f"wrote {out}/pred_vs_actual.png, {out}/position_chart.png")


if __name__ == "__main__":
    main()
