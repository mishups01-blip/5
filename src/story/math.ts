/**
 * Deterministic math, seeded PRNG, and easing utilities.
 * Everything in render(t) depends solely on time t and fixed seeds.
 */

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function invLerp(a: number, b: number, v: number): number {
  if (Math.abs(b - a) < 1e-9) return 0;
  return clamp((v - a) / (b - a), 0, 1);
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = invLerp(edge0, edge1, x);
  return t * t * (3 - 2 * t);
}

export function smootherstep(edge0: number, edge1: number, x: number): number {
  const t = invLerp(edge0, edge1, x);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

export function easeInOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function easeInOutQuart(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 8 * x * x * x * x : 1 - Math.pow(-2 * x + 2, 4) / 2;
}

export function easeOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return 1 - Math.pow(1 - x, 3);
}

export function easeInCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * x;
}

export function easeOutBack(t: number, overshoot = 1.45): number {
  const x = clamp(t, 0, 1);
  const c3 = overshoot + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + overshoot * Math.pow(x - 1, 2);
}

export function easeOutElasticSoft(t: number): number {
  const x = clamp(t, 0, 1);
  if (x === 0 || x === 1) return x;
  return Math.pow(2, -9 * x) * Math.sin((x * 10 - 0.75) * ((2 * Math.PI) / 4.2)) + 1;
}

/** Smooth pop-in scale for captions (0 -> slight overshoot 1.12 -> settle 1.0) */
export function captionPopScale(progress: number): number {
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;
  return lerp(0.76, 1, easeOutBack(clamp(progress, 0, 1), 1.9));
}

/** Deterministic PRNG (Mulberry32) */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stateless deterministic hash in [0, 1) */
export function hash1(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/** Smooth 1D value noise in [-1, 1] for organic camera/flicker/sway */
export function noise1(x: number, seed = 0): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  const a = hash1(i + seed * 57.1) * 2 - 1;
  const b = hash1(i + 1 + seed * 57.1) * 2 - 1;
  return lerp(a, b, u);
}

/** Anticipate-then-act curve for expressive gestures */
export function anticipateCurve(t: number, dip = 0.14): number {
  const x = clamp(t, 0, 1);
  if (x < 0.22) {
    return -dip * Math.sin((x / 0.22) * Math.PI);
  }
  const rem = (x - 0.22) / 0.78;
  return easeOutBack(rem, 1.15);
}

/** Deterministic blink amount [0=open, 1=closed] given character seed and time t */
export function blinkAtTime(t: number, seed: number, forceWide = false): number {
  if (forceWide) return 0;
  const period = 3.1 + hash1(seed * 19.3) * 1.4;
  const offset = hash1(seed * 41.7) * period;
  const cycle = Math.floor((t + offset) / period);
  const jitter = hash1(cycle * 13.7 + seed * 7.1) * 0.6;
  const local = (t + offset) % period;
  const blinkStart = 1.6 + jitter;
  const dur = 0.14;
  if (local < blinkStart || local > blinkStart + dur) return 0;
  const p = (local - blinkStart) / dur;
  return Math.sin(p * Math.PI);
}
