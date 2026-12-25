// Simulator-side types. The model mirrors `model` in docs/INTERFACE.md (f1sim/model.py).

export interface SimCompound {
  base_offset_s: number;
  deg_s_per_lap: number;
  deg_quad: number;
  cliff_lap: number | null;
  cliff_slope_s_per_lap: number;
  n_laps_fitted?: number;
}

export interface SimModel {
  base_lap_s: number;
  fuel_effect_s_per_lap: number;
  compounds: Record<string, SimCompound>;
  driver_pace_s: Record<string, number>;
  lap_noise_sd_s: number;
  pit_loss_s: number;
  pit_in_loss_s: number;
  pit_out_loss_s: number;
  pit_loss_sd_s: number;
  pit_lane_time_s: number;
  lap1_base_s: number;
  lap1_grid_slope_s: number;
  lap1_noise_sd_s: number;
  overtake: {
    min_gap_s: number;
    pace_delta_needed_s: number;
    scale_s: number;
    dirty_air_gap_s: number;
    dirty_air_penalty_s: number;
  };
  sc: {
    lap_time_factor: number;
    catchup_factor: number;
    vsc_lap_time_factor: number;
    sc_gap_s: number;
    random_sc_prob_per_lap: number;
    random_vsc_prob_per_lap: number;
  };
}

export interface ScheduleEntry {
  lap: number;
  type: "SC" | "VSC";
  lead_factor: number;
  catchup_factor: number;
  deploy_time_s?: number | null;
  deploy_factor?: number | null;
}

export interface SimStint {
  compound: string;
  start_lap: number;
  end_lap: number;
  tyre_age_start: number;
}

export type ScMode = "actual" | "random" | "none";
