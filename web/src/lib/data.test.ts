import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseIndex, parseRace } from "./data";
import { makeShiftedGhost } from "./ghost";
import { buildTrace, endTime } from "./timing";

const dir = fileURLToPath(new URL("../../public/data/races/", import.meta.url));
const read = (file: string): unknown => JSON.parse(readFileSync(dir + file, "utf8"));

describe("fixture files match the interface", () => {
  const index = parseIndex(read("index.json"));

  it("lists every race file in the index", () => {
    const files = readdirSync(dir).filter((f) => f !== "index.json").map((f) => f.replace(/\.json$/, ""));
    expect(index.map((e) => e.id).sort()).toEqual(files.sort());
    expect(index.length).toBeGreaterThanOrEqual(2);
  });

  for (const entry of index) {
    it(`${entry.id} is complete and consistent`, () => {
      const race = parseRace(read(`${entry.id}.json`));
      expect(race.id).toBe(entry.id);
      expect(race.drivers).toHaveLength(20);
      expect(race.track.outline.length).toBeGreaterThanOrEqual(500);
      for (const [x, y] of race.track.outline) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(1);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(1);
      }
      const winner = race.drivers.find((d) => d.finish === 1)!;
      expect(winner.laps).toHaveLength(race.total_laps);
      for (const d of race.drivers) {
        d.laps.forEach((lap, i) => expect(lap.lap).toBe(i + 1));
        expect(d.color).toMatch(/^#[0-9A-F]{6}$/i);
      }
      // Positions at the end of each lap are a permutation of 1..n among cars that completed it.
      for (let lap = 1; lap <= race.total_laps; lap++) {
        const pos = race.drivers.filter((d) => d.laps.length >= lap).map((d) => d.laps[lap - 1].position);
        expect(pos.sort((a, b) => a - b)).toEqual(pos.map((_, i) => i + 1));
      }
    });
  }
});

describe("loader tolerance", () => {
  const base = read("2023-11-hungary.json") as Record<string, unknown>;

  it("ignores unknown fields", () => {
    const race = parseRace({ ...base, extra_top_level: { a: 1 }, track: { ...(base.track as object), drs_zones: [[0.1, 0.2]] } });
    expect(race.drivers).toHaveLength(20);
    expect("extra_top_level" in race).toBe(false);
  });

  it("copes with missing optional parts", () => {
    const race = parseRace({ ...base, neutralisations: undefined, model: undefined, track: { outline: (base.track as { outline: unknown }).outline } });
    expect(race.neutralisations).toEqual([]);
    expect(race.track.pit_lane).toBeUndefined();
    expect(race.track.rotation_deg).toBe(0);
  });

  it("rejects files it cannot draw", () => {
    expect(() => parseRace({ ...base, track: {} })).toThrow(/outline/);
    expect(() => parseRace(null)).toThrow();
  });
});

describe("placeholder ghost", () => {
  const race = parseRace(read("2023-11-hungary.json"));
  const real = race.drivers.find((d) => d.code === "VER")!;

  it("moves the first stop and keeps the race length", () => {
    const ghost = makeShiftedGhost(race, "VER", 5)!;
    expect(ghost.laps).toHaveLength(real.laps.length);
    expect(ghost.laps.filter((l) => l.pit_in).map((l) => l.lap)).toEqual([28, 51]);
    expect(ghost.stints![0].end_lap).toBe(28);
    expect(ghost.stints![1].start_lap).toBe(29);
    // Identical up to the real stop, and within a plausible band at the flag.
    expect(ghost.laps.slice(0, 22).map((l) => l.time_s)).toEqual(real.laps.slice(0, 22).map((l) => l.time_s));
    expect(Math.abs(endTime(buildTrace(ghost.laps)) - endTime(buildTrace(real.laps)))).toBeLessThan(15);
  });

  it("returns the real race for a zero shift or a driver without a stop", () => {
    const same = makeShiftedGhost(race, "VER", 0)!;
    expect(same.laps.map((l) => l.time_s)).toEqual(real.laps.map((l) => l.time_s));
    expect(makeShiftedGhost(race, "GAS", 5)!.laps).toHaveLength(1);
    expect(makeShiftedGhost(race, "XXX", 5)).toBeNull();
  });
});

describe("review regressions", () => {
  const load = (id: string) =>
    parseRace(JSON.parse(readFileSync(new URL(`../../public/data/races/${id}.json`, import.meta.url), "utf8")));

  it("never moves the first stop against the requested direction", () => {
    for (const id of ["2023-9-austria", "2023-11-hungary", "2024-20-mexico"]) {
      const race = load(id);
      for (const d of race.drivers) {
        const first = d.actual_strategy.stints[0]?.end_lap;
        for (const shift of [-5, 0, 5]) {
          const got = makeShiftedGhost(race, d.code, shift)?.stints?.[0]?.end_lap;
          if (got === undefined || first === undefined) continue;
          expect(Math.sign(got - first) * Math.sign(shift)).toBeGreaterThanOrEqual(0);
          if (shift === 0) expect(got).toBe(first);
        }
      }
    }
  });

  it("leaves laps after the second stop as raced", () => {
    const race = load("2023-11-hungary");
    const ver = race.drivers.find((d) => d.code === "VER")!;
    const sim = makeShiftedGhost(race, "VER", 5)!;
    const last = ver.laps.length - 1;
    expect(sim.laps[last].time_s).toBe(ver.laps[last].time_s);
  });
});
