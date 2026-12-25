import type { Driver, LapRecord, Neutralisation, Point, Race, RaceIndexEntry, Stint } from "../types";

// The only place raw JSON becomes typed data. Known fields are picked and checked;
// anything else in the files is ignored, so the exporter can add fields freely.

const DATA_ROOT = `${import.meta.env.BASE_URL}data/races/`;

type Json = Record<string, unknown>;

const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown, fallback = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const points = (v: unknown): Point[] =>
  arr(v)
    .filter((p): p is number[] => Array.isArray(p) && p.length >= 2 && p.every((c) => typeof c === "number"))
    .map((p) => [p[0], p[1]]);

function parseStint(v: unknown): Stint | null {
  if (!isObj(v)) return null;
  return {
    compound: str(v.compound, "UNKNOWN").toUpperCase() as Stint["compound"],
    start_lap: num(v.start_lap, 1),
    end_lap: num(v.end_lap, 1),
    tyre_age_start: num(v.tyre_age_start),
  };
}

function parseLap(v: unknown, index: number): LapRecord | null {
  if (!isObj(v) || !(num(v.time_s) > 0)) return null;
  return {
    lap: num(v.lap, index + 1),
    time_s: num(v.time_s),
    position: num(v.position),
    pit_in: v.pit_in === true,
    pit_out: v.pit_out === true,
    compound: str(v.compound, "UNKNOWN").toUpperCase() as LapRecord["compound"],
    tyre_age: num(v.tyre_age),
  };
}

function parseDriver(v: unknown): Driver | null {
  if (!isObj(v) || !str(v.code)) return null;
  const strategy = isObj(v.actual_strategy) ? v.actual_strategy : {};
  const laps: LapRecord[] = [];
  for (const [i, raw] of arr(v.laps).entries()) {
    const lap = parseLap(raw, i);
    if (!lap) break; // a trace must be contiguous from lap 1
    laps.push(lap);
  }
  const color = str(v.color, "#888888");
  return {
    code: str(v.code),
    number: num(v.number),
    name: str(v.name, str(v.code)),
    team: str(v.team),
    color: /^#[0-9a-f]{6}$/i.test(color) ? color : "#888888",
    grid: num(v.grid),
    finish: typeof v.finish === "number" ? v.finish : null,
    status: str(v.status),
    actual_strategy: { stints: arr(strategy.stints).map(parseStint).filter((s): s is Stint => s !== null) },
    laps,
  };
}

export function parseRace(raw: unknown): Race {
  if (!isObj(raw)) throw new Error("Race file is not a JSON object");
  const track = isObj(raw.track) ? raw.track : {};
  const outline = points(track.outline);
  if (outline.length < 3) throw new Error("Race file has no usable track outline");
  const drivers = arr(raw.drivers).map(parseDriver).filter((d): d is Driver => d !== null);
  if (drivers.length === 0) throw new Error("Race file has no drivers");
  const pit = points(track.pit_lane);
  const neutralisations = arr(raw.neutralisations)
    .filter(isObj)
    .filter((n) => n.type === "SC" || n.type === "VSC" || n.type === "RED")
    .map((n) => {
      const first = arr(n.laps).filter(isObj)[0];
      const deploy = first && typeof first.deploy_time_s === "number" ? { deploy_time_s: first.deploy_time_s } : {};
      return { type: n.type, start_lap: num(n.start_lap, 1), end_lap: num(n.end_lap, 1), ...deploy } as Neutralisation;
    });
  return {
    schema_version: num(raw.schema_version),
    id: str(raw.id),
    season: num(raw.season),
    round: num(raw.round),
    name: str(raw.name, "Unknown race"),
    total_laps: num(raw.total_laps) || Math.max(...drivers.map((d) => d.laps.length)),
    track: {
      outline,
      ...(pit.length > 1 ? { pit_lane: pit } : {}),
      rotation_deg: num(track.rotation_deg),
      sector_marks: arr(track.sector_marks).filter((m): m is number => typeof m === "number"),
    },
    drivers,
    neutralisations,
    model: isObj(raw.model) ? (raw.model as Race["model"]) : {},
  };
}

export function parseIndex(raw: unknown): RaceIndexEntry[] {
  return arr(raw)
    .filter(isObj)
    .filter((e) => str(e.id) !== "")
    .map((e) => ({
      id: str(e.id),
      season: num(e.season),
      round: num(e.round),
      name: str(e.name, str(e.id)),
      country: str(e.country),
      date: str(e.date),
    }))
    .sort((a, b) => a.season - b.season || a.round - b.round);
}

async function getJson(file: string): Promise<unknown> {
  const res = await fetch(DATA_ROOT + file);
  if (!res.ok) throw new Error(`Could not load ${file} (HTTP ${res.status})`);
  return res.json();
}

export const loadIndex = async (): Promise<RaceIndexEntry[]> => parseIndex(await getJson("index.json"));
export const loadRace = async (id: string): Promise<Race> => parseRace(await getJson(`${encodeURIComponent(id)}.json`));
