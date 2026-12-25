import type { Point } from "../types";
import { lapIndexAt, type Trace } from "./timing";
import { pointAt, type OrientedTrack } from "./track";

/** Lap distance one grid slot sits behind the next (about 8 m on a 4.5 km lap). */
export const GRID_SLOT_FRACTION = 0.0018;

export interface CarTrack {
  trace: Trace;
  /** Per completed lap, in lap order. */
  pitIn: boolean[];
  pitOut: boolean[];
  grid: number;
}

export interface LapPhase {
  /** Where on the lap the car is drawn: on the racing line or in the pit lane. */
  where: "track" | "pit";
  /** Lap fraction (track) or pit-lane fraction (pit). */
  frac: number;
}

/**
 * Map linear lap fraction u (time share of the lap) to where the car is drawn.
 * Laps with a pit entry / exit spend `pitLoss` seconds in the pit lane, split at the finish line,
 * so the car visibly slows there instead of crawling round the whole lap.
 */
export function lapPhase(
  u: number,
  lapTime: number,
  pitIn: boolean,
  pitOut: boolean,
  geom: Pick<OrientedTrack, "pitEntry" | "pitExit" | "pitLine">,
  pitLoss: number,
): LapPhase {
  const share = (seconds: number) => Math.min(seconds / lapTime, 0.45);
  const outShare = pitOut ? share(pitLoss * (1 - geom.pitLine)) : 0;
  const inShare = pitIn ? share(pitLoss * geom.pitLine) : 0;
  if (u < outShare) return { where: "pit", frac: geom.pitLine + (u / outShare) * (1 - geom.pitLine) };
  if (u > 1 - inShare) return { where: "pit", frac: ((u - (1 - inShare)) / inShare) * geom.pitLine };
  const from = pitOut ? geom.pitExit : 0;
  const to = pitIn ? geom.pitEntry : 1;
  return { where: "track", frac: from + ((u - outShare) / (1 - outShare - inShare)) * (to - from) };
}

export interface Placement {
  point: Point;
  inPit: boolean;
  /** Lap fraction on the racing line (pit lane positions are projected to entry/exit). */
  lapFrac: number;
}

/** Where a car is drawn at race time t, or null if it has no laps or has stopped. */
export function placeCar(car: CarTrack, t: number, track: OrientedTrack, pitLoss: number): Placement | null {
  const { trace } = car;
  if (trace.laps === 0 || t >= trace.cum[trace.laps]) return null;
  const k = lapIndexAt(trace, Math.max(t, 0));
  const lapTime = trace.cum[k + 1] - trace.cum[k];
  const u = Math.min(Math.max((t - trace.cum[k]) / lapTime, 0), 1);
  const phase = lapPhase(u, lapTime, car.pitIn[k] ?? false, car.pitOut[k] ?? false, track, pitLoss);
  if (phase.where === "pit") {
    if (track.pitLane) return { point: pointAt(track.pitLane, phase.frac), inPit: true, lapFrac: 0 };
    // No pit lane geometry: keep the car on the racing line between entry and exit.
    const span = 1 - track.pitEntry + track.pitExit;
    const lapFrac = track.pitEntry + phase.frac * span;
    return { point: pointAt(track.outline, lapFrac), inPit: true, lapFrac };
  }
  let lapFrac = phase.frac;
  // Standing start: cars line up behind the finish line in grid order and close up over lap 1.
  if (k === 0 && car.grid > 0) lapFrac -= car.grid * GRID_SLOT_FRACTION * (1 - u);
  return { point: pointAt(track.outline, lapFrac), inPit: false, lapFrac };
}
