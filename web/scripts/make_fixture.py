"""Build fixture race files for the web app, in the docs/INTERFACE.md format.

Standard library only. Data sources (both free, no auth):
  - OpenF1 (api.openf1.org): laps, stints, pit stops, race control, car location
  - Jolpica-F1 (api.jolpi.ca, Ergast-compatible): race name/round/date, grid, finish, status
  - MultiViewer circuit info (linked from OpenF1 meetings): map rotation only

Usage (from repo root):
    python web/scripts/make_fixture.py                      # default races
    python web/scripts/make_fixture.py 2023:Hungary 2024:Mexico

Responses are cached in web/scripts/.cache (gitignored) and uncached requests are throttled.
Everything except `model` is real data; `model` holds placeholder values until the f1sim
exporter overwrites these files with the same schema.
"""

from __future__ import annotations

import hashlib
import itertools
import json
import math
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path

OUT_DIR = Path(__file__).resolve().parents[1] / "public" / "data" / "races"
CACHE_DIR = Path(__file__).resolve().parent / ".cache"
OPENF1 = "https://api.openf1.org/v1"
JOLPICA = "https://api.jolpi.ca/ergast/f1"
DEFAULT_RACES = ["2023:Austria", "2023:Hungary", "2024:Mexico"]
OUTLINE_POINTS = 800
PIT_POINTS = 100
PIT_OFFSET_MIN = 80  # location units are 1/10 m: a car > 8 m off the racing line is in the pit lane
MIN_INTERVAL_S = 2.2  # OpenF1 free tier allows 30 requests/minute

PLACEHOLDER_MODEL = {
    "placeholder": True,
    "fuel_effect_s_per_lap": 0.03,
    "compounds": {
        "SOFT": {"base_offset_s": 0.0, "deg_s_per_lap": 0.08, "deg_quad": 0.001, "cliff_lap": None},
        "MEDIUM": {"base_offset_s": 0.5, "deg_s_per_lap": 0.05, "deg_quad": 0.0006, "cliff_lap": None},
        "HARD": {"base_offset_s": 0.9, "deg_s_per_lap": 0.03, "deg_quad": 0.0003, "cliff_lap": None},
    },
    "pit_loss_s": 21.5,
    "overtake": {"min_gap_s": 0.5, "pace_delta_needed_s": 0.8, "prob_model": "placeholder"},
    "driver_pace_s": {},
    "lap_noise_sd_s": 0.35,
    "sc": {"lap_time_factor": 1.4, "pit_loss_under_sc_s": 11.0, "random_sc_prob_per_lap": 0.01},
}

Point = tuple[float, float]
_last_request = 0.0


def fetch(url: str):
    """GET JSON with an on-disk cache, throttling and retry on 429/5xx."""
    global _last_request
    CACHE_DIR.mkdir(exist_ok=True)
    cached = CACHE_DIR / (hashlib.sha1(url.encode()).hexdigest() + ".json")
    if cached.exists():
        return json.loads(cached.read_text())
    for attempt in range(6):
        wait = MIN_INTERVAL_S - (time.monotonic() - _last_request)
        if wait > 0:
            time.sleep(wait)
        _last_request = time.monotonic()
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "f1-strategy-lab-fixture/0.1"})
            with urllib.request.urlopen(req, timeout=120) as resp:
                data = json.loads(resp.read())
            cached.write_text(json.dumps(data))
            return data
        except urllib.error.HTTPError as err:
            if err.code == 404:
                return []
            if err.code != 429 and err.code < 500:
                raise
            time.sleep(10 * (attempt + 1))
    raise RuntimeError(f"giving up on {url}")


def openf1(endpoint: str, **params) -> list[dict]:
    # OpenF1 uses operators in the key (date>=...), so build the query by hand.
    query = "&".join(f"{k}{'' if k[-1] in '<>' else '='}{urllib.parse.quote(str(v))}" for k, v in params.items())
    data = fetch(f"{OPENF1}/{endpoint}?{query}")
    return data if isinstance(data, list) else []


def ts(value: str) -> datetime:
    return datetime.fromisoformat(value)


# ---------- geometry ----------

