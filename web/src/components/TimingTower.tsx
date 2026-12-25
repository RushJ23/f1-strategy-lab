import { useMemo } from "react";
import type { PlaybackClock } from "../lib/clock";
import { compoundColor, formatDelta, formatGap } from "../lib/format";
import { useClock } from "../lib/hooks";
import { computeStandings, lapIndexAt, progressAt, signedDelta, type Standing, type StandingInput } from "../lib/timing";
import { place, type Car, type RaceView } from "../lib/view";
import type { Stint } from "../types";

interface Props {
  view: RaceView;
  clock: PlaybackClock;
  selected: string | null;
  onSelect: (code: string) => void;
  /** Simulated what-if car of the selected driver, shown as an extra row. */
  ghost: Car | null;
  ghostStints: Stint[] | null;
}

const ROW = 29;

function gapText(s: Standing, kind: "gap" | "interval"): string {
  if (s.state === "out") return kind === "gap" ? "OUT" : "";
  if (s.position === 1) return kind === "gap" ? "LEADER" : "";
  if (s.lapsDown >= 1) return kind === "gap" ? `+${s.lapsDown} LAP${s.lapsDown > 1 ? "S" : ""}` : "";
  const v = s[kind];
  return v === null ? "" : formatGap(v);
}

/**
 * Where the ghost would run among the real cars: the standings with the ghost in place of its
 * real car. Real cars keep their real positions; the ghost row is slotted in between them.
 */
function ghostStanding(inputs: StandingInput[], ghost: Car, time: number): Standing | null {
  const swapped = inputs.map((c) => (c.code === ghost.code ? { ...c, trace: ghost.trace, finish: null } : c));
  return computeStandings(swapped, time).find((s) => s.code === ghost.code) ?? null;
}

export function TimingTower({ view, clock, selected, onSelect, ghost, ghostStints }: Props) {
  const { time } = useClock(clock, 8);
  const inputs = useMemo(() => view.cars.map((c) => ({ code: c.code, trace: c.trace, grid: c.grid, finish: c.finish })), [view]);
  const standings = computeStandings(inputs, time);
  const rank = new Map(standings.map((s) => [s.code, s]));
  const real = ghost ? view.byCode.get(ghost.code) : undefined;
  const gs = ghost && real && ghost.trace.laps > 0 ? ghostStanding(inputs, ghost, time) : null;
  const realPos = gs ? rank.get(gs.code)!.position : 0;
  // Row index of the ghost; real rows from there on move down one.
  const ghostSlot = gs ? (gs.position <= realPos ? gs.position - 1 : gs.position) : Infinity;
  const slot = (position: number) => position - 1 + (position - 1 >= ghostSlot ? 1 : 0);
  const ghostLap = ghost ? Math.min(Math.floor(progressAt(ghost.trace, time)) + 1, Math.max(1, ghost.trace.laps)) : 0;
  const ghostStint = ghostStints?.find((st) => ghostLap >= st.start_lap && ghostLap <= st.end_lap);
  const delta = gs && real ? signedDelta(real.car.trace, ghost!.trace, time) : 0;

  return (
    <section className="panel tower" aria-label="Live timing">
      <header className="panel-head">
        <h2>Live timing</h2>
        <div className="tower-cols">
          <span>Gap</span>
          <span>Int</span>
        </div>
      </header>
      <ol className="tower-rows" style={{ height: (view.cars.length + (gs ? 1 : 0)) * ROW }}>
        {/* Rows keep DOM order and move by transform, so position changes animate. */}
        {view.race.drivers.map((driver) => {
          const s = rank.get(driver.code)!;
          const car = view.byCode.get(driver.code)!.car;
          const lap = driver.laps[lapIndexAt(car.trace, time)];
          const inPit = s.state === "running" && (place(view, car, time)?.inPit ?? false);
          return (
            <li
              key={driver.code}
              className={`tower-row${selected === driver.code ? " is-selected" : ""}${s.state === "out" ? " is-out" : ""}`}
              style={{ transform: `translateY(${slot(s.position) * ROW}px)` }}
              onClick={() => onSelect(driver.code)}
              role="button"
              tabIndex={0}
              aria-pressed={selected === driver.code}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                onSelect(driver.code);
              }}
              title={`${driver.name} · ${driver.team}`}
            >
              <span className="pos">{s.position}</span>
              <span className={`team-bar${car.secondary ? " is-secondary" : ""}`} style={{ background: driver.color }} />
              <span className="code">{driver.code}</span>
              <span className="tyre">
                {inPit ? (
                  <span className="pit-badge">PIT</span>
                ) : (
                  lap &&
                  s.state !== "out" && (
                    <>
                      <i style={{ borderColor: compoundColor(lap.compound) }}>{lap.compound[0]}</i>
                      <small>{lap.tyre_age}</small>
                    </>
                  )
                )}
              </span>
              <span className={`gap${s.state === "finished" ? " is-finished" : ""}`}>{gapText(s, "gap")}</span>
              <span className="int">{gapText(s, "interval")}</span>
            </li>
          );
        })}
        {gs && ghost && real && (
          <li
            className={`tower-row is-ghost${gs.state === "out" ? " is-out" : ""}`}
            style={{ transform: `translateY(${ghostSlot * ROW}px)`, borderColor: ghost.color }}
            title={`${real.driver.name}: simulated what-if (median run). Position is where it would run among the real cars.`}
            data-testid="ghost-row"
          >
            <span className="pos">{gs.position}</span>
            <span className="team-bar" style={{ background: ghost.color }} />
            <span className="code">{ghost.code}<em>ghost</em></span>
            <span className="tyre">
              {ghostStint && gs.state !== "out" && (
                <>
                  <i style={{ borderColor: compoundColor(ghostStint.compound) }}>{ghostStint.compound[0]}</i>
                  <small>{ghostStint.tyre_age_start + ghostLap - ghostStint.start_lap + 1}</small>
                </>
              )}
            </span>
            <span className="gap">{gapText(gs, "gap")}</span>
            <span className={`int ${Math.abs(delta) < 0.0005 ? "" : delta < 0 ? "is-ahead" : "is-behind"}`} title="Ghost vs the real car">
              {time > 0 ? formatDelta(delta) : ""}
            </span>
          </li>
        )}
      </ol>
    </section>
  );
}
