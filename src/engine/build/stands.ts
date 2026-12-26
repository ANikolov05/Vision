import type { Pt, Venue } from '../../schema';
import { dist, isStand, mix, type SeatMap, type SeatSector } from '../../seatmap';
import { blend, shade } from '../core/math';
import { Mat, type Geo, type P3 } from './geo';

/** Цветът на LED лентите: основният LED цвят, малко избелен. */
export const strip = (venue: Venue) => blend(venue.theme.led, '#ffffff', 0.23);

const v = (p: Pt, y: number): P3 => [p[0], y, p[1]];
const along = (from: Pt, to: Pt, m: number): Pt => {
  const d = dist(from, to) || 1;
  return [from[0] + ((to[0] - from[0]) * m) / d, from[1] + ((to[1] - from[1]) * m) / d];
};

/** Единият край на трибуна: линия от предния до задния ред и какво има отвъд нея. */
interface Edge {
  front: Pt;
  back: Pt;
  /** Съседната трибуна на същото ниво; линията е по средата на общата пътека. */
  mate: Bank | null;
  /** Редове в началото, които са с `cut` по-къси, и колко. */
  cut: number;
}

/** Бетонът под един сектор. Всичко се смята от плана: краищата, пътеките и изходите са каквито ги дава той. */
export interface Bank {
  s: SeatSector;
  edges: [Edge, Edge];
  rows: number;
  h0: number;
  rise: number;
  /** Редове, при които в краищата има изход към обхода. */
  notch: number;
  /** Горна трибуна, която виси над обхода: има дъно и колони, вместо да стига до земята. */
  hung: boolean;
  /** Точките зад последния ред, до които стига площадката зад него. */
  tail: [Pt, Pt] | null;
}

/** Къде лъч от p по посока (dx, dz) среща многоъгълник, на не повече от `max` метра. */
function hit(ring: readonly Pt[], p: Pt, dx: number, dz: number, max: number): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const [ex, ez] = [b[0] - a[0], b[1] - a[1]];
    const den = dx * ez - dz * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((a[0] - p[0]) * ez - (a[1] - p[1]) * ex) / den;
    const k = ((a[0] - p[0]) * dz - (a[1] - p[1]) * dx) / den;
    if (t > -0.05 && t < best && k >= -0.02 && k <= 1.02) best = t;
  }
  return best <= max ? Math.max(0, best) : Infinity;
}

/** Трибуните, които наистина са от бетон: равните зони на терена нямат стъпала. */
export function banksOf(venue: Venue, map: SeatMap): Bank[] {
  const { front, back, outer, concourse } = venue.shell;
  const banks: Bank[] = [];
  for (const s of map.sectors) {
    const { baseHeight: h0, rise, shape } = s.def;
    if (!isStand(s) || !(h0 > 0 || s.top > h0)) continue;
    const [a, b, c, d] = shape.points;
    const notch = shape.kind === 'seats' ? Math.min(shape.notchRows, s.rows.length - 1) : 0;
    const cut = notch && shape.kind === 'seats' ? shape.notchInset : 0;
    const edge = (p: Pt, q: Pt): Edge => ({ front: p, back: q, mate: null, cut });
    banks.push({ s, edges: [edge(a, d), edge(b, c)], rows: s.rows.length, h0, rise, notch, hung: h0 - 0.6 > concourse, tail: null });
  }
  // Съседни трибуни с еднакви редове делят пътека: краищата им се срещат по средата ѝ.
  for (let i = 0; i < banks.length; i++)
    for (let j = i + 1; j < banks.length; j++) {
      const [p, q] = [banks[i]!, banks[j]!];
      if (p.rows !== q.rows || Math.abs(p.h0 - q.h0) > 0.05 || Math.abs(p.rise - q.rise) > 0.01) continue;
      for (const e of p.edges)
        for (const f of q.edges) {
          if (e.mate || f.mate || dist(e.front, f.front) > 1.5 || dist(e.back, f.back) > 1.5) continue;
          e.mate = q;
          f.mate = p;
          e.front = f.front = mix(e.front, f.front, 0.5);
          e.back = f.back = mix(e.back, f.back, 0.5);
        }
    }
  // Процепът между последния ред и стената зад него е площадка.
  for (const b of banks) {
    const ends = b.edges.map((e): Pt | null => {
      const d = dist(e.front, e.back) || 1;
      const [dx, dz] = [(e.back[0] - e.front[0]) / d, (e.back[1] - e.front[1]) / d];
      const t = Math.min(...[front, back, outer].map((r) => hit(r, e.back, dx, dz, 2.4)));
      return t < 2.4 && t > 0.05 ? [e.back[0] + dx * t, e.back[1] + dz * t] : null;
    });
    if (ends[0] && ends[1]) b.tail = [ends[0], ends[1]];
  }
  return banks;
}

