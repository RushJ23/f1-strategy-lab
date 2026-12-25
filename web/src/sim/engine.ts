// Lap-by-lap race simulator: TypeScript port of f1sim/sim.py, one Monte Carlo run at a time.
// Algorithm and semantics: docs/SIM_SPEC.md. The Python simulator is the source of truth; the
// parity tests (parity.test.ts) hold this file to it.

import type { Rng } from "./rng";
import type { SimModel, ScheduleEntry, SimStint } from "./types";

export const RETIRED = 1e9;
const PIT_BYPASS_FRAC = 0.3;
/** Pit-noise draws reserved per driver, so one driver's extra stop does not shift the others' draws. */
const PIT_SLOTS = 8;

export interface SimInput {
  model: SimModel;
  drivers: string[];
  /** Grid slot per driver, 0 = pit-lane start. */
  grid: number[];
  strategies: SimStint[][];
  totalLaps: number;
  /** Neutralised laps; laps not listed are green. */
  schedule: ScheduleEntry[];
  /** Laps completed before retiring, per driver (totalLaps = finishes). */
  lastLap: number[];
  /** Real lap times [driver][lap], NaN where missing: the race is simulated from the end of the last one. */
  history?: number[][];
}

export interface Prepared {
  input: SimInput;
  n: number;
  laps: number;
  start: number;
  tyre: Float64Array;
  pitIn: Uint8Array;
  pitOut: Uint8Array;
  pitSlot: Int32Array;
  pace: Float64Array;
  gridpos: Float64Array;
  lastLap: Int32Array;
  sched: (ScheduleEntry | undefined)[];
  histLap: Float64Array;
  histCum: Float64Array;
  t0: Float64Array;
}

export interface RunBuffers {
  /** [driver * laps + lap], NaN after retirement. */
  lapTimes: Float64Array;
  /** Cumulative race time, RETIRED after retirement. */
  cum: Float64Array;
  /** Final classification, 1-based. */
  finalPos: Int32Array;
}

export function tyrePenalty(model: SimModel, compound: string, age: number): number {
  const c = model.compounds[compound];
  if (!c) return 0.05 * age; // CompoundModel() defaults in f1sim/model.py
  let out = c.base_offset_s + c.deg_s_per_lap * age + c.deg_quad * age * age;
  if (c.cliff_lap !== null && c.cliff_lap !== undefined) {
    const over = age - c.cliff_lap;
    out = out + c.cliff_slope_s_per_lap * (over > 0 ? over : 0);
  }
  return out;
}

export function pitLossNeutral(model: SimModel, factor: number): number {
  return Math.max(2.0, model.pit_loss_s - (factor - 1.0) * PIT_BYPASS_FRAC * model.pit_lane_time_s);
}

export function prepare(input: SimInput): Prepared {
  const { model, drivers, totalLaps: L } = input;
  const n = drivers.length;
  const tyre = new Float64Array(n * L);
  const pitIn = new Uint8Array(n * L);
  const pitOut = new Uint8Array(n * L);
  const pitSlot = new Int32Array(n * L);
  for (let i = 0; i < n; i++) {
    const stints = (input.strategies[i] ?? []).slice().sort((a, b) => a.start_lap - b.start_lap);
    let stops = 0;
    stints.forEach((st, k) => {
      const a = st.start_lap;
      const b = k === stints.length - 1 ? L : Math.min(st.end_lap, L); // the last stint always runs to the flag
      for (let lap = a; lap <= b; lap++) tyre[i * L + lap - 1] = tyrePenalty(model, st.compound, (st.tyre_age_start ?? 0) + lap - a + 1);
      if (k > 0 && a >= 1 && a <= L) pitOut[i * L + a - 1] = 1;
      if (k < stints.length - 1 && b >= 1) {
        pitIn[i * L + b - 1] = 1;
        pitSlot[i * L + b - 1] = i * PIT_SLOTS + (stops++ % PIT_SLOTS);
      }
    });
  }
  const pace = Float64Array.from(drivers, (d) => model.driver_pace_s[d] ?? 0);
  const gridpos = Float64Array.from(input.grid, (g) => g || n + 1); // pit-lane starters line up behind the field
  const lastLap = Int32Array.from(input.lastLap);
  const sched: (ScheduleEntry | undefined)[] = new Array(L + 2).fill(undefined);
  for (const e of input.schedule) if (e.lap >= 1 && e.lap <= L) sched[e.lap] = e;

  const start = input.history?.length ? Math.max(0, ...input.history.map((h) => h.length)) : 0;
  const histLap = new Float64Array(n * start).fill(NaN);
  const histCum = new Float64Array(n * start).fill(RETIRED);
  const t0 = new Float64Array(n);
  if (start > 0) {
    for (let i = 0; i < n; i++) {
      const h = input.history![i] ?? [];
      let acc = 0;
      for (let k = 0; k < start; k++) {
        const v = k < h.length ? h[k] : NaN;
        const missing = Number.isNaN(v);
        histLap[i * start + k] = v;
        if (!missing) acc += v;
        histCum[i * start + k] = missing || lastLap[i] < k + 1 ? RETIRED : acc;
      }
      t0[i] = histCum[i * start + start - 1];
      if (Number.isNaN(histLap[i * start + start - 1])) lastLap[i] = Math.min(lastLap[i], start);
    }
  }
  return { input, n, laps: L, start, tyre, pitIn, pitOut, pitSlot, pace, gridpos, lastLap, sched, histLap, histCum, t0 };
}

