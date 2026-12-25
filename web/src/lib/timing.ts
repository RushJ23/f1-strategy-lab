// Race time <-> race distance, for real cars and ghosts alike.
// A trace is a list of lap times; within a lap, distance is linear in time.

export interface Trace {
  /** cum[k] = race time at which lap k was completed; cum[0] = 0. */
  cum: number[];
  /** Number of completed laps in the trace. */
  laps: number;
}

export function buildTrace(laps: { time_s: number }[]): Trace {
  const cum = [0];
  for (const lap of laps) cum.push(cum[cum.length - 1] + lap.time_s);
  return { cum, laps: laps.length };
}

export function endTime(trace: Trace): number {
  return trace.cum[trace.laps];
}

/** Index of the lap in progress at time t (0-based), clamped to the last lap. */
export function lapIndexAt(trace: Trace, t: number): number {
  const { cum, laps } = trace;
  if (laps === 0 || t <= 0) return 0;
  if (t >= cum[laps]) return laps - 1;
  let lo = 0;
  let hi = laps;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= t) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Race distance in laps (fractional) covered at time t. Clamped to [0, laps]. */
export function progressAt(trace: Trace, t: number): number {
  const { cum, laps } = trace;
  if (laps === 0 || t <= 0) return 0;
  if (t >= cum[laps]) return laps;
  const k = lapIndexAt(trace, t);
  return k + (t - cum[k]) / (cum[k + 1] - cum[k]);
}

/** Inverse of progressAt: race time at which a distance (in laps) was reached. */
export function timeAtProgress(trace: Trace, progress: number): number {
  const { cum, laps } = trace;
  if (laps === 0 || progress <= 0) return 0;
  if (progress >= laps) return cum[laps];
  const k = Math.floor(progress);
  return cum[k] + (progress - k) * (cum[k + 1] - cum[k]);
}

/**
 * Seconds by which `behind` trails `ahead` at time t, measured the way timing screens do:
 * how long ago `ahead` passed the point of the track where `behind` is now.
 * Freezes once `behind` has stopped (finished or retired).
 */
export function gapBehind(ahead: Trace, behind: Trace, t: number): number {
  const tb = Math.min(t, endTime(behind));
  return tb - timeAtProgress(ahead, progressAt(behind, tb));
}

/** Signed version: positive when `other` is behind `ref`, negative when it is ahead. */
export function signedDelta(ref: Trace, other: Trace, t: number): number {
  return progressAt(other, t) <= progressAt(ref, t) ? gapBehind(ref, other, t) : -gapBehind(other, ref, t);
}

export type CarState = "running" | "finished" | "out";

export interface StandingInput {
  code: string;
  trace: Trace;
  grid: number;
  /** Official classified position, used once cars have finished (it includes penalties). */
  finish?: number | null;
}

export interface Standing {
  code: string;
  position: number;
  state: CarState;
  progress: number;
  /** Seconds behind the leader; null for the leader, retired cars and cars a lap or more down. */
  gap: number | null;
  /** Seconds behind the car ahead; null in the same cases as gap. */
  interval: number | null;
  /** Whole laps behind the leader. */
  lapsDown: number;
}

/** Time the winner took the flag: the earliest finish among cars that did the most laps. */
export function winnerFinishTime(traces: Trace[]): number {
  const most = Math.max(0, ...traces.map((tr) => tr.laps));
  return Math.min(...traces.filter((tr) => tr.laps === most).map(endTime));
}

/** Live classification at race time t. */
export function computeStandings(cars: StandingInput[], t: number): Standing[] {
  const flag = winnerFinishTime(cars.map((c) => c.trace));
  const rows = cars.map((car) => {
    const end = endTime(car.trace);
    const stopped = t >= end;
    const state: CarState = !stopped ? "running" : car.trace.laps === 0 || end < flag ? "out" : "finished";
    return { car, state, end, progress: progressAt(car.trace, t) };
  });
  // Once nobody is running the official order applies to everyone: it ranks retirements that
  // completed enough laps to be classified ahead of slower finishers.
  const settled = rows.every((r) => r.state !== "running");
  rows.sort(
    (a, b) =>
      (settled && a.car.finish && b.car.finish ? a.car.finish - b.car.finish : 0) ||
      Number(a.state === "out") - Number(b.state === "out") ||
      (a.state === "finished" && b.state === "finished" && a.car.finish && b.car.finish
        ? a.car.finish - b.car.finish
        : 0) ||
      b.progress - a.progress ||
      (a.state !== "running" && b.state !== "running" ? a.end - b.end : 0) ||
      a.car.grid - b.car.grid,
  );
  const leader = rows[0];
  const gaps = rows.map((row, i) => {
    const lapsDown = leader ? Math.floor(leader.progress - row.progress + 1e-9) : 0;
    return i > 0 && row.state !== "out" && lapsDown < 1 ? Math.max(0, gapBehind(leader.car.trace, row.car.trace, t)) : null;
  });
  return rows.map((row, i) => {
    const lapsDown = leader ? Math.floor(leader.progress - row.progress + 1e-9) : 0;
    const timed = gaps[i] !== null;
    const prev = rows[i - 1];
    // The official order can differ from the order on the road (time penalties): no interval then.
    const behindPrev = prev && gaps[i - 1] !== null && gaps[i]! < gaps[i - 1]!;
    return {
      code: row.car.code,
      position: i + 1,
      state: row.state,
      progress: row.progress,
      gap: gaps[i],
      interval:
        timed && prev && !behindPrev && prev.progress - row.progress < 1
          ? Math.max(0, gapBehind(prev.car.trace, row.car.trace, t))
          : null,
      lapsDown,
    };
  });
}
