import { useEffect, useMemo, useState } from "react";
import { GhostPanel, MonteCarloPanel, sampleMonteCarlo, StrategyEditor } from "./components/Panels";
import { Timeline, SPEEDS } from "./components/Timeline";
import { TimingTower } from "./components/TimingTower";
import { TrackMap } from "./components/TrackMap";
import { PlaybackClock } from "./lib/clock";
import { loadIndex, loadRace } from "./lib/data";
import { formatDate } from "./lib/format";
import { makeShiftedGhost } from "./lib/ghost";
import { useClock } from "./lib/hooks";
import { endTime } from "./lib/timing";
import { activeNeutralisation, buildRaceView, ghostCar, leaderLap, type RaceView } from "./lib/view";
import type { Race, RaceIndexEntry, StrategyDraft } from "./types";

const NEUTRAL_LABEL = { SC: "Safety car", VSC: "Virtual safety car", RED: "Red flag" } as const;

function MapHud({ view, clock }: { view: RaceView; clock: PlaybackClock }) {
  const { time } = useClock(clock, 10);
  const neutral = activeNeutralisation(view, time);
  const finished = time >= view.flagTime;
  return (
    <div className="map-hud">
      <div className="lap-counter">
        <span className="label">Lap</span>
        <strong>{leaderLap(view, time)}</strong>
        <span className="of">/ {view.race.total_laps}</span>
      </div>
      {neutral ? (
        <div className={`status status-${neutral.type.toLowerCase()}`}>{NEUTRAL_LABEL[neutral.type]}</div>
      ) : finished ? (
        <div className="status status-flag">Chequered flag</div>
      ) : (
        time > 0 && <div className="status status-green">Green</div>
      )}
    </div>
  );
}

export function App() {
  const clock = useMemo(() => new PlaybackClock(), []);
  const [index, setIndex] = useState<RaceIndexEntry[]>([]);
  const [raceId, setRaceId] = useState<string | null>(null);
  const [race, setRace] = useState<Race | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [shift, setShift] = useState(5);
  const [showLabels, setShowLabels] = useState(true);

  useEffect(() => {
    loadIndex()
      .then((entries) => {
        setIndex(entries);
        const wanted = new URLSearchParams(location.search).get("race");
        const start = entries.find((e) => e.id === wanted) ?? entries.find((e) => e.id.includes("hungary")) ?? entries[0];
        if (start) setRaceId(start.id);
        else setError("No races found in data/races/index.json");
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    if (!raceId) return;
    let stale = false;
    setError(null);
    loadRace(raceId)
      .then((loaded) => {
        if (stale) return;
        setRace(loaded);
        const winner = loaded.drivers.find((d) => d.finish === 1) ?? loaded.drivers[0];
        setSelected(winner.code);
      })
      .catch((e: Error) => !stale && setError(e.message));
    return () => {
      stale = true;
    };
  }, [raceId]);

  const view = useMemo(() => (race ? buildRaceView(race) : null), [race]);
  useEffect(() => {
    if (view) clock.reset(view.duration);
  }, [view, clock]);

  const entry = view?.byCode.get(selected ?? "") ?? null;
  const sim = useMemo(() => (race && selected ? makeShiftedGhost(race, selected, shift) : null), [race, selected, shift]);
  const ghost = useMemo(() => (sim && entry ? ghostCar(sim, entry.car) : null), [sim, entry]);
  // A ghost slower than the whole field finishes after the real race does.
  useEffect(() => {
    if (view) clock.setDuration(Math.max(view.duration, ghost ? endTime(ghost.trace) : 0));
  }, [view, ghost, clock]);
  const draft: StrategyDraft | null = entry ? { driver: entry.driver.code, stints: sim?.stints ?? entry.driver.actual_strategy.stints } : null;
  const monteCarlo = useMemo(() => (entry && race ? sampleMonteCarlo(entry.driver, race.drivers.length) : null), [entry, race]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Focused controls keep their own keys.
      if (e.target instanceof Element && e.target.closest("button, input, select, textarea, [role=button]")) return;
      if (e.code === "Space") {
        e.preventDefault();
        clock.toggle();
      } else if (e.code === "ArrowRight" || e.code === "ArrowLeft") {
        clock.seek(clock.time + (e.code === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 300 : 60));
      } else if (e.code === "ArrowUp" || e.code === "ArrowDown") {
        e.preventDefault();
        const i = SPEEDS.indexOf(clock.speed) + (e.code === "ArrowUp" ? 1 : -1);
        clock.setSpeed(SPEEDS[Math.min(Math.max(i, 0), SPEEDS.length - 1)]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clock]);

  const seasons = [...new Set(index.map((e) => e.season))];
  const current = index.find((e) => e.id === raceId);
  const season = current?.season ?? seasons[0];

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <div>
            <strong>Strategy Lab</strong>
            <small>What-if race re-simulator</small>
          </div>
        </div>
        <nav className="picker" aria-label="Race picker">
          <div className="seasons" role="tablist" aria-label="Season">
            {seasons.map((s) => (
              <button
                key={s}
                role="tab"
                aria-selected={s === season}
                className={s === season ? "is-on" : ""}
                onClick={() => setRaceId(index.find((e) => e.season === s)!.id)}
              >
                {s}
              </button>
            ))}
          </div>
          <div className="races">
            {index
              .filter((e) => e.season === season)
              .map((e) => (
                <button key={e.id} className={e.id === raceId ? "is-on" : ""} onClick={() => setRaceId(e.id)} title={e.name}>
                  <small>R{e.round}</small>
                  {e.country}
                </button>
              ))}
          </div>
        </nav>
        {race && (
          <div className="race-title">
            <h1>{race.name}</h1>
            <p>
              <span>Round {race.round}</span>
              <span>{current ? formatDate(current.date) : race.season}</span>
              <span>{race.total_laps} laps</span>
            </p>
          </div>
        )}
      </header>

      {error && <div className="notice notice-error">{error}</div>}
      {!view && !error && <div className="notice">Loading race data…</div>}

      {view && (
        <>
          <main className="main">
            <TimingTower view={view} clock={clock} selected={selected} onSelect={setSelected} />
            <section className="panel map">
              <MapHud view={view} clock={clock} />
              <label className="labels-toggle">
                <input type="checkbox" checked={showLabels} onChange={(e) => setShowLabels(e.target.checked)} />
                Driver labels
              </label>
              <TrackMap view={view} clock={clock} selected={selected} ghost={ghost} showLabels={showLabels} onSelect={setSelected} />
              <p className="map-hint">Click a car or a row to pick a driver · Space to play · arrows to seek and change speed</p>
            </section>
            <aside className="side">
              {entry && (
                <GhostPanel
                  view={view}
                  clock={clock}
                  driver={entry.driver}
                  real={entry.car}
                  sim={sim}
                  ghost={ghost}
                  shift={shift}
                  onShift={setShift}
                />
              )}
              {draft && <StrategyEditor draft={draft} totalLaps={view.race.total_laps} />}
              {monteCarlo && <MonteCarloPanel result={monteCarlo} />}
            </aside>
          </main>
          <Timeline view={view} clock={clock} selected={entry?.car ?? null} ghost={ghost} />
        </>
      )}
    </div>
  );
}