def dist(a: Point, b: Point) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def resample(points: list[Point], n: int, closed: bool) -> list[Point]:
    """Resample a polyline to n points equally spaced by arc length."""
    pts = [points[0]]
    for p in points[1:] + ([points[0]] if closed else []):
        if dist(p, pts[-1]) > 1e-6:
            pts.append(p)
    cum = [0.0]
    for a, b in itertools.pairwise(pts):
        cum.append(cum[-1] + dist(a, b))
    out, j = [], 0
    for i in range(n):
        target = cum[-1] * i / (n if closed else n - 1)
        while j < len(cum) - 2 and cum[j + 1] < target:
            j += 1
        f = (target - cum[j]) / (cum[j + 1] - cum[j])
        out.append((pts[j][0] + f * (pts[j + 1][0] - pts[j][0]), pts[j][1] + f * (pts[j + 1][1] - pts[j][1])))
    return out


def smooth(points: list[Point], half: int, closed: bool) -> list[Point]:
    n, out = len(points), []
    for i in range(n):
        idx = [(i + k) % n if closed else min(max(i + k, 0), n - 1) for k in range(-half, half + 1)]
        out.append((sum(points[k][0] for k in idx) / len(idx), sum(points[k][1] for k in idx) / len(idx)))
    return out


def location(session_key: int, driver: int, start: datetime, end: datetime) -> list[tuple[datetime, Point]]:
    rows = openf1(
        "location",
        session_key=session_key,
        driver_number=driver,
        **{"date>": start.strftime("%Y-%m-%dT%H:%M:%S.%f"), "date<": end.strftime("%Y-%m-%dT%H:%M:%S.%f")},
    )
    out = [(ts(r["date"]), (float(r["x"]), float(r["y"]))) for r in rows if r["x"] or r["y"]]
    return sorted(out, key=lambda r: r[0])


def track_geometry(session_key: int, laps: list[dict]) -> tuple[list[Point], list[float]]:
    """Outline (one lap, starting at the finish line) and sector marks, from the fastest clean lap."""
    clean = [
        lap for lap in laps
        if lap["lap_duration"] and lap["date_start"] and not lap["is_pit_out_lap"]
        and lap["duration_sector_1"] and lap["duration_sector_2"] and lap["lap_number"] > 1
    ]
    best = min(clean, key=lambda lap: lap["lap_duration"])
    start = ts(best["date_start"])
    rows = location(session_key, best["driver_number"], start, start + timedelta(seconds=best["lap_duration"]))
    pts = [p for _, p in rows]
    cum = [0.0]
    for a, b in itertools.pairwise(pts):
        cum.append(cum[-1] + dist(a, b))
    total = cum[-1] + dist(pts[-1], pts[0])
    marks = [0.0]
    for elapsed in (best["duration_sector_1"], best["duration_sector_1"] + best["duration_sector_2"]):
        at = start + timedelta(seconds=elapsed)
        i = max(k for k, (t, _) in enumerate(rows) if t <= at)
        marks.append(round(cum[i] / total, 4))
    return smooth(resample(pts, OUTLINE_POINTS, closed=True), 2, closed=True), marks


def pit_lane(session_key: int, pits: list[dict], outline: list[Point]) -> list[Point] | None:
    """Pit lane polyline: one car's path around a normal stop, kept where it is off the racing line."""
    for stop in pits:
        if not (stop.get("lane_duration") and 15 < stop["lane_duration"] < 45 and stop["lap_number"] > 5):
            continue
        when = ts(stop["date"])
        rows = location(session_key, stop["driver_number"], when - timedelta(seconds=60), when + timedelta(seconds=60))
        pts = [p for _, p in rows]
        off = [min(dist(p, o) for o in outline) > PIT_OFFSET_MIN for p in pts]
        best, run_start = (0, 0), None
        for i, flag in enumerate(off + [False]):
            if flag and run_start is None:
                run_start = i
            elif not flag and run_start is not None:
                if i - run_start > best[1] - best[0]:
                    best = (run_start, i)
                run_start = None
        if best[1] - best[0] < 20:
            continue
        a, b = max(best[0] - 3, 0), min(best[1] + 3, len(pts))
        return smooth(resample(pts[a:b], PIT_POINTS, closed=False), 2, closed=False)
    return None


