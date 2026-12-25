"""Real pit-lane path for the track map, from OpenF1 car positions during one pit stop.

Post-processes the exported race files (``track.pit_lane``); nothing in the simulator uses it.
"""

from __future__ import annotations

import json
import urllib.parse
from pathlib import Path

import numpy as np
import pandas as pd

from .ingest import OPENF1, http_json

FMT = "%Y-%m-%dT%H:%M:%S.%f"


def _xy(key: int, number: int, t0: pd.Timestamp, t1: pd.Timestamp) -> np.ndarray:
    q = urllib.parse.quote
    url = f"{OPENF1}/location?session_key={key}&driver_number={number}&date>={q(t0.strftime(FMT))}&date<={q(t1.strftime(FMT))}"
    pts = np.array([[p["x"], p["y"]] for p in http_json(url, allow_404=True) or []], dtype=float).reshape(-1, 2)
    return pts[np.any(pts != 0, axis=1)]


def pit_lane_path(doc: dict, away: float = 0.006, n_points: int = 60,
                  max_off: float = 0.08, max_step: float = 0.06) -> list[list[float]]:
    """Positions of a car through the pit lane, in the unit box of ``doc['track']['outline']`` ([] if unusable)."""
    sessions = http_json(f"{OPENF1}/sessions?year={doc['season']}&session_name=Race")
    session = min(sessions, key=lambda s: abs((pd.Timestamp(s["date_start"]).tz_localize(None) - pd.Timestamp(doc["date"])).days))
    key = session["session_key"]
    outline = np.array(doc["track"]["outline"])
    neutral = {lap for n in doc["neutralisations"] for lap in range(n["start_lap"] - 1, n["end_lap"] + 2)}
    of1 = http_json(f"{OPENF1}/laps?session_key={key}")
    # a stop under green first; if every stop was under a (virtual) safety car, use one of those
    for skip in (neutral, set()):
        for d in sorted((d for d in doc["drivers"] if d["finish"]), key=lambda d: d["finish"]):
            starts = {x["lap_number"]: pd.Timestamp(x["date_start"]) for x in of1
                      if x["driver_number"] == d["number"] and x.get("date_start")}
            clean = [x for x in d["laps"] if x["lap"] > 3 and not x["pit_in"] and not x["pit_out"]
                     and x["lap"] not in neutral and x["lap"] in starts]
            stops = [x["lap"] for x in d["laps"] if x["pit_in"] and x["lap"] not in skip and x["lap"] + 1 in starts]
            if not clean or not stops:
                continue
            # the exported outline is one lap scaled to the unit box with y flipped: recover that map from a clean lap
            ref = min(clean, key=lambda x: x["time_s"])
            lap = _xy(key, d["number"], starts[ref["lap"]], starts[ref["lap"]] + pd.Timedelta(seconds=ref["time_s"]))
            line = starts[stops[0] + 1]  # a stopping car crosses the finish line inside the pit lane
            raw = _xy(key, d["number"], line - pd.Timedelta(seconds=50), line + pd.Timedelta(seconds=50))
            if len(lap) < 50 or len(raw) < 50:
                continue
            lo = lap.min(axis=0)
            scale = (lap - lo).max()
            pts = (raw - lo) / scale
            pts[:, 1] = ((lap - lo) / scale)[:, 1].max() - pts[:, 1]
            dist = np.sqrt(((pts[:, None, :] - outline[None, :, :]) ** 2).sum(axis=2)).min(axis=1)
            off = np.flatnonzero(dist > away)
            if len(off) < 10:
                continue
            # longest run of samples off the racing line, plus the points where it leaves and rejoins
            runs = np.split(off, np.flatnonzero(np.diff(off) > 3) + 1)
            run = max(runs, key=len)
            a, b = max(run[0] - 2, 0), min(run[-1] + 2, len(pts) - 1)
            path = pts[a:b + 1]
            if dist[a:b + 1].max() > max_off or np.hypot(*np.diff(pts[a:b + 1], axis=0).T).max() > max_step:
                continue  # stray or frozen position samples: the "pit lane" would cut across the map
            path = path[np.r_[True, np.any(np.diff(path, axis=0) != 0, axis=1)]]
            s = np.r_[0.0, np.cumsum(np.hypot(*np.diff(path, axis=0).T))]
            grid = np.linspace(0.0, s[-1], n_points)
            return [[round(float(np.interp(g, s, path[:, 0])), 4), round(float(np.interp(g, s, path[:, 1])), 4)] for g in grid]
    return []


def add_pit_lanes(out_dir: Path) -> None:
    for path in sorted(out_dir.glob("20*.json")):
        doc = json.loads(path.read_text())
        lane = pit_lane_path(doc)
        if lane:
            doc["track"]["pit_lane"] = lane
            path.write_text(json.dumps(doc, separators=(",", ":")))
        print(f"{path.name}: {len(lane)} pit-lane points")
