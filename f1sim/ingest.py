"""Race data ingest from OpenF1 + Jolpica-F1 (Ergast-compatible), cached on disk.

FastF1's live-timing archive needs an F1 account since 2026, so we use the two free
public APIs instead:

* Jolpica: official lap times + positions per lap, pit stops, grid/results/status, qualifying.
* OpenF1: stints (compound, tyre age), race control (SC/VSC/red), driver colours,
  car location samples for the track outline.

Raw responses are cached under ``.cache/http`` (gitignored); nothing here runs in CI.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import pandas as pd

CACHE_DIR = Path(os.environ.get("F1SIM_CACHE", ".cache"))
OPENF1 = "https://api.openf1.org/v1"
JOLPICA = "https://api.jolpi.ca/ergast/f1"
_MIN_INTERVAL = {"api.openf1.org": 2.2, "api.jolpi.ca": 0.6}
_last_call: dict[str, float] = {}
_written: list[Path] = []  # cache files written by this process, so a failed `add` can take them back
RACE_CACHE_VERSION = 3  # bump when RaceData gains fields that old processed caches lack


class DataNotReady(RuntimeError):
    """The race has not happened yet, or one of the APIs has not published all of it."""


def forget_new_cache() -> None:
    """Delete the cache files written by this process (a half-published race must not be cached)."""
    while _written:
        _written.pop().unlink(missing_ok=True)


def http_json(url: str, allow_404: bool = False, cache: bool = True, refresh: bool = False):
    """GET a JSON document with an on-disk cache, polite throttling and 429 retries.

    ``refresh`` skips the cached copy and overwrites it (for lists that grow during a season).
    """
    path = CACHE_DIR / "http" / (hashlib.sha1(url.encode()).hexdigest() + ".json.gz")
    if cache and not refresh and path.exists():
        with gzip.open(path, "rt") as fh:
            return json.load(fh)
    host = urllib.parse.urlparse(url).netloc
    for attempt in range(8):
        wait = _MIN_INTERVAL.get(host, 0.5) - (time.time() - _last_call.get(host, 0.0))
        if wait > 0:
            time.sleep(wait)
        _last_call[host] = time.time()
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "f1sim/0.1"})
            with urllib.request.urlopen(req, timeout=60) as resp:
                data = json.loads(resp.read().decode())
            break
        except urllib.error.HTTPError as err:
            if err.code == 404 and allow_404:
                data = []
                break
            if err.code in (429, 500, 502, 503, 504) and attempt < 7:
                time.sleep(5 * (attempt + 1))
                continue
            raise
    if not cache:
        return data
    path.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(path, "wt") as fh:
        json.dump(data, fh)
    _written.append(path)
    return data


def _jolpica_all(path: str, table: str, inner: str) -> list[dict]:
    """Fetch every page of a Jolpica race-scoped endpoint and merge the inner lists."""
    out: list[dict] = []
    offset = 0
    while True:
        doc = http_json(f"{JOLPICA}/{path}.json?limit=100&offset={offset}")["MRData"]
        races = doc["RaceTable"]["Races"]
        if races:
            out.extend(races[0].get(inner, []))
        offset += 100
        if offset >= int(doc["total"]):
            return out


def _lap_seconds(text: str) -> float:
    parts = text.split(":")
    secs = float(parts[-1])
    if len(parts) >= 2:
        secs += 60 * int(parts[-2])
    if len(parts) == 3:
        secs += 3600 * int(parts[0])
    return secs


@dataclass
class RaceData:
    """Everything observed about one race, in simulator-friendly form."""

    season: int
    round: int
    name: str
    slug: str
    country: str
    date: str
    total_laps: int
    drivers: list[dict]  # code, number, name, team, color, grid, finish, status, laps_completed, classified, scored, gap_s
    laps: pd.DataFrame  # driver, lap, time_s, position, compound, tyre_age, stint, pit_in, pit_out
    neutralisations: list[dict]  # type, start_lap, end_lap, start_time_s
    quali_s: dict[str, float] = field(default_factory=dict)  # best qualifying lap per driver
    outline: list[list[float]] = field(default_factory=list)
    pit_lane_s: dict[str, list[float]] = field(default_factory=dict)  # pit-lane durations
    # sprint (bool), rain_frac (share of weather samples with rain during the race),
    # penalties_announced (race-control count), session_key, cache_version. Read by f1sim.conditions.
    meta: dict = field(default_factory=dict)

    @property
    def id(self) -> str:
        return f"{self.season}-{self.round:02d}-{self.slug}"

    def driver(self, code: str) -> dict:
        return next(d for d in self.drivers if d["code"] == code)

    def strategies(self) -> dict[str, list[dict]]:
        """Actual strategy per driver: list of stints (compound, start_lap, end_lap, tyre_age_start)."""
        out: dict[str, list[dict]] = {}
        for code, grp in self.laps.groupby("driver", sort=False):
            stints = []
            for _, st in grp.groupby("stint"):
                stints.append(
                    {
                        "compound": str(st["compound"].iloc[0]),
                        "start_lap": int(st["lap"].min()),
                        "end_lap": int(st["lap"].max()),
                        "tyre_age_start": int(st["tyre_age"].iloc[0]) - 1,
                    }
                )
            out[str(code)] = stints
        for d in self.drivers:
            out.setdefault(d["code"], [])
        return out

    def lap_status(self) -> list[str]:
        """Per race lap (index 0 = lap 1): 'G', 'SC', 'VSC' or 'RED'."""
        status = ["G"] * self.total_laps
        for n in self.neutralisations:
            for lap in range(n["start_lap"], n["end_lap"] + 1):
                if 1 <= lap <= self.total_laps:
                    status[lap - 1] = n["type"]
        return status

    # -- (de)serialisation, used for the cache and for offline test fixtures -------------
    def to_dict(self) -> dict:
        d = {k: getattr(self, k) for k in self.__dataclass_fields__ if k != "laps"}
        d["laps"] = {c: self.laps[c].tolist() for c in self.laps.columns}
        return d

    @classmethod
    def from_dict(cls, d: dict) -> RaceData:
        d = dict(d)
        d["laps"] = pd.DataFrame(d["laps"])
        return cls(**d)

    def save(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        with gzip.open(path, "wt") as fh:
            json.dump(self.to_dict(), fh, separators=(",", ":"))

    @classmethod
    def load(cls, path: Path) -> RaceData:
        with gzip.open(path, "rt") as fh:
            return cls.from_dict(json.load(fh))


def _neutralisations(messages: list[dict], total_laps: int, t0: pd.Timestamp | None = None) -> list[dict]:
    """Turn race-control messages into SC / VSC / RED lap ranges (leader laps, inclusive).

    ``start_time_s`` is the race time (s after lights out) of the deployment message, when known.
    """
    out: list[dict] = []
    open_: dict[str, int] = {}
    when: dict[str, float | None] = {}

    def stamp(kind: str, m: dict) -> None:
        if kind not in when:
            when[kind] = None if t0 is None else round((pd.Timestamp(m["date"]) - t0).total_seconds(), 1)

    for m in messages:
        text = (m.get("message") or "").upper()
        lap = m.get("lap_number")
        if lap is None:
            continue
        lap = int(lap)
        if "VIRTUAL SAFETY CAR DEPLOYED" in text or text.startswith("VSC DEPLOYED"):
            open_["VSC"] = lap
            stamp("VSC", m)
        elif ("VIRTUAL SAFETY CAR ENDING" in text or "VSC ENDING" in text) and "VSC" in open_:
            out.append({"type": "VSC", "start_lap": open_.pop("VSC"), "end_lap": lap, "start_time_s": when.pop("VSC")})
        elif "SAFETY CAR DEPLOYED" in text:
            open_.pop("VSC", None)  # a VSC upgraded to a full SC
            when.pop("VSC", None)
            open_.setdefault("SC", lap)
            stamp("SC", m)
        elif "SAFETY CAR IN THIS LAP" in text and "SC" in open_:
            out.append({"type": "SC", "start_lap": open_.pop("SC"), "end_lap": lap, "start_time_s": when.pop("SC")})
        elif "RED FLAG" in text and m.get("flag") == "RED":
            out.append({"type": "RED", "start_lap": lap, "end_lap": lap, "start_time_s": None})
    for kind, start in open_.items():  # still out at the flag
        out.append({"type": kind, "start_lap": start, "end_lap": total_laps, "start_time_s": when.get(kind)})
    return sorted(out, key=lambda n: n["start_lap"])


def _outline(session_key: int, number: int, t0: str, t1: str, n_points: int = 600) -> list[list[float]]:
    """One lap of car positions, resampled by arc length and normalised to the unit box."""
    q = urllib.parse.quote
    url = f"{OPENF1}/location?session_key={session_key}&driver_number={number}&date>={q(t0)}&date<={q(t1)}"
    for refresh in (False, True):  # a cached copy may predate a corrected feed: ask OpenF1 once more
        pts = np.array([[p["x"], p["y"]] for p in http_json(url, allow_404=True, refresh=refresh)], dtype=float).reshape(-1, 2)
        n_raw = len(pts)
        pts = pts[np.r_[True, np.any(np.diff(pts, axis=0) != 0, axis=1)]] if n_raw else pts
        # a frozen feed (the same position repeated) would draw the circuit as a coarse polygon
        if n_raw >= 50 and len(pts) >= 0.5 * n_raw:
            break
    else:
        return []
    closed = np.vstack([pts, pts[:1]])
    seg = np.hypot(*np.diff(closed, axis=0).T)
    s = np.r_[0.0, np.cumsum(seg)]
    grid = np.linspace(0.0, s[-1], n_points, endpoint=False)
    xy = np.c_[np.interp(grid, s, closed[:, 0]), np.interp(grid, s, closed[:, 1])]
    xy -= xy.min(axis=0)
    xy /= xy.max()
    xy[:, 1] = xy[:, 1].max() - xy[:, 1]  # screen coordinates: y grows downwards
    return [[round(float(x), 4), round(float(y), 4)] for x, y in xy]


def load_race(season: int, round_: int, refresh: bool = False) -> RaceData:
    """Load one race (from the processed cache if present, else from the APIs)."""
    cache = CACHE_DIR / "races" / f"{season}-{round_:02d}.json.gz"
    if cache.exists() and not refresh:
        race = RaceData.load(cache)
        if race.meta.get("cache_version") == RACE_CACHE_VERSION:
            return race
    before = len(_written)
    try:
        race = _fetch_race(season, round_)
    except DataNotReady:
        # a half-published race must be fetched again next time, by any command
        while len(_written) > before:
            _written.pop().unlink(missing_ok=True)
        raise
    race.save(cache)
    _written.append(cache)
    return race


def _fetch_race(season: int, round_: int) -> RaceData:
    base = f"{season}/{round_}"
    found = http_json(f"{JOLPICA}/{base}/results.json?limit=100")["MRData"]["RaceTable"]["Races"]
    if not found or not found[0].get("Results"):
        raise DataNotReady(f"{season} round {round_}: no race result published yet (Jolpica)")
    doc = found[0]
    results = doc["Results"]
    name, date = doc["raceName"], doc["date"]
    country = doc["Circuit"]["Location"]["country"]
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower().replace("grand prix", "")).strip("-")
    id2code = {r["Driver"]["driverId"]: r["Driver"]["code"] for r in results}
    total_laps = max(int(r["laps"]) for r in results)

    # --- Jolpica: lap times + positions, pit stops, qualifying ---------------------------
    rows = []
    for lap in _jolpica_all(f"{base}/laps", "RaceTable", "Laps"):
        for t in lap["Timings"]:
            rows.append((id2code[t["driverId"]], int(lap["number"]), _lap_seconds(t["time"]), int(t["position"])))
    laps = pd.DataFrame(rows, columns=["driver", "lap", "time_s", "position"])
    if laps.empty or laps["lap"].max() < total_laps:
        raise DataNotReady(f"{season} round {round_}: lap times not fully published yet "
                           f"({0 if laps.empty else int(laps['lap'].max())} of {total_laps} laps on Jolpica)")
    seen = laps.groupby("driver")["lap"].agg(["count", "max"])
    gaps = sorted(seen.index[seen["count"] != seen["max"]])
    if gaps:
        raise DataNotReady(f"{season} round {round_}: lap times missing mid-race for {', '.join(gaps)} (Jolpica)")
    pits = _jolpica_all(f"{base}/pitstops", "RaceTable", "PitStops")
    quali = http_json(f"{JOLPICA}/{base}/qualifying.json?limit=100")["MRData"]["RaceTable"]["Races"]
    quali_s: dict[str, float] = {}
    for q in quali[0]["QualifyingResults"] if quali else []:
        times = [_lap_seconds(q[k]) for k in ("Q1", "Q2", "Q3") if q.get(k)]
        if times:
            quali_s[q["Driver"]["code"]] = min(times)

    # --- OpenF1: session, drivers, stints, race control ----------------------------------
    def days_off(s: dict) -> int:
        return abs((pd.Timestamp(s["date_start"]).tz_localize(None) - pd.Timestamp(date)).days)

    url = f"{OPENF1}/sessions?year={season}&session_name=Race"
    sessions = http_json(url)
    if not sessions or min(map(days_off, sessions)) > 1:
        sessions = http_json(url, refresh=True)  # the cached list may predate this race
    session = min(sessions, key=days_off) if sessions else None
    if session is None or days_off(session) > 1:
        raise DataNotReady(f"{season} round {round_}: no OpenF1 race session near {date} yet")
    key = session["session_key"]
    of1_drivers = {d["driver_number"]: d for d in http_json(f"{OPENF1}/drivers?session_key={key}")}
    num2code = {n: d["name_acronym"] for n, d in of1_drivers.items()}
    stints = http_json(f"{OPENF1}/stints?session_key={key}")
    control = http_json(f"{OPENF1}/race_control?session_key={key}")
    of1_laps = http_json(f"{OPENF1}/laps?session_key={key}")

    laps["compound"] = "UNKNOWN"
    laps["tyre_age"] = 0
    laps["stint"] = 0
    for st in sorted(stints, key=lambda s: (s["driver_number"], s["stint_number"])):
        code = num2code.get(st["driver_number"])
        if code is None or st.get("lap_start") is None or st.get("lap_end") is None:
            continue
        mask = (laps["driver"] == code) & laps["lap"].between(st["lap_start"], st["lap_end"])
        laps.loc[mask, "compound"] = (st.get("compound") or "UNKNOWN").upper()
        laps.loc[mask, "tyre_age"] = laps.loc[mask, "lap"] - st["lap_start"] + 1 + int(st.get("tyre_age_at_start") or 0)
        laps.loc[mask, "stint"] = int(st["stint_number"])
    laps = laps.sort_values(["driver", "lap"]).reset_index(drop=True)
    if (laps["compound"] == "UNKNOWN").mean() > 0.05:
        raise DataNotReady(f"{season} round {round_}: tyre stints not fully published yet "
                           f"({(laps['compound'] == 'UNKNOWN').mean():.0%} of laps have no compound on OpenF1)")
    # Stint boundaries are the source of truth for pit laps (a stop on lap L = stint ends on L).
    nxt = laps.groupby("driver")["stint"].shift(-1)
    prv = laps.groupby("driver")["stint"].shift(1)
    laps["pit_in"] = nxt.notna() & (nxt != laps["stint"])
    laps["pit_out"] = prv.notna() & (prv != laps["stint"])

    pit_lane_s: dict[str, list[float]] = {}
    for p in pits:
        try:
            pit_lane_s.setdefault(id2code[p["driverId"]], []).append(_lap_seconds(p["duration"]))
        except (KeyError, ValueError):
            continue

    winner_time = None
    drivers = []
    for r in results:
        code = r["Driver"]["code"]
        number = int(r["number"])
        o = of1_drivers.get(number, {})
        millis = int(r["Time"]["millis"]) / 1000.0 if "Time" in r else None
        if r["position"] == "1":
            winner_time = millis
        classified = r["positionText"].isdigit()
        drivers.append(
            {
                "code": code,
                "number": number,
                "name": f"{r['Driver']['givenName']} {r['Driver']['familyName']}",
                "team": o.get("team_name") or r["Constructor"]["name"],
                "color": "#" + (o.get("team_colour") or "888888"),
                "grid": int(r["grid"]),
                "finish": int(r["position"]),
                "status": r["status"],
                "laps_completed": int(r["laps"]),
                "classified": classified,
                # scored = took the flag. Drivers classified under the 90 % rule after retiring count as DNFs.
                "scored": classified and int(r["laps"]) >= 0.95 * total_laps,
                "gap_s": millis,
            }
        )
    for d in drivers:  # official gap to the winner; None for lapped / unclassified cars
        lapped = d["laps_completed"] < total_laps
        d["gap_s"] = None if d["gap_s"] is None or winner_time is None or lapped else round(d["gap_s"] - winner_time, 3)

    # --- track outline from a clean mid-race lap of the winner ---------------------------
    outline: list[list[float]] = []
    win = next(d for d in drivers if d["finish"] == 1)
    lights = [pd.Timestamp(x["date_start"]) for x in of1_laps if x["lap_number"] == 1 and x.get("date_start")]
    neutral = _neutralisations(control, total_laps, min(lights) if lights else None)
    bad = {lap for n in neutral for lap in range(n["start_lap"] - 1, n["end_lap"] + 2)}
    wl = laps[(laps["driver"] == win["code"]) & ~laps["pit_in"] & ~laps["pit_out"] & ~laps["lap"].isin(bad)]
    wl = wl[wl["lap"] > 3]
    starts = {x["lap_number"]: x["date_start"] for x in of1_laps if x["driver_number"] == win["number"] and x.get("date_start")}
    if len(wl):
        lap = int(wl.sort_values("time_s").iloc[len(wl) // 4]["lap"])
        if lap in starts:
            t0 = pd.Timestamp(starts[lap])
            t1 = t0 + pd.Timedelta(seconds=float(wl[wl["lap"] == lap]["time_s"].iloc[0]))
            outline = _outline(key, win["number"], t0.strftime("%Y-%m-%dT%H:%M:%S.%f"), t1.strftime("%Y-%m-%dT%H:%M:%S.%f"))

    if not outline:
        raise DataNotReady(f"{season} round {round_}: no usable car positions for the track outline yet (OpenF1: none, or too coarse to draw the circuit)")

    schedule = http_json(f"{JOLPICA}/{base}.json")["MRData"]["RaceTable"]["Races"]
    weather = http_json(f"{OPENF1}/weather?session_key={key}", allow_404=True) or []
    if lights:
        t0 = min(lights)
        t1 = t0 + pd.Timedelta(seconds=float(laps.groupby("driver")["time_s"].sum().max()))
        weather = [w for w in weather if t0 <= pd.Timestamp(w["date"]) <= t1]
    announced = {m["message"] for m in control
                 if re.search(r"TIME PENALTY FOR CAR", (m.get("message") or "").upper())
                 and "SERVED" not in m["message"].upper()}
    meta = {
        "cache_version": RACE_CACHE_VERSION,
        "session_key": key,
        "sprint": bool(schedule and "Sprint" in schedule[0]),
        "rain_frac": round(float(np.mean([bool(w.get("rainfall")) for w in weather])), 3) if weather else None,
        "penalties_announced": len(announced),
    }
    return RaceData(
        season=season, round=round_, name=name, slug=slug, country=country, date=date, total_laps=total_laps,
        drivers=drivers, laps=laps, neutralisations=neutral, quali_s=quali_s, outline=outline, pit_lane_s=pit_lane_s,
        meta=meta,
    )
