// The strategy the editor edits, its validation, and its encoding in the URL hash.

import { maxFromLap } from "../sim/whatif";
import type { ScMode } from "../sim/types";
import type { Compound, Race, Stint } from "../types";

/** A stint as edited: it ends the lap before the next one starts (the pit lap), the last at the flag. */
export interface DraftStint {
  compound: Compound;
  start_lap: number;
}

export const DRY: Compound[] = ["SOFT", "MEDIUM", "HARD"];
const ORDER: Compound[] = ["SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET"];

export const toDraft = (stints: Stint[]): DraftStint[] => stints.map((s) => ({ compound: s.compound, start_lap: s.start_lap }));

/** Full stints for the simulator. A stint left as raced keeps the real (possibly used) tyre set. */
export function toStints(draft: DraftStint[], actual: Stint[], totalLaps: number): Stint[] {
  return draft.map((s, i) => {
    // matched by lap, not by index: adding or removing an earlier stop leaves later tyre sets alone
    const real = actual.find((a) => a.compound === s.compound && a.start_lap === s.start_lap);
    return {
      compound: s.compound,
      start_lap: s.start_lap,
      end_lap: i + 1 < draft.length ? draft[i + 1].start_lap - 1 : totalLaps,
      tyre_age_start: real ? real.tyre_age_start : 0,
    };
  });
}

export const sameStrategy = (draft: DraftStint[], actual: Stint[]): boolean =>
  draft.length === actual.length && draft.every((s, i) => s.compound === actual[i].compound && s.start_lap === actual[i].start_lap);

/** Compounds with a fitted tyre model in this race, softest first. */
export const availableCompounds = (race: Race): Compound[] => ORDER.filter((c) => race.model.compounds[c]);

/** Problems that stop a strategy from being simulated; empty when it is valid. */
export function validateStrategy(draft: DraftStint[], race: Race): string[] {
  const total = race.total_laps;
  const errors: string[] = [];
  if (draft.length === 0) return ["Add at least one stint."];
  if (draft[0].start_lap !== 1) errors.push("The first stint starts on lap 1.");
  draft.slice(1).forEach((s, k) => {
    const pit = s.start_lap - 1;
    const prev = draft[k].start_lap - 1;
    if (!Number.isInteger(pit)) errors.push(`Stop ${k + 1}: enter a pit lap.`);
    else if (pit < 1 || pit > total - 1) errors.push(`Stop ${k + 1}: pit lap must be between 1 and ${total - 1}.`);
    else if (pit <= prev) errors.push(`Stop ${k + 1}: pit lap must be after ${k === 0 ? "the start" : `stop ${k} (lap ${prev})`}.`);
  });
  const missing = [...new Set(draft.map((s) => s.compound).filter((c) => !race.model.compounds[c]))];
  if (missing.length) errors.push(`No tyre model for ${missing.join(", ").toLowerCase()} in this race.`);
  const wet = draft.some((s) => !DRY.includes(s.compound));
  if (!wet && new Set(draft.map((s) => s.compound)).size < 2) errors.push("Use at least two different dry compounds (the two-compound rule).");
  return errors;
}

/** Latest lap the what-if can start from: the lap before the first stop that differs from the real race. */
export const fromLapLimit = (draft: DraftStint[], actual: Stint[], totalLaps: number): number =>
  maxFromLap(actual, toStints(draft, actual, totalLaps), totalLaps);

/** Start lap used unless the user picks one: `limit`, or the lap before the first real stop when nothing is changed. */
export const defaultFromLap = (draft: DraftStint[], actual: Stint[], limit: number): number =>
  sameStrategy(draft, actual) ? (actual.length > 1 ? Math.max(0, actual[1].start_lap - 2) : 0) : limit;

export function movePit(draft: DraftStint[], stop: number, pitLap: number): DraftStint[] {
  return draft.map((s, i) => (i === stop + 1 ? { ...s, start_lap: pitLap + 1 } : s));
}