/** Котата на пода в изхода: достатъчно ниско, за да мине човек под реда над него. */
const mouth = (b: Bank): number => Math.max(0.03, Math.min(b.h0, b.h0 + b.rise * b.notch - 1.85));

/** Краят на ред r при дълбочина t (0 отпред, 1 отзад), с отместване `inset` навътре. */
function at(b: Bank, side: 0 | 1, t: number, r: number, inset = 0): Pt {
  const e = b.edges[side];
  const o = b.edges[1 - side as 0 | 1];
  const p = mix(e.front, e.back, t);
  const k = inset + (r < b.notch ? e.cut : 0);
  return k ? along(p, mix(o.front, o.back, t), k) : p;
}

/** Едрият бетон на трибуните: вижда се отвсякъде. Зависи от това кои сектори са затворени. */
export function* buildSteps(venue: Venue, map: SeatMap, open: readonly boolean[], g: Geo, glow: Geo): Generator<void, void, void> {
  const { frontWall, concourse } = venue.shell;
  for (const b of banksOf(venue, map)) {
    const { s, rows, h0, rise } = b;
    const k = open[s.index] ? 1 : 0.395;
    const { steps } = venue.theme;
    const [tread, riser, lip, side] = [shade(steps, 0.96 * k), shade(steps, 0.74 * k), shade(steps, 0.835 * k), shade(steps, 0.62 * k)];
    const f: P3 = [s.facing[0], 0, s.facing[1]];
    // Ако трибуната стъпва върху бордовата стена, челото ѝ не бива да скрива LED лентата там.
    const chin = Math.abs(h0 - frontWall) < 0.3 ? 0.04 : h0 < 1.6 ? h0 : 0.6;
    const [e0, e1] = b.edges;
    const across: P3 = [e1.front[0] - e0.front[0] + e1.back[0] - e0.back[0], 0, e1.front[1] - e0.front[1] + e1.back[1] - e0.back[1]];
    const outward = [[-across[0], 0, -across[2]], across] as const;
    const ground = b.hung ? null : 0;
    g.use(Mat.Concrete);
    // Когато първият ред е на самия под, стъпало под него няма.
    for (let r = h0 > 0 ? 0 : 1; r < rows; r++) {
      const y = h0 + rise * r;
      const y0 = r ? y - rise : h0 - chin;
      const [t0, tm, t1] = [r / rows, (r + 0.62) / rows, (r + 1) / rows];
      const [l, e, M, N, L, E] = [at(b, 0, t0, r), at(b, 1, t0, r), at(b, 0, tm, r), at(b, 1, tm, r), at(b, 0, t1, r), at(b, 1, t1, r)];
      // Сянката е под столовете и в ъгъла към следващото стъпало.
      g.facing([0, 1, 0], v(l, y), v(e, y), v(N, y), v(M, y), tread, [1, 1, 0.72, 0.72]);
      g.facing([0, 1, 0], v(M, y), v(N, y), v(E, y), v(L, y), tread, [0.72, 0.72, 0.22, 0.22]);
      g.facing(f, v(l, y0), v(e, y0), v(e, y), v(l, y), r ? riser : lip, [0.25, 0.25, 0.9, 0.9]);
      for (const i of [0, 1] as const) {
        const mate = b.edges[i].mate;
        if (mate && !(r < mate.notch) && !(r < b.notch)) continue;
        const [p, q] = i ? [e, E] : [l, L];
        const foot = r < b.notch ? mouth(b) : (ground ?? y - 0.6);
        if (y - foot > 0.02) g.facing(outward[i], v(p, foot), v(q, foot), v(q, y), v(p, y), side, [0.35, 0.35, 0.9, 0.9]);
      }
    }
    for (const i of [0, 1] as const) if (b.notch) exit(b, i, g, f, tread, side);
    if (b.tail) {
      const [l, e] = [at(b, 0, 1, rows), at(b, 1, 1, rows)];
      g.facing([0, 1, 0], v(l, s.top), v(e, s.top), v(b.tail[1], s.top), v(b.tail[0], s.top), tread, [0.8, 0.8, 0.3, 0.3]);
      for (const i of [0, 1] as const)
        if (!b.edges[i].mate) {
          const foot = ground ?? s.top - 0.6;
          g.facing(outward[i], v(b.edges[i].back, foot), v(b.tail[i], foot), v(b.tail[i], s.top), v(b.edges[i].back, s.top), side, [0.35, 0.2, 0.6, 0.9]);
        }
    }
    const [p, q] = [e0.front, e1.front];
    if (b.hung) hang(b, g, side, concourse);
    // Плътен борд пред горните трибуни, докъдето стигат коленете на първия ред.
    if (h0 > 1.2) {
      const [y0, y1] = [h0 - 0.02, h0 + PARAPET];
      const inner = (x: Pt): Pt => [x[0] - f[0] * 0.09, x[1] - f[2] * 0.09];
      g.use(Mat.Paint);
      g.facing(f, v(p, y0), v(q, y0), v(q, y1), v(p, y1), lip, [0.8, 0.8, 1, 1]);
      g.facing([-f[0], 0, -f[2]], v(inner(p), y0), v(inner(q), y0), v(inner(q), y1), v(inner(p), y1), lip, [0.4, 0.4, 0.9, 0.9]);
      g.facing([0, 1, 0], v(p, y1), v(q, y1), v(inner(q), y1), v(inner(p), y1), shade(steps, 1.15 * k));
    }
    if (s.def.ledFascia) {
      const m = (x: Pt, y: number): P3 => [x[0] + f[0] * 0.05, y, x[1] + f[2] * 0.05];
      glow.power(open[s.index] ? 3 : 1).quad(m(p, h0 - 0.5), m(q, h0 - 0.5), m(q, h0 - 0.3), m(p, h0 - 0.3), shade(strip(venue), open[s.index] ? 1 : 0.23));
    }
    yield;
  }
  // Меката сянка под редовете столове на самия терен.
  g.use(Mat.Floor);
  const tone = shade(venue.theme.floor, 1.3);
  for (const s of map.sectors) {
    if (isStand(s) || !s.numbered) continue;
    const [a, b, c, d] = s.def.shape.points;
    const n = s.rows.length;
    const y = s.def.baseHeight + 0.012;
    for (let r = 0; r < n; r++) {
      const [t0, t1, t2] = [(r + 0.1) / n, (r + 0.5) / n, (r + 1) / n];
      const line = (t: number) => [v(mix(a, d, t), y), v(mix(b, c, t), y)] as const;
      const [[A, B], [C, D], [E, F]] = [line(t0), line(t1), line(t2)];
      g.facing([0, 1, 0], A, B, D, C, tone, [1, 1, 0.3, 0.3]);
      g.facing([0, 1, 0], C, D, F, E, tone, [0.3, 0.3, 1, 1]);
    }
  }
}

