"""RaceModel: every fitted number the simulator needs. Mirrors ``model`` in docs/INTERFACE.md."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field

PIT_BYPASS_FRAC = 0.3
COMPOUNDS = ("SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET")


@dataclass
class CompoundModel:
    """Tyre time penalty = base_offset + deg*age + deg_quad*age^2 + cliff_slope*max(0, age - cliff_lap).

    ``age`` is the tyre age in laps (1 on the first lap of a new set).
    """

    base_offset_s: float = 0.0
    deg_s_per_lap: float = 0.05
    deg_quad: float = 0.0
    cliff_lap: int | None = None
    cliff_slope_s_per_lap: float = 0.0
    n_laps_fitted: int = 0


@dataclass
class OvertakeModel:
    """P(pass per lap) = sigmoid((pace_advantage - pace_delta_needed_s) / scale_s) once the follower has caught up."""

    min_gap_s: float = 0.4  # a car that fails to pass sits this far behind
    pace_delta_needed_s: float = 1.0  # pace advantage (s/lap) giving a 50 % pass chance per lap
    scale_s: float = 0.5
    prob_model: str = "logistic"
    dirty_air_gap_s: float = 1.0
    dirty_air_penalty_s: float = 0.15
    n_attempts_fitted: int = 0
    n_passes_fitted: int = 0


@dataclass
class NeutralModel:
    """Safety-car parameters; lap_time_factor values are multiples of the green-flag lap time."""

    lap_time_factor: float = 1.6  # SC train pace
    catchup_factor: float = 1.3  # pace of cars catching the SC train
    vsc_lap_time_factor: float = 1.4
    sc_gap_s: float = 0.6  # spacing in the SC train
    pit_loss_under_sc_s: float = 11.0
    random_sc_prob_per_lap: float = 0.01
    random_vsc_prob_per_lap: float = 0.01


@dataclass
class RaceModel:
    base_lap_s: float = 90.0  # field-average lap: reference compound at age 0, lap-1 fuel load
    fuel_effect_s_per_lap: float = 0.06  # lap time gained per lap of fuel burnt
    compounds: dict[str, CompoundModel] = field(default_factory=dict)
    driver_pace_s: dict[str, float] = field(default_factory=dict)  # negative = faster than field average
    pace_source: str = "race"  # race | quali | none (leakage-guard variants)
    lap_noise_sd_s: float = 0.35
    pit_loss_s: float = 21.0  # total green-flag loss = pit_in_loss_s + pit_out_loss_s
    pit_in_loss_s: float = 4.0
    pit_out_loss_s: float = 17.0
    pit_loss_sd_s: float = 1.0
    pit_lane_time_s: float = 24.0  # pit entry -> exit traversal incl. stationary time
    lap1_base_s: float = 97.0  # lap-1 time from pole (standing start)
    lap1_grid_slope_s: float = 0.25  # extra lap-1 time per grid slot
    lap1_noise_sd_s: float = 1.0
    overtake: OvertakeModel = field(default_factory=OvertakeModel)
    sc: NeutralModel = field(default_factory=NeutralModel)

    def to_dict(self) -> dict:
        return asdict(self)

    @classmethod
    def from_dict(cls, d: dict) -> RaceModel:
        d = dict(d)
        d["compounds"] = {k: CompoundModel(**v) for k, v in d.get("compounds", {}).items()}
        d["overtake"] = OvertakeModel(**d.get("overtake", {}))
        d["sc"] = NeutralModel(**d.get("sc", {}))
        return cls(**d)

    def tyre_penalty(self, compound: str, age):
        """Seconds lost to the tyre (vectorised in ``age``)."""
        c = self.compounds.get(compound) or CompoundModel()
        out = c.base_offset_s + c.deg_s_per_lap * age + c.deg_quad * age * age
        if c.cliff_lap is not None:
            over = age - c.cliff_lap
            out = out + c.cliff_slope_s_per_lap * (over * (over > 0))
        return out

    def pit_loss_neutral(self, factor: float) -> float:
        """Pit loss when the field laps ``factor`` x slower: the pit lane takes the same time, but the
        stretch of track it bypasses (taken as PIT_BYPASS_FRAC of the pit-lane time) takes ``factor`` x longer.
        The rest of the familiar "cheap stop under SC" comes from catching the train back up, which the
        simulator models directly."""
        return max(2.0, self.pit_loss_s - (factor - 1.0) * PIT_BYPASS_FRAC * self.pit_lane_time_s)
