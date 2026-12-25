import { describe, expect, it } from "vitest";
import { buildTrace, computeStandings, gapBehind, lapIndexAt, progressAt, signedDelta, timeAtProgress } from "./timing";
import { lapPhase, placeCar, GRID_SLOT_FRACTION } from "./placement";
import { orientTrack } from "./track";

const laps = (...times: number[]) => times.map((time_s) => ({ time_s }));

describe("time -> race distance", () => {
  const trace = buildTrace(laps(100, 90, 80));

  it("accumulates lap times", () => {
    expect(trace.cum).toEqual([0, 100, 190, 270]);
  });

  it("interpolates linearly inside a lap", () => {
    expect(progressAt(trace, 0)).toBe(0);
    expect(progressAt(trace, 50)).toBeCloseTo(0.5);
    expect(progressAt(trace, 100)).toBeCloseTo(1);
    expect(progressAt(trace, 145)).toBeCloseTo(1.5);
    expect(progressAt(trace, 250)).toBeCloseTo(2.75);
  });

  it("clamps before the start and after the last lap", () => {
    expect(progressAt(trace, -5)).toBe(0);
    expect(progressAt(trace, 999)).toBe(3);
    expect(lapIndexAt(trace, 999)).toBe(2);
    expect(progressAt(buildTrace([]), 10)).toBe(0);
  });

  it("inverts exactly", () => {
    for (const t of [0, 12.5, 100, 133, 269.9]) {
      expect(timeAtProgress(trace, progressAt(trace, t))).toBeCloseTo(t);
    }
  });
});

describe("gap calculation", () => {
  const fast = buildTrace(laps(90, 90, 90));
  const slow = buildTrace(laps(100, 100, 100));

  it("measures how long ago the car ahead passed the same point", () => {
    // At t=100 the slow car completes lap 1, which the fast car did at t=90.
    expect(gapBehind(fast, slow, 100)).toBeCloseTo(10);
    // Half way round lap 1 (t=50) the fast car was there at t=45.
    expect(gapBehind(fast, slow, 50)).toBeCloseTo(5);
  });

  it("freezes after the car behind finishes", () => {
    expect(gapBehind(fast, slow, 300)).toBeCloseTo(30);
    expect(gapBehind(fast, slow, 5000)).toBeCloseTo(30);
  });

  it("is signed for ghost vs real", () => {
    expect(signedDelta(fast, slow, 100)).toBeCloseTo(10);
    expect(signedDelta(slow, fast, 100)).toBeCloseTo(-10);
    expect(signedDelta(fast, fast, 100)).toBeCloseTo(0);
  });
});

describe("live standings", () => {
  const cars = [
    { code: "AAA", grid: 2, trace: buildTrace(laps(90, 90, 90)) },
    { code: "BBB", grid: 1, trace: buildTrace(laps(100, 100, 100)) },
    { code: "LAP", grid: 3, trace: buildTrace(laps(140, 140)) }, // lapped: finishes after the flag, a lap down
    { code: "OUT", grid: 4, trace: buildTrace(laps(95)) }, // retired after one lap
    { code: "DNS", grid: 5, trace: buildTrace([]) },
  ];
  const at = (t: number) => computeStandings(cars, t);

  it("orders by grid before anything has happened", () => {
    expect(at(0).filter((s) => s.state !== "out").map((s) => s.code)).toEqual(["BBB", "AAA", "LAP", "OUT"]);
  });

  it("orders by distance and reports gap and interval", () => {
    const s = at(60);
    expect(s.map((r) => r.code)).toEqual(["AAA", "OUT", "BBB", "LAP", "DNS"]);
    expect(s[0].gap).toBeNull();
    expect(s[2].gap).toBeCloseTo(6); // 60 - 54
    expect(s[2].interval).toBeCloseTo(3); // OUT was there at t=57
    expect(s[4].state).toBe("out");
  });

  it("moves retirements to the bottom and marks lapped cars", () => {
    const s = at(200);
    expect(s.map((r) => r.code)).toEqual(["AAA", "BBB", "LAP", "OUT", "DNS"]);
    expect(s[3].state).toBe("out");
    expect(s[2].lapsDown).toBe(0); // 2.22 vs 1.43 laps: not yet a full lap behind
    const late = at(275);
    expect(late[0].state).toBe("finished");
    expect(late[2]).toMatchObject({ code: "LAP", lapsDown: 1, gap: null, state: "running" });
  });

  it("uses the official classification once cars have finished", () => {
    const penalised = [
      { ...cars[0], finish: 2 }, // first across the line, demoted by a time penalty
      { ...cars[1], finish: 1 },
      { ...cars[2], finish: 3 },
    ];
    expect(computeStandings(penalised, 250).map((r) => r.code)).toEqual(["AAA", "BBB", "LAP"]);
    expect(computeStandings(penalised, 1000).map((r) => r.code)).toEqual(["BBB", "AAA", "LAP"]);
  });

  it("classifies the finish", () => {
    const s = at(1000);
    expect(s.map((r) => [r.code, r.state])).toEqual([
      ["AAA", "finished"],
      ["BBB", "finished"],
      ["LAP", "finished"],
      ["OUT", "out"],
      ["DNS", "out"],
    ]);
    expect(s[1].gap).toBeCloseTo(30);
    expect(s[2].lapsDown).toBe(1);
  });
});

