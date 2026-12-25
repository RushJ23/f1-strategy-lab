import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { parseIndex, parseRace } from "../lib/data";
import { decodeShare, encodeShare, fromLapLimit, movePit, toDraft, toStints, validateStrategy } from "../lib/strategy";
import { makeBuffers, prepare, randomSchedule, runOne } from "./engine";
import { makeRng } from "./rng";
import { alignToHistory, historyLimit, maxFromLap, raceInput, runWhatIf, schedulePlan } from "./whatif";

const dir = fileURLToPath(new URL("../../public/data/races/", import.meta.url));
const read = (file: string): unknown => JSON.parse(readFileSync(dir + file, "utf8"));
const index = parseIndex(read("index.json"));
const races = index.map((e) => parseRace(read(`${e.id}.json`)));
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe("seeded generator", () => {
  it("is reproducible and well behaved", () => {
    const a = makeRng(1, 0, 5);
    const b = makeRng(1, 0, 5);
    const xs = Array.from({ length: 20000 }, () => a.normal());
    expect(Array.from({ length: 20000 }, () => b.normal())).toEqual(xs);
    const mean = sum(xs) / xs.length;
    expect(Math.abs(mean)).toBeLessThan(0.03);
    expect(Math.abs(sum(xs.map((x) => (x - mean) ** 2)) / xs.length - 1)).toBeLessThan(0.05);
    const us = Array.from({ length: 20000 }, () => a.random());
    expect(Math.min(...us)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...us)).toBeLessThan(1);
    expect(Math.abs(sum(us) / us.length - 0.5)).toBeLessThan(0.02);
    expect(makeRng(1, 0, 6).random()).not.toBe(makeRng(1, 0, 5).random());
    expect(makeRng(2, 0, 5).random()).not.toBe(makeRng(1, 0, 5).random());
  });
});

describe("what-if semantics", () => {
  const saudi = races.find((r) => r.id === "2023-02-saudi-arabian")!;
  const sainz = saudi.drivers.find((d) => d.code === "SAI")!;
  const actual = sainz.actual_strategy.stints;

  it("reproduces the real laps up to the start lap", () => {
    const from = 12;
    const prep = prepare(raceInput(saudi, from));
    const out = makeBuffers(prep);
    runOne(prep, null, out);
    saudi.drivers.forEach((d, i) => {
      for (let k = 0; k < Math.min(from, d.laps.length); k++) expect(out.lapTimes[i * prep.laps + k]).toBe(d.laps[k].time_s);
    });
  });

  it("limits the start lap to the lap before the first changed stop", () => {
    const moved = toStints(movePit(toDraft(actual), 0, actual[0].end_lap + 3), actual, saudi.total_laps);
    expect(maxFromLap(actual, actual, saudi.total_laps)).toBe(saudi.total_laps - 1);
    expect(maxFromLap(actual, moved, saudi.total_laps)).toBe(actual[0].end_lap - 1);
    expect(maxFromLap(actual, [...actual, { compound: "SOFT", start_lap: 45, end_lap: 50, tyre_age_start: 0 }], saudi.total_laps)).toBe(43);
    expect(() => alignToHistory(actual, moved, actual[0].end_lap, saudi.total_laps)).toThrow(/differs from the real one/);
    expect(alignToHistory(actual, moved, actual[0].end_lap - 1, saudi.total_laps)[0].tyre_age_start).toBe(actual[0].tyre_age_start);
  });

  it("builds the three safety-car plans", () => {
    expect(schedulePlan(saudi, "actual", 100, 0)[0].schedule.map((e) => e.lap)).toEqual(saudi.neutralisations.flatMap((n) => n.laps.map((e) => e.lap)));
    expect(schedulePlan(saudi, "none", 100, 0)).toEqual([{ schedule: [], runs: 100 }]);
    const random = schedulePlan(saudi, "random", 1030, 3, 20);
    expect(random).toHaveLength(50);
    expect(sum(random.map((g) => g.runs))).toBe(1030);
    expect(random.every((g) => g.schedule.every((e) => e.lap > 20 && e.lap <= saudi.total_laps))).toBe(true);
    expect(random.some((g) => g.schedule.length > 0)).toBe(true);
    expect(schedulePlan(saudi, "random", 1030, 3, 20)).toEqual(random);
  });

  it("draws safety cars at about the model's rate", () => {
    const rng = makeRng(11, 3);
    const draws = Array.from({ length: 4000 }, () => randomSchedule(saudi.model, 50, rng));
    const starts = sum(draws.map((s) => s.filter((e, i) => e.type === "SC" && (i === 0 || s[i - 1].lap !== e.lap - 1 || s[i - 1].type !== "SC")).length)) / draws.length;
    expect(starts).toBeGreaterThan(0.3);
    expect(starts).toBeLessThan(0.55);
  });

  it("gives the same answer for the same seed, and identical arms for an unchanged strategy", () => {
    const req = { driver: "SAI", stints: actual, sc: "random" as const, fromLap: 0, runs: 120, seed: 4 };
    const a = runWhatIf(saudi, req);
    const b = runWhatIf(saudi, req);
    expect({ ...a, elapsedMs: 0 }).toEqual({ ...b, elapsedMs: 0 });
    expect(a.whatif.counts).toEqual(a.actual.counts);
    expect(a.pBetter).toBe(0);
    expect(a.timeDelta!.mean).toBe(0);
    expect(runWhatIf(saudi, { ...req, seed: 5 }).actual.counts).not.toEqual(a.actual.counts);
  });

  it("rejects requests it cannot simulate", () => {
    const base = { driver: "SAI", stints: actual, sc: "actual" as const, fromLap: 0, runs: 10, seed: 0 };
    expect(() => runWhatIf(saudi, { ...base, driver: "XXX" })).toThrow(/Unknown driver/);
    expect(() => runWhatIf(saudi, { ...base, fromLap: saudi.total_laps })).toThrow(/Start lap/);
    expect(() => runWhatIf(saudi, { ...base, stints: [{ ...actual[0], compound: "WET" }] })).toThrow(/No tyre model/);
  });
});

