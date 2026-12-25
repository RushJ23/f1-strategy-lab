import type { PlaybackClock } from "../lib/clock";
import { compoundColor, formatDelta } from "../lib/format";
import { useClock } from "../lib/hooks";
import {
  addStop, availableCompounds, movePit, removeStint, RUN_CHOICES, setCompound, type DraftStint,
} from "../lib/strategy";
import { progressAt, signedDelta } from "../lib/timing";
import type { Car, RaceView } from "../lib/view";
import type { ScMode } from "../sim/types";
import type { WhatIfResult } from "../sim/whatif";
import type { Compound, Driver, Race, Stint } from "../types";

export const REPORT_URL = "https://github.com/RushJ23/f1-strategy-lab/blob/main/docs/M0_REPORT.md";

function StintBar({ stints, totalLaps, lap, label }: { stints: Stint[]; totalLaps: number; lap: number; label: string }) {
  return (
    <div className="stint-row">
      <span className="stint-label">{label}</span>
      <div className="stint-bar">
        {stints.filter((s) => s.end_lap >= s.start_lap).map((s, i) => (
          <div
            key={i}
            className="stint"
            style={{
              left: `${(100 * (s.start_lap - 1)) / totalLaps}%`,
              width: `${(100 * (s.end_lap - s.start_lap + 1)) / totalLaps}%`,
              background: compoundColor(s.compound),
            }}
            title={`${s.compound} · laps ${s.start_lap}-${s.end_lap}`}
          >
            <span>{s.compound[0]}</span>
          </div>
        ))}
        <div className="stint-playhead" style={{ left: `${(100 * lap) / totalLaps}%` }} />
      </div>
    </div>
  );
}

interface GhostProps {
  view: RaceView;
  clock: PlaybackClock;
  driver: Driver;
  real: Car;
  ghost: Car | null;
  result: WhatIfResult | null;
  /** Strategy in the editor, drawn under the real one. */
  stints: Stint[];
  stale: boolean;
}

export function GhostPanel({ view, clock, driver, real, ghost, result, stints, stale }: GhostProps) {
  const { time } = useClock(clock, 20);
  const total = view.race.total_laps;
  const delta = ghost ? signedDelta(real.trace, ghost.trace, time) : 0;
  const started = time > 0 && real.trace.laps > 0;
  const posAt = (laps: { position: number }[], car: Car) => {
    const done = Math.floor(progressAt(car.trace, time));
    return done > 0 && laps.length ? laps[Math.min(done, laps.length) - 1].position : driver.grid;
  };
  const tone = !ghost || Math.abs(delta) < 0.0005 ? "even" : delta < 0 ? "ahead" : "behind";
  const from = result?.request.fromLap ?? 0;
  const watch = () => {
    clock.seek(Math.max(0, real.trace.cum[Math.min(from, real.trace.laps)] - 20));
    clock.play();
  };

  return (
    <section className="panel ghost-panel">
      <header className="panel-head">
        <h2>Ghost vs real</h2>
        {ghost && <span className={`tag${stale ? " tag-soon" : " tag-live"}`}>{stale ? "Strategy edited" : "Median paired run"}</span>}
      </header>
      <div className="driver-card" style={{ borderColor: driver.color }}>
        <span className="number" style={{ color: driver.color }}>{driver.number}</span>
        <div>
          <strong>{driver.name}</strong>
          <small>{driver.team} · P{driver.grid || "L"} to {driver.finish ? `P${driver.finish}` : driver.status || "DNF"}</small>
        </div>
      </div>
      {ghost && result ? (
        <div className={`delta delta-${tone}`}>
          <span className="label">Ghost vs real car</span>
          <strong data-testid="ghost-delta">{started ? formatDelta(delta) : "\u00b10.000"}<small>s</small></strong>
          <span className="delta-note">
            {tone === "even" ? "Level" : tone === "ahead" ? "Ghost ahead" : "Ghost behind"} · ghost P{posAt(result.ghost.laps, ghost)} among the real cars · real P{posAt(driver.laps, real)}
          </span>
          <button className="link" onClick={watch}>Watch from lap {Math.max(1, from)}</button>
        </div>
      ) : (
        <p className="hint">Edit the strategy below and run the simulation: the ghost is then the real car plus what the strategy change did, lap by lap, in the median simulated run.</p>
      )}
      <StintBar label="Real" stints={driver.actual_strategy.stints} totalLaps={total} lap={progressAt(real.trace, time)} />
      <StintBar label="What-if" stints={stints} totalLaps={total} lap={progressAt((ghost ?? real).trace, time)} />
    </section>
  );
}

