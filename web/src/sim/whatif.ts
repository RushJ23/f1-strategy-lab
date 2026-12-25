// What-if mode on an exported race: the semantics of `python -m f1sim whatif` (f1sim/whatif.py).

import type { Driver, Race, SimLap, Stint } from "../types";
import { makeBuffers, positionsAt, prepare, randomSchedule, RETIRED, runOne, type Prepared, type SimInput } from "./engine";
import { makeRng } from "./rng";
import type { ScheduleEntry, ScMode } from "./types";

export const MAX_SC_DRAWS = 50;
const STREAM = { noise: 0, pit: 1, pass: 2, schedule: 3 };

/** Took the flag (f1sim/ingest.py `scored`); everyone else retires after laps_completed. */
const tookFlag = (d: Driver, totalLaps: number): boolean => d.classified && d.laps_completed >= 0.95 * totalLaps;

export const actualSchedule = (race: Race): ScheduleEntry[] => race.neutralisations.flatMap((n) => n.laps);

/**
 * Last lap every car that took the flag has a real lap time for. A what-if starting later would have
 * no state for the cars several laps down (a missing history lap means retired).
 */
export const historyLimit = (race: Race): number =>
  Math.min(race.total_laps - 1, ...race.drivers.filter((d) => tookFlag(d, race.total_laps)).map((d) => d.laps.length));

/** Simulator inputs for the race as it was run: what `validate.replay` builds in Python. */
export function raceInput(race: Race, fromLap = 0): SimInput {
  return {
    model: race.model,
    drivers: race.drivers.map((d) => d.code),
    grid: race.drivers.map((d) => d.grid),
    strategies: race.drivers.map((d) => d.actual_strategy.stints),
    totalLaps: race.total_laps,
    schedule: actualSchedule(race),
    lastLap: race.drivers.map((d) => (tookFlag(d, race.total_laps) ? race.total_laps : d.laps_completed)),
    history:
      fromLap > 0
        ? race.drivers.map((d) => Array.from({ length: fromLap }, (_, k) => (k < d.laps.length ? d.laps[k].time_s : NaN)))
        : undefined,
  };
}

/**
 * Last lap a what-if may start from: the lap before the first stop that differs from the real
 * strategy (f1sim.whatif.max_from_lap). 0 = only a what-if from the grid is consistent with the real laps.
 */
export function maxFromLap(actual: Stint[], stints: Stint[], totalLaps: number): number {
  if (!actual.length || !stints.length || actual[0].compound !== stints[0].compound) return 0;
  for (let k = 1; k < Math.max(actual.length, stints.length); k++) {
    const a = actual[k];
    const b = stints[k];
    if (a && b && a.start_lap === b.start_lap && a.compound === b.compound) continue;
    return Math.max(0, Math.min(a?.start_lap ?? Infinity, b?.start_lap ?? Infinity) - 2);
  }
  return totalLaps - 1;
}

/** Stints already under way at fromLap take the real tyre age (f1sim.whatif.align_to_history). */
export function alignToHistory(actual: Stint[], stints: Stint[], fromLap: number, totalLaps: number): Stint[] {
  if (fromLap <= 0) return stints;
  const limit = maxFromLap(actual, stints, totalLaps);
  if (fromLap > limit) throw new Error(`The what-if strategy differs from the real one before lap ${fromLap}; start from lap ${limit} or earlier`);
  return stints.map((s, i) => (s.start_lap <= fromLap && actual[i] ? { ...s, tyre_age_start: actual[i].tyre_age_start } : s));
}

export interface PlanGroup {
  schedule: ScheduleEntry[];
  runs: number;
}

/** Neutralisation schedules and how many runs use each (f1sim.whatif.schedules). */
export function schedulePlan(race: Race, sc: ScMode, runs: number, seed: number, fromLap = 0): PlanGroup[] {
  if (sc === "actual") return [{ schedule: actualSchedule(race), runs }];
  if (sc === "none") return [{ schedule: [], runs }];
  const rng = makeRng(seed, STREAM.schedule);
  const draws = Math.max(1, Math.min(runs, MAX_SC_DRAWS));
  return Array.from({ length: draws }, (_, i) => ({
    // laps up to fromLap are real, so neutralisations drawn there are dropped
    schedule: randomSchedule(race.model, race.total_laps, rng).filter((e) => e.lap > fromLap),
    runs: Math.floor(runs / draws) + (i < runs % draws ? 1 : 0),
  }));
}