def normalise(outline: list[Point], extra: list[Point] | None):
    """Scale into the [0,1] box keeping aspect ratio (y stays 'up', as in the source data)."""
    xs, ys = [p[0] for p in outline], [p[1] for p in outline]
    lo = (min(xs), min(ys))
    size = (max(xs) - lo[0], max(ys) - lo[1])
    scale = max(size)
    pad = ((1 - size[0] / scale) / 2, (1 - size[1] / scale) / 2)

    def f(points):
        return [[round((x - lo[0]) / scale + pad[0], 5), round((y - lo[1]) / scale + pad[1], 5)] for x, y in points]

    return f(outline), (f(extra) if extra else None)


# ---------- timing ----------

def lap_end_times(laps: list[dict]) -> list[tuple[dict, datetime]]:
    """(lap, time it ended) for each completed lap of one driver, stopping at the first gap in the data."""
    out: list[tuple[dict, datetime]] = []
    for i, lap in enumerate(laps):
        if lap["lap_number"] != i + 1:
            break
        nxt = laps[i + 1] if i + 1 < len(laps) else None
        if nxt and nxt["date_start"]:
            end = ts(nxt["date_start"])
        elif lap["lap_duration"] and lap["date_start"]:
            end = ts(lap["date_start"]) + timedelta(seconds=lap["lap_duration"])
        elif lap["lap_duration"] and out:
            end = out[-1][1] + timedelta(seconds=lap["lap_duration"])
        else:
            break
        out.append((lap, end))
    return out


def merge_stints(stints: list[dict]) -> list[dict]:
    """Join stints split by a pit-lane drive-through without a tyre change (same set, age carries on)."""
    out: list[dict] = []
    for s in stints:
        prev = out[-1] if out else None
        carried = prev and (prev["tyre_age_at_start"] or 0) + prev["lap_end"] - prev["lap_start"] + 1
        if prev and prev["compound"] == s["compound"] and carried == (s["tyre_age_at_start"] or 0):
            prev["lap_end"] = s["lap_end"]
        else:
            out.append(dict(s))
    return out


def neutralisations(race_control: list[dict], total_laps: int) -> list[dict]:
    out: list[dict] = []
    current: dict | None = None
    for msg in sorted(race_control, key=lambda m: m["date"]):
        text = (msg.get("message") or "").upper()
        lap = min(max(int(msg.get("lap_number") or 1), 1), total_laps)
        kind = None
        if msg.get("flag") == "RED":
            kind = "RED"
        elif msg.get("category") == "SafetyCar" and "DEPLOYED" in text:
            kind = "VSC" if "VIRTUAL" in text else "SC"
        if kind:
            if current and current["type"] != kind:
                current["end_lap"] = lap
                current = None
            if not current:
                current = {"type": kind, "start_lap": lap, "end_lap": total_laps}
                out.append(current)
        elif current and (
            (msg.get("category") == "SafetyCar" and ("IN THIS LAP" in text or "ENDING" in text))
            or (current["type"] == "RED" and msg.get("flag") == "GREEN")
        ):
            current["end_lap"] = max(lap, current["start_lap"])
            current = None
    return out


