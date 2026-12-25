import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseIndex, parseRace } from "./data";
import {
  addStop, decodeShare, defaultFromLap, encodeShare, fromLapLimit, movePit, removeStint, sameStrategy, setCompound, toDraft, toStints, validateStrategy,
  type ShareState,
} from "./strategy";

const dir = fileURLToPath(new URL("../../public/data/races/", import.meta.url));
const read = (file: string): unknown => JSON.parse(readFileSync(dir + file, "utf8"));
const hungary = parseRace(read("2023-11-hungarian.json"));
const norris = hungary.drivers.find((d) => d.code === "NOR")!;
const actual = norris.actual_strategy.stints;

describe("strategy editing", () => {
  it("round-trips the real strategy, used tyre sets included", () => {
    const draft = toDraft(actual);
    expect(sameStrategy(draft, actual)).toBe(true);
    expect(toStints(draft, actual, hungary.total_laps)).toEqual(actual.map((s, i) => ({ ...s, end_lap: i === actual.length - 1 ? hungary.total_laps : s.end_lap })));
    expect(validateStrategy(draft, hungary)).toEqual([]);
  });

  it("moves a stop and starts the what-if the lap before it by default", () => {
    const draft = movePit(toDraft(actual), 0, 19);
    const stints = toStints(draft, actual, hungary.total_laps);
    expect(stints[0].end_lap).toBe(19);
    expect(stints[1].start_lap).toBe(20);
    expect(stints[1].tyre_age_start).toBe(0);
    expect(fromLapLimit(draft, actual, hungary.total_laps)).toBe(Math.min(actual[0].end_lap, 19) - 1);
  });

  it("starts from the lap before the first real stop when nothing is changed, and from the grid when the start tyre is", () => {
    expect(fromLapLimit(toDraft(actual), actual, hungary.total_laps)).toBe(hungary.total_laps - 1);
    expect(defaultFromLap(toDraft(actual), actual, hungary.total_laps - 1)).toBe(actual[0].end_lap - 1);
    expect(defaultFromLap(movePit(toDraft(actual), 0, 19), actual, 16)).toBe(16);
    const other = hungary.model.compounds.SOFT && actual[0].compound !== "SOFT" ? "SOFT" : "HARD";
    expect(fromLapLimit(setCompound(toDraft(actual), 0, other), actual, hungary.total_laps)).toBe(0);
  });

  it("keeps the real tyre sets of stints that an added stop pushes down the list, and survives an empty strategy", () => {
    const used = actual.map((s, i) => ({ ...s, tyre_age_start: i === actual.length - 1 ? 4 : s.tyre_age_start }));
    const last = used[used.length - 1];
    const draft = [toDraft(used)[0], { compound: last.compound, start_lap: 5 }, ...toDraft(used).slice(1)];
    expect(toStints(draft, used, hungary.total_laps).at(-1)!.tyre_age_start).toBe(4);
    expect(addStop([], hungary)).toEqual([]);
  });

  it("adds and removes stops", () => {
    const draft = toDraft(actual);
    const more = addStop(draft, hungary);
    expect(more).toHaveLength(draft.length + 1);
    expect(validateStrategy(more, hungary)).toEqual([]);
    expect(removeStint(more, more.findIndex((s, i) => s.start_lap !== draft[i]?.start_lap))).toEqual(draft);
    expect(removeStint(draft, 0)).toEqual(draft);
  });

  it("rejects bad lap ranges and one-compound races", () => {
    const draft = toDraft(actual);
    expect(validateStrategy(movePit(draft, 0, 0), hungary).join()).toMatch(/between 1 and 69/);
    expect(validateStrategy(movePit(draft, 0, 70), hungary).join()).toMatch(/between 1 and 69/);
    expect(validateStrategy(movePit(draft, 1, actual[0].end_lap), hungary).join()).toMatch(/must be after stop 1/);
    expect(validateStrategy(movePit(draft, 0, NaN), hungary).join()).toMatch(/enter a pit lap/);
    expect(validateStrategy([{ compound: "HARD", start_lap: 1 }, { compound: "HARD", start_lap: 30 }], hungary).join()).toMatch(/two different dry compounds/);
    expect(validateStrategy([{ compound: "HARD", start_lap: 1 }], hungary).join()).toMatch(/two different dry compounds/);
    expect(validateStrategy([{ compound: "WET", start_lap: 1 }], hungary).join()).toMatch(/No tyre model/);
    expect(validateStrategy([], hungary)).toHaveLength(1);
  });
});

describe("share links", () => {
  const state: ShareState = {
    race: hungary.id, driver: "NOR", stints: movePit(toDraft(actual), 0, 19), fromLap: 16, sc: "random", runs: 2000, seed: 7,
  };

  it("round-trips the whole what-if", () => {
    expect(decodeShare(`#${encodeShare(state)}`)).toEqual(state);
    const auto = { ...state, fromLap: null };
    expect(decodeShare(encodeShare(auto))).toEqual({ ...auto, fromLap: undefined });
  });

  it("is readable", () => {
    expect(encodeShare({ ...state, stints: [{ compound: "MEDIUM", start_lap: 1 }, { compound: "HARD", start_lap: 20 }] })).toBe(
      "r=2023-11-hungarian&d=NOR&s=M1.H20&from=16&sc=random&n=2000&seed=7",
    );
  });

  it("ignores junk", () => {
    expect(decodeShare("")).toEqual({});
    expect(decodeShare("#r=x&s=Q1.H2&from=-3&sc=maybe&n=abc")).toEqual({ race: "x" });
  });

  it("covers every race in the index", () => {
    for (const e of parseIndex(read("index.json"))) expect(decodeShare(encodeShare({ ...state, race: e.id })).race).toBe(e.id);
  });
});
