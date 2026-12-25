import { useMemo } from "react";
import type { PlaybackClock } from "../lib/clock";
import { compoundColor, formatGap } from "../lib/format";
import { useClock } from "../lib/hooks";
import { computeStandings, lapIndexAt, type Standing } from "../lib/timing";
import { place, type RaceView } from "../lib/view";

interface Props {
  view: RaceView;
  clock: PlaybackClock;
  selected: string | null;
  onSelect: (code: string) => void;
}

const ROW = 29;

function gapText(s: Standing, kind: "gap" | "interval"): string {
  if (s.state === "out") return kind === "gap" ? "OUT" : "";
  if (s.position === 1) return kind === "gap" ? "LEADER" : "";
  if (s.lapsDown >= 1) return kind === "gap" ? `+${s.lapsDown} LAP${s.lapsDown > 1 ? "S" : ""}` : "";
  const v = s[kind];
  return v === null ? "" : formatGap(v);
}

export function TimingTower({ view, clock, selected, onSelect }: Props) {
  const { time } = useClock(clock, 8);
  const inputs = useMemo(() => view.cars.map((c) => ({ code: c.code, trace: c.trace, grid: c.grid, finish: c.finish })), [view]);
  const standings = computeStandings(inputs, time);
  const rank = new Map(standings.map((s) => [s.code, s]));

  return (
    <section className="panel tower" aria-label="Live timing">
      <header className="panel-head">
        <h2>Live timing</h2>
        <div className="tower-cols">
          <span>Gap</span>
          <span>Int</span>
        </div>
      </header>
      <ol className="tower-rows" style={{ height: view.cars.length * ROW }}>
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
              style={{ transform: `translateY(${(s.position - 1) * ROW}px)` }}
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
      </ol>
    </section>
  );
}