export function makeBuffers(prep: Prepared): RunBuffers {
  return {
    lapTimes: new Float64Array(prep.n * prep.laps),
    cum: new Float64Array(prep.n * prep.laps),
    finalPos: new Int32Array(prep.n),
  };
}

/** Indices 0..n-1 ordered by key, ties keeping index order (numpy's stable argsort). */
function argsort(key: Float64Array, order: Int32Array): void {
  const n = order.length;
  for (let i = 0; i < n; i++) {
    const k = key[i];
    let j = i - 1;
    while (j >= 0 && key[order[j]] > k) {
      order[j + 1] = order[j];
      j--;
    }
    order[j + 1] = i;
  }
}

export interface RunRng {
  /** Lap noise: one draw per car per lap. */
  noise: Rng;
  /** Pit-stop noise: PIT_SLOTS draws per car, taken once per run. */
  pit: Rng;
  /** Overtake draws. */
  pass: Rng;
}

interface Scratch {
  t: Float64Array;
  exp: Float64Array;
  lapT: Float64Array;
  free: Float64Array;
  next: Float64Array;
  key: Float64Array;
  order: Int32Array;
  alive: Uint8Array;
  pitEps: Float64Array;
  med: number[];
}

const scratchFor = new WeakMap<Prepared, Scratch>();
function scratch(prep: Prepared): Scratch {
  let s = scratchFor.get(prep);
  if (!s) {
    const f = () => new Float64Array(prep.n);
    s = { t: f(), exp: f(), lapT: f(), free: f(), next: f(), key: f(), order: new Int32Array(prep.n), alive: new Uint8Array(prep.n),
          pitEps: new Float64Array(prep.n * PIT_SLOTS), med: [] };
    scratchFor.set(prep, s);
  }
  return s;
}

/**
 * Simulate one race into `out`. `rng = null` is the noise-free mode: no lap, pit or lap-1 noise,
 * and a pass succeeds exactly when its probability is above 0.5.
 */
