import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildHouses, unpack, type CityModel } from '../../src/engine/build/surroundings';
import { insideRing } from '../../src/engine/core/math';
import { Venue } from '../../src/schema';
import { ROOT, tinyVenue, venues } from './fixtures';

const file = (url: string) => join(ROOT, 'public', url);
const run = <T>(g: Generator<void, T, void>): T => {
  for (;;) {
    const r = g.next();
    if (r.done) return r.value;
  }
};
const real = venues.flatMap((v) => (v.exterior.surroundings ? [[v.id, v, v.exterior.surroundings] as const] : []));

describe.each(real)('околността на %s', (_, venue, s) => {
  const model = JSON.parse(readFileSync(file(s.model), 'utf8')) as CityModel & { license: string; attribution: string };

  it('файловете съществуват и са в бюджета', () => {
    const kb = (url: string) => statSync(file(url)).size / 1000;
    for (const url of [s.near.tiny, s.near.low, s.near.high, s.far.tiny, s.far.low, s.far.high, s.light.src]) expect(existsSync(file(url)), url).toBe(true);
    // Грубата снимка трябва да дойде с първите кадри.
    expect(kb(s.near.tiny) + kb(s.far.tiny)).toBeLessThanOrEqual(32);
    expect(kb(s.near.low) + kb(s.far.low)).toBeLessThanOrEqual(350);
    expect(kb(s.near.high) + kb(s.far.high)).toBeLessThanOrEqual(1200);
  });

  it('базата е обозначена с лиценза си, а източниците ги има в интерфейса', () => {
    expect(model.license).toContain('ODbL');
    expect(model.attribution).toContain('OpenStreetMap');
    const labels = s.credits.map((c) => c.label.bg).join();
    for (const name of ['CC BY 4.0', 'OpenStreetMap', 'ODbL']) expect(labels).toContain(name);
    expect(s.credits.map((c) => c.license).join()).toMatch(/creativecommons.org.*opendatacommons.org/);
    expect(s.approximateHeights).toBe(model.buildings.some((b) => b[1] !== 0));
  });

  it('никоя сграда и никое дърво не влиза в залата', () => {
    const { outer } = venue.shell;
    for (const [, , , , , ring] of model.buildings) for (const p of unpack(ring)) expect(insideRing(outer, p.x / 10, p.y / 10)).toBe(false);
    for (const [x, z] of model.trees) expect(insideRing(outer, x / 10, z / 10)).toBe(false);
  });

  it('стените гледат навън, а покривите нагоре', () => {
    const list = model.buildings.slice(0, 400);
    const { geometry: g, ends } = run(buildHouses(list, 0, 0));
    const [at, face, wall, index] = [g.getAttribute('at'), g.getAttribute('face'), g.getAttribute('wall'), g.getIndex()!];
    expect(ends.at(-1)).toBe(index.count);
    let wrong = 0;
    for (let i = 0; i < index.count; i += 3) {
      const corner = (k: number) => {
        const v = index.getX(i + k);
        return [at.getX(v), at.getY(v), at.getZ(v)] as const;
      };
      const [a, b, c] = [corner(0), corner(1), corner(2)];
      const u = b.map((v, k) => v - a[k]!);
      const w = c.map((v, k) => v - a[k]!);
      const n = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
      const v = index.getX(i);
      if (n[0]! * face.getX(v) + n[1]! * face.getY(v) + n[2]! * face.getZ(v) < 0) wrong++;
      if (wall.getZ(v) === 9 && face.getY(v) < 0.5) wrong++;
    }
    expect(wrong).toBe(0);
    // Точка точно пред всяка стена на първата сграда е извън нея.
    const ring = unpack(list[0]![5]).map((p) => [p.x, p.y] as [number, number]);
    ring.forEach(([x, z], i) => {
      const [x2, z2] = ring[(i + 1) % ring.length]!;
      const v = i * 4;
      expect(insideRing(ring, (x + x2) / 2 + face.getX(v) * 3, (z + z2) / 2 + face.getZ(v) * 3)).toBe(false);
    });
  });
});

describe('схемата', () => {
  const [, , good] = real[0]!;
  const parse = (surroundings: unknown) => Venue.safeParse({ ...tinyVenue(), exterior: { surroundings } }).success;

  it('залата може и без истинска околност', () => {
    expect(Venue.parse(tinyVenue()).exterior.surroundings).toBeUndefined();
    expect(parse(good)).toBe(true);
  });

  it('не приема чужди адреси, непознати ключове и липсващи източници', () => {
    expect(parse({ ...good, model: 'https://example.com/m.json' })).toBe(false);
    expect(parse({ ...good, extra: 1 })).toBe(false);
    expect(parse({ ...good, credits: [] })).toBe(false);
  });
});
