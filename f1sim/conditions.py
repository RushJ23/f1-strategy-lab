"""What happened in a race that the model handles, only partly handles, or cannot handle.

``assess`` turns a race into facts, warnings (shown in the app) and, for races the simulator would
misrepresent, a refusal. The policy table is in the README ("Race conditions").
"""

from __future__ import annotations

from dataclasses import dataclass, field

from .ingest import RaceData

WET = ("INTERMEDIATE", "WET")
WET_REFUSE_FRAC = 0.10  # share of all race laps run on intermediates or wets
RAIN_WARN_FRAC = 0.10  # share of weather samples with rain, on a race run on slicks
HEAVY_DNF_FRAC = 0.25  # share of starters that did not take the flag
MIN_FINISHERS = 10  # the gap metric and the fit need at least a top 10
MIN_GREEN_FRAC = 0.50  # share of race laps under green
PENALTY_SHIFT_S = 1.0  # official gap minus on-track gap that counts as a post-race time penalty


class RaceRefused(RuntimeError):
    """The race cannot be represented honestly by the dry-race model."""


@dataclass
class Conditions:
    facts: dict = field(default_factory=dict)
    warnings: list[str] = field(default_factory=list)
    refusal: str | None = None

    def to_dict(self) -> dict:
        return {**self.facts, "warnings": self.warnings}


def _laps(ns: list[dict]) -> str:
    return ", ".join(str(n["start_lap"]) if n["start_lap"] == n["end_lap"] else f"{n['start_lap']}-{n['end_lap']}"
                     for n in ns)


def post_race_penalties(race: RaceData) -> list[dict]:
    """Drivers whose official gap to the winner is larger than the one their lap times add up to."""
    cum = race.laps.groupby("driver")["time_s"].sum()
    winner = next((d for d in race.drivers if d["finish"] == 1), None)
    if winner is None or winner["code"] not in cum:
        return []
    track = sorted((d for d in race.drivers if d["scored"] and d["laps_completed"] == race.total_laps),
                   key=lambda d: cum[d["code"]])
    out = []
    for pos, d in enumerate(track, start=1):
        if d["gap_s"] is None:
            continue
        shift = d["gap_s"] - (cum[d["code"]] - cum[winner["code"]])
        if shift > PENALTY_SHIFT_S:
            out.append({"driver": d["code"], "seconds": round(float(shift)), "on_track": pos, "official": d["finish"]})
    return out


def assess(race: RaceData) -> Conditions:
    c = Conditions()
    laps, total = race.laps, race.total_laps
    starters = len(race.drivers)
    finishers = sum(1 for d in race.drivers if d["scored"])
    wet = laps[laps["compound"].isin(WET)]
    wet_frac = float(len(wet) / max(len(laps), 1))
    status = race.lap_status()
    reds = [n for n in race.neutralisations if n["type"] == "RED"]
    scs = [n for n in race.neutralisations if n["type"] == "SC"]
    vscs = [n for n in race.neutralisations if n["type"] == "VSC"]
    early_red = [n for n in reds if n["start_lap"] <= 2]
    mid_red = [n for n in reds if n["start_lap"] > 2]
    penalties = post_race_penalties(race)
    dsq = [d["code"] for d in race.drivers if "disqualified" in d["status"].lower()]
    rain = race.meta.get("rain_frac")
    c.facts = {
        "wet_lap_frac": round(wet_frac, 3),
        "rain_frac": rain,
        "safety_cars": len(scs), "vscs": len(vscs),
        "red_flag_laps": [n["start_lap"] for n in reds],
        "sprint_weekend": bool(race.meta.get("sprint")),
        "starters": starters, "finishers": finishers,
        "penalties_announced": race.meta.get("penalties_announced"),
        "post_race_penalties": penalties,
        "disqualified": dsq,
    }

    # --- refusals: the dry model would be wrong about the whole race ---------------------------------
    green_frac = sum(s == "G" for s in status) / max(total, 1)
    if wet_frac >= WET_REFUSE_FRAC:
        c.refusal = (f"wet race: {wet_frac:.0%} of laps were run on intermediate or wet tyres "
                     f"(limit {WET_REFUSE_FRAC:.0%}); the model has no wet-tyre or crossover behaviour")
    elif len(mid_red) >= 2:
        c.refusal = (f"{len(mid_red)} mid-race red flags (laps {_laps(mid_red)}): the stoppages, free tyre "
                     "changes and restarts are not simulated, so too little of the race would be")
    elif finishers < MIN_FINISHERS:
        c.refusal = (f"only {finishers} of {starters} cars took the flag (minimum {MIN_FINISHERS}): too few "
                     "to fit the model or to score it")
    elif green_frac < MIN_GREEN_FRAC:
        c.refusal = (f"only {green_frac:.0%} of laps were under green (minimum {MIN_GREEN_FRAC:.0%}): too few "
                     "racing laps to fit the model")
    if c.refusal:
        return c

    # --- warnings: supported, but something in the real race is not in the simulation -----------------
    if len(wet):
        c.warnings.append(
            f"{len(wet)} laps on intermediate or wet tyres ({wet['driver'].nunique()} drivers, "
            f"laps {int(wet['lap'].min())}-{int(wet['lap'].max())}) are not modelled: they are simulated at dry pace")
    elif rain is not None and rain >= RAIN_WARN_FRAC:
        c.warnings.append(f"Rain fell during {rain:.0%} of the race, run on slick tyres: the damp track is not modelled")
    for n in early_red:
        c.warnings.append(f"Red flag on lap {n['start_lap']} is not simulated: the stoppage and the standing restart are missing, the start is replayed once")
    for n in mid_red:
        ended = n["end_lap"] >= total - 1
        c.warnings.append(
            f"Red flag on lap {n['start_lap']} is not simulated"
            + (": the race was not restarted" if ended else
               ": the stoppage, free tyre change and standing restart are replayed as a safety car, so what-ifs "
               "that cross it are unreliable"))
    dnf = starters - finishers
    if dnf / max(starters, 1) >= HEAVY_DNF_FRAC:
        c.warnings.append(f"Heavy attrition: {dnf} of {starters} cars did not take the flag; retirements are "
                          "replayed as they happened and fit quality rests on few cars")
    for p in penalties:
        moved = f" (P{p['on_track']} on track, P{p['official']} classified)" if p["on_track"] != p["official"] else ""
        c.warnings.append(f"{p['driver']}: {p['seconds']} s post-race time penalty{moved} is in the official "
                          "result but not in the simulation")
    if dsq:
        c.warnings.append(f"Disqualified after the race: {', '.join(dsq)}; they are missing from the official order the fit badge is scored against")
    return c
