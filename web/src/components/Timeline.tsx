import { useRef } from "react";
import type { PlaybackClock } from "../lib/clock";
import { formatClock } from "../lib/format";
import { useClock } from "../lib/hooks";
import { endTime } from "../lib/timing";
import { leaderLap, type Car, type RaceView } from "../lib/view";

interface Props {
  view: RaceView;
  clock: PlaybackClock;
  selected: Car | null;
  ghost: Car | null;
}

export const SPEEDS = [1, 5, 10, 30, 60];

const pitTimes = (car: Car): number[] => car.pitIn.flatMap((p, i) => (p ? [car.trace.cum[i + 1]] : []));

export function Timeline({ view, clock, selected, ghost }: Props) {
  const { time, playing, speed } = useClock(clock, 30);
  const barRef = useRef<HTMLDivElement>(null);
  const { leader, race } = view;
  const duration = Math.max(view.duration, ghost ? endTime(ghost.trace) : 0);
  const pct = (t: number) => `${(100 * t) / duration}%`;

  const seekFromEvent = (e: React.PointerEvent) => {
    const rect = barRef.current!.getBoundingClientRect();
    clock.seek(((e.clientX - rect.left) / rect.width) * duration);
  };
  const ticks = [];
  for (let lap = 10; lap < race.total_laps; lap += 10) ticks.push(lap);

  return (
    <footer className="panel timeline">
      <button className="play" onClick={() => clock.toggle()} aria-label={playing ? "Pause" : "Play"}>
        {playing ? (
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
        ) : (
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13a.6.6 0 0 0 .9.5l10.4-6.5a.6.6 0 0 0 0-1L8.900 5a.6.6 0 0 0-.9.5z" /></svg>
        )}
      </button>
      <div className="lap-readout">
        <span className="label">Lap</span>
        <strong>{leaderLap(view, time)}</strong>
        <span className="of">/ {race.total_laps}</span>
      </div>
      <div className="scrub-wrap">
        <div
          className="scrub"
          ref={barRef}
          role="slider"
          aria-label="Race time"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(time)}
          tabIndex={0}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            seekFromEvent(e);
          }}
          onPointerMove={(e) => e.buttons === 1 && seekFromEvent(e)}
        >
          <div className="scrub-track">
            {view.bands.map((b, i) => (
              <div key={i} className={`band band-${b.type.toLowerCase()}`} style={{ left: pct(b.start), width: pct(b.end - b.start) }} title={b.type}>
                <span>{b.type}</span>
              </div>
            ))}
            <div className="scrub-fill" style={{ width: pct(time) }} />
            {ticks.map((lap) => (
              <div key={lap} className="tick" style={{ left: pct(leader.cum[lap - 1]) }}>
                <span>{lap}</span>
              </div>
            ))}
            {selected &&
              pitTimes(selected).map((t, i) => (
                <div key={`r${i}`} className="pit-mark" style={{ left: pct(t), background: selected.color }} title="Pit stop" />
              ))}
            {ghost &&
              pitTimes(ghost).map((t, i) => (
                <div key={`g${i}`} className="pit-mark is-ghost" style={{ left: pct(t), borderColor: ghost.color }} title="Ghost pit stop" />
              ))}
          </div>
          <div className="scrub-thumb" style={{ left: pct(time) }} />
        </div>
      </div>
      <div className="clock-readout">{formatClock(time)}</div>
      <div className="speeds" role="group" aria-label="Playback speed">
        {SPEEDS.map((s) => (
          <button key={s} className={s === speed ? "is-on" : ""} onClick={() => clock.setSpeed(s)} onMouseUp={(e) => e.currentTarget.blur()}>
            {s}x
          </button>
        ))}
      </div>
    </footer>
  );
}