/** Височината на плътния борд и на перилото над стъпалото на първия ред. Очите са на 1,24 м. */
const PARAPET = 0.26;
export const RAIL = 0.8;

/** Изходът в края на първите редове: площадка, стена под реда над нея и тъмен отвор без надпис. */
function exit(b: Bank, i: 0 | 1, g: Geo, f: P3, floor: string, wall: string): void {
  const y = mouth(b);
  const t = b.notch / b.rows;
  const top = b.h0 + b.rise * b.notch;
  const e = b.edges[i];
  const o = b.edges[1 - i as 0 | 1];
  const inner = (at: number) => along(mix(e.front, e.back, at), mix(o.front, o.back, at), e.cut);
  const [p, P, q, Q] = [e.front, mix(e.front, e.back, t), inner(0), inner(t)];
  g.use(Mat.Concrete);
  g.facing([0, 1, 0], v(p, y), v(q, y), v(Q, y), v(P, y), floor, [0.8, 0.8, 0.4, 0.4]);
  g.facing(f, v(P, y), v(Q, y), v(Q, top), v(P, top), wall, [0.35, 0.35, 0.9, 0.9]);
  if (y > 0.1) g.facing(f, v(p, y - 0.5), v(q, y - 0.5), v(q, y), v(p, y), wall);
  // Отворът е общ, когато и съседът има изход на същото място.
  const shared = e.mate !== null && e.mate.notch === b.notch;
  const [m, n] = [shared ? P : along(P, Q, 0.14), along(Q, P, 0.14)];
  const out = (x: Pt, k: number): Pt => [x[0] + f[0] * k, x[1] + f[2] * k];
  const lintel = top - 0.2;
  g.use(Mat.Plain).facing(f, v(out(m, 0.02), y), v(out(n, 0.02), y), v(out(n, 0.02), lintel), v(out(m, 0.02), lintel), '#0b0b0e', [0.9, 0.9, 0.2, 0.2]);
  g.use(Mat.Metal);
  const jamb = (x: Pt, w: Pt) => g.facing(f, v(out(x, 0.035), y), v(out(w, 0.035), y), v(out(w, 0.035), lintel + 0.07), v(out(x, 0.035), lintel + 0.07), '#4b4e57');
  jamb(n, along(n, Q, 0.07));
  if (!shared) jamb(along(m, P, 0.07), m);
  g.facing(f, v(out(m, 0.035), lintel), v(out(n, 0.035), lintel), v(out(n, 0.035), lintel + 0.07), v(out(m, 0.035), lintel + 0.07), '#4b4e57');
}

