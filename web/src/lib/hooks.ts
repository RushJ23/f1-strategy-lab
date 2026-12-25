import { useEffect, useRef, useState } from "react";
import type { PlaybackClock } from "./clock";

export interface ClockSnapshot {
  time: number;
  playing: boolean;
  speed: number;
}

/** Re-render with the clock at most `fps` times a second (state changes come through at once). */
export function useClock(clock: PlaybackClock, fps: number): ClockSnapshot {
  const [snap, setSnap] = useState<ClockSnapshot>({ time: clock.time, playing: clock.playing, speed: clock.speed });
  const last = useRef({ at: 0, playing: clock.playing, speed: clock.speed });
  useEffect(() => {
    const update = () => {
      const now = performance.now();
      const changed = last.current.playing !== clock.playing || last.current.speed !== clock.speed;
      if (!changed && clock.playing && now - last.current.at < 1000 / fps) return;
      last.current = { at: now, playing: clock.playing, speed: clock.speed };
      setSnap({ time: clock.time, playing: clock.playing, speed: clock.speed });
    };
    update();
    return clock.subscribe(update);
  }, [clock, fps]);
  return snap;
}
