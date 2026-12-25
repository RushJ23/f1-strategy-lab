// Single source of truth for the data contract between the Python exporter and the web app.
// Mirrors docs/INTERFACE.md (schema_version 0). Unknown extra fields are ignored by the loader.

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
  actual_strategy: { stints: Stint[] };
  laps: LapRecord[];
}

export interface Neutralisation {
  type: NeutralisationType;
  start_lap: number;
  end_lap: number;
  /** Race time the period was called, when it started part-way through start_lap. */
  deploy_time_s?: number;
}

export interface CompoundModel {
  base_offset_s: number;
  deg_s_per_lap: number;
  deg_quad: number;
  cliff_lap: number | null;
}

/** Simulator parameters fitted by f1sim. Fields are finalised by M0; the shell only reads pit_loss_s. */
export interface RaceModel {
  fuel_effect_s_per_lap?: number;
  compounds?: Record<string, CompoundModel>;
  pit_loss_s?: number;
  overtake?: { min_gap_s: number; pace_delta_needed_s: number; prob_model: string };
  driver_pace_s?: Record<string, number>;
  lap_noise_sd_s?: number;
  sc?: { lap_time_factor: number; pit_loss_under_sc_s: number; random_sc_prob_per_lap: number };
}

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

// ---- Simulator-facing interfaces (filled by the TS sim port in M1b) ----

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

/** What the strategy editor edits and hands to the simulator. */
export interface StrategyDraft {
  driver: string;
  stints: Stint[];
}

/** Monte Carlo output for one driver and one strategy. */
export interface MonteCarloResult {
  driver: string;
  runs: number;
  /** position_counts[i] = number of runs finishing in position i + 1. */
  position_counts: number[];
  /** Finishing position in the real race, for reference. */
  actual_position: number | null;
}