export function runOne(prep: Prepared, rng: RunRng | null, out: RunBuffers): void {
  const { n, laps: L, start, tyre, pitIn, pitOut, pitSlot, pace, gridpos, lastLap, sched } = prep;
  const model = prep.input.model;
  const ot = model.overtake;
  const sc = model.sc;
  const { t, exp, lapT, free, next, key, order, alive, pitEps, med } = scratch(prep);
  const { lapTimes, cum } = out;
  const noisy = rng !== null;
  const sd = noisy ? model.lap_noise_sd_s : 0;

  lapTimes.fill(NaN);
  cum.fill(RETIRED);
  for (let i = 0; i < n; i++) {
    t[i] = start > 0 ? prep.t0[i] : 0;
    for (let k = 0; k < start; k++) {
      lapTimes[i * L + k] = prep.histLap[i * start + k];
      cum[i * L + k] = prep.histCum[i * start + k];
    }
  }
  if (noisy) for (let s = 0; s < pitEps.length; s++) pitEps[s] = rng.pit.normal() * model.pit_loss_sd_s;
  else pitEps.fill(0);
  let scLine = NaN;

  for (let lap = start + 1; lap <= L; lap++) {
    const li = lap - 1;
    const entry = sched[lap];
    const kind = entry ? entry.type : "G";
    let anyPit = false;
    for (let i = 0; i < n; i++) {
      alive[i] = lastLap[i] >= lap ? 1 : 0;
      exp[i] = model.base_lap_s + pace[i] - model.fuel_effect_s_per_lap * li + tyre[i * L + li];
      if (pitIn[i * L + li] || pitOut[i * L + li]) anyPit = true;
    }

    if (lap === 1) {
      for (let i = 0; i < n; i++) {
        const eps = noisy ? rng.noise.normal() : 0;
        const base = model.lap1_base_s + model.lap1_grid_slope_s * (gridpos[i] - 1) + pace[i] + tyre[i * L];
        lapT[i] = base + eps * (noisy ? model.lap1_noise_sd_s : 0);
        if (entry) lapT[i] = lapT[i] + (entry.lead_factor - 1.0) * exp[i]; // neutralised first lap
      }
    } else if (kind === "G") {
      // dirty air: gap to the next car ahead at the start of the lap
      for (let i = 0; i < n; i++) key[i] = alive[i] ? t[i] : RETIRED;
      argsort(key, order);
      for (let r = 0; r < n; r++) {
        const i = order[r];
        const gap = r === 0 ? Infinity : key[i] - key[order[r - 1]];
        lapT[i] = gap < ot.dirty_air_gap_s ? ot.dirty_air_penalty_s : 0;
      }
      for (let i = 0; i < n; i++) {
        const eps = noisy ? rng.noise.normal() : 0;
        lapT[i] = exp[i] + eps * sd + lapT[i];
      }
    } else if (kind === "VSC") {
      for (let i = 0; i < n; i++) {
        const eps = noisy ? rng.noise.normal() : 0;
        lapT[i] = exp[i] * entry!.lead_factor + eps * sd;
      }
    } else {
      // SC: everyone closes up to the train at one common catch-up pace
      med.length = 0;
      for (let i = 0; i < n; i++) {
        if (noisy) rng.noise.normal(); // keep the noise stream aligned lap by lap
        if (alive[i]) med.push(exp[i]);
      }
      med.sort((a, b) => a - b);
      const m = med.length;
      const median = m === 0 ? NaN : m % 2 ? med[(m - 1) / 2] : (med[m / 2 - 1] + med[m / 2]) / 2;
      const v = median * entry!.catchup_factor;
      for (let i = 0; i < n; i++) lapT[i] = v;
    }

    if (anyPit) {
      let lossIn = model.pit_in_loss_s;
      let lossOut = model.pit_out_loss_s;
      if (kind !== "G" && lap !== 1) {
        const f = kind === "VSC" ? entry!.lead_factor : entry!.catchup_factor;
        const total = pitLossNeutral(model, f);
        const share = model.pit_in_loss_s / Math.max(model.pit_loss_s, 1e-6);
        lossIn = total * share;
        lossOut = total * (1 - share);
      }
      for (let i = 0; i < n; i++) {
        const at = i * L + li;
        lapT[i] = lapT[i] + (pitIn[at] ? lossIn + pitEps[pitSlot[at]] : 0) + (pitOut[at] ? lossOut : 0);
      }
    }

    const nxt = sched[lap + 1];
    const deploy = kind === "G" && nxt && nxt.deploy_time_s !== undefined && nxt.deploy_time_s !== null ? nxt : null;
    for (let i = 0; i < n; i++) {
      if (!alive[i]) {
        free[i] = RETIRED;
        continue;
      }
      let f = t[i] + lapT[i];
      if (deploy) {
        // SC called while this car is still on the lap: the rest of it is at catch-up pace
        const late = Math.min(Math.max(f - deploy.deploy_time_s!, 0), lapT[i]);
        f = f + late * ((deploy.deploy_factor ?? sc.catchup_factor) - 1.0);
      }
      free[i] = f;
    }

    if (lap === 1) {
      next.set(free);
    } else if (kind === "G" || kind === "VSC") {
      // traffic: cars in start-of-lap order cannot drive through the car ahead
      const allowPass = kind === "G";
      argsort(t, order);
      next.set(free);
      for (let k = 1; k < n; k++) {
        const ck = order[k];
        if (!alive[ck] || pitIn[ck * L + li] || pitOut[ck * L + li]) continue;
        for (let j = k - 1; j >= 0; j--) {
          const cj = order[j];
          if (!alive[cj] || pitIn[cj * L + li] || pitOut[cj * L + li]) continue;
          if (!(next[ck] < next[cj] + ot.min_gap_s)) continue;
          if (allowPass && next[ck] < next[cj]) {
            const p = 1.0 / (1.0 + Math.exp(-(exp[cj] - exp[ck] - ot.pace_delta_needed_s) / ot.scale_s));
            if ((noisy ? rng.pass.random() : 0.5) < p) continue; // passed: look at the next car up the road
          }
          next[ck] = next[cj] + ot.min_gap_s;
          break;
        }
      }
      scLine = NaN;
    } else {
      let lead = 0;
      let best = Infinity;
      for (let i = 0; i < n; i++) {
        const v = alive[i] ? t[i] : RETIRED;
        if (v < best) {
          best = v;
          lead = i;
        }
      }
      if (Number.isNaN(scLine)) scLine = t[lead]; // the SC picks up the leader where he is
      scLine = scLine + entry!.lead_factor * exp[lead];
      argsort(free, order);
      next.set(free);
      next[order[0]] = Math.max(next[order[0]], scLine);
      for (let k = 1; k < n; k++) {
        const c = order[k];
        if (next[c] < RETIRED / 2) next[c] = Math.max(next[c], next[order[k - 1]] + sc.sc_gap_s);
      }
    }

    for (let i = 0; i < n; i++) {
      const v = alive[i] ? next[i] : RETIRED;
      lapTimes[i * L + li] = alive[i] ? v - t[i] : NaN;
      cum[i * L + li] = v;
      t[i] = v;
    }
  }
  positionsAt(prep, cum, L, out.finalPos);
}