/** Дъното на висяща трибуна, наклонените греди под нея и колоните до обхода. */
function hang(b: Bank, g: Geo, color: string, floor: number): void {
  const [e0, e1] = b.edges;
  const { h0, rise } = b;
  const y1 = b.s.top;
  g.use(Mat.Concrete, 0.45);
  g.facing([0, -1, 0], v(e0.front, h0 - 0.6), v(e1.front, h0 - 0.6), v(e1.back, y1 - 0.6 + rise), v(e0.back, y1 - 0.6 + rise), color);
  const n = Math.max(2, Math.round(dist(e0.back, e1.back) / 5));
  for (let i = 0; i <= n; i++) {
    // Общата греда на две съседни трибуни се рисува от едната.
    if (i === n && e1.mate) continue;
    const k = i / n;
    const [p, q] = [mix(e0.front, e1.front, k), mix(e0.back, e1.back, k)];
    const wide = along(p, i === n ? e0.front : e1.front, 0.35);
    const other = along(q, i === n ? e0.back : e1.back, 0.35);
    const [a, c] = [mix(p, q, 0.12), mix(wide, other, 0.12)];
    const ya = h0 - 0.62 + (y1 + rise - h0) * 0.12;
    const yb = y1 - 0.62 + rise;
    const side: P3 = [wide[0] - p[0], 0, wide[1] - p[1]];
    for (const [x, w, s] of [[a, q, -1], [c, other, 1]] as const)
      g.facing([side[0] * s, 0, side[2] * s], v(x, ya), v(w, yb), v(w, yb - 0.75), v(x, ya - 0.25), color);
    g.facing([0, -1, 0], v(a, ya - 0.25), v(c, ya - 0.25), v(other, yb - 0.75), v(q, yb - 0.75), color);
    const foot = mix(p, q, 0.62);
    const head = h0 - 0.8 + (y1 + rise - h0) * 0.62;
    if (head - floor > 0.8) g.box(foot[0] + side[0] / 2, (floor + head) / 2, foot[1] + side[2] / 2, 0.4, head - floor, 0.4, color, 0, 60);
  }
}