export function setCompound(draft: DraftStint[], i: number, compound: Compound): DraftStint[] {
  return draft.map((s, k) => (k === i ? { ...s, compound } : s));
}

/** Split the longest stint in two, fitting a compound that differs from the one being taken off. */
export function addStop(draft: DraftStint[], race: Race): DraftStint[] {
  const ends = draft.map((_, i) => (i + 1 < draft.length ? draft[i + 1].start_lap - 1 : race.total_laps));
  let longest = 0;
  draft.forEach((d, i) => {
    if (ends[i] - d.start_lap > ends[longest] - draft[longest].start_lap) longest = i;
  });
  const s = draft[longest];
  if (!s) return draft;
  if (ends[longest] - s.start_lap < 1) return draft;
  const options = availableCompounds(race);
  const used = new Set(draft.map((d) => d.compound));
  const compound = options.find((c) => DRY.includes(c) && !used.has(c)) ?? options.find((c) => c !== s.compound) ?? s.compound;
  const start = s.start_lap + Math.ceil((ends[longest] - s.start_lap + 1) / 2);
  return [...draft.slice(0, longest + 1), { compound, start_lap: start }, ...draft.slice(longest + 1)];
}

/** Drop a stint: the one before it runs on to the next stop. */
export const removeStint = (draft: DraftStint[], i: number): DraftStint[] => (i > 0 ? draft.filter((_, k) => k !== i) : draft);

// ---- URL hash ----

export interface ShareState {
  race: string;
  driver: string;
  stints: DraftStint[];
  /** null = follow the default (lap before the first changed stop). */
  fromLap: number | null;
  sc: ScMode;
  runs: number;
  seed: number;
  /** Link only: start the ghost replay as soon as the result is in. Not part of the shared state. */
  play?: boolean;
}

export const RUN_CHOICES = [200, 1000, 2000, 5000];
const LETTER: Record<string, Compound> = { S: "SOFT", M: "MEDIUM", H: "HARD", I: "INTERMEDIATE", W: "WET" };

/** "r=2023-11-hungarian&d=NOR&s=M1.H19.M45&from=16&sc=actual&n=1000&seed=1" */
export function encodeShare(s: ShareState): string {
  const p = new URLSearchParams();
  p.set("r", s.race);
  p.set("d", s.driver);
  p.set("s", s.stints.map((x) => `${x.compound[0]}${x.start_lap}`).join("."));
  if (s.fromLap !== null) p.set("from", String(s.fromLap));
  p.set("sc", s.sc);
  p.set("n", String(s.runs));
  p.set("seed", String(s.seed));
  return p.toString();
}

/** Lenient: anything missing or malformed is left out and falls back to the app default. */
export function decodeShare(hash: string): Partial<ShareState> {
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  const out: Partial<ShareState> = {};
  const int = (key: string, min: number, max: number): number | undefined => {
    const v = p.get(key);
    const n = v === null || !/^\d+$/.test(v) ? NaN : Number(v);
    return n >= min && n <= max ? n : undefined;
  };
  if (p.get("r")) out.race = p.get("r")!;
  if (p.get("play") === "1") out.play = true;
  if (p.get("d")) out.driver = p.get("d")!.toUpperCase();
  const stints = (p.get("s") ?? "").split(".").map((tok) => {
    const m = /^([SMHIW])(\d{1,3})$/.exec(tok.toUpperCase());
    return m ? { compound: LETTER[m[1]], start_lap: Number(m[2]) } : null;
  });
  if (stints.length && stints.every((s) => s !== null)) out.stints = stints as DraftStint[];
  const from = int("from", 0, 999);
  if (from !== undefined) out.fromLap = from;
  const sc = p.get("sc");
  if (sc === "actual" || sc === "random" || sc === "none") out.sc = sc;
  const runs = int("n", 1, 20000);
  if (runs !== undefined) out.runs = runs;
  const seed = int("seed", 0, 2 ** 31 - 1);
  if (seed !== undefined) out.seed = seed;
  return out;
}