export interface EditorProps {
  race: Race;
  driver: Driver;
  draft: DraftStint[];
  onDraft: (draft: DraftStint[]) => void;
  onDriver: (code: string) => void;
  errors: string[];
  /** Lap the what-if starts from, and the latest lap it may start from. */
  fromLap: number;
  fromLimit: number;
  fromAuto: boolean;
  onFromLap: (lap: number | null) => void;
  sc: ScMode;
  onSc: (sc: ScMode) => void;
  runs: number;
  onRuns: (runs: number) => void;
  changed: boolean;
  /** 0..1 while a simulation is running. */
  progress: number | null;
  onRun: () => void;
  onReset: () => void;
  onCopyLink: () => void;
  copied: boolean;
}

const SC_LABEL: Record<ScMode, string> = { actual: "Actual", random: "Randomised", none: "None" };

export function StrategyEditor(p: EditorProps) {
  const { race, draft } = p;
  const total = race.total_laps;
  const compounds = availableCompounds(race);
  const hasNeutral = race.neutralisations.some((n) => n.laps.length > 0);
  const redOnly = !hasNeutral && race.neutralisations.some((n) => n.type === "RED");
  return (
    <section className="panel editor-panel">
      <header className="panel-head">
        <h2>Strategy editor</h2>
        <select className="driver-select" aria-label="Driver" value={p.driver.code} onChange={(e) => p.onDriver(e.target.value)}>
          {[...race.drivers]
            .sort((a, b) => (a.finish ?? 99) - (b.finish ?? 99))
            .map((d) => (
              <option key={d.code} value={d.code}>
                {d.finish ? `P${d.finish}` : "DNF"} · {d.code} · {d.name}
              </option>
            ))}
        </select>
      </header>
      <table className="stint-table">
        <thead>
          <tr><th>Stint</th><th>Tyre</th><th>Pit on lap</th><th>Laps</th><th /></tr>
        </thead>
        <tbody>
          {draft.map((s, i) => {
            const last = i === draft.length - 1;
            const end = last ? total : draft[i + 1].start_lap - 1;
            return (
              <tr key={i}>
                <td>{i + 1}</td>
                <td>
                  <span className="compound-pill">
                    <i style={{ background: compoundColor(s.compound) }} />
                    <select aria-label={`Stint ${i + 1} compound`} value={s.compound} onChange={(e) => p.onDraft(setCompound(draft, i, e.target.value as Compound))}>
                      {(compounds.includes(s.compound) ? compounds : [...compounds, s.compound]).map((c) => (
                        <option key={c} value={c}>{c[0] + c.slice(1).toLowerCase()}</option>
                      ))}
                    </select>
                  </span>
                </td>
                <td>
                  {last ? (
                    <span className="muted">to the flag</span>
                  ) : (
                    <input
                      type="number"
                      aria-label={`Stop ${i + 1} pit lap`}
                      value={Number.isFinite(end) ? end : ""}
                      min={1}
                      max={total - 1}
                      onChange={(e) => p.onDraft(movePit(draft, i, e.target.value === "" ? NaN : Math.round(Number(e.target.value))))}
                    />
                  )}
                </td>
                <td className="muted">{Number.isFinite(end) && end >= s.start_lap ? end - s.start_lap + 1 : "–"}</td>
                <td>
                  {i > 0 && (
                    <button className="icon" aria-label={`Remove stop ${i}`} title="Remove this stop" onClick={() => p.onDraft(removeStint(draft, i))}>&times;</button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="editor-actions">
        <button onClick={() => p.onDraft(addStop(draft, race))} disabled={draft.length >= 6}>+ Add stop</button>
        <button onClick={p.onReset} disabled={!p.changed}>Reset to real</button>
      </div>

      <div className="option">
        <label htmlFor="from-lap">
          <span className="label">Start what-if from lap</span>
          <small>{p.fromLap === 0 ? "Whole race simulated from the grid" : `Real race up to the end of lap ${p.fromLap}, simulated after`}</small>
        </label>
        <div className="from-lap">
          <input
            id="from-lap"
            type="number"
            min={0}
            max={p.fromLimit}
            value={p.fromLap}
            onChange={(e) => p.onFromLap(e.target.value === "" ? 0 : Math.min(p.fromLimit, Math.max(0, Math.round(Number(e.target.value)))))}
          />
          <button className={p.fromAuto ? "is-on" : ""} onClick={() => p.onFromLap(null)} title="Lap before the first changed stop">Auto</button>
        </div>
      </div>
      <div className="option">
        <span>
          <span className="label">Safety cars</span>
          <small>{p.sc === "actual" ? (hasNeutral ? "As they happened in the real race" : redOnly ? "None in the real race; its red flag is not simulated" : "None in the real race") : p.sc === "random" ? "Drawn at random for each batch of runs" : "Green-flag race"}</small>
        </span>
        <div className="segmented" role="radiogroup" aria-label="Safety cars">
          {(["actual", "random", "none"] as ScMode[]).map((m) => (
            <button key={m} role="radio" aria-checked={p.sc === m} className={p.sc === m ? "is-on" : ""} onClick={() => p.onSc(m)}>{SC_LABEL[m]}</button>
          ))}
        </div>
      </div>

      {p.errors.length > 0 && (
        <ul className="errors" role="alert">
          {p.errors.map((e) => <li key={e}>{e}</li>)}
        </ul>
      )}
      <div className="run-row">
        <select aria-label="Number of simulations" value={p.runs} onChange={(e) => p.onRuns(Number(e.target.value))}>
          {(RUN_CHOICES.includes(p.runs) ? RUN_CHOICES : [...RUN_CHOICES, p.runs]).map((n) => (
            <option key={n} value={n}>{n.toLocaleString("en-US")} runs</option>
          ))}
        </select>
        <button className="primary" onClick={p.onRun} disabled={p.errors.length > 0 || p.progress !== null}>
          {p.progress !== null ? "Simulating…" : "Run simulation"}
        </button>
        <button className="share" onClick={p.onCopyLink} title="Copy a link that reproduces this what-if">{p.copied ? "Copied" : "Copy link"}</button>
      </div>
      {p.progress !== null && (
        <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(100 * p.progress)}>
          <div style={{ width: `${100 * p.progress}%` }} />
        </div>
      )}
    </section>
  );
}

const pct = (x: number) => `${(100 * x).toFixed(x > 0 && x < 0.1 ? 1 : 0)}%`;
const pos = (x: number) => `P${x.toFixed(1)}`;

function signedSeconds(x: number): string {
  return `${x < 0 ? "\u2212" : "+"}${Math.abs(x).toFixed(1)} s`;
}

export function MonteCarloPanel({ result, driver, stale, error }: { result: WhatIfResult | null; driver: Driver; stale: boolean; error: string | null }) {
  const note = (
    <p className="model-note">
      Model error: replaying the 10 real races, the median finishing-position error is 1 place and 78% of finishers land within
      one place. Small differences here are within that noise. <a href={REPORT_URL} target="_blank" rel="noreferrer">Validation report</a>
    </p>
  );
  if (!result) {
    return (
      <section className="panel mc-panel">
        <header className="panel-head"><h2>Monte Carlo finish</h2></header>
        {error ? <p className="errors">{error}</p> : <p className="hint">No simulation yet. Run one to see where {driver.code} finishes on the real strategy and on the what-if.</p>}
        {note}
      </section>
    );
  }
  const { actual, whatif, runs } = result;
  const max = Math.max(1, ...actual.counts, ...whatif.counts);
  const real = driver.finish;
  const share = (counts: number[], upTo: number) => counts.slice(0, upTo).reduce((a, b) => a + b, 0) / runs;
  const d = result.timeDelta;
  const shift = whatif.meanPos - actual.meanPos;
  const verdict = Math.abs(shift) < 0.15 && Math.abs(d?.median ?? 0) < 1 ? "No clear difference" : shift < 0 || (Math.abs(shift) < 0.15 && (d?.median ?? 0) < 0) ? "What-if is better" : "What-if is worse";
  return (
    <section className="panel mc-panel" data-testid="mc-results">
      <header className="panel-head">
        <h2>Monte Carlo finish</h2>
        <span className={`tag${stale ? " tag-soon" : " tag-live"}`}>{stale ? "Out of date: run again" : `${runs.toLocaleString("en-US")} runs · ${(result.elapsedMs / 1000).toFixed(2)} s`}</span>
      </header>
      {error && <p className="errors">{error}</p>}
      <div className="legend">
        <span><i className="swatch-actual" />Real strategy</span>
        <span><i className="swatch-whatif" />What-if</span>
        {real && <span><i className="swatch-real" />Real finish P{real}</span>}
      </div>
      <div className="histogram" role="img" aria-label={`Finishing position distribution for ${driver.code}: real strategy and what-if`}>
        {actual.counts.map((count, i) => (
          <div key={i} className={`bar${i + 1 === real ? " is-real" : ""}`} title={`P${i + 1}: real strategy ${pct(count / runs)}, what-if ${pct(whatif.counts[i] / runs)}`}>
            <div className="pair">
              <div className="b-actual" style={{ height: `${(100 * count) / max}%` }} />
              <div className="b-whatif" style={{ height: `${(100 * whatif.counts[i]) / max}%` }} />
            </div>
            <span>{(i + 1) % 5 === 0 || i === 0 ? i + 1 : ""}</span>
          </div>
        ))}
      </div>
      <div className={`verdict verdict-${verdict.includes("better") ? "good" : verdict.includes("worse") ? "bad" : "even"}`}>
        <strong>{verdict}</strong>
        <span>expected finish {pos(actual.meanPos)} → {pos(whatif.meanPos)}</span>
      </div>
      <div className="mc-stats">
        <div><span className="label">P(gain places)</span><strong className="good">{pct(result.pBetter)}</strong><small>lose: {pct(result.pWorse)}</small></div>
        <div>
          <span className="label">Race time</span>
          <strong data-testid="time-delta" className={d && d.median < 0 ? "good" : d && d.median > 0 ? "bad" : ""}>{d ? signedSeconds(d.median) : "n/a"}</strong>
          <small>{d ? `${signedSeconds(d.p10)} to ${signedSeconds(d.p90)}` : "did not finish"}</small>
        </div>
        <div>
          <span className="label">Real finish</span>
          <strong className="actual">{real ? `P${real}` : "DNF"}</strong>
          <small>{real ? `what-if beats it ${pct(share(whatif.counts, real - 1))}` : driver.status}</small>
        </div>
      </div>
      <p className="hint">
        {real
          ? `Really finished P${real}. The model puts the real strategy at ${pos(actual.meanPos)} on average (P${real} or better in ${pct(share(actual.counts, real))} of runs) and the what-if at ${pos(whatif.meanPos)} (${pct(share(whatif.counts, real))}).`
          : `Not classified in the real race (${driver.status}); the simulation keeps the retirement.`}
        {result.request.sc === "random" && ` Safety cars: ${result.scDraws} random schedules, ${result.drawsWithNeutralisation} with at least one period.`}
        {" "}P(gain) and the race time (median, with the 10-90% range) compare the two strategies run by run with the same random numbers; the ghost car replays the median run. For a lapped car, race time covers the laps it really completed.
      </p>
      {note}
    </section>
  );
}
