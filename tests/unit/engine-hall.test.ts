import type { BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { chairLevel, chairs } from '../../src/engine/build/chair';
import { buildCourt } from '../../src/engine/build/court';
import { Geo } from '../../src/engine/build/geo';
import { buildHall } from '../../src/engine/build/hall';
import { buildInterior } from '../../src/engine/build/interior';
import { headGeometry } from '../../src/engine/build/stage';
import { aisle, banksOf, buildSteps, RAIL } from '../../src/engine/build/stands';
import { Disposer } from '../../src/engine/core/disposer';
import type { Materials } from '../../src/engine/core/Materials';
import { DETAIL } from '../../src/engine/core/Quality';
import type { SceneState } from '../../src/engine/types';
import type { FloorLayout, Mode, Venue } from '../../src/schema';
import { COURTS } from '../../src/seatmap/focus';
import { buildSeatMap, dist, eyeOf, focusOf, isStand } from '../../src/seatmap';
import { venues } from './fixtures';

const mats = { look: { tier: 3, hdr: false } } as unknown as Materials;
const drain = <T>(g: Generator<void, T, void>): T => {
  for (;;) {
    const r = g.next();
    if (r.done) return r.value;
  }
};
const triangles = (g: BufferGeometry) => (g.index?.count ?? 0) / 3;

/** Всяка обиколка на триъгълник трябва да съвпада с нормалите му, иначе той изчезва отпред. */
function turned(g: BufferGeometry): number {
  const [p, n, index] = [g.getAttribute('position'), g.getAttribute('normal'), g.index!];
  let bad = 0;
  for (let i = 0; i < index.count; i += 3) {
    const [a, b, c] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    const u = [p.getX(b) - p.getX(a), p.getY(b) - p.getY(a), p.getZ(b) - p.getZ(a)] as const;
    const v = [p.getX(c) - p.getX(a), p.getY(c) - p.getY(a), p.getZ(c) - p.getZ(a)] as const;
    const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const;
    const sum = (get: 'getX' | 'getY' | 'getZ') => n[get](a) + n[get](b) + n[get](c);
    if (Math.hypot(...f) > 1e-8 && f[0] * sum('getX') + f[1] * sum('getY') + f[2] * sum('getZ') <= 0) bad++;
  }
  return bad;
}

const layouts = (venue: Venue): FloorLayout[] => [...new Set(venue.sectors.flatMap((s) => s.layouts ?? []))].concat('court');
const sceneOf = (venue: Venue, layout: FloorLayout, mode: Mode): SceneState => {
  const map = buildSeatMap(venue, layout);
  return { venue, map, mode, status: new Uint8Array(map.count), open: map.sectors.map((_, i) => i % 5 > 0), colors: map.sectors.map(() => '#888888') };
};

describe('форми', () => {
  it('меката кутия, тръбата, топката и прътът гледат навън', () => {
    const g = new Geo().soft(1, 2, 3, 0.5, 0.6, 0.7, '#ffffff', 0.4).tube([0, 0, 0], [1, 2, 0.5], 0.1, 6, '#ffffff').ball([0, 1, 0], 0.2, '#ffffff').beam([0, 0, 0], [0, 1, 0], 0.1, '#ffffff');
    expect(turned(g.build())).toBe(0);
  });
});

describe('седалка', () => {
  const levels = chairs();
  it('всяко ниво е по-леко от предишното и се побира в бюджета си', () => {
    const count = levels.map(triangles);
    expect(count[0]).toBeLessThanOrEqual(250);
    expect(count[1]).toBeLessThanOrEqual(40);
    expect(count.slice(2)).toEqual([4, 2]);
    for (const g of levels) expect(turned(g)).toBe(0);
  });

  it('не влиза в съседната: по-тясна е от половин метър', () => {
    for (const g of levels) {
      g.computeBoundingBox();
      const { min, max } = g.boundingBox!;
      expect(max.x - min.x).toBeLessThan(0.57);
      expect(max.y).toBeLessThan(0.95);
      expect(min.z).toBeGreaterThan(-0.38);
    }
  });

  it('най-подробното е само отблизо и никога на слабо устройство', () => {
    expect(chairLevel(0, true, DETAIL.low)).toBe(1);
    expect(chairLevel(100, false, DETAIL.low)).toBe(3);
    expect(chairLevel(0, true, DETAIL.medium)).toBe(0);
    expect(chairLevel(100, false, DETAIL.medium)).toBe(2);
    expect(chairLevel(1, false, DETAIL.high)).toBe(0);
  });
});

describe.each(venues.map((v) => [v.id, v] as const))('залата отвътре: %s', (_, venue) => {
  it('стъпалата са под всяко място на трибуна, а изходите не минават под столове', () => {
    const map = buildSeatMap(venue, 'court');
    for (const b of banksOf(venue, map))
      for (let r = 0; r < b.rows; r++)
        for (const i of [0, 1] as const) {
          const w = aisle(b, i, r);
          if (!w) continue;
          const row = b.s.rows[r]!;
          const at = (k: number) => [map.position[(row.start + k) * 3]!, map.position[(row.start + k) * 3 + 2]!] as [number, number];
          const nearest = Math.min(dist(at(0), w.inner), dist(at(row.count - 1), w.inner));
          // Стълбата започва след последното място: половин стъпка между местата и още малко.
          expect(nearest).toBeGreaterThan(0.2);
          expect(dist(w.inner, w.outer)).toBeGreaterThan(0.25);
        }
  });

  it('перилото пред първия ред е под погледа към центъра и при най-близкия ред зад него', () => {
    const map = buildSeatMap(venue, 'court');
    for (const s of map.sectors.filter((x) => isStand(x) && x.def.baseHeight > 1.2))
      for (const mode of ['concert', 'basketball', 'ring'] as const) {
        const f = focusOf(venue, mode);
        const [a, b] = s.def.shape.points;
        const front = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as const;
        const row = s.rows[0]!;
        const eye = eyeOf(map, row.start + (row.count >> 1));
        const [gap, reach] = [Math.hypot(eye[0] - front[0], eye[2] - front[1]), Math.hypot(eye[0] - f[0], eye[2] - f[2])];
        const line = eye[1] + ((f[1] - eye[1]) * gap) / reach;
        expect(s.def.baseHeight + RAIL).toBeLessThan(line);
      }
  });

  it.each(['basketball', 'volleyball'] as const)('LED платната не закриват нищо от игрището: %s', (mode) => {
    const HIGH = 0.8;
    const map = buildSeatMap(venue, 'court');
    const glow = new Geo();
    buildCourt(mode, venue, new Geo(), glow);
    const p = glow.build().getAttribute('position');
    const [cx, cz] = venue.floor.center;
    const { length, width } = COURTS[mode];
    const [hx, hz] = venue.courtAxis === 'x' ? [length / 2, width / 2] : [width / 2, length / 2];
    const tops = Array.from({ length: p.count }, (_, i) => i).filter((i) => Math.abs(p.getY(i) - HIGH) < 1e-3);
    expect(tops.length).toBeGreaterThan(20);
    let hidden = 0;
    for (const row of map.sectors.flatMap((s) => s.rows.slice(0, 1)))
      for (let i = row.start; i < row.start + row.count; i++) {
        const e = eyeOf(map, i);
        // Лъчът през горния ръб стига пода най-далече там, докъдето платното закрива.
        const t = e[1] / (e[1] - HIGH);
        for (const k of tops) {
          const x = e[0] + (p.getX(k) - e[0]) * t - cx;
          const z = e[2] + (p.getZ(k) - e[2]) * t - cz;
          if (e[1] <= HIGH || (Math.abs(x) < hx && Math.abs(z) < hz)) hidden++;
        }
      }
    expect(hidden).toBe(0);
  });

  it('всяка подредба и режим се строят, плоскостите гледат накъдето трябва и броят им е в границите', () => {
    const owner = new Disposer();
    const hall = drain(buildHall(venue, mats, owner));
    let shell = 0;
    hall.group.traverse((o) => {
      const g = (o as { geometry?: BufferGeometry }).geometry;
      if (!g) return;
      expect(turned(g)).toBe(0);
      if (!hall.inside.getObjectById(o.id)) shell += triangles(g);
    });
    // Това се рисува и в общия изглед на слаб телефон.
    expect(shell).toBeLessThan(6000);
    for (const layout of layouts(venue)) {
      const state = sceneOf(venue, layout, layout === 'court' ? 'basketball' : layout === 'ring' ? 'ring' : 'concert');
      const [solid, glow] = [new Geo(), new Geo()];
      drain(buildSteps(venue, state.map, state.open, solid, glow));
      if (state.mode !== 'concert') buildCourt(state.mode, venue, solid, glow);
      const g = solid.build();
      expect(turned(g)).toBe(0);
      expect(g.getAttribute('position').array.every(Number.isFinite)).toBe(true);
      expect(solid.triangles).toBeLessThan(14000);
      const parts = drain(buildInterior(state, mats, owner));
      for (const r of parts) for (const o of r.children) expect(turned((o as unknown as { geometry: BufferGeometry }).geometry)).toBe(0);
    }
    owner.dispose();
  });
});

it('главата на прожектора е цяла: по три върха на триъгълник, единични нормали и поредни части', () => {
  const g = headGeometry();
  const [p, n, piece] = [g.getAttribute('position'), g.getAttribute('normal'), g.getAttribute('piece')];
  expect(g.index).toBeNull();
  expect(p.count % 3).toBe(0);
  for (const a of Object.values(g.attributes)) expect(a.count).toBe(p.count);
  let bad = 0;
  for (let i = 0; i < p.count; i += 3) {
    const u = [0, 1, 2].map((k) => p.getComponent(i + 1, k) - p.getComponent(i, k));
    const v = [0, 1, 2].map((k) => p.getComponent(i + 2, k) - p.getComponent(i, k));
    const f = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
    for (let j = i; j < i + 3; j++) {
      const m = [n.getX(j), n.getY(j), n.getZ(j)] as const;
      expect(Math.hypot(...m)).toBeCloseTo(1, 1);
      if (Math.hypot(...f) > 1e-8 && f[0]! * m[0] + f[1]! * m[1] + f[2]! * m[2] <= 0) bad++;
      expect(piece.getX(j)).toBe(piece.getX(i));
      if (j) expect(piece.getX(j)).toBeGreaterThanOrEqual(piece.getX(j - 1));
    }
  }
  expect(bad).toBe(0);
  expect(new Set(piece.array)).toEqual(new Set([0, 1, 2, 3]));
});