// The whole path the UI takes, for every exported race: edit, validate, share, simulate, ghost.
let checkedLapped = 0;
afterAll(() => expect(checkedLapped).toBeGreaterThan(5));

describe.each(races.map((r) => [r.id, r] as const))("edit and run end to end: %s", (_, race) => {
  const driver = race.drivers.find((d) => d.finish === 1)!;
  const actual = driver.actual_strategy.stints;
  const draft = movePit(toDraft(actual), 0, Math.min(actual[0].end_lap + 3, (actual[1]?.end_lap ?? race.total_laps) - 2));

  it.each(["actual", "random", "none"] as const)("moved first stop, %s safety cars", (sc) => {
    expect(validateStrategy(draft, race)).toEqual([]);
    const fromLap = fromLapLimit(draft, actual, race.total_laps);
    expect(fromLap).toBe(actual[0].end_lap - 1);
    const link = decodeShare(encodeShare({ race: race.id, driver: driver.code, stints: draft, fromLap, sc, runs: 150, seed: 1 }));
    const seen: number[] = [];
    const res = runWhatIf(
      race,
      { driver: link.driver!, stints: toStints(link.stints!, actual, race.total_laps), sc: link.sc!, fromLap: link.fromLap!, runs: link.runs!, seed: link.seed! },
      (done, total) => seen.push(done / total),
    );
    expect(seen[seen.length - 1]).toBe(1);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    for (const arm of [res.actual, res.whatif]) {
      expect(arm.counts).toHaveLength(race.drivers.length);
      expect(sum(arm.counts)).toBe(150);
      expect(arm.meanPos).toBeGreaterThanOrEqual(1);
    }
    expect(res.actual.meanPos).toBeLessThan(8); // on the real strategy the real winner stays near the front
    expect(res.pBetter + res.pWorse).toBeLessThanOrEqual(1);
    expect(Math.abs(res.timeDelta!.mean)).toBeLessThan(90); // missing a safety-car stop costs most of a pit stop
    // ghost: the real car up to the start lap, then the real laps shifted by the paired difference
    const { laps, position, delta } = res.ghost;
    expect(laps).toHaveLength(driver.laps.length);
    expect(laps.slice(0, fromLap).map((l) => l.time_s)).toEqual(driver.laps.slice(0, fromLap).map((l) => l.time_s));
    // a real lap can be longer than any racing lap (the lap-2 red-flag stoppage at Suzuka 2024 is 1,711 s)
    const longest = Math.max(400, ...driver.laps.map((l) => l.time_s + 100));
    expect(laps.every((l) => Number.isFinite(l.time_s) && l.time_s > 40 && l.time_s < longest)).toBe(true);
    expect(laps[laps.length - 1].position).toBe(position);
    expect(laps.filter((l) => l.pit_in).map((l) => l.lap)).toEqual(res.stints.slice(0, -1).map((s) => s.end_lap));
    // its final gap to the real car is the median paired race-time difference shown in the panel
    expect(sum(laps.map((l) => l.time_s)) - sum(driver.laps.map((l) => l.time_s))).toBeCloseTo(delta, 6);
    expect(delta).toBeCloseTo(res.timeDelta!.median, 9);
    expect(delta).toBeGreaterThanOrEqual(res.timeDelta!.p10);
    expect(delta).toBeLessThanOrEqual(res.timeDelta!.p90);
  });

  it("a lapped finisher's ghost gap is the panel's race time, measured over the laps it really ran", () => {
    const lapped = race.drivers.filter((d) => d.finish !== null && d.laps.length < race.total_laps && d.actual_strategy.stints.length > 1);
    for (const d of lapped.slice(0, 3)) {
      const real = d.actual_strategy.stints;
      const stop = Math.min(real[0].end_lap + 4, (real[1]?.end_lap ?? d.laps.length) - 2);
      if (stop <= real[0].end_lap) continue;
      const moved = movePit(toDraft(real), 0, stop);
      if (validateStrategy(moved, race).length) continue;
      const fromLap = Math.min(fromLapLimit(moved, real, race.total_laps), historyLimit(race));
      const res = runWhatIf(race, { driver: d.code, stints: toStints(moved, real, race.total_laps), sc: "actual", fromLap, runs: 200, seed: 1 });
      if (!res.timeDelta) continue;
      const { laps, delta } = res.ghost;
      expect(laps).toHaveLength(d.laps.length);
      expect(sum(laps.map((l) => l.time_s)) - sum(d.laps.map((l) => l.time_s))).toBeCloseTo(delta, 6);
      expect(delta).toBeCloseTo(res.timeDelta.median, 9);
      checkedLapped++;
    }
  });

  it.each([0, 10])("an unchanged strategy from lap %i gives a ghost that is the real car exactly", (fromLap) => {
    for (const d of race.drivers.filter((x) => x.laps.length > 0)) {
      const res = runWhatIf(race, { driver: d.code, stints: d.actual_strategy.stints, sc: "random", fromLap, runs: 6, seed: 3 });
      expect(res.ghost.laps.map((l) => l.time_s)).toEqual(d.laps.map((l) => l.time_s));
      expect(res.ghost.delta).toBe(0);
    }
  });

  it("simulates every driver from the grid", () => {
    for (const d of race.drivers) {
      const res = runWhatIf(race, { driver: d.code, stints: d.actual_strategy.stints, sc: "actual", fromLap: 0, runs: 4, seed: 2 });
      expect(sum(res.whatif.counts)).toBe(4);
    }
  });
});

describe("history limit", () => {
  it.each(races.map((r) => [r.id, r] as const))("%s: no car that took the flag is retired by starting at the limit", (_, race) => {
    const k = historyLimit(race);
    expect(k).toBeGreaterThan(race.total_laps - 6);
    const prep = prepare(raceInput(race, k));
    const out = makeBuffers(prep);
    runOne(prep, null, out);
    const flagged = race.drivers.filter((d) => d.classified && d.laps_completed >= 0.95 * race.total_laps);
    const lapped = flagged.filter((d) => d.laps.length < race.total_laps - 1);
    for (const d of flagged) expect(d.laps.length).toBeGreaterThanOrEqual(k);
    if (lapped.length) expect(k).toBe(Math.min(...lapped.map((d) => d.laps.length)));
  });
});
