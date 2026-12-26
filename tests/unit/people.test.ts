import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { decodePeople } from '@/engine/people/decode';
import { FAR, LOCK_GLOW, LOCKS, NEAR, REGION, type People, type PersonMesh, type Surface } from '@/engine/people/format';

const at = (name: string): string => fileURLToPath(new URL(`../../src/engine/people/${name}`, import.meta.url));
const load = (name: string): Uint8Array<ArrayBuffer> => new Uint8Array(readFileSync(at(name)));

/** Размер от заглавието на WebP (VP8 или VP8X). */
function webp(name: string): { w: number; h: number; alpha: boolean } {
  const b = readFileSync(at(name));
  expect(b.toString('latin1', 0, 4) + b.toString('latin1', 8, 12)).toBe('RIFFWEBP');
  if (b.toString('latin1', 12, 16) === 'VP8X') return { w: b.readUIntLE(24, 3) + 1, h: b.readUIntLE(27, 3) + 1, alpha: (b[20]! & 16) !== 0 };
  return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff, alpha: false };
}

function bounds(m: Surface, step: number): { lo: number[]; hi: number[] } {
  const lo = [9, 9, 9];
  const hi = [-9, -9, -9];
  for (let i = 0; i < m.position.length; i += 4)
    for (let k = 0; k < 3; k++) {
      const v = m.position[i + k]! * step;
      lo[k] = Math.min(lo[k]!, v);
      hi[k] = Math.max(hi[k]!, v);
    }
  return { lo, hi };
}

/** Дял на лицата, чиято страна съвпада с нормалите по върховете. */
function facing(m: Surface): number {
  const idx = m.topology.index;
  let ok = 0;
  let all = 0;
  for (let f = 0; f < idx.length; f += 3) {
    const [a, b, c] = [idx[f]! * 4, idx[f + 1]! * 4, idx[f + 2]! * 4];
    const e = [0, 1, 2].map((k) => m.position[b + k]! - m.position[a + k]!);
    const g = [0, 1, 2].map((k) => m.position[c + k]! - m.position[a + k]!);
    const n = [e[1]! * g[2]! - e[2]! * g[1]!, e[2]! * g[0]! - e[0]! * g[2]!, e[0]! * g[1]! - e[1]! * g[0]!];
    const area = Math.hypot(n[0]!, n[1]!, n[2]!);
    const dot = [0, 1, 2].reduce((s, k) => s + n[k]! * (m.normal[a + k]! + m.normal[b + k]! + m.normal[c + k]!), 0);
    all += area;
    if (dot > 0) ok += area;
  }
  return ok / all;
}

