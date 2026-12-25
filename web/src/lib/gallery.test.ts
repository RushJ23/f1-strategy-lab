import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runWhatIf } from "../sim/whatif";
import { parseRace } from "./data";
import { orientTrack } from "./track";
import { GALLERY, galleryResult, type GalleryResult } from "./gallery";
import { decodeShare, defaultFromLap, encodeShare, fromLapLimit, toStints, validateStrategy } from "./strategy";

const dir = fileURLToPath(new URL("../../public/data/races/", import.meta.url));
const out = fileURLToPath(new URL("./gallery-results.json", import.meta.url));
const round = (x: number, digits: number) => Number(x.toFixed(digits));

/** What the app computes when the card's link is opened. */
function compute(link: string): GalleryResult {
  const share = decodeShare(link);
  const race = parseRace(JSON.parse(readFileSync(`${dir}${share.race}.json`, "utf8")));
  const driver = race.drivers.find((d) => d.code === share.driver)!;
  const actual = driver.actual_strategy.stints;
  expect(validateStrategy(share.stints!, race)).toEqual([]);
  const limit = fromLapLimit(share.stints!, actual, race.total_laps);
  expect(share.fromLap ?? defaultFromLap(share.stints!, actual, limit)).toBeLessThanOrEqual(limit);
  expect(encodeShare({ race: share.race!, driver: share.driver!, stints: share.stints!, fromLap: share.fromLap ?? null, sc: share.sc!, runs: share.runs!, seed: share.seed! })).toBe(link);
  const res = runWhatIf(race, {
    driver: driver.code, stints: toStints(share.stints!, actual, race.total_laps), sc: share.sc!, fromLap: share.fromLap ?? limit, runs: share.runs!, seed: share.seed!,
  });
  return {
    runs: res.runs,
    pGain: round(res.pBetter, 4),
    pLose: round(res.pWorse, 4),
    meanPosActual: round(res.actual.meanPos, 3),
    meanPosWhatIf: round(res.whatif.meanPos, 3),
    timeDelta: res.timeDelta ? round(res.timeDelta.median, 2) : null,
    realFinish: driver.finish,
  };
}

describe("famous what-ifs", () => {
  const fresh = Object.fromEntries(GALLERY.map((c) => [c.id, compute(c.link)]));
  if (process.env.GALLERY_WRITE) writeFileSync(out, `${JSON.stringify(fresh, null, 2)}\n`);

  it("has at least five cards with unique ids", () => {
    expect(GALLERY.length).toBeGreaterThanOrEqual(5);
    expect(new Set(GALLERY.map((c) => c.id)).size).toBe(GALLERY.length);
  });

  it.each(GALLERY.map((c) => [c.id] as const))("%s: the card shows what its link computes", (id) => {
    expect(galleryResult(id)).toEqual(fresh[id]);
  });
});

describe("exported pit lanes", () => {
  const index = JSON.parse(readFileSync(`${dir}index.json`, "utf8")) as { id: string }[];
  it.each(index.map((e) => [e.id] as const))("%s has a real pit lane beside the finish line", (id) => {
    const track = orientTrack(parseRace(JSON.parse(readFileSync(`${dir}${id}.json`, "utf8"))).track);
    expect(track.pitLane!.pts.length).toBeGreaterThan(10);
    expect(track.pitEntry).toBeGreaterThan(0.8);
    expect(track.pitExit).toBeLessThan(0.2);
  });
});
