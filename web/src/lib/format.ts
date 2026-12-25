import type { Compound } from "../types";

export const COMPOUND_COLORS: Record<Compound, string> = {
  SOFT: "#ff4d5a",
  MEDIUM: "#ffd23f",
  HARD: "#f2f4f8",
  INTERMEDIATE: "#43d17a",
  WET: "#3d9bff",
  UNKNOWN: "#7d8597",
};

export const compoundColor = (c: string): string => COMPOUND_COLORS[c as Compound] ?? COMPOUND_COLORS.UNKNOWN;

/** 3723.4 -> "1:02:03" */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}:${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** Timing-screen gap: "+3.214", "+1:04.2". */
export function formatGap(seconds: number): string {
  if (seconds >= 60) {
    const m = Math.floor(seconds / 60);
    return `+${m}:${(seconds - m * 60).toFixed(1).padStart(4, "0")}`;
  }
  return `+${seconds.toFixed(3)}`;
}

/** Signed delta with an explicit sign: "-1.204", "+0.350". */
export function formatDelta(seconds: number): string {
  return `${seconds < 0 ? "\u2212" : "+"}${Math.abs(seconds).toFixed(3)}`;
}

export function formatDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** Black or white, whichever reads better on the given hex colour. */
export function inkOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const lum = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return lum > 150 ? "#0b0d12" : "#ffffff";
}
