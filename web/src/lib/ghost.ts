import type { Driver, Race, SimLap, SimResult, Stint } from "../types";

const median = (xs: number[]): number => {
  const s = xs.slice().sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

/** Assumed lap-time cost of one extra lap of tyre age, for the fake ghost only. */
const DEG_S_PER_LAP = 0.07;

/**
 * Placeholder for the simulator: a fake alternative race made by moving the driver's first
 * tyre stop by `shift` laps (positive = later) and nudging lap times for tyre age.
 * It only exists so the ghost car has something to follow until the TS sim port lands in M1b.
 */
export function makeShiftedGhost(race: Race, code: string, shift: number): SimResult | null {
  const driver = race.drivers.find((d) => d.code === code);
  if (!driver || driver.laps.length === 0) return null;
  const real = driver.laps;
  const stints = driver.actual_strategy.stints;
  const n = real.length;
  const label = (s: number) =>
    s === 0 ? "First stop as raced" : `First stop ${Math.abs(s)} lap${Math.abs(s) === 1 ? "" : "s"} ${s > 0 ? "later" : "earlier"}`;
  const asRaced = (): SimResult => ({
    driver: code,
    laps: real.map(({ lap, time_s, position, pit_in, pit_out }) => ({ lap, time_s, position, pit_in, pit_out })),
    stints,
    label: label(0),
  });
  if (stints.length < 2) return asRaced();

  const p = stints[0].end_lap; // real in-lap
  const latest = Math.min(stints[1].end_lap, n) - 2;
  const q = Math.min(Math.max(p + shift, 2), latest);
  // Clamping must never turn "later" into "earlier" (or move an unshifted stop).
  if ((q - p) * shift <= 0 || p + 1 > n || latest < 2) return asRaced();
  const moved = q - p;

  const neutral = new Set<number>();
  for (const z of race.neutralisations) for (let l = z.start_lap; l <= z.end_lap; l++) neutral.add(l);
  const clean = (from: number, to: number) =>
    real.filter((l) => l.lap >= from && l.lap <= to && !l.pit_in && !l.pit_out && !neutral.has(l.lap)).map((l) => l.time_s);
  const oldPace = median(clean(p - 5, p - 1)) || real[p - 1].time_s;
  const newPace = median(clean(p + 2, p + 6)) || oldPace;
  const inLapCost = Math.max(real[p - 1].time_s - oldPace, 0);
  const outLap = real[p].time_s;

  const outLapCost = Math.max(outLap - newPace, 0);
  // Real lap time with the cost of the real stop taken out (used under SC, where pace is not ours to model).
  const withoutStop = (k: number) => real[k - 1].time_s - (k === p ? inLapCost : k === p + 1 ? outLapCost : 0);

  const laps: SimLap[] = real.map((r) => {
    const k = r.lap;
    let time = r.time_s;
    if (k === q) time = (moved > 0 && !neutral.has(k) ? oldPace + DEG_S_PER_LAP * (k - p) : withoutStop(k)) + inLapCost;
    else if (k === q + 1) time = neutral.has(k) ? withoutStop(k) + outLapCost : outLap;
    else if (moved > 0 && k >= p && k < q) time = neutral.has(k) ? withoutStop(k) : oldPace + DEG_S_PER_LAP * (k - p + 1);
    else if (moved < 0 && k > q + 1 && k <= p + 1) time = neutral.has(k) ? withoutStop(k) : newPace + DEG_S_PER_LAP * (k - q - 2);
    else if (k > Math.max(p, q) + 1 && k <= stints[1].end_lap && !r.pit_in && !r.pit_out) time = r.time_s - DEG_S_PER_LAP * moved;
    return {
      lap: k,
      time_s: time,
      position: r.position,
      pit_in: k === q || (r.pit_in && k !== p),
      pit_out: k === q + 1 || (r.pit_out && k !== p + 1),
    };
  });
  rankAgainstField(laps, race.drivers, code);

  const newStints: Stint[] = stints.map((s, i) =>
    i === 0 ? { ...s, end_lap: q } : i === 1 ? { ...s, start_lap: q + 1 } : s,
  );
  return { driver: code, laps, stints: newStints, label: label(moved) };
}

/** Fill `position` per lap: order of crossing the line among the real field plus this trace. */
export function rankAgainstField(laps: SimLap[], field: Driver[], code: string): void {
  const others = field
    .filter((d) => d.code !== code)
    .map((d) => {
      const cum: number[] = [];
      d.laps.reduce((acc, l) => (cum.push(acc + l.time_s), acc + l.time_s), 0);
      return cum;
    });
  let t = 0;
  laps.forEach((lap, i) => {
    t += lap.time_s;
    lap.position = 1 + others.filter((cum) => cum.length > i && cum[i] < t).length;
  });
}