export interface ArmRuns {
  runs: number;
  n: number;
  /** [run * n + driver] final classification, 1-based. */
  pos: Uint8Array;
  /** [run * n + driver] race time, RETIRED for retirements. */
  end: Float64Array;
  /** [run] the marked driver's time over its first `mark.laps` laps (RETIRED if it retires); its race time by default. */
  timed: Float64Array;
}

/**
 * Monte Carlo over a plan. Run r always uses the streams (seed, r), whatever the strategies, so two
 * arms run with the same seed share lap and pit noise (common random numbers).
 */
export function runPlan(
  base: SimInput,
  plan: PlanGroup[],
  seed: number,
  onRun?: (done: number) => void,
  mark?: { driver: number; laps: number },
): ArmRuns {
  const n = base.drivers.length;
  const runs = plan.reduce((a, g) => a + g.runs, 0);
  const pos = new Uint8Array(runs * n);
  const end = new Float64Array(runs * n);
  const timed = new Float64Array(runs);
  let r = 0;
  for (const group of plan) {
    const prep = prepare({ ...base, schedule: group.schedule });
    const buf = makeBuffers(prep);
    for (let k = 0; k < group.runs; k++, r++) {
      runOne(prep, runRng(seed, r), buf);
      for (let i = 0; i < n; i++) {
        pos[r * n + i] = buf.finalPos[i];
        end[r * n + i] = buf.cum[i * prep.laps + prep.laps - 1];
      }
      if (mark) {
        const laps = Math.min(Math.max(mark.laps, 1), prep.laps);
        timed[r] = end[r * n + mark.driver] < RETIRED / 2 ? buf.cum[mark.driver * prep.laps + laps - 1] : RETIRED;
      }
      onRun?.(r + 1);
    }
  }
  return { runs, n, pos, end, timed };
}

const runRng = (seed: number, run: number) => ({
  noise: makeRng(seed, STREAM.noise, run),
  pit: makeRng(seed, STREAM.pit, run),
  pass: makeRng(seed, STREAM.pass, run),
});

/** One driver's lap-by-lap trace from run `run` of a plan (the same race `runPlan` simulated). */
export function traceRun(base: SimInput, plan: PlanGroup[], seed: number, run: number, driver: number): SimLap[] {
  let first = 0;
  const group = plan.find((g) => (run < first + g.runs ? true : ((first += g.runs), false))) ?? plan[plan.length - 1];
  const prep: Prepared = prepare({ ...base, schedule: group.schedule });
  const buf = makeBuffers(prep);
  runOne(prep, runRng(seed, run), buf);
  const pos = new Int32Array(prep.n);
  const laps: SimLap[] = [];
  for (let lap = 1; lap <= prep.laps; lap++) {
    const at = driver * prep.laps + lap - 1;
    if (!(buf.cum[at] < RETIRED / 2)) break;
    positionsAt(prep, buf.cum, lap, pos);
    laps.push({ lap, time_s: buf.lapTimes[at], position: pos[driver], pit_in: prep.pitIn[at] === 1, pit_out: prep.pitOut[at] === 1 });
  }
  return laps;
}

export interface WhatIfRequest {
  driver: string;
  stints: Stint[];
  sc: ScMode;
  /** Start from the real race state at the end of this lap; 0 = from the grid. */
  fromLap: number;
  runs: number;
  seed: number;
}

export interface ArmStats {
  /** counts[p - 1] = runs finishing in position p. */
  counts: number[];
  meanPos: number;
  medianPos: number;
  /** Median gap to the winner (s) over runs the driver finished; null if never. */
  medianGap: number | null;
  /** Mean race time (s) over runs the driver finished. */
  meanTime: number | null;
}

