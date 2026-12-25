"""`f1sim add` on the offline fixture: index update, idempotency, refusals, warnings, unpublished data."""

import copy
import datetime as dt
import json

import pytest

from f1sim import add as add_mod
from f1sim import ingest
from f1sim.__main__ import main
from f1sim.add import add_race, badge, find_race, latest_round
from f1sim.conditions import RaceRefused, assess
from f1sim.export import check_export
from f1sim.ingest import DataNotReady

LANE = [[0.5 + i / 1000, 0.5] for i in range(60)]


def lane(doc):
    return LANE


def run(race, out, **kw):
    return add_race(race.season, race.round, out, fixture_dir=None, loader=lambda s, r: race, pit_lane=lane,
                    n_sims=60, **kw)


def variant(race, **changes):
    out = copy.deepcopy(race)
    for k, v in changes.items():
        setattr(out, k, v)
    return out


def test_add_writes_race_fit_conditions_and_index(race, tmp_path):
    res = run(race, tmp_path)
    doc = json.loads((tmp_path / "2023-02-saudi-arabian.json").read_text())
    check_export(doc)
    assert not res["replaced"]
    assert doc["track"]["pit_lane"] == LANE
    assert doc["fit"]["badge"] in ("good", "fair", "poor")
    assert set(doc["fit"]) == {"badge", "pos_err_median", "rho", "gap_err_median_s", "n_scored", "sims"}
    assert doc["fit"]["badge"] == badge(doc["fit"]["pos_err_median"], doc["fit"]["rho"], doc["fit"]["gap_err_median_s"])
    assert doc["conditions"]["safety_cars"] == 1 and doc["conditions"]["red_flag_laps"] == []
    index = json.loads((tmp_path / "index.json").read_text())
    assert [e["id"] for e in index] == ["2023-02-saudi-arabian"]
    assert index[0]["fit"]["badge"] == doc["fit"]["badge"]
    assert index[0]["warnings"] == doc["conditions"]["warnings"]
    assert sorted(p.name for p in tmp_path.iterdir()) == ["2023-02-saudi-arabian.json", "index.json"]


def test_add_is_idempotent_and_replaces(race, tmp_path):
    run(race, tmp_path)
    before = {p.name: p.read_bytes() for p in tmp_path.iterdir()}
    res = run(race, tmp_path)
    assert res["replaced"]
    assert {p.name: p.read_bytes() for p in tmp_path.iterdir()} == before


def test_index_stays_sorted_without_duplicates(race, tmp_path):
    rows = [{"id": "2024-01-bahrain", "season": 2024, "round": 1, "name": "B", "country": "B", "date": "2024-03-02"},
            {"id": "2023-01-bahrain", "season": 2023, "round": 1, "name": "B", "country": "B", "date": "2023-03-05"},
            # same season and round under an old id: must be replaced, not kept beside the new row
            {"id": "2023-02-jeddah", "season": 2023, "round": 2, "name": "old", "country": "S", "date": "2023-03-19"}]
    (tmp_path / "index.json").write_text(json.dumps(rows))
    run(race, tmp_path)
    run(race, tmp_path)
    index = json.loads((tmp_path / "index.json").read_text())
    assert [e["id"] for e in index] == ["2023-01-bahrain", "2023-02-saudi-arabian", "2024-01-bahrain"]


def wet(race, frac):
    out = copy.deepcopy(race)
    n = int(len(out.laps) * frac)
    out.laps.loc[out.laps.sort_values(["lap", "driver"]).index[:n], "compound"] = "INTERMEDIATE"
    return out


def reds(race, *laps):
    extra = [{"type": "RED", "start_lap": lap, "end_lap": lap, "start_time_s": None} for lap in laps]
    return variant(race, neutralisations=race.neutralisations + extra)


def few_finishers(race, n):
    out = copy.deepcopy(race)
    for d in sorted(out.drivers, key=lambda d: d["finish"])[n:]:
        d["scored"] = False
    return out


@pytest.mark.parametrize("make, message", [
    (lambda r: wet(r, 0.4), "wet race"),
    (lambda r: reds(r, 20, 35), "2 mid-race red flags"),
    (lambda r: few_finishers(r, 8), "only 8 of 20 cars took the flag"),
])
def test_refused_races_write_nothing(race, tmp_path, make, message):
    with pytest.raises(RaceRefused, match=message):
        run(make(race), tmp_path)
    assert list(tmp_path.iterdir()) == []


