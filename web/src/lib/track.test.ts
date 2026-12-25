import { describe, expect, it } from "vitest";
import type { Point } from "../types";
import { buildPath, orientTrack, pointAt, projectFraction } from "./track";

const square: Point[] = [[0, 0], [1, 0], [1, 1], [0, 1]];

describe("arc-length interpolation", () => {
  it("closes the loop and measures its length", () => {
    const path = buildPath(square, true);
    expect(path.length).toBeCloseTo(4);
    expect(path.cum).toEqual([0, 1, 2, 3, 4]);
  });

  it("interpolates by distance, not by vertex index", () => {
    // Uneven vertex spacing: the midpoint by distance is not the middle vertex.
    const path = buildPath([[0, 0], [1, 0], [10, 0]], false);
    expect(pointAt(path, 0.5)).toEqual([5, 0]);
    expect(pointAt(path, 0.05)[0]).toBeCloseTo(0.5);
  });

  it("walks a closed path at constant speed and wraps", () => {
    const path = buildPath(square, true);
    expect(pointAt(path, 0.125)).toEqual([0.5, 0]);
    expect(pointAt(path, 0.5)).toEqual([1, 1]);
    expect(pointAt(path, 0.875)).toEqual([0, 0.5]);
    expect(pointAt(path, 1.125)).toEqual(pointAt(path, 0.125));
    expect(pointAt(path, -0.125)).toEqual(pointAt(path, 0.875));
  });

  it("clamps an open path", () => {
    const path = buildPath([[0, 0], [2, 0]], false);
    expect(pointAt(path, -1)).toEqual([0, 0]);
    expect(pointAt(path, 2)).toEqual([2, 0]);
  });

  it("projects a point back to its fraction", () => {
    const path = buildPath(square, true);
    for (const f of [0.1, 0.3, 0.62, 0.9]) {
      expect(projectFraction(path, pointAt(path, f))).toBeCloseTo(f);
    }
    expect(projectFraction(path, [0.5, -0.2])).toBeCloseTo(0.125);
  });
});

describe("orientTrack", () => {
  it("flips y for the screen and keeps the start point first", () => {
    const t = orientTrack({ outline: [[0, 0], [1, 0], [1, 0.5], [0, 0.5]], rotation_deg: 0, sector_marks: [] });
    expect(t.width).toBeCloseTo(1);
    expect(t.height).toBeCloseTo(0.5);
    expect(t.outline.pts[0]).toEqual([0, 0.5]); // data y=0 (bottom) is at the bottom of the screen
  });

  it("rotates counter-clockwise by rotation_deg", () => {
    const t = orientTrack({ outline: [[0, 0], [1, 0], [1, 0.5], [0, 0.5]], rotation_deg: 90, sector_marks: [] });
    expect(t.width).toBeCloseTo(0.5);
    expect(t.height).toBeCloseTo(1);
    // The first edge pointed right; after 90 degrees CCW it points up the screen.
    const [a, b] = t.outline.pts;
    expect(b[0]).toBeCloseTo(a[0]);
    expect(b[1]).toBeLessThan(a[1]);
  });

  it("finds where the pit lane leaves and rejoins the lap", () => {
    const outline: Point[] = [[0.5, 0], [1, 0], [1, 1], [0, 1], [0, 0]];
    const pit_lane: Point[] = [[0.1, 0.05], [0.5, 0.05], [0.9, 0.05]];
    const t = orientTrack({ outline, pit_lane, rotation_deg: 0, sector_marks: [] });
    expect(t.pitEntry).toBeCloseTo(3.6 / 4);
    expect(t.pitExit).toBeCloseTo(0.4 / 4);
    expect(t.pitLine).toBeCloseTo(0.5);
  });
});

describe("stand-in pit lane", () => {
  it("is used when the data has no pit lane, and spans the finish line", () => {
    // Start the lap mid-way along the bottom edge.
    const t = orientTrack({ outline: [[0.5, 0], [1, 0], [1, 1], [0, 1], [0, 0]], rotation_deg: 0, sector_marks: [] });
    expect(t.pitLane).not.toBeNull();
    expect(t.pitEntry).toBeGreaterThan(0.9);
    expect(t.pitExit).toBeLessThan(0.1);
    const mid = pointAt(t.pitLane!, t.pitLine);
    const start = t.outline.pts[0];
    // Beside the finish line, on the infield side, and joined to the racing line at both ends.
    expect(Math.abs(mid[0] - start[0])).toBeLessThan(0.01);
    expect(Math.abs(mid[1] - 0.5)).toBeLessThan(Math.abs(start[1] - 0.5));
    expect(projectFraction(t.outline, t.pitLane!.pts[0])).toBeCloseTo(t.pitEntry);
    const first = t.pitLane!.pts[0];
    const onLine = pointAt(t.outline, t.pitEntry);
    expect(Math.hypot(first[0] - onLine[0], first[1] - onLine[1])).toBeLessThan(1e-6);
  });
});
