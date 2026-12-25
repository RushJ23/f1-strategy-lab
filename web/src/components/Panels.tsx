import type { PlaybackClock } from "../lib/clock";
import { compoundColor, formatDelta } from "../lib/format";
import { useClock } from "../lib/hooks";
import { lapIndexAt, progressAt, signedDelta } from "../lib/timing";
import type { Car, RaceView } from "../lib/view";
import type { Driver, MonteCarloResult, SimResult, Stint, StrategyDraft } from "../types";

function StintBar({ stints, totalLaps, lap, label }: { stints: Stint[]; totalLaps: number; lap: number; label: string }) {
  return (
    <div className="stint-row">
      <span className="stint-label">{label}</span>
      <div className="stint-bar">
        {stints.map((s, i) => (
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
  sim: SimResult | null;
  ghost: Car | null;
  shift: number;
  onShift: (shift: number) => void;
}

export function GhostPanel({ view, clock, driver, real, sim, ghost, shift, onShift }: GhostProps) {
  const { time } = useClock(clock, 20);
  const total = view.race.total_laps;
  const lapProgress = Math.max(progressAt(real.trace, time), ghost ? progressAt(ghost.trace, time) : 0);
  const delta = ghost ? signedDelta(real.trace, ghost.trace, time) : 0;
  const started = time > 0 && real.trace.laps > 0;
  const posAt = (laps: { position: number }[], car: Car) => {
    const done = Math.floor(progressAt(car.trace, time));
    return done > 0 ? laps[Math.min(done, laps.length) - 1].position : driver.grid;
  };
  const tone = !ghost || Math.abs(delta) < 0.0005 ? "even" : delta < 0 ? "ahead" : "behind";

  return (
    <section className="panel ghost-panel">
      <header className="panel-head">
        <h2>Ghost car</h2>
        <span className="tag">Demo trace</span>
      </header>
      <div className="driver-card" style={{ borderColor: driver.color }}>
        <span className="number" style={{ color: driver.color }}>{driver.number}</span>
        <div>
          <strong>{driver.name}</strong>
          <small>{driver.team} · P{driver.grid} to P{driver.finish ?? "?"}</small>
        </div>
      </div>
      {ghost && sim ? (
        <>
          <div className={`delta delta-${tone}`}>
            <span className="label">Ghost vs real</span>
            <strong>{started ? formatDelta(delta) : "\u00b10.000"}<small>s</small></strong>
            <span className="delta-note">
              {tone === "even" ? "Level" : tone === "ahead" ? "Ghost ahead" : "Ghost behind"} · ghost P{posAt(sim.laps, ghost)} · real P{posAt(driver.laps, real)}
            </span>
          </div>
          <div className="stepper">
            <span className="label">What if: first stop</span>
            <div>
              <button onClick={() => onShift(shift - 1)} disabled={shift <= -10} aria-label="Stop one lap earlier">&minus;</button>
              <output>{shift === 0 ? "as raced" : `${shift > 0 ? "+" : "\u2212"}${Math.abs(shift)} lap${Math.abs(shift) === 1 ? "" : "s"}`}</output>
              <button onClick={() => onShift(shift + 1)} disabled={shift >= 15} aria-label="Stop one lap later">+</button>
            </div>
          </div>
          <StintBar label="Real" stints={driver.actual_strategy.stints} totalLaps={total} lap={lapProgress} />
          <StintBar label="Ghost" stints={sim.stints ?? []} totalLaps={total} lap={lapProgress} />
          <p className="hint">
            The ghost follows a made-up lap-time trace (real laps with the first stop moved). The simulator replaces it in M1b.
          </p>
        </>
      ) : (
        <p className="hint">This driver did not complete a lap, so there is nothing to compare.</p>
      )}
      <span className="sr-only">Lap {lapIndexAt(real.trace, time) + 1}</span>
    </section>
  );
}

export function StrategyEditor({ draft, totalLaps }: { draft: StrategyDraft; totalLaps: number }) {
  return (
    <section className="panel editor-panel">
      <header className="panel-head">
        <h2>Strategy editor</h2>
        <span className="tag tag-soon">Coming in M1b</span>
      </header>
      <table className="stint-table">
        <thead>
          <tr><th>Stint</th><th>Tyre</th><th>From</th><th>To</th><th>Laps</th></tr>
        </thead>
        <tbody>
          {draft.stints.map((s, i) => (
            <tr key={i}>
              <td>{i + 1}</td>
              <td>
                <span className="compound-pill"><i style={{ background: compoundColor(s.compound) }} />{s.compound.toLowerCase()}</span>
              </td>
              <td><input type="number" value={s.start_lap} min={1} max={totalLaps} disabled readOnly /></td>
              <td><input type="number" value={s.end_lap} min={1} max={totalLaps} disabled readOnly /></td>
              <td className="muted">{s.end_lap - s.start_lap + 1}</td>
            </tr>
          ))}
          {draft.stints.length === 0 && (
            <tr><td colSpan={5} className="muted">No stints recorded.</td></tr>
          )}
        </tbody>
      </table>
      <div className="editor-actions">
        <button disabled>+ Add stop</button>
        <button disabled className="primary">Run simulation</button>
      </div>
    </section>
  );
}

export function MonteCarloPanel({ result }: { result: MonteCarloResult }) {
  const max = Math.max(1, ...result.position_counts);
  const mode = result.position_counts.indexOf(max) + 1;
  return (
    <section className="panel mc-panel">
      <header className="panel-head">
        <h2>Monte Carlo finish</h2>
        <span className="tag tag-soon">Sample data</span>
      </header>
      <div className="histogram" role="img" aria-label={`Finishing position distribution for ${result.driver}`}>
        {result.position_counts.map((count, i) => (
          <div key={i} className={`bar${i + 1 === result.actual_position ? " is-actual" : ""}`} title={`P${i + 1}: ${((100 * count) / result.runs).toFixed(1)}%`}>
            <div style={{ height: `${(100 * count) / max}%` }} />
            <span>{(i + 1) % 5 === 0 || i === 0 ? i + 1 : ""}</span>
          </div>
        ))}
      </div>
      <div className="mc-stats">
        <div><span className="label">Runs</span><strong>{result.runs.toLocaleString("en-US")}</strong></div>
        <div><span className="label">Most likely</span><strong>P{mode}</strong></div>
        <div><span className="label">As raced</span><strong className="actual">{result.actual_position ? `P${result.actual_position}` : "DNF"}</strong></div>
      </div>
    </section>
  );
}

/** Fixed bell-shaped sample so the panel has something to draw until the sim exists. */
export function sampleMonteCarlo(driver: Driver, fieldSize: number): MonteCarloResult {
  const centre = driver.finish ?? fieldSize;
  const runs = 2000;
  const weights = Array.from({ length: fieldSize }, (_, i) => Math.exp(-((i + 1 - centre + 0.4) ** 2) / 3.2));
  const sum = weights.reduce((a, b) => a + b, 0);
  const counts = weights.map((w) => Math.round((w / sum) * runs));
  counts[centre - 1] += runs - counts.reduce((a, b) => a + b, 0);
  return { driver: driver.code, runs, position_counts: counts, actual_position: driver.finish };
}