export interface WhatIfResult {
  request: WhatIfRequest;
  /** Stints as simulated (tyre ages aligned to the real race up to fromLap). */
  stints: Stint[];
  runs: number;
  fieldSize: number;
  actual: ArmStats;
  whatif: ArmStats;
  /** Share of paired runs where the what-if finishes ahead of / behind the real strategy. */
  pBetter: number;
  pWorse: number;
  /** What-if minus real-strategy race time over paired runs: negative = what-if faster. */
  timeDelta: { mean: number; median: number; p10: number; p90: number } | null;
  scDraws: number;
  drawsWithNeutralisation: number;
  /**
   * The trace the ghost car follows: the real car's laps plus (what-if - real strategy) lap by lap from
   * the paired run with the median race-time difference. `delta` is that run's difference (s);
   * `position` is where the ghost's race time ranks among the real cars.
   */
  ghost: { run: number; position: number; delta: number; laps: SimLap[] };
  elapsedMs: number;
}

const quantile = (sorted: number[], q: number): number => {
  if (!sorted.length) return NaN;
  const x = (sorted.length - 1) * q;
  const lo = Math.floor(x);
  return sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (x - lo);
};

function armStats(arm: ArmRuns, i: number): ArmStats {
  const counts = new Array<number>(arm.n).fill(0);
  const pos: number[] = [];
  const gaps: number[] = [];
  let timeSum = 0;
  for (let r = 0; r < arm.runs; r++) {
    const p = arm.pos[r * arm.n + i];
    counts[p - 1]++;
    pos.push(p);
    const end = arm.end[r * arm.n + i];
    if (end < RETIRED / 2) {
      let win = Infinity;
      for (let j = 0; j < arm.n; j++) win = Math.min(win, arm.end[r * arm.n + j]);
      gaps.push(end - win);
      timeSum += end;
    }
  }
  pos.sort((a, b) => a - b);
  gaps.sort((a, b) => a - b);
  return {
    counts,
    meanPos: pos.reduce((a, b) => a + b, 0) / Math.max(1, pos.length),
    medianPos: quantile(pos, 0.5),
    medianGap: gaps.length ? quantile(gaps, 0.5) : null,
    meanTime: gaps.length ? timeSum / gaps.length : null,
  };
}

/** Run closest to the middle of the distribution: median finishing position, then median race time. */
export function medianRun(arm: ArmRuns, i: number): number {
  const pos = Array.from({ length: arm.runs }, (_, r) => arm.pos[r * arm.n + i]).sort((a, b) => a - b);
  const target = pos[Math.floor((pos.length - 1) / 2)];
  const runs = Array.from({ length: arm.runs }, (_, r) => r).filter((r) => arm.pos[r * arm.n + i] === target);
  const times = runs.map((r) => arm.end[r * arm.n + i]).sort((a, b) => a - b);
  const mid = times[Math.floor((times.length - 1) / 2)];
  return runs.reduce((best, r) => (Math.abs(arm.end[r * arm.n + i] - mid) < Math.abs(arm.end[best * arm.n + i] - mid) ? r : best), runs[0]);
}

/** Paired run whose (what-if - real strategy) time over the marked laps is the median one; the median what-if run if the driver never finishes both. */
export function medianPair(actual: ArmRuns, whatif: ArmRuns, i: number): number {
  const runs: number[] = [];
  for (let r = 0; r < whatif.runs; r++) {
    if (actual.timed[r] < RETIRED / 2 && whatif.timed[r] < RETIRED / 2) runs.push(r);
  }
  if (!runs.length) return medianRun(whatif, i);
  const delta = (r: number) => whatif.timed[r] - actual.timed[r];
  runs.sort((a, b) => delta(a) - delta(b) || a - b);
  return runs[Math.floor((runs.length - 1) / 2)];
}

/**
 * The ghost's laps: the real lap times shifted by what the strategy change did in one paired run.
 * Both arms saw the same noise and safety cars, so model error cancels: an unchanged strategy gives
 * the real car exactly, and the final gap to the real car is that run's race-time difference.
 */
