// Single source of truth for the data contract between the Python exporter and the web app.
// Mirrors docs/INTERFACE.md (schema_version 0). Unknown extra fields are ignored by the loader.

import type { ScheduleEntry, SimModel } from "./sim/types";

export type Point = [number, number];
export type Compound = "SOFT" | "MEDIUM" | "HARD" | "INTERMEDIATE" | "WET" | "UNKNOWN";
export type NeutralisationType = "SC" | "VSC" | "RED";

export interface RaceIndexEntry {
  id: string;
  season: number;
  round: number;
  name: string;
  country: string;
  date: string; // ISO yyyy-mm-dd
  /** Present for races written by `f1sim add`. */
  fit?: FitQuality;
  /** Things that happened in the real race and are not simulated. */
  warnings: string[];
}

export type FitBadge = "good" | "fair" | "poor";

/** Replay of the real race against the real result (docs/INTERFACE.md, "fit"). */
export interface FitQuality {
  badge: FitBadge;
  pos_err_median: number;
  rho: number;
  gap_err_median_s: number | null;
}

export interface Track {
  /** One lap, starting at the finish line, in a [0,1] box (aspect kept), y pointing up. */
  outline: Point[];
  pit_lane?: Point[];
  /** Counter-clockwise rotation applied for display. */
  rotation_deg: number;
  /** Fractions of lap distance where each sector starts. */
  sector_marks: number[];
}

export interface Stint {
  compound: Compound;
  start_lap: number;
  end_lap: number;
  tyre_age_start: number;
}

export interface LapRecord {
  lap: number;
  time_s: number;
  position: number;
  pit_in: boolean;
  pit_out: boolean;
  compound: Compound;
  tyre_age: number;
}

export interface Driver {
  code: string;
  number: number;
  name: string;
  team: string;
  color: string;
  grid: number;
  finish: number | null;
  status: string;
  /** Laps completed in the real race, and whether the driver is officially classified. */
  laps_completed: number;
  classified: boolean;
  actual_strategy: { stints: Stint[] };
  laps: LapRecord[];
}

export interface Neutralisation {
  type: NeutralisationType;
  start_lap: number;
  end_lap: number;
  /** Per-lap schedule the simulator consumes (docs/SIM_SPEC.md). */
  laps: ScheduleEntry[];
  /** Race time the period was called, when it started part-way through start_lap. */
  deploy_time_s?: number;
}

/** Simulator parameters fitted by f1sim (docs/INTERFACE.md). */
export type RaceModel = SimModel;

export interface Race {
  schema_version: number;
  id: string;
  season: number;
  round: number;
  name: string;
  total_laps: number;
  track: Track;
  drivers: Driver[];
  neutralisations: Neutralisation[];
  model: RaceModel;
}

// ---- Simulator-facing interfaces  ----

export interface SimLap {
  lap: number;
  time_s: number;
  position: number;
  pit_in?: boolean;
  pit_out?: boolean;
}

/** One alternative race for one driver: what the ghost car follows. */
export interface SimResult {
  driver: string;
  laps: SimLap[];
  /** Strategy that produced the trace, for display. */
  stints?: Stint[];
  label?: string;
}
