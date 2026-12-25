import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseIndex, parseRace } from "./data";
import { makeShiftedGhost } from "./ghost";
import { buildTrace, computeStandings, endTime } from "./timing";
import { buildRaceView } from "./view";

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
      // After the last car stops, the tower shows the official classification.
      const view = buildRaceView(race);
      const final = computeStandings(view.cars, view.duration + 1).map((r) => r.code);
      const official = race.drivers.filter((d) => d.finish).sort((x, y) => x.finish! - y.finish!).map((d) => d.code);
      expect(final.slice(0, official.length)).toEqual(official);
      // Neutralisation bands never start before the period was called.
      race.neutralisations.forEach((n, i) => {
        if (n.deploy_time_s !== undefined) expect(view.bands[i].start).toBeGreaterThanOrEqual(Math.min(n.deploy_time_s, view.bands[i].end));
      });
      // Positions at the end of each lap are a permutation of 1..n among cars that completed it.
      for (let lap = 1; lap <= race.total_laps; lap++) {
        const pos = race.drivers.filter((d) => d.laps.length >= lap).map((d) => d.laps[lap - 1].position);
        expect(pos.sort((a, b) => a - b)).toEqual(pos.map((_, i) => i + 1));
      }
    });
  }
});

describe("loader tolerance", () => {
  const base = read(`${parseIndex(read("index.json"))[0].id}.json`) as Record<string, unknown>;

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
  const races = parseIndex(read("index.json")).map((e) => parseRace(read(`${e.id}.json`)));
  // A finisher with at least two stops whose first stop can really move five laps later.
  const pick = () => {
    for (const race of races) {
      for (const d of race.drivers) {
        const { stints } = d.actual_strategy;
        if (stints.length < 3 || d.laps.length !== race.total_laps) continue;
        if (makeShiftedGhost(race, d.code, 5)?.stints?.[0].end_lap === stints[0].end_lap + 5) return { race, real: d };
      }
    }
    throw new Error("no two-stop driver in the exported races");
  };
  const { race, real } = pick();
  const [first, second] = real.actual_strategy.stints;

  it("moves the first stop and keeps the race length", () => {
    const ghost = makeShiftedGhost(race, real.code, 5)!;
    expect(ghost.laps).toHaveLength(real.laps.length);
    expect(ghost.laps.filter((l) => l.pit_in).map((l) => l.lap).slice(0, 2)).toEqual([first.end_lap + 5, second.end_lap]);
    expect(ghost.stints![1].start_lap).toBe(first.end_lap + 6);
    // Identical up to the real stop, and within a plausible band at the flag.
    const before = first.end_lap - 1;
    expect(ghost.laps.slice(0, before).map((l) => l.time_s)).toEqual(real.laps.slice(0, before).map((l) => l.time_s));
    expect(Math.abs(endTime(buildTrace(ghost.laps)) - endTime(buildTrace(real.laps)))).toBeLessThan(15);
  });

  it("leaves laps after the second stop as raced", () => {
    const ghost = makeShiftedGhost(race, real.code, 5)!;
    const last = real.laps.length - 1;
    expect(ghost.laps[last].time_s).toBe(real.laps[last].time_s);
  });

  it("returns the real race for a zero shift, and null for an unknown driver", () => {
    const same = makeShiftedGhost(race, real.code, 0)!;
    expect(same.laps.map((l) => l.time_s)).toEqual(real.laps.map((l) => l.time_s));
    expect(makeShiftedGhost(race, "XXX", 5)).toBeNull();
  });

  it("never moves the first stop against the requested direction", () => {
    for (const r of races) {
      for (const d of r.drivers) {
        const start = d.actual_strategy.stints[0]?.end_lap;
        for (const shift of [-5, 0, 5]) {
          const got = makeShiftedGhost(r, d.code, shift)?.stints?.[0]?.end_lap;
          if (got === undefined || start === undefined) continue;
          expect(Math.sign(got - start) * Math.sign(shift)).toBeGreaterThanOrEqual(0);
          if (shift === 0) expect(got).toBe(start);
        }
      }
    }
  });
});