/** Местата по стълбите: в кой край на реда са и докъде стигат. Чиста сметка, за да се провери с тест. */
export function aisle(b: Bank, side: 0 | 1, r: number): { outer: Pt; inner: Pt; width: number } | null {
  const row = b.s.rows[r];
  const { shape } = b.s.def;
  if (!row || shape.kind !== 'seats') return null;
  const t = (r + 0.55) / b.rows;
  const outer = at(b, side, t, r);
  // Редът е центриран между истинските краища на сектора, а не между линиите по средата на пътеките.
  const [A, B, C, D] = shape.points;
  const [l, m] = [mix(A, D, t), mix(B, C, t)];
  const center = mix(l, m, 0.5);
  const half = (row.count * shape.seatPitch) / 2 + 0.05;
  const inner = along(center, side ? m : l, half);
  const width = dist(center, outer) - half;
  return width > 0.3 ? { outer, inner, width } : null;
}

const STEEL = '#8e929b';

/**
 * Дребното по трибуните: ръбове на стъпалата, половинки по стълбите с противоплъзгащи ленти и
 * светлини, перила. `pick` дава геометрията, в която влиза дадена трибуна.
 */
export function* dressStands(venue: Venue, banks: readonly Bank[], open: readonly boolean[], pick: (b: Bank) => Geo): Generator<void, void, void> {
  const { steps } = venue.theme;
  for (const b of banks) {
    const g = pick(b);
    const { s, rows, h0, rise, notch } = b;
    const k = open[s.index] ? 1 : 0.395;
    const f: P3 = [s.facing[0], 0, s.facing[1]];
    const out = (p: Pt, m: number): Pt => [p[0] + f[0] * m, p[1] + f[2] * m];
    const depth = dist(mix(b.edges[0].front, b.edges[1].front, 0.5), mix(b.edges[0].back, b.edges[1].back, 0.5));
    const pitch = depth / rows;
    const [nose, tread, riser] = [shade(steps, 1.22 * k), shade(steps, 1.02 * k), shade(steps, 0.8 * k)];
    const mark = shade('#e2dcc0', open[s.index] ? 1 : 0.5);
    for (let r = h0 > 0 ? 0 : 1; r < rows; r++) {
      const y = h0 + rise * r;
      // Стоманен ъгъл по ръба на всеки ред.
      const [l, e] = [at(b, 0, r / rows, r), at(b, 1, r / rows, r)];
      const lift = 0.006;
      g.use(Mat.Metal);
      g.facing([0, 1, 0], v(out(l, lift), y + lift), v(out(e, lift), y + lift), v(out(e, -0.05), y + lift), v(out(l, -0.05), y + lift), nose);
      g.facing(f, v(out(l, lift), y - 0.035), v(out(e, lift), y - 0.035), v(out(e, lift), y + lift), v(out(l, lift), y + lift), nose);
      if (r === rows - 1) continue;
      for (const i of [0, 1] as const) {
        const w = aisle(b, i, r);
        if (!w) continue;
        // Половин стъпало пред следващия ред, от последното място до средата на пътеката.
        const [p, q] = [along(w.inner, w.outer, 0.06), along(w.outer, w.inner, r < notch || !b.edges[i].mate ? 0.05 : 0)];
        const [front, back] = [pitch * 0.02, -pitch * 0.45];
        const top = y + rise / 2;
        g.use(Mat.Concrete);
        g.facing([0, 1, 0], v(out(p, front), top), v(out(q, front), top), v(out(q, back), top), v(out(p, back), top), tread, [1, 1, 0.45, 0.45]);
        g.facing(f, v(out(p, front), y), v(out(q, front), y), v(out(q, front), top), v(out(p, front), top), riser, [0.35, 0.35, 0.9, 0.9]);
        g.facing([p[0] - q[0], 0, p[1] - q[1]], v(out(p, front), y), v(out(p, back), y), v(out(p, back), top), v(out(p, front), top), riser, [0.35, 0.3, 0.6, 0.9]);
        g.use(Mat.Rubber);
        const [m, n] = [along(p, q, 0.05), q];
        g.facing([0, 1, 0], v(out(m, front - 0.01), top + lift), v(out(n, front - 0.01), top + lift), v(out(n, front - 0.055), top + lift), v(out(m, front - 0.055), top + lift), mark);
        const edge = pitch * 0.55;
        g.facing([0, 1, 0], v(out(m, edge - 0.055), y + 0.012), v(out(n, edge - 0.055), y + 0.012), v(out(n, edge - 0.1), y + 0.012), v(out(m, edge - 0.1), y + 0.012), mark);
        // Светлина в челото на стъпалото, през ред.
        if (r % 2 === i && open[s.index]) {
          const [x, z] = [along(p, q, 0.12), along(p, q, 0.24)];
          g.lamp(2.2).facing(f, v(out(x, front + lift), y + 0.07), v(out(z, front + lift), y + 0.07), v(out(z, front + lift), y + 0.1), v(out(x, front + lift), y + 0.1), '#ffd7a0');
        }
      }
    }
    rails(b, g, f);
    yield;
  }
}

