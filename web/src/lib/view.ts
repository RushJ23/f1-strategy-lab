import type { Driver, Neutralisation, Race, SimResult } from "../types";
import { placeCar, type CarTrack, type Placement } from "./placement";
import { buildTrace, endTime, lapIndexAt, winnerFinishTime, type Trace } from "./timing";
import { orientTrack, type OrientedTrack } from "./track";

/** A car ready to animate: either a real driver or a ghost following a SimResult. */
export interface Car extends CarTrack {
  code: string;
  color: string;
  /** Second car of a team, drawn with a different marker so team-mates can be told apart. */
  secondary: boolean;
  /** Official classified position, null when not classified. */
  finish: number | null;
}

export interface TimelineBand {
  type: Neutralisation["type"];
  start: number;
  end: number;
}

/** Everything derived once per race that the animated components share. */
export interface RaceView {
  race: Race;
  track: OrientedTrack;
  cars: Car[];
  byCode: Map<string, { driver: Driver; car: Car }>;
  /** Trace of the race winner: defines lap numbers on the timeline. */
  leader: Trace;
  duration: number;
  flagTime: number;
  pitLoss: number;
  bands: TimelineBand[];
}

export function buildRaceView(race: Race): RaceView {
  const seenTeams = new Set<string>();
  const cars: Car[] = race.drivers.map((d) => {
    const secondary = seenTeams.has(d.team);
    seenTeams.add(d.team);
    return {
      code: d.code,
      color: d.color,
      secondary,
      grid: d.grid,
      finish: d.finish,
      trace: buildTrace(d.laps),
      pitIn: d.laps.map((l) => l.pit_in),
      pitOut: d.laps.map((l) => l.pit_out),
    };
  });
  const traces = cars.map((c) => c.trace);
  const flagTime = winnerFinishTime(traces);
  const leader = traces.find((tr) => endTime(tr) === flagTime) ?? traces[0];
  const bands = race.neutralisations.map((n) => {
    const lapStart = leader.cum[Math.min(Math.max(n.start_lap - 1, 0), leader.laps)];
    const end = leader.cum[Math.min(Math.max(n.end_lap, 0), leader.laps)];
    // A period called part-way through its first lap starts then, not at the start of that lap.
    const start = Math.min(Math.max(n.deploy_time_s ?? lapStart, lapStart), end);
    return { type: n.type, start, end };
  });
  return {
    race,
    track: orientTrack(race.track),
    cars,
    byCode: new Map(race.drivers.map((driver, i) => [driver.code, { driver, car: cars[i] }])),
    leader,
    duration: Math.max(...traces.map(endTime)),
    flagTime,
    pitLoss: race.model.pit_loss_s ?? 22,
    bands,
  };
}

/**
 * The simulator runs every car to full distance; on track a car stops the first time it crosses
 * the line after the winner's flag (`flagTime`), so a lapped ghost does fewer laps, as real cars do.
 */
export function ghostCar(sim: SimResult, real: Car, flagTime = Infinity): Car {
  let start = 0;
  const laps = sim.laps.filter((l) => {
    const runs = start < flagTime;
    start += l.time_s;
    return runs;
  });
  return {
    ...real,
    trace: buildTrace(laps),
    pitIn: laps.map((l) => l.pit_in ?? false),
    pitOut: laps.map((l) => l.pit_out ?? false),
  };
}

/** Lap the leader is on (1-based), capped at the race distance. */
export const leaderLap = (view: RaceView, t: number): number =>
  view.leader.laps === 0 ? 0 : lapIndexAt(view.leader, t) + 1;

export function activeNeutralisation(view: RaceView, t: number): TimelineBand | null {
  return view.bands.find((b) => t >= b.start && t < b.end) ?? null;
}

export const place = (view: RaceView, car: Car, t: number): Placement | null =>
  placeCar(car, t, view.track, view.pitLoss);
