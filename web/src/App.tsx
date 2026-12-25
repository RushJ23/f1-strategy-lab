import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GhostPanel, MonteCarloPanel, StrategyEditor } from "./components/Panels";
import { Timeline, SPEEDS } from "./components/Timeline";
import { TimingTower } from "./components/TimingTower";
import { TrackMap } from "./components/TrackMap";
import { PlaybackClock } from "./lib/clock";
import { loadIndex, loadRace } from "./lib/data";
import { formatDate } from "./lib/format";
import { useClock } from "./lib/hooks";
import {
  decodeShare, defaultFromLap, encodeShare, fromLapLimit, sameStrategy, toDraft, toStints, validateStrategy, type DraftStint, type ShareState,
} from "./lib/strategy";
import { endTime } from "./lib/timing";
import { activeNeutralisation, buildRaceView, ghostCar, leaderLap, type RaceView } from "./lib/view";
import { Cancelled, SimClient } from "./sim/client";
import type { ScMode } from "./sim/types";
import { historyLimit, type WhatIfResult } from "./sim/whatif";
import { About, Gallery } from "./components/Overlays";
import type { Race, RaceIndexEntry } from "./types";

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

/** Fit quality of a race in words: how the replay of the real race scored against the real result. */
function fitTooltip(e: RaceIndexEntry): string {
  if (!e.fit) return "Model fit not rated: this race was exported without the validation replay";
  const gap = e.fit.gap_err_median_s === null ? "n/a" : `${e.fit.gap_err_median_s.toFixed(1)} s`;
  return `Replaying the real race: median position error ${e.fit.pos_err_median.toFixed(1)} (target 1.5 or less), rank correlation ${e.fit.rho.toFixed(2)} (0.80 or more), top-10 gap error ${gap} (10 s or less). Good = all three targets met. Fair = within 2.0, 0.70 and 20 s. Poor = anything else.`;
}

const raceTooltip = (e: RaceIndexEntry): string =>
  [e.name, `Model fit: ${e.fit?.badge ?? "not rated"}`, ...e.warnings.map((w) => `Warning: ${w}`)].join("\n");

const DEFAULT_RUNS = 1000;
const DEFAULT_SEED = 1;

