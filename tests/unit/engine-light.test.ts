import { ColorManagement, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Geo, Mat } from '../../src/engine/build/geo';
import { beamAim, lampGrid, ledBand, LIT_BEAMS, rigLights, screenLights } from '../../src/engine/core/Lights';
import { stageSpace } from '../../src/engine/core/math';
import { chain } from '../../src/engine/core/Post';
import { lookOf } from '../../src/engine/core/Quality';
import { definesOf } from '../../src/engine/core/Materials';
import { BEAMS, HUNG } from '../../src/engine/shaders/beam';
import { SCREENS, SPOTS } from '../../src/engine/shaders/lit';
import { SOLID_FRAG } from '../../src/engine/shaders/solid';
import { LAMP } from '../../src/engine/shaders/surface';
import { Venue } from '../../src/schema';
import { tinyVenue } from './fixtures';

// Както в core/Viewer.ts.
ColorManagement.enabled = false;

const facings = ['+x', '-x', '+z', '-z'] as const;
const hall = (facing: (typeof facings)[number] = '+x') => {
  const v = Venue.parse(tinyVenue());
  return { ...v, stage: { ...v.stage, facing } };
};

describe('Geo', () => {
  const [a, b, c, d] = [[0, 0, 1], [1, 0, 1], [1, 0, 0], [0, 0, 0]] as const;

  it('носи материал и засенчване по върховете', () => {
    const g = new Geo().use(Mat.Wood).quad(a, b, c, d, '#ff8000', false, [1, 1, 0.2, 0.2]).build();
    const [color, mat] = [g.getAttribute('color'), g.getAttribute('mat')];
    expect([color.itemSize, color.normalized, color.count, mat.count]).toEqual([4, true, 4, 4]);
    expect([...mat.array]).toEqual(Array(4).fill(Mat.Wood));
    expect([...color.array.slice(0, 4)]).toEqual([255, 128, 0, 255]);
    expect([0, 1, 2, 3].map((i) => color.array[i * 4 + 3])).toEqual([255, 255, 51, 51]);
    expect([...g.index!.array]).toEqual([0, 1, 2, 0, 2, 3]);
  });

  it('при обърната плоскост засенчването остава при своя връх', () => {
    const g = new Geo().quad(a, b, c, d, '#ffffff', true, [1, 0.8, 0.6, 0.4]).build();
    const p = g.getAttribute('position');
    const color = g.getAttribute('color');
    const want = new Map([[a, 1], [b, 0.8], [c, 0.6], [d, 0.4]].map(([q, k]) => [String(q), k as number]));
    for (let i = 0; i < p.count; i++)
      expect(color.getW(i)).toBeCloseTo(want.get(String([p.getX(i), p.getY(i), p.getZ(i)]))!, 2);
    expect(g.getAttribute('normal').getY(0)).toBeCloseTo(-1);
  });

  it('без указание е боя с обикновена сила на светене', () => {
    expect(new Geo().quad(a, b, c, d, '#ffffff').build().getAttribute('mat').getX(0)).toBe(1);
  });
});

describe('материали', () => {
  it('всеки номер има ред в таблицата на шейдъра', () => {
    const ids = Object.values(Mat);
    expect(ids).toEqual(ids.map((_, i) => i));
    expect(SOLID_FRAG).toContain(`const vec4 LOOKS[${ids.length}]`);
    expect(SOLID_FRAG).toContain(`const vec4 JOINTS[${ids.length}]`);
    expect(Math.max(...ids)).toBeLessThan(LAMP);
  });
});

