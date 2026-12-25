import type { Point, Track } from "../types";

/** Polyline with cumulative arc length, so positions can be looked up by distance fraction. */
export interface Path {
  pts: Point[];
  /** cum[i] = distance from pts[0] to pts[i]; for closed paths one extra entry closes the loop. */
  cum: number[];
  length: number;
  closed: boolean;
}

export function buildPath(points: Point[], closed: boolean): Path {
  const pts = closed && points.length > 0 ? [...points, points[0]] : points.slice();
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  return { pts, cum, length: cum[cum.length - 1] ?? 0, closed };
}

/** Point at a fraction of the path length. Closed paths wrap, open paths clamp. */
export function pointAt(path: Path, frac: number): Point {
  const { pts, cum, length } = path;
  if (pts.length === 0) return [0, 0];
  if (pts.length === 1 || length === 0) return pts[0];
  const f = path.closed ? frac - Math.floor(frac) : Math.min(Math.max(frac, 0), 1);
  const target = f * length;
  let lo = 0;
  let hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= target) lo = mid;
    else hi = mid;
  }
  const span = cum[hi] - cum[lo];
  const u = span > 0 ? (target - cum[lo]) / span : 0;
  return [pts[lo][0] + u * (pts[hi][0] - pts[lo][0]), pts[lo][1] + u * (pts[hi][1] - pts[lo][1])];
}

/** Fraction of the path length closest to an arbitrary point. */
export function projectFraction(path: Path, p: Point): number {
  const { pts, cum, length } = path;
  if (pts.length < 2 || length === 0) return 0;
  let best = Infinity;
  let bestDist = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i];
    const dx = pts[i + 1][0] - ax;
    const dy = pts[i + 1][1] - ay;
    const len2 = dx * dx + dy * dy;
    const u = len2 > 0 ? Math.min(Math.max(((p[0] - ax) * dx + (p[1] - ay) * dy) / len2, 0), 1) : 0;
    const d = Math.hypot(p[0] - (ax + u * dx), p[1] - (ay + u * dy));
    if (d < best) {
      best = d;
      bestDist = cum[i] + u * (cum[i + 1] - cum[i]);
    }
  }
  const f = bestDist / length;
  return path.closed && f >= 1 ? 0 : f;
}

export interface OrientedTrack {
  outline: Path;
  pitLane: Path | null;
  /** Bounding box of the oriented outline + pit lane, in the same units. */
  width: number;
  height: number;
  /** Lap fractions where a car leaves the racing line for the pits / rejoins it. */
  pitEntry: number;
  pitExit: number;
  /** Fraction of the pit lane length at which it passes the finish line. */
  pitLine: number;
}

/**
 * Screen-space track: applies rotation_deg (counter-clockwise, y up), flips y for the screen
 * and moves the result to the origin. The outline stays arc-length parametrised from the finish line.
 */
export function orientTrack(track: Track): OrientedTrack {
  const a = ((track.rotation_deg ?? 0) * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const turn = ([x, y]: Point): Point => [x * cos - y * sin, -(x * sin + y * cos)];
  const rawOutline = track.outline.map(turn);
  const rawPit = track.pit_lane && track.pit_lane.length > 1 ? track.pit_lane.map(turn) : null;
  const all = rawPit ? rawOutline.concat(rawPit) : rawOutline;
  const minX = Math.min(...all.map((p) => p[0]));
  const minY = Math.min(...all.map((p) => p[1]));
  const width = Math.max(...all.map((p) => p[0])) - minX;
  const height = Math.max(...all.map((p) => p[1])) - minY;
  const shift = (p: Point): Point => [p[0] - minX, p[1] - minY];

  const outline = buildPath(rawOutline.map(shift), true);
  const pitLane = rawPit ? buildPath(rawPit.map(shift), false) : null;
  let pitEntry = 0.95;
  let pitExit = 0.05;
  let pitLine = 0.5;
  if (pitLane) {
    pitEntry = projectFraction(outline, pitLane.pts[0]);
    pitExit = projectFraction(outline, pitLane.pts[pitLane.pts.length - 1]);
    pitLine = projectFraction(pitLane, outline.pts[0]);
    // A pit lane must span the finish line; otherwise fall back to treating it as decoration.
    if (!(pitEntry > 0.5 && pitExit < 0.5)) {
      pitEntry = 0.95;
      pitExit = 0.05;
    }
  }
  return { outline, pitLane, width, height, pitEntry, pitExit, pitLine };
}