export function pairedGhost(race: Race, i: number, real: SimLap[], alt: SimLap[]): { laps: SimLap[]; delta: number; position: number } {
  const own = race.drivers[i].laps;
  const count = Math.min(own.length, real.length, alt.length);
  const laps: SimLap[] = [];
  let cum = 0;
  let delta = 0;
  for (let k = 0; k < count; k++) {
    const d = alt[k].time_s - real[k].time_s;
    delta += d;
    cum += own[k].time_s + d;
    let ahead = 0;
    race.drivers.forEach((o, j) => {
      if (j === i || o.laps.length <= k) return;
      let t = 0;
      for (let m = 0; m <= k; m++) t += o.laps[m].time_s;
      if (t < cum) ahead++;
    });
    laps.push({ lap: k + 1, time_s: own[k].time_s + d, position: ahead + 1, pit_in: alt[k].pit_in, pit_out: alt[k].pit_out });
  }
  // at the flag: cars that did more laps are ahead, cars that did fewer are behind
  const ahead = race.drivers.filter((o, j) => {
    if (j === i || !count) return false;
    if (o.laps.length !== count) return o.laps.length > count;
    return o.laps.reduce((t, l) => t + l.time_s, 0) < cum;
  }).length;
  return { laps, delta, position: ahead + 1 };
}

/** Compare `driver` on the real strategy and on `stints`: same schedules and seeds for both arms. */
export function runWhatIf(race: Race, req: WhatIfRequest, onProgress?: (done: number, total: number) => void): WhatIfResult {
  const started = performance.now();
  const i = race.drivers.findIndex((d) => d.code === req.driver);
  if (i < 0) throw new Error(`Unknown driver ${req.driver}`);
  if (!(req.fromLap >= 0 && req.fromLap < race.total_laps)) throw new Error(`Start lap must be between 0 and ${race.total_laps - 1}`);
  const unknown = req.stints.map((s) => s.compound).filter((c) => !race.model.compounds[c]);
  if (unknown.length) throw new Error(`No tyre model for ${[...new Set(unknown)].join(", ")} in this race`);
  const stints = alignToHistory(race.drivers[i].actual_strategy.stints, req.stints, req.fromLap, race.total_laps);
  const base = raceInput(race, req.fromLap);
  const alt: SimInput = { ...base, strategies: base.strategies.map((s, k) => (k === i ? stints : s)) };
  const plan = schedulePlan(race, req.sc, req.runs, req.seed, req.fromLap);
  const total = 2 * req.runs;
  const step = Math.max(1, Math.floor(req.runs / 50));
  const tick = (offset: number) => (done: number) => {
    if (onProgress && (done % step === 0 || done === req.runs)) onProgress(offset + done, total);
  };
  // Race time is compared over the laps the real car completed, so a lapped car's ghost and the panel agree.
  const mark = { driver: i, laps: race.drivers[i].laps.length || race.total_laps };
  const actual = runPlan(base, plan, req.seed, tick(0), mark);
  const whatif = runPlan(alt, plan, req.seed, tick(req.runs), mark);

  let better = 0;
  let worse = 0;
  const deltas: number[] = [];
  for (let r = 0; r < req.runs; r++) {
    const a = actual.pos[r * actual.n + i];
    const w = whatif.pos[r * whatif.n + i];
    if (w < a) better++;
    else if (w > a) worse++;
    const ta = actual.timed[r];
    const tw = whatif.timed[r];
    if (ta < RETIRED / 2 && tw < RETIRED / 2) deltas.push(tw - ta);
  }
  deltas.sort((a, b) => a - b);
  const run = medianPair(actual, whatif, i);
  const ghost = pairedGhost(race, i, traceRun(base, plan, req.seed, run, i), traceRun(alt, plan, req.seed, run, i));
  return {
    request: req,
    stints,
    runs: req.runs,
    fieldSize: race.drivers.length,
    actual: armStats(actual, i),
    whatif: armStats(whatif, i),
    pBetter: better / req.runs,
    pWorse: worse / req.runs,
    timeDelta: deltas.length
      ? { mean: deltas.reduce((a, b) => a + b, 0) / deltas.length, median: deltas[Math.floor((deltas.length - 1) / 2)], p10: quantile(deltas, 0.1), p90: quantile(deltas, 0.9) }
      : null,
    scDraws: plan.length,
    drawsWithNeutralisation: plan.filter((g) => g.schedule.length > 0).length,
    ghost: { run, ...ghost },
    elapsedMs: performance.now() - started,
  };
}
