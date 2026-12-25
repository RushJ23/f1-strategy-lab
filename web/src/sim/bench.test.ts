import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { parseRace } from "../lib/data";
import { raceInput, runPlan, schedulePlan } from "./whatif";

// 1000 runs of a 70-lap, 20-car race (Hungary 2023). The budget is ~3 s in a laptop browser; the
// bound here is loose so a slow CI machine does not make it flaky. The measured time is printed.
it("simulates 1000 runs of a 70-lap, 20-car race well inside the budget", () => {
  const file = fileURLToPath(new URL("../../public/data/races/2023-11-hungarian.json", import.meta.url));
  const race = parseRace(JSON.parse(readFileSync(file, "utf8")));
  expect([race.total_laps, race.drivers.length]).toEqual([70, 20]);
  const input = raceInput(race);
  runPlan(input, schedulePlan(race, "actual", 100, 0), 0); // warm up
  const t0 = performance.now();
  const arm = runPlan(input, schedulePlan(race, "random", 1000, 1), 1);
  const ms = performance.now() - t0;
  console.log(`1000 runs x 70 laps x 20 cars: ${ms.toFixed(0)} ms`);
  expect(arm.runs).toBe(1000);
  expect(ms).toBeLessThan(3000);
});