/** Перилата: по борда на горните трибуни, около изходите, по средата на общите пътеки и по свободните краища. */
function rails(b: Bank, g: Geo, f: P3): void {
  const { rows, h0, rise, notch } = b;
  const [e0, e1] = b.edges;
  g.use(Mat.Metal);
  const post = (p: Pt, y: number, h: number, r = 0.021) => g.tube(v(p, y), v(p, y + h), r, 4, STEEL);
  const run = (p: P3, q: P3, r = 0.024) => g.tube(p, q, r, 5, STEEL);
  if (h0 > 1.2) {
    const back = (p: Pt): Pt => [p[0] - f[0] * 0.045, p[1] - f[2] * 0.045];
    const [p, q] = [back(e0.front), back(e1.front)];
    run(v(p, h0 + RAIL), v(q, h0 + RAIL), 0.028);
    run(v(p, h0 + (RAIL + PARAPET) / 2), v(q, h0 + (RAIL + PARAPET) / 2), 0.012);
    const n = Math.max(1, Math.round(dist(p, q) / 1.7));
    for (let i = 0; i < n; i++) post(mix(p, q, (i + 0.5) / n), h0 + PARAPET, RAIL - PARAPET);
  }
  const H = 0.9;
  for (const i of [0, 1] as const) {
    const e = b.edges[i];
    const y = (t: number) => h0 + rise * Math.min(rows - 1, Math.floor(t * rows + 1e-6));
    if (notch) {
      // Над изхода и надолу по страната му.
      const t = notch / rows;
      const [P, Q] = [mix(e.front, e.back, t + 0.1 / rows), at(b, i, t - 1e-6, 0)];
      const top = h0 + rise * notch;
      run(v(P, top + RAIL), v(Q, top + RAIL));
      run(v(P, top + 0.42), v(Q, top + 0.42), 0.014);
      post(Q, top, RAIL);
      const start = at(b, i, 0, 0, -0.05);
      const end = at(b, i, t, 0, -0.05);
      run(v(start, h0 + H - 0.1), v(end, top - rise + H));
      for (let r = 0; r < notch; r++) post(at(b, i, (r + 0.5) / rows, 0, -0.05), h0 + rise * r, H - 0.02);
    }
    if (e.mate && e.mate.s.index < b.s.index) continue;
    const from = notch + (notch ? 0.7 : 0.35);
    if (!e.mate) {
      // Свободен край: едно наклонено перило по цялата дължина.
      const line = (t: number) => at(b, i, t, rows, 0.04);
      const [t0, t1] = [from / rows, (rows - 0.4) / rows];
      const slope = (t: number) => h0 + rise * (t * rows - 0.5);
      run(v(line(t0), slope(t0) + H), v(line(t1), slope(t1) + H));
      run(v(line(t0), slope(t0) + 0.5), v(line(t1), slope(t1) + 0.5), 0.014);
      for (let r = notch; r < rows; r += 2) {
        const t = (r + 0.5) / rows;
        post(line(t), y(t), H);
      }
      continue;
    }
    // Обща пътека: къси дъги по средата, през тях се минава от едната страна на другата.
    for (let r = notch + 1; r + 1.4 < rows; r += 3) {
      const [a, c] = [(r + 0.3) / rows, (r + 1.3) / rows];
      const [p, q] = [mix(e.front, e.back, a), mix(e.front, e.back, c)];
      const [ya, yc] = [h0 + rise * r, h0 + rise * (r + 1)];
      post(p, ya, H, 0.024);
      post(q, yc, H, 0.024);
      run(v(p, ya + H), v(q, yc + H));
    }
  }
}
