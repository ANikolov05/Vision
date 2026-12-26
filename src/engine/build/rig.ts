import { BufferAttribute, BufferGeometry, type TypedArray } from 'three';
import type { Geo, P3 } from './geo';

/**
 * Дребни форми за сцената: пръти, ферми, кутии под ъгъл. Всяка се строи в местна рамка (`Frame`):
 * функция от местни метри към света. Рамките само въртят и местят, затова лицата остават навън.
 */
export type Frame = (x: number, y: number, z: number) => P3;

/** Рамка в `parent` с начало `at`: завъртане около вертикалата, после наклон напред (лицето +z слиза). */
export function place(parent: Frame, at: P3, yaw = 0, pitch = 0): Frame {
  const [sy, cy, sp, cp] = [Math.sin(yaw), Math.cos(yaw), Math.sin(pitch), Math.cos(pitch)];
  return (x, y, z) => {
    const [b, c] = [y * cp - z * sp, y * sp + z * cp];
    return parent(at[0] + x * cy + c * sy, at[1] + b, at[2] - x * sy + c * cy);
  };
}

const SIDES = {
  top: [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]],
  bottom: [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]],
  front: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]],
  back: [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]],
  right: [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]],
  left: [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]],
} as const;
export type Side = keyof typeof SIDES;
const ALL = Object.keys(SIDES) as Side[];
/** Каквото стои на пода, няма видимо дъно. */
export const STANDING: readonly Side[] = ALL.filter((s) => s !== 'bottom');

export function box(g: Geo, f: Frame, [cx, cy, cz]: P3, [w, h, d]: P3, color: string, sides: readonly Side[] = ALL): void {
  for (const s of sides) {
    const [a, b, c, e] = SIDES[s].map(([x, y, z]) => f(cx + (x * w) / 2, cy + (y * h) / 2, cz + (z * d) / 2)) as [P3, P3, P3, P3];
    g.quad(a, b, c, e, color);
  }
}

const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: P3, b: P3, k = 1): P3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: P3): P3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

export interface Round {
  /** Радиус в началото и в края. */
  r: number;
  r2?: number;
  /** Брой стени. */
  n?: number;
  /** Дъна: 1 само в края, 2 и двете. */
  caps?: 0 | 1 | 2;
}

/** Прът, тръба или барабан от a до b в местната рамка. */
export function bar(g: Geo, f: Frame, a: P3, b: P3, { r, r2 = r, n = 4, caps = 0 }: Round, color: string): void {
  const y = unit(sub(b, a));
  const x = unit(cross(Math.abs(y[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], y));
  const z = cross(x, y);
  const rim = (c: P3, k: number, i: number): P3 => {
    const t = ((i + 0.5) / n) * Math.PI * 2;
    return f(...add(add(c, x, Math.sin(t) * k), z, Math.cos(t) * k));
  };
  const [A, B] = [f(...a), f(...b)];
  for (let i = 0; i < n; i++) {
    const [p, q, s, t] = [rim(a, r, i), rim(a, r, i + 1), rim(b, r2, i + 1), rim(b, r2, i)];
    g.quad(p, q, s, t, color);
    if (caps > 0) g.quad(t, s, B, B, color);
    if (caps > 1) g.quad(q, p, A, A, color);
  }
}

/** Плоска лента от a до b, видима от двете страни; `flat` е посоката на ширината ѝ. */
export function strap(g: Geo, f: Frame, a: P3, b: P3, flat: P3, w: number, color: string): void {
  const u = unit(flat);
  const [p, q, s, t] = [add(a, u, -w / 2), add(b, u, -w / 2), add(b, u, w / 2), add(a, u, w / 2)].map((v) => f(...v)) as [P3, P3, P3, P3];
  g.quad(p, q, s, t, color).quad(p, q, s, t, color, true);
}

/**
 * Квадратна ферма от a до b: четири пояса и диагонали по стените. `more` получава насрещните
 * диагонали, които се добавят на по-високите нива.
 */
export function truss(g: Geo, more: Geo, f: Frame, a: P3, b: P3, size: number, color: string): void {
  const y = unit(sub(b, a));
  const x = unit(cross(Math.abs(y[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0], y));
  const z = cross(x, y);
  const h = size / 2;
  const at = (s: P3, i: number): P3 => {
    const [u, w] = [[-h, -h], [h, -h], [h, h], [-h, h]][i % 4]!;
    return add(add(s, x, u), z, w);
  };
  for (let i = 0; i < 4; i++) bar(g, f, at(a, i), at(b, i), { r: size * 0.07 }, color);
  const len = Math.hypot(...sub(b, a));
  const n = Math.max(2, Math.round(len / (size * 1.9)));
  const node = (k: number): P3 => add(a, y, (k / n) * len);
  for (let k = 0; k < n; k++)
    for (let i = 0; i < 4; i++) {
      const [p, q] = (k + i) % 2 ? [i, i + 1] : [i + 1, i];
      const face = cross(y, sub(at(a, i + 1), at(a, i)));
      const lace = (into: Geo, from: P3, to: P3) => strap(into, f, from, to, cross(face, sub(to, from)), size * 0.07, color);
      lace(g, at(node(k), p), at(node(k + 1), q));
      lace(more, at(node(k), q), at(node(k + 1), p));
    }
}

/**
 * Една геометрия от няколко части, наредени по важност. `ends[i]` е колко върха се рисуват до част i
 * включително: така едно и също тяло се показва по-просто на по-слабите нива, без втора заявка.
 */
export function layered(parts: readonly Geo[]): { geometry: BufferGeometry; ends: number[] } {
  const built = parts.filter((p) => !p.empty).map((p) => p.build())
    .map((b) => (b.index ? b.toNonIndexed() : b));
  const out = new BufferGeometry();
  for (const [name, first] of Object.entries(built[0]?.attributes ?? {})) {
    const from = built.map((b) => b.getAttribute(name).array as TypedArray);
    const Kind = first.array.constructor as new (n: number) => TypedArray;
    const to = new Kind(from.reduce((n, a) => n + a.length, 0));
    let k = 0;
    for (const a of from) {
      to.set(a, k);
      k += a.length;
    }
    out.setAttribute(name, new BufferAttribute(to, first.itemSize, first.normalized));
  }
  let sum = 0;
  let i = 0;
  const ends = parts.map((p) => (sum += p.empty ? 0 : built[i++]!.getAttribute('position').count));
  return { geometry: out, ends };
}
