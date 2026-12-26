import type { Pt, Venue } from '../../schema';
import { stageFrame } from '../../seatmap';
import type { P3 } from '../build/geo';

/** Плавно ускорение и спиране. */
export const ease = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
export const clamp = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x));

/** Постоянно псевдослучайно число в [0, 1) за дадено цяло число. */
export function noise(i: number, salt = 0): number {
  let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(salt + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

const parse = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const format = (c: readonly number[]): string =>
  '#' + c.map((x) => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0')).join('');

/** По-тъмен (k < 1) или по-светъл вариант на цвят. */
export const shade = (hex: string, k: number): string => format(parse(hex).map((x) => x * k));
export const blend = (a: string, b: string, t: number): string => {
  const p = parse(a);
  const q = parse(b);
  return format(p.map((x, i) => x + (q[i]! - x) * t));
};

/**
 * Мащаб на надпис, който по размер `base` е висок `cap` и широк `text` пиксела на екрана: расте,
 * докато стане висок `legible`, но не по-широк от плоскостта си, за да не застъпва съседните.
 */
export const labelScale = (base: number, cap: number, text: number, plate: number, legible = 9): number =>
  base * Math.max(1, Math.min(legible / cap, plate / text));

export interface Bounds {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  cx: number;
  cz: number;
}
export function boundsOf(ring: readonly Pt[]): Bounds {
  const xs = ring.map((p) => p[0]);
  const zs = ring.map((p) => p[1]);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  return { x0, x1, z0, z1, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2 };
}

export function insideRing(ring: readonly Pt[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[i]!;
    const [bx, bz] = ring[j]!;
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
  }
  return inside;
}

/** Отрязъкът от правата x=v (axis 0) или z=v (axis 1), който лежи в изпъкнал многоъгълник. */
export function spanAt(ring: readonly Pt[], axis: 0 | 1, v: number): [number, number] | null {
  const other = axis === 0 ? 1 : 0;
  const hits: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    if (a[axis] > v !== b[axis] > v)
      hits.push(a[other] + ((v - a[axis]) / (b[axis] - a[axis])) * (b[other] - a[other]));
  }
  return hits.length < 2 ? null : [Math.min(...hits), Math.max(...hits)];
}

/** Местна координатна система на сцената → света. `out` расте от предния ръб към публиката. */
export interface StageSpace {
  out: Pt;
  right: Pt;
  /** Завъртане, при което местното +z сочи към публиката, а +x надясно. */
  yaw: number;
  at(right: number, y: number, out: number): P3;
}
export function stageSpace(venue: Venue): StageSpace {
  const { out, right, front } = stageFrame(venue.stage);
  return {
    out,
    right,
    yaw: Math.atan2(out[0], out[1]),
    at: (r, y, o) => [front[0] + right[0] * r + out[0] * o, y, front[1] + right[1] * r + out[1] * o],
  };
}