def build_race(season: int, country: str) -> tuple[dict, dict]:
    session = openf1("sessions", year=season, country_name=country, session_name="Race")[0]
    key = session["session_key"]
    race_date = session["date_start"][:10]
    schedule = fetch(f"{JOLPICA}/{season}/races.json?limit=100")["MRData"]["RaceTable"]["Races"]
    event = min(schedule, key=lambda r: abs((ts(r["date"]) - ts(race_date)).days))
    rnd = int(event["round"])
    results = fetch(f"{JOLPICA}/{season}/{rnd}/results.json?limit=100")["MRData"]["RaceTable"]["Races"][0]["Results"]
    meeting = openf1("meetings", meeting_key=session["meeting_key"])[0]

    of1_drivers = {d["driver_number"]: d for d in openf1("drivers", session_key=key)}
    all_laps = sorted(openf1("laps", session_key=key), key=lambda lap: lap["lap_number"])
    stints = openf1("stints", session_key=key)
    pits = sorted(openf1("pit", session_key=key), key=lambda p: p["date"])

    ends = {num: lap_end_times([lap for lap in all_laps if lap["driver_number"] == num]) for num in of1_drivers}
    starts = [ts(e[0][0]["date_start"]) for e in ends.values() if e and e[0][0]["date_start"]]
    race_start = min(starts)
    # Position at the end of lap k = order in which cars completed lap k.
    # Identical timestamps are broken by who was ahead a lap earlier.
    order: dict[int, list[tuple]] = {}
    for num, laps_done in ends.items():
        prev_end = race_start
        for lap, end in laps_done:
            order.setdefault(lap["lap_number"], []).append((end, prev_end, num))
            prev_end = end
    for times in order.values():
        times.sort()

    drivers = []
    for res in results:
        num = int(res["number"])
        info = of1_drivers.get(num, {})
        my_stints = merge_stints(sorted((s for s in stints if s["driver_number"] == num), key=lambda s: s["lap_start"]))
        pit_laps = {p["lap_number"] for p in pits if p["driver_number"] == num}
        lap_rows, prev = [], race_start
        for lap, end in ends.get(num, []):
            n = lap["lap_number"]
            stint = next((s for s in my_stints if s["lap_start"] <= n <= s["lap_end"]), None)
            lap_rows.append({
                "lap": n,
                "time_s": round((end - prev).total_seconds(), 3),
                "position": order[n].index((end, prev, num)) + 1,
                "pit_in": n in pit_laps,
                "pit_out": bool(lap["is_pit_out_lap"]) and n > 1,
                "compound": (stint and stint["compound"]) or "UNKNOWN",
                "tyre_age": (stint["tyre_age_at_start"] or 0) + n - stint["lap_start"] + 1 if stint else 0,
            })
            prev = end
        done = len(lap_rows)
        drivers.append({
            "code": res["Driver"].get("code") or info.get("name_acronym"),
            "number": num,
            "name": f"{res['Driver']['givenName']} {res['Driver']['familyName']}",
            "team": info.get("team_name") or res["Constructor"]["name"],
            "color": "#" + (info.get("team_colour") or "888888").upper(),
            "grid": int(res["grid"]),
            "finish": int(res["position"]),
            "status": res["status"],
            "actual_strategy": {"stints": [
                {"compound": s["compound"] or "UNKNOWN", "start_lap": s["lap_start"],
                 "end_lap": min(s["lap_end"], done), "tyre_age_start": s["tyre_age_at_start"] or 0}
                for s in my_stints if s["lap_start"] <= done
            ]},
            "laps": lap_rows,
        })

    total_laps = max(len(d["laps"]) for d in drivers)
    outline, sector_marks = track_geometry(key, all_laps)
    outline_n, pit_n = normalise(outline, pit_lane(key, pits, outline))
    rotation = 0.0
    if meeting.get("circuit_info_url"):
        try:
            rotation = float(fetch(meeting["circuit_info_url"]).get("rotation", 0.0))
        except (urllib.error.URLError, AttributeError, ValueError):
            pass
    track = {"outline": outline_n, "rotation_deg": rotation, "sector_marks": sector_marks}
    if pit_n:
        track["pit_lane"] = pit_n

    race_id = f"{season}-{rnd}-{country.lower().replace(' ', '-')}"
    race = {
        "schema_version": 0,
        "id": race_id,
        "season": season,
        "round": rnd,
        "name": event["raceName"],
        "total_laps": total_laps,
        "track": track,
        "drivers": drivers,
        "neutralisations": neutralisations(openf1("race_control", session_key=key), total_laps),
        "model": {**PLACEHOLDER_MODEL, "driver_pace_s": {d["code"]: 0.0 for d in drivers}},
    }
    entry = {"id": race_id, "season": season, "round": rnd, "name": event["raceName"],
             "country": event["Circuit"]["Location"]["country"], "date": event["date"]}
    return race, entry


def main(argv: list[str]) -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    index_path = OUT_DIR / "index.json"
    index = {e["id"]: e for e in json.loads(index_path.read_text())} if index_path.exists() else {}
    for spec in argv or DEFAULT_RACES:
        season, country = spec.split(":", 1)
        race, entry = build_race(int(season), country)
        (OUT_DIR / f"{race['id']}.json").write_text(json.dumps(race, separators=(",", ":")) + "\n")
        index[entry["id"]] = entry
        print(f"wrote {race['id']}: {race['total_laps']} laps, {len(race['drivers'])} drivers, "
              f"pit_lane={'pit_lane' in race['track']}, neutralisations={race['neutralisations']}")
    ordered = sorted(index.values(), key=lambda e: (e["season"], e["round"]))
    index_path.write_text(json.dumps(ordered, indent=2) + "\n")


if __name__ == "__main__":
    main(sys.argv[1:])