describe("time -> position on the map", () => {
  // Unit square lap starting mid-way along the bottom edge, pit lane just inside that edge.
  const track = orientTrack({
    outline: [[0.5, 0], [1, 0], [1, 1], [0, 1], [0, 0]],
    pit_lane: [[0.1, 0.05], [0.5, 0.05], [0.9, 0.05]],
    rotation_deg: 0,
    sector_marks: [],
  });
  const car = { trace: buildTrace(laps(100, 100, 120, 100)), pitIn: [false, true, false, false], pitOut: [false, false, true, false], grid: 0 };

  it("puts a car a quarter of a lap round after a quarter of the lap time", () => {
    const p = placeCar(car, 25, track, 20)!;
    expect(p.inPit).toBe(false);
    expect(p.lapFrac).toBeCloseTo(0.25);
    expect(p.point[0]).toBeCloseTo(1);
    expect(p.point[1]).toBeCloseTo(0.5); // screen y is flipped: half way up the right-hand edge
  });

  it("staggers the grid at the start and closes up by the end of lap 1", () => {
    const p10 = placeCar({ ...car, grid: 10 }, 0, track, 20)!;
    expect(p10.lapFrac).toBeCloseTo(-10 * GRID_SLOT_FRACTION);
    expect(placeCar({ ...car, grid: 10 }, 99.999, track, 20)!.lapFrac).toBeCloseTo(1, 3);
  });

  it("sends in-laps and out-laps through the pit lane", () => {
    // In-lap (lap 2): the last 10 s (half the pit loss) are spent in the lane before the line.
    expect(placeCar(car, 185, track, 20)!.inPit).toBe(false);
    const entering = placeCar(car, 195, track, 20)!;
    expect(entering.inPit).toBe(true);
    expect(entering.point[0]).toBeCloseTo(0.3);
    // Out-lap (lap 3): the first 10 s are in the lane after the line, then back on track.
    const leaving = placeCar(car, 205, track, 20)!;
    expect(leaving.inPit).toBe(true);
    expect(leaving.point[0]).toBeCloseTo(0.7);
    expect(placeCar(car, 215, track, 20)!.inPit).toBe(false);
  });

  it("is continuous across the pit entry and exit", () => {
    const before = lapPhase(0.9 - 1e-9, 100, true, false, track, 20);
    expect(before).toMatchObject({ where: "track" });
    expect(before.frac).toBeCloseTo(track.pitEntry);
    const after = lapPhase(10 / 120 + 1e-9, 120, false, true, track, 20);
    expect(after.frac).toBeCloseTo(track.pitExit);
  });

  it("hides cars that have stopped or never started", () => {
    expect(placeCar(car, 420, track, 20)).toBeNull();
    expect(placeCar({ ...car, trace: buildTrace([]) }, 10, track, 20)).toBeNull();
  });
});