describe.each([
  { file: 'people.bin', seats: 24, stands: 12, limit: 885_000, near: 3650, cards: [1200, 360] },
  { file: 'people-lite.bin', seats: 12, stands: 6, limit: 440_000, near: 2400, cards: [500, 200] },
])('хората в $file', ({ file, seats, stands, limit, near, cards }) => {
  let p: People;
  beforeAll(async () => {
    p = await decodePeople(load(file));
  });

  it('влизат в бюджета и имат нужните пози', () => {
    expect(readFileSync(at(file)).length).toBeLessThan(limit);
    const kinds = (k: string): PersonMesh[] => p.meshes.filter((m) => m.kind === k);
    expect(kinds('seat')).toHaveLength(seats);
    expect(kinds('stand')).toHaveLength(stands);
    expect(kinds('band').map((m) => m.pose).sort()).toEqual(['bass', 'drums', 'guitar', 'keys', 'singer']);
    expect(new Set(p.meshes.map((m) => m.who)).size).toBe(12);
    expect(new Set(kinds('seat').map((m) => m.pose)).size).toBe(6);
  });

  it('имат цели мрежи: индекси, нормали, области, тегла', () => {
    const top = [near, 900, 400];
    for (const m of p.meshes) {
      expect(m.lods[0] === null).toBe(file.includes('lite') && m.kind === 'band');
      for (const [i, g] of [...m.lods, m.prop].entries()) {
        if (!g) continue;
        const { index, count, uv, tag, move } = g.topology;
        expect(index.length % 3).toBe(0);
        expect(index.reduce((a, b) => Math.max(a, b), 0)).toBe(count - 1);
        for (const a of [tag, move, g.position, g.normal]) expect(a).toHaveLength(count * 4);
        for (let k = 0; k < count; k++) expect(tag[k * 4]).toBeLessThanOrEqual(REGION.metal);
        for (let k = 0; k < g.normal.length; k += 4) expect(Math.abs(Math.hypot(g.normal[k]!, g.normal[k + 1]!, g.normal[k + 2]!) - 127)).toBeLessThan(2);
        expect(facing(g)).toBeGreaterThan(i === 2 ? 0.9 : 0.95);
        if (i === 3) continue;
        expect(uv).toHaveLength(count * 2);
        expect(index.length / 3).toBeLessThanOrEqual(top[i]!);
        expect(index.length / 3).toBeGreaterThan(top[i]! * 0.8);
        // областта е flat във фрагмента: трите върха на лицето трябва да са съгласни
        for (let f = 0; f < index.length; f += 3) expect(new Set([0, 1, 2].map((k) => tag[index[f + k]! * 4])).size).toBe(1);
      }
    }
  });

  it('трите подробности на един човек съвпадат по място', () => {
    for (const m of p.meshes) {
      if (!m.lods[0]) continue;
      const [a, ...rest] = m.lods.map((l) => bounds(l!, p.step));
      for (const [i, b] of rest.entries()) for (let k = 0; k < 3; k++) for (const s of ['lo', 'hi'] as const) expect(Math.abs(a![s][k]! - b[s][k]!), `${m.who} ${m.pose} ${i + 1} ${s}${k}`).toBeLessThan(i === 0 ? 0.05 : 0.08);
    }
  });

  it('кичурите са в бюджета, лежат по главата и всяко тяхно начало я покрива', () => {
    const hairy = new Set<string>();
    for (const m of p.meshes) {
      const c = m.cards;
      expect(m.cardCost).toEqual(c ? c.draw.map((n) => n / 3) : [0, 0]);
      if (!c || !m.lods[0]) continue;
      hairy.add(m.who);
      expect(m.cards).toBe(c);
      const { index, count, uv, tag, move } = c.topology;
      expect(c.draw[0]).toBe(index.length);
      expect(index.length / 3).toBeLessThanOrEqual(cards[0]!);
      expect(c.draw[1] / 3).toBeLessThanOrEqual(cards[1]!);
      expect(index.reduce((a, b) => Math.max(a, b), 0)).toBe(count - 1);
      for (const a of [tag, move, c.position, c.normal, c.flow]) expect(a).toHaveLength(count * 4);
      const mid = [0, 1, 2].map((k) => (m.pivots.eyeL[k]! + m.pivots.eyeR[k]!) / 2);
      const sides = new Set<number>();
      for (let k = 0; k < count; k++) {
        const at = [0, 1, 2].map((e) => c.position[k * 4 + e]! * p.step - mid[e]!);
        // дългата коса и опашката стигат до половината гръб
        expect(Math.hypot(...at), `${m.who} ${m.pose}`).toBeLessThan(0.62);
        for (const a of [c.normal, c.flow]) expect(Math.abs(Math.hypot(a[k * 4]!, a[k * 4 + 1]!, a[k * 4 + 2]!) - 127)).toBeLessThan(2);
        expect(tag[k * 4]).toBe(REGION.hair);
        // светлината под кичура: нито черен, нито светещ
        expect((tag[k * 4 + 1]! / 255) * LOCK_GLOW).toBeGreaterThan(0.25);
        expect((tag[k * 4 + 1]! / 255) * LOCK_GLOW).toBeLessThan(1.85);
        expect(uv![k * 2]! / 65535).toBeGreaterThanOrEqual(LOCKS.x / NEAR.size);
        expect(uv![k * 2 + 1]! / 65535).toBeGreaterThanOrEqual(LOCKS.y / NEAR.size);
      }
      for (let f = 0; f < c.draw[1]; f++) {
        const k = index[f]! * 4;
        sides.add((c.position[k]! * p.step > mid[0]! ? 1 : 0) + (c.position[k + 2]! * p.step > mid[2]! - 0.1 ? 2 : 0));
      }
      if (c.draw[1] / 3 > 100) expect(sides.size, m.who).toBe(4);
    }
    // бръснатите и плешивите нямат
    expect([...hairy].sort()).toEqual(['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'm1', 'm3', 'm5', 'm6']);
  });

  it('спазват мерките на залата', () => {
    for (const m of p.meshes) {
      const { lo, hi } = bounds(m.lods[0] ?? m.lods[1], p.step);
      expect(Math.abs(lo[1]!)).toBeLessThan(0.03);
      const eye = (m.pivots.eyeL[1] + m.pivots.eyeR[1]) / 2;
      if (m.kind === 'seat') {
        expect(eye).toBeGreaterThan(1.08);
        expect(eye).toBeLessThan(1.35);
        expect(lo[2]!).toBeGreaterThan(-0.25);
        // спокойните пози не влизат в съседа (стъпка 0,5 м, лактите леко се застъпват като в живота)
        if (m.pose !== 'cheer') expect(hi[0]! - lo[0]!).toBeLessThan(0.7);
      } else if (m.kind === 'stand') {
        expect(eye).toBeGreaterThan(1.4);
        expect(eye).toBeLessThan(1.85);
      }
      expect(m.pivots.shoulderL[0]).toBeGreaterThan(m.pivots.shoulderR[0]);
      if (m.pose === 'phone' || (m.kind === 'band')) expect(m.prop).not.toBeNull();
    }
  });

  it('описват колоните на далечния атлас', () => {
    expect(p.far).toHaveLength(FAR.cols);
    expect(p.far.filter((c) => c.kind === 'seat')).toHaveLength(14);
    for (const c of p.far) expect(c.height).toBeGreaterThan(1.3);
  });
});

it('счупен файл дава грешка, а не криви хора', async () => {
  await expect(decodePeople(new Uint8Array([1, 2, 3]))).rejects.toThrow();
});

it('текстурите са с обявения размер и влизат в бюджета', () => {
  // Нивата с по-добър детайл взимат далечния релеф от лекия комплект.
  const sum = (s: string): number => ['people-far-shade-lite', ...['people-shade', 'people-mask', 'people-far'].map((n) => n + s)].reduce((a, n) => a + readFileSync(at(`${n}.webp`)).length, 0);
  expect(webp('people-shade.webp')).toEqual({ w: NEAR.size, h: NEAR.size, alpha: false });
  expect(webp('people-mask-lite.webp')).toEqual({ w: NEAR.sizeLite, h: NEAR.sizeLite, alpha: false });
  expect(webp('people-far.webp')).toEqual({ w: FAR.size, h: FAR.size, alpha: true });
  expect(webp('people-far-lite.webp')).toEqual({ w: FAR.sizeLite, h: FAR.sizeLite, alpha: true });
  expect(webp('people-singer.webp')).toEqual({ w: 800, h: 640, alpha: true });
  expect(readFileSync(at('people-singer.webp')).length).toBeLessThan(20_000);
  expect(sum('')).toBeLessThan(810_000);
  expect(sum('-lite')).toBeLessThan(420_000);
});