export function App() {
  const clock = useMemo(() => new PlaybackClock(), []);
  const sim = useMemo(() => new SimClient(), []);
  const [index, setIndex] = useState<RaceIndexEntry[]>([]);
  const [raceId, setRaceId] = useState<string | null>(null);
  const [race, setRace] = useState<Race | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [showLabels, setShowLabels] = useState(true);
  // The what-if: everything here is mirrored in the URL hash.
  const [draft, setDraft] = useState<DraftStint[]>([]);
  const [fromChoice, setFromChoice] = useState<number | null>(null);
  const [sc, setSc] = useState<ScMode>("actual");
  const [runs, setRuns] = useState(DEFAULT_RUNS);
  const [seed, setSeed] = useState(DEFAULT_SEED);
  const [result, setResult] = useState<{ key: string; value: WhatIfResult } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [simError, setSimError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  /** Link state waiting for its race to load, and whether to run it once applied. */
  const pending = useRef<Partial<ShareState> | null>(null);
  const autoRun = useRef(false);
  const autoPlay = useRef(false);
  const [overlay, setOverlay] = useState<"gallery" | "about" | null>(() => (location.hash.length > 1 ? null : "gallery"));

  useEffect(() => () => sim.dispose(), [sim]);

  const clearRun = useCallback(() => {
    sim.cancel();
    setResult(null);
    setProgress(null);
    setSimError(null);
  }, [sim]);

  /** Show a driver: on the real strategy, or on the what-if from a shared link. */
  const show = useCallback(
    (loaded: Race, share: Partial<ShareState> | null) => {
      const driver =
        loaded.drivers.find((d) => d.code === share?.driver) ?? loaded.drivers.find((d) => d.finish === 1) ?? loaded.drivers[0];
      const linked = share?.driver === driver.code ? share : null;
      clearRun();
      setSelected(driver.code);
      setDraft(linked?.stints ?? toDraft(driver.actual_strategy.stints));
      setFromChoice(linked?.fromLap ?? null);
      if (share?.sc) setSc(share.sc);
      if (share?.runs) setRuns(share.runs);
      if (share?.seed !== undefined) setSeed(share.seed);
      autoRun.current = Boolean(linked?.stints);
      autoPlay.current = Boolean(linked?.stints && linked.play);
    },
    [clearRun],
  );

  useEffect(() => {
    loadIndex()
      .then((entries) => {
        setIndex(entries);
        const share = decodeShare(location.hash);
        const wanted = share.race ?? new URLSearchParams(location.search).get("race");
        const start = entries.find((e) => e.id === wanted) ?? entries.find((e) => e.id.includes("hungar")) ?? entries[0];
        if (start && start.id === share.race) pending.current = share;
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
        show(loaded, pending.current?.race === loaded.id ? pending.current : null);
        pending.current = null;
      })
      .catch((e: Error) => !stale && setError(e.message));
    return () => {
      stale = true;
    };
  }, [raceId, show]);

  const view = useMemo(() => (race ? buildRaceView(race) : null), [race]);
  useEffect(() => {
    if (view) clock.reset(view.duration);
  }, [view, clock]);

  const entry = view?.byCode.get(selected ?? "") ?? null;
  const actual = entry?.driver.actual_strategy.stints ?? null;
  const errors = useMemo(() => (race && actual ? validateStrategy(draft, race) : []), [race, actual, draft]);
  const fromLimit = race && actual && errors.length === 0 ? Math.min(fromLapLimit(draft, actual, race.total_laps), historyLimit(race)) : 0;
  const fromLap = Math.min(fromChoice ?? (actual ? defaultFromLap(draft, actual, fromLimit) : 0), fromLimit);
  const stints = useMemo(() => (race && actual ? toStints(draft, actual, race.total_laps) : []), [race, actual, draft]);
  const shareKey = race && selected ? encodeShare({ race: race.id, driver: selected, stints: draft, fromLap: fromChoice, sc, runs, seed }) : null;

  // The address bar always holds a link to what is on screen.
  useEffect(() => {
    if (shareKey && location.hash.slice(1) !== shareKey) history.replaceState(null, "", `#${shareKey}`);
  }, [shareKey]);

  /** Load a what-if from link state: in the open race, or after switching to its race. */
  const openShare = useCallback(
    (share: Partial<ShareState>) => {
      if (race && share.race === race.id) show(race, share);
      else if (index.some((e) => e.id === share.race)) {
        pending.current = share;
        setRaceId(share.race!);
      }
    },
    [race, index, show],
  );

  // A link pasted or edited in the address bar of the open app.
  useEffect(() => {
    const onHash = () => {
      const share = decodeShare(location.hash);
      if (share.race && location.hash.slice(1) !== shareKey) openShare(share);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [shareKey, openShare]);

  const run = useCallback(() => {
    if (!race || !selected || !shareKey || errors.length) return;
    const key = shareKey;
    setSimError(null);
    setProgress(0);
    sim
      .run(race, { driver: selected, stints, sc, fromLap, runs, seed }, setProgress)
      .then((value) => {
        setResult({ key, value });
        setProgress(null);
      })
      .catch((e: Error) => {
        if (e instanceof Cancelled) return;
        setSimError(e.message);
        setProgress(null);
      });
  }, [race, selected, shareKey, errors, sim, stints, sc, fromLap, runs, seed]);

  useEffect(() => {
    if (!autoRun.current || !race || !selected || !draft.length) return;
    autoRun.current = false;
    run();
  }, [race, selected, draft, run]);

  const whatIf = result && result.value.request.driver === selected ? result.value : null;
  const stale = result !== null && result.key !== shareKey;
  const ghost = useMemo(
    () => (whatIf && entry ? ghostCar({ driver: entry.driver.code, laps: whatIf.ghost.laps, stints: whatIf.stints }, entry.car, view ? endTime(view.leader) : Infinity) : null),
    [whatIf, entry],
  );
  // A gallery link plays the ghost from just before the strategies diverge.
  useEffect(() => {
    if (!ghost || !whatIf || !entry || !autoPlay.current) return;
    autoPlay.current = false;
    clock.seek(entry.car.trace.cum[Math.max(0, whatIf.request.fromLap - 1)] ?? 0);
    clock.setSpeed(30);
    clock.play();
  }, [ghost, whatIf, entry, clock]);
  const openCard = (link: string) => {
    setOverlay(null);
    // Back returns to the setup that was open before the card
    if (shareKey) history.pushState(null, "", location.href);
    // before the race list has loaded, leave the link in the URL for the first load to pick up
    if (!index.length) location.hash = `${link}&play=1`;
    else openShare({ ...decodeShare(link), play: true });
  };

  // A ghost slower than the whole field finishes after the real race does.
  useEffect(() => {
    if (view) clock.setDuration(Math.max(view.duration, ghost ? endTime(ghost.trace) : 0));
  }, [view, ghost, clock]);

  const pickDriver = (code: string) => {
    if (race && code !== selected) show(race, { driver: code });
  };
  const pickRace = (id: string) => {
    if (id === raceId) return;
    pending.current = null;
    setRaceId(id);
  };
  const copyLink = () => {
    void navigator.clipboard?.writeText(location.href).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Focused controls keep their own keys.
      if (e.target instanceof Element && e.target.closest("button, input, select, textarea, [role=button], [role=dialog]")) return;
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
      <header className="top">
        <div className="topbar">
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
                onClick={() => s !== season && pickRace(index.find((e) => e.season === s)!.id)}
              >
                {s}
              </button>
            ))}
          </div>
          <div className="races">
            {index
              .filter((e) => e.season === season)
              .map((e) => (
                <button key={e.id} className={e.id === raceId ? "is-on" : ""} onClick={() => pickRace(e.id)} title={raceTooltip(e)}>
                  <small>R{e.round}</small>
                  {e.country}
                  <i className={`fit-dot fit-${e.fit?.badge ?? "none"}`} aria-label={`Model fit: ${e.fit?.badge ?? "not rated"}`} />
                  {e.warnings.length > 0 && <b className="warn-mark" aria-label={`${e.warnings.length} warnings`}>!</b>}
                </button>
              ))}
          </div>
        </nav>
        <div className="top-actions">
          <button className="is-accent" onClick={() => setOverlay("gallery")}>Famous what-ifs</button>
          <button onClick={() => setOverlay("about")}>How it works</button>
        </div>
        {race && (
          <div className="race-title">
            <h1>{race.name}</h1>
            <p>
              <span>Round {race.round}</span>
              <span>{current ? formatDate(current.date) : race.season}</span>
              <span>{race.total_laps} laps</span>
            </p>
            {current && (
              <span className={`fit-badge fit-${current.fit?.badge ?? "none"}`} title={fitTooltip(current)} data-testid="fit-badge">
                Model fit: {current.fit?.badge ?? "not rated"}
              </span>
            )}
          </div>
        )}
        </div>
        {current && current.id === race?.id && current.warnings.length > 0 && (
          <ul className="race-warnings" role="note" aria-label="Not simulated in this race" data-testid="race-warnings">
            {current.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}
      </header>

      {overlay === "gallery" && <Gallery onOpen={openCard} onClose={() => setOverlay(null)} />}
      {overlay === "about" && <About onClose={() => setOverlay(null)} />}
      {error && <div className="notice notice-error">{error}</div>}
      {!view && !error && <div className="notice">Loading race data…</div>}

      {view && (
        <>
          <main className="main">
            <TimingTower view={view} clock={clock} selected={selected} onSelect={pickDriver} ghost={ghost} ghostStints={whatIf?.stints ?? null} />
            <section className="panel map">
              <MapHud view={view} clock={clock} />
              <label className="labels-toggle">
                <input type="checkbox" checked={showLabels} onChange={(e) => setShowLabels(e.target.checked)} />
                Driver labels
              </label>
              <TrackMap view={view} clock={clock} selected={selected} ghost={ghost} showLabels={showLabels} onSelect={pickDriver} />
              <p className="map-hint">Click a car or a row to pick a driver · Space to play · arrows to seek and change speed</p>
            </section>
            <aside className="side">
              {entry && race && (
                <>
                  <GhostPanel view={view} clock={clock} driver={entry.driver} real={entry.car} ghost={ghost} result={whatIf} stints={stints} stale={stale} />
                  <StrategyEditor
                    race={race}
                    driver={entry.driver}
                    draft={draft}
                    onDraft={setDraft}
                    onDriver={pickDriver}
                    errors={errors}
                    fromLap={fromLap}
                    fromLimit={fromLimit}
                    fromAuto={fromChoice === null}
                    onFromLap={setFromChoice}
                    sc={sc}
                    onSc={setSc}
                    runs={runs}
                    onRuns={setRuns}
                    changed={!sameStrategy(draft, entry.driver.actual_strategy.stints)}
                    progress={progress}
                    onRun={run}
                    onReset={() => {
                      setDraft(toDraft(entry.driver.actual_strategy.stints));
                      setFromChoice(null);
                    }}
                    onCopyLink={copyLink}
                    copied={copied}
                  />
                  <MonteCarloPanel result={whatIf} driver={entry.driver} stale={stale} error={simError} />
                </>
              )}
            </aside>
          </main>
          <Timeline view={view} clock={clock} selected={entry?.car ?? null} ghost={ghost} />
        </>
      )}
    </div>
  );
}