def test_refusal_keeps_an_existing_race_untouched(race, tmp_path):
    run(race, tmp_path)
    before = {p.name: p.read_bytes() for p in tmp_path.iterdir()}
    with pytest.raises(RaceRefused):
        run(wet(race, 0.4), tmp_path)
    assert {p.name: p.read_bytes() for p in tmp_path.iterdir()} == before


def test_warnings_for_conditions_that_are_not_simulated(race):
    assert assess(race).warnings == []  # one safety car, dry, no penalties: fully supported
    text = lambda r: " | ".join(assess(r).warnings)
    assert "Red flag on lap 1 is not simulated" in text(reds(race, 1))
    assert "Red flag on lap 34 is not simulated" in text(reds(race, 34))
    assert assess(reds(race, 34)).refusal is None
    assert "the race was not restarted" in text(reds(race, race.total_laps))
    assert "laps on intermediate or wet tyres" in text(wet(race, 0.03))
    assert "Rain fell during 30% of the race" in text(variant(race, meta={"rain_frac": 0.3}))
    assert "Heavy attrition: 6 of 20" in text(few_finishers(race, 14))
    assert assess(variant(race, meta={"sprint": True})).facts["sprint_weekend"] is True

    pen = copy.deepcopy(race)
    second = next(d for d in pen.drivers if d["finish"] == 2)
    second["gap_s"] += 10.0
    assert f"{second['code']}: 10 s post-race time penalty" in text(pen)
    dsq = copy.deepcopy(race)
    dsq.drivers[-1].update(status="Disqualified", scored=False)
    assert f"Disqualified after the race: {dsq.drivers[-1]['code']}" in text(dsq)


def test_warnings_reach_the_race_file_and_the_index(race, tmp_path):
    run(reds(race, 34), tmp_path)
    doc = json.loads((tmp_path / "2023-02-saudi-arabian.json").read_text())
    index = json.loads((tmp_path / "index.json").read_text())
    assert doc["conditions"]["red_flag_laps"] == [34]
    assert any("Red flag on lap 34" in w for w in index[0]["warnings"])


def test_unpublished_race_fails_clearly_and_leaves_no_files(tmp_path, monkeypatch):
    cache = tmp_path / "cache"
    monkeypatch.setattr(ingest, "CACHE_DIR", cache)
    monkeypatch.setattr(ingest, "_MIN_INTERVAL", {})

    class Empty:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            return json.dumps({"MRData": {"total": "0", "RaceTable": {"Races": []}}}).encode()

    monkeypatch.setattr("urllib.request.urlopen", lambda *a, **k: Empty())
    out = tmp_path / "out"
    out.mkdir()
    with pytest.raises(DataNotReady, match="no race result published yet"):
        add_race(2031, 4, out, fixture_dir=None, pit_lane=lane)
    assert list(out.iterdir()) == []
    assert not list(cache.rglob("*.json.gz"))  # the empty answer is not cached: the next attempt asks again


def test_missing_pit_lane_is_a_visible_warning(race, tmp_path):
    add_race(2023, 2, tmp_path, fixture_dir=None, loader=lambda s, r: race, pit_lane=lambda doc: [], n_sims=20)
    doc = json.loads((tmp_path / "2023-02-saudi-arabian.json").read_text())
    assert "pit_lane" not in doc["track"]
    assert any("No pit-lane path" in w for w in json.loads((tmp_path / "index.json").read_text())[0]["warnings"])


SCHEDULE = [
    {"season": "2026", "round": "22", "raceName": "Qatar Grand Prix", "date": "2026-11-29",
     "Circuit": {"circuitName": "Lusail International Circuit", "Location": {"locality": "Lusail", "country": "Qatar"}}},
    {"season": "2026", "round": "23", "raceName": "Abu Dhabi Grand Prix", "date": "2026-12-06",
     "Circuit": {"circuitName": "Yas Marina Circuit", "Location": {"locality": "Abu Dhabi", "country": "UAE"}}},
]


def test_latest_and_named_race(monkeypatch):
    monkeypatch.setattr(add_mod, "_schedule", lambda season: SCHEDULE if str(season) == "2026" else [])
    assert latest_round(dt.date(2026, 12, 26)) == (2026, 23)
    assert latest_round(dt.date(2026, 12, 5)) == (2026, 22)  # the day before Abu Dhabi
    assert latest_round(dt.date(2027, 2, 1)) == (2026, 23)  # off-season: falls back to last year
    with pytest.raises(DataNotReady):
        latest_round(dt.date(2029, 1, 1))
    assert find_race("abu dhabi 2026") == (2026, 23)
    assert find_race("2026 Qatar GP") == (2026, 22)
    assert find_race("yas marina 2026") == (2026, 23)
    with pytest.raises(ValueError, match="matches 0 races"):
        find_race("monza 2026")
    with pytest.raises(ValueError, match="needs a season"):
        find_race("abu dhabi")


