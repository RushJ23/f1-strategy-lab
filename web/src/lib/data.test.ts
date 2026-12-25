import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseIndex, parseRace } from "./data";
import { computeStandings } from "./timing";
import { buildRaceView, ghostCar } from "./view";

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
      expect([20, 22]).toContain(race.drivers.length); // 22 cars from 2026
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

describe("index fit badge and warnings", () => {
  const row = { id: "2026-23-abu-dhabi", season: 2026, round: 23, name: "Abu Dhabi Grand Prix", country: "UAE", date: "2026-12-06" };

  it("reads the badge and warnings written by f1sim add", () => {
    const [e] = parseIndex([{ ...row, fit: { badge: "fair", pos_err_median: 2, rho: 0.75, gap_err_median_s: null }, warnings: ["Red flag on lap 34 is not simulated", 3] }]);
    expect(e.fit).toEqual({ badge: "fair", pos_err_median: 2, rho: 0.75, gap_err_median_s: null });
    expect(e.warnings).toEqual(["Red flag on lap 34 is not simulated"]);
  });

  it("treats a race without them, or with an unknown badge, as not rated", () => {
    const [plain, odd] = parseIndex([row, { ...row, id: "x", fit: { badge: "great" } }]);
    expect(plain.fit).toBeUndefined();
    expect(plain.warnings).toEqual([]);
    expect(odd.fit).toBeUndefined();
  });

  it("every shipped race is rated", () => {
    for (const e of parseIndex(read("index.json"))) expect(e.fit, e.id).toBeDefined();
  });
});

describe("loader tolerance", () => {
  const base = read(`${parseIndex(read("index.json"))[0].id}.json`) as Record<string, unknown>;

  it("ignores unknown fields", () => {
    const race = parseRace({ ...base, extra_top_level: { a: 1 }, track: { ...(base.track as object), drs_zones: [[0.1, 0.2]] } });
    expect(race.drivers).toHaveLength((base.drivers as unknown[]).length);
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

describe("ghost car", () => {
  it("stops at the first line crossing after the winner's flag, as lapped cars do", () => {
    const view = buildRaceView(parseRace(JSON.parse(readFileSync(new URL("../../public/data/races/2023-11-hungarian.json", import.meta.url), "utf8"))));
    const real = view.cars[0];
    const laps = Array.from({ length: 10 }, (_, i) => ({ lap: i + 1, time_s: 100, position: 1 }));
    const sim = { driver: real.code, laps, stints: [] };
    expect(ghostCar(sim, real).trace.laps).toBe(10);
    expect(ghostCar(sim, real, 850).trace.laps).toBe(9); // lap 9 ends at 900 s, after the flag at 850 s
    expect(ghostCar(sim, real, 900).trace.laps).toBe(9);
    expect(ghostCar(sim, real, 901).trace.laps).toBe(10);
  });
});
