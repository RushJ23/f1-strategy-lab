// Seeded generator for the simulator (sfc32). numpy's streams are not reproduced: parity with the
// Python simulator is checked on noise-free runs and on distributions (docs/SIM_SPEC.md, Determinism).

export interface Rng {
  /** Uniform in [0, 1). */
  random(): number;
  /** Standard normal. */
  normal(): number;
}

/** Independent stream for every (seed, stream, run) triple. */
export function makeRng(seed: number, stream = 0, run = 0): Rng {
  let a = (seed | 0) ^ 0x9e3779b9;
  let b = Math.imul(stream + 1, 0x85ebca6b) | 0;
  let c = Math.imul(run + 1, 0xc2b2ae35) | 0;
  let d = 1;
  const next = (): number => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return t >>> 0;
  };
  for (let i = 0; i < 16; i++) next();
  const random = (): number => (next() * 4294967296 + next()) / 18446744073709551616;
  let spare = NaN;
  const normal = (): number => {
    if (!Number.isNaN(spare)) {
      const v = spare;
      spare = NaN;
      return v;
    }
    let u = 0;
    let v = 0;
    let s = 0;
    do {
      u = 2 * random() - 1;
      v = 2 * random() - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    const f = Math.sqrt((-2 * Math.log(s)) / s);
    spare = v * f;
    return u * f;
  };
  return { random, normal };
}