describe('светлини', () => {
  it.each(facings)('окачените лъчи сочат надолу, тези от пода нагоре, и всички към публиката при сцена %s', (facing) => {
    const venue = hall(facing);
    const { out } = stageSpace(venue);
    for (let i = 0; i < BEAMS; i++)
      for (const t of [0, 3.7, 41]) {
        const d = beamAim(venue, i, t, new Vector3());
        expect(d.length()).toBeCloseTo(1);
        expect(Math.sign(d.y)).toBe(i < HUNG ? -1 : 1);
        expect(d.x * out[0] + d.z * out[1]).toBeGreaterThan(i < HUNG ? 0.3 : 0);
      }
  });

  it('осветяващите лъчи са измежду видимите', () => {
    expect(LIT_BEAMS).toHaveLength(SPOTS);
    const drawn = rigLights(hall()).map((s) => s.i);
    for (const i of LIT_BEAMS) expect(drawn).toContain(i);
    expect(Math.max(...LIT_BEAMS)).toBeLessThan(HUNG);
  });

  it('прожекторите са огледални спрямо средата на сцената и под фермата', () => {
    const venue = hall();
    const { at, right } = stageSpace(venue);
    const [ox, , oz] = at(0, 0, 0);
    const across = rigLights(venue).map((f) => (f.at[0] - ox) * right[0] + (f.at[2] - oz) * right[1]);
    expect(across.reduce((a, b) => a + b)).toBeCloseTo(0);
    for (const x of across) expect(across.some((y) => Math.abs(x + y) < 1e-6)).toBe(true);
    for (const f of rigLights(venue)) expect(f.at[1]).toBeLessThan(venue.stage.trussHeight);
  });

  it.each(facings)('екраните гледат към публиката при сцена %s', (facing) => {
    const venue = hall(facing);
    const { out } = stageSpace(venue);
    const lights = screenLights(venue);
    expect(lights).toHaveLength(SCREENS);
    venue.stage.screens.slice(0, SCREENS).forEach((_, i) => {
      const { face } = lights[i]!;
      expect(face.x * out[0] + face.y * out[1]).toBeGreaterThan(0.5);
    });
    for (const l of lights.slice(venue.stage.screens.length)) expect(l.face.w).toBe(0);
  });

  it.each(['basketball', 'volleyball', 'ring'] as const)('прожекторите за %s са под покрива и осветяват еднакво силно', (mode) => {
    const venue = hall();
    const g = lampGrid(venue, mode);
    expect(g.height).toBeLessThan(venue.shell.roof);
    expect(g.spots.length).toBeGreaterThan(3);
    const [cx, cz] = venue.floor.center;
    for (const [x, z] of g.spots) {
      expect(Math.abs(x - cx)).toBeLessThanOrEqual(g.half[0] + 0.02);
      expect(Math.abs(z - cz)).toBeLessThanOrEqual(g.half[1] + 0.02);
      expect(((x - cx) / g.cell[0]) % 1).toBeCloseTo(0);
    }
    // Осветеността в средата, сметната както в шейдъра.
    const area = 4 * g.half[0] * g.half[1];
    const cover = (4 * g.lamp[0] * g.lamp[1]) / (g.cell[0] * g.cell[1]);
    expect((g.power(1.2) * cover * area) / (Math.PI * g.height ** 2 + area)).toBeCloseTo(1.2);
  });

  it('лентата около терена е над пода и под покрива', () => {
    const venue = hall();
    const { height, half } = ledBand(venue);
    expect(height).toBeGreaterThan(0);
    expect(height).toBeLessThan(venue.shell.roof);
    expect(Math.min(...half)).toBeGreaterThan(0);
  });
});

describe('нива', () => {
  it('HDR е само на високото ниво и само ако видеокартата може', () => {
    expect(lookOf('high', false, true)).toEqual({ tier: 3, hdr: true });
    expect(lookOf('high', false, false)).toEqual({ tier: 3, hdr: false });
    expect(lookOf('medium', false, true)).toEqual({ tier: 2, hdr: false });
    expect(lookOf('low', false, true)).toEqual({ tier: 1, hdr: false });
    expect(lookOf('low', true, true)).toEqual({ tier: 0, hdr: false });
    expect(definesOf({ tier: 2, hdr: false })).toEqual({ TIER: 2 });
    expect(definesOf({ tier: 3, hdr: true })).toEqual({ TIER: 3, HDR: 1 });
  });

  it('веригата на ореола не стига до нулев размер', () => {
    expect(chain(1280, 800)).toEqual([[320, 200], [160, 100], [80, 50], [40, 25]]);
    for (const [w, h] of chain(3, 2)) expect(Math.min(w, h)).toBeGreaterThan(0);
  });
});