def test_badge_thresholds():
    assert badge(1.5, 0.80, 10.0) == "good"
    assert badge(2.0, 0.80, 10.0) == "fair"
    assert badge(1.0, 0.70, 20.0) == "fair"
    assert badge(1.0, 0.69, 5.0) == "poor"
    assert badge(1.0, 0.95, float("nan")) == "poor"


def test_cli(race, tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(add_mod, "load_race", lambda s, r: race)
    monkeypatch.setattr(add_mod, "pit_lane_path", lane)
    md = tmp_path / "pr.md"
    out = tmp_path / "races"
    main(["add", "2023", "2", "--out", str(out), "--summary-md", str(md)])
    printed = capsys.readouterr().out
    assert "Added 2023-02-saudi-arabian" in printed and "Model fit" in printed and "Warnings   none" in printed
    assert "Model fit quality:" in md.read_text() and "| Median position error |" in md.read_text()
    main(["add", "2023", "2", "--out", str(out)])
    assert "Replaced 2023-02-saudi-arabian" in capsys.readouterr().out
    before = (out / "2023-02-saudi-arabian.json").stat().st_mtime_ns
    main(["add", "2023", "2", "--out", str(out), "--if-missing"])
    assert "already in the app" in capsys.readouterr().out
    assert (out / "2023-02-saudi-arabian.json").stat().st_mtime_ns == before

    monkeypatch.setattr(add_mod, "load_race", lambda s, r: wet(race, 0.5))
    with pytest.raises(SystemExit) as exc:
        main(["add", "2023", "2", "--out", str(tmp_path / "other")])
    assert "REFUSED" in str(exc.value) and "wet race" in str(exc.value)
    assert not (tmp_path / "other").exists()
    with pytest.raises(SystemExit):
        main(["add", "2023", "2", "--latest"])


def test_refresh_replaces_a_stale_cached_list(tmp_path, monkeypatch):
    """A session list cached before a race was published must not block that race forever."""
    monkeypatch.setattr(ingest, "CACHE_DIR", tmp_path)
    monkeypatch.setattr(ingest, "_MIN_INTERVAL", {})
    replies = iter([b'[{"session_key": 1}]', b'[{"session_key": 1}, {"session_key": 2}]'])

    class Reply:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def read(self):
            return next(replies)

    monkeypatch.setattr("urllib.request.urlopen", lambda *a, **k: Reply())
    url = "https://example.test/sessions"
    assert len(ingest.http_json(url)) == 1
    assert len(ingest.http_json(url)) == 1  # served from disk
    assert len(ingest.http_json(url, refresh=True)) == 2
    assert len(ingest.http_json(url)) == 2  # the refreshed copy is what stays cached


def test_shipped_pit_lanes_stay_next_to_the_track():
    """A stray car-position sample once drew a pit lane across the whole map (2026 Hungary)."""
    import numpy as np

    from f1sim.export import OUT_DIR

    for path in sorted(OUT_DIR.glob("2*.json")):
        track = json.loads(path.read_text())["track"]
        if not track.get("pit_lane"):
            continue
        lane, outline = np.array(track["pit_lane"]), np.array(track["outline"])
        off = np.sqrt(((lane[:, None] - outline[None]) ** 2).sum(axis=2)).min(axis=1).max()
        assert off < 0.08, f"{path.name}: pit lane strays {off:.3f} from the track"


def test_frozen_position_feed_gives_no_outline(monkeypatch):
    """2026 Hungary: the same position repeated for seconds at a time drew the circuit as a coarse polygon."""
    import math

    ring = [{"x": 1000 * math.cos(i / 300 * math.tau), "y": 1000 * math.sin(i / 300 * math.tau)} for i in range(300)]
    monkeypatch.setattr(ingest, "http_json", lambda url, **kw: ring)
    assert len(ingest._outline(1, 1, "a", "b")) == 600
    frozen = [ring[i - i % 12] for i in range(300)]
    monkeypatch.setattr(ingest, "http_json", lambda url, **kw: frozen)
    assert ingest._outline(1, 1, "a", "b") == []