/** Classification at the end of `lap`: running cars by time, retired cars behind them by laps completed. */
export function positionsAt(prep: Prepared, cum: Float64Array, lap: number, pos: Int32Array): void {
  const { n, laps: L, lastLap, gridpos } = prep;
  const { key, order } = scratch(prep);
  for (let i = 0; i < n; i++) {
    const c = cum[i * L + lap - 1];
    key[i] = c < RETIRED / 2 ? c : RETIRED + (L - lastLap[i]) * 1e3 + gridpos[i];
  }
  argsort(key, order);
  for (let r = 0; r < n; r++) pos[order[r]] = r + 1;
}

/** What-if mode: draw SC / VSC periods at the model's per-lap rates (f1sim.sim.random_schedule). */
export function randomSchedule(model: SimModel, totalLaps: number, rng: Rng): ScheduleEntry[] {
  const sc = model.sc;
  const out: ScheduleEntry[] = [];
  let lap = 2;
  while (lap <= totalLaps - 2) {
    const u = rng.random();
    if (u < sc.random_sc_prob_per_lap) {
      const len = 3 + Math.floor(rng.random() * 3);
      for (let k = 0; k < len; k++) {
        if (lap + k > totalLaps) continue;
        const partial = k === 0;
        out.push({ lap: lap + k, type: "SC", lead_factor: partial ? 1.25 : sc.lap_time_factor, catchup_factor: partial ? 1.15 : sc.catchup_factor });
      }
      lap += len + 3;
    } else if (u < sc.random_sc_prob_per_lap + sc.random_vsc_prob_per_lap) {
      for (let k = 0; k < 2; k++) {
        if (lap + k > totalLaps) continue;
        const f = 1.0 + (sc.vsc_lap_time_factor - 1.0) * (k === 0 ? 0.5 : 1.0);
        out.push({ lap: lap + k, type: "VSC", lead_factor: f, catchup_factor: f });
      }
      lap += 5;
    } else {
      lap += 1;
    }
  }
  return out;
}
