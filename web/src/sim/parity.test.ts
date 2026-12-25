import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseRace } from "../lib/data";
import type { Race, Stint } from "../types";
import { makeBuffers, prepare, runOne } from "./engine";
import type { ScheduleEntry, ScMode } from "./types";
import { raceInput, runPlan, schedulePlan, type PlanGroup } from "./whatif";

// Golden outputs of the Python simulator, written by `uv run python -m f1sim fixtures` (f1sim/parity.py).
const read = (rel: string) => JSON.parse(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8"));
const races = new Map<string, Race>();
const loadRace = (id: string): Race => {
  if (!races.has(id)) races.set(id, parseRace(read(`../../public/data/races/${id}.json`)));
  return races.get(id)!;
};

interface Case {
  name: string;
  race: string;
  from_lap: number;
  sc: ScMode;
  driver?: string;
  stints?: Stint[];
}
interface DetCase extends Case {
  lap_times: (number | null)[][];
  final_pos: number[];
}
interface McCase extends Case {
  runs: number;
  seed: number;
  mean_pos: number[];
  p_win: number[];
  dist?: number[];
  plan?: { schedule: ScheduleEntry[]; runs: number }[];
}

function inputFor(c: Case) {
  const race = loadRace(c.race);
  const base = raceInput(race, c.from_lap);
  const i = race.drivers.findIndex((d) => d.code === c.driver);
  return { race, i, input: i >= 0 && c.stints ? { ...base, strategies: base.strategies.map((s, k) => (k === i ? c.stints! : s)) } : base };
}

describe("noise-free parity with f1sim", () => {
  const { cases } = read("./__fixtures__/deterministic.json") as { cases: DetCase[] };
  it("covers every exported race", () => {
    const index = read("../../public/data/races/index.json") as { id: string }[];
    expect(index.length).toBeGreaterThanOrEqual(17);
    for (const e of index) expect(cases.some((c) => c.race === e.id && !c.driver && c.from_lap === 0)).toBe(true);
  });
  it.each(cases.map((c) => [c.name, c] as const))("%s: lap times within 1e-6 s, identical order", (_, c) => {
    const { race, input } = inputFor(c);
    const [group] = schedulePlan(race, c.sc, 1, 0, c.from_lap);
    const prep = prepare({ ...input, schedule: group.schedule });
    const out = makeBuffers(prep);
    runOne(prep, null, out);
    expect(Array.from(out.finalPos)).toEqual(c.final_pos);
    let worst = 0;
    c.lap_times.forEach((row, d) =>
      row.forEach((want, lap) => {
        const got = out.lapTimes[d * prep.laps + lap];
        if (want === null) expect(Number.isNaN(got), `${race.drivers[d].code} lap ${lap + 1}`).toBe(true);
        else worst = Math.max(worst, Math.abs(got - want));
      }),
    );
    expect(worst).toBeLessThan(1e-6);
  });
});

describe("Monte Carlo parity with f1sim", () => {
  const { cases } = read("./__fixtures__/montecarlo.json") as { cases: McCase[] };
  it.each(cases.map((c) => [c.name, c] as const))("%s: mean position within 0.15, P(win) within 3 points", (_, c) => {
    const { race, i, input } = inputFor(c);
    const plan: PlanGroup[] = c.plan ?? schedulePlan(race, c.sc, c.runs, c.seed, c.from_lap);
    const arm = runPlan(input, plan, 12345);
    expect(arm.runs).toBe(c.runs);
    const n = arm.n;
    const mean = new Array<number>(n).fill(0);
    const win = new Array<number>(n).fill(0);
    const dist = new Array<number>(n).fill(0);
    for (let r = 0; r < arm.runs; r++) {
      for (let d = 0; d < n; d++) {
        mean[d] += arm.pos[r * n + d] / arm.runs;
        if (arm.pos[r * n + d] === 1) win[d] += 1 / arm.runs;
      }
      if (i >= 0) dist[arm.pos[r * n + i] - 1] += 1 / arm.runs;
    }
    race.drivers.forEach((d, k) => {
      expect(Math.abs(mean[k] - c.mean_pos[k]), `${d.code} mean position ${mean[k].toFixed(2)} vs ${c.mean_pos[k].toFixed(2)}`).toBeLessThan(0.15);
      expect(Math.abs(win[k] - c.p_win[k]), `${d.code} P(win) ${win[k].toFixed(3)} vs ${c.p_win[k].toFixed(3)}`).toBeLessThan(0.03);
    });
    if (c.dist) c.dist.forEach((p, k) => expect(Math.abs(dist[k] - p), `P(P${k + 1})`).toBeLessThan(0.05));
  });
});
