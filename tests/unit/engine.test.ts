import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Geo } from '../../src/engine/build/geo';
import { buildSteps } from '../../src/engine/build/hall';
import { pickShown, TARGET, uncrowd, type Shown } from '../../src/engine/build/plates';
import { bandSpots, buildStageSet, stageParts } from '../../src/engine/build/stage';
import { CameraRig, FAR_OUT } from '../../src/engine/core/CameraRig';
import { labelScale, stageSpace } from '../../src/engine/core/math';
import { Venue, type VenueInput } from '../../src/schema';
import { buildSeatMap } from '../../src/seatmap';
import { sector, tinyVenue } from './fixtures';

/** Връща височините и нормалите на стъпалата под един сектор. */
function steps(extra: Partial<VenueInput['sectors'][number]>) {
  const venue = Venue.parse(tinyVenue({ sectors: [sector('S1', extra)] }));
  const solid = new Geo();
  for (const _ of buildSteps(venue, buildSeatMap(venue, 'seated'), [true], solid, new Geo()));
  if (solid.empty) return null;
  const g = solid.build();
  const [p, n] = [g.getAttribute('position'), g.getAttribute('normal')];
  const all = Array.from({ length: p.count }, (_, i) => ({ y: p.getY(i), n: [n.getX(i), n.getY(i), n.getZ(i)] as const }));
  const treads = [...new Set(all.filter((v) => v.n[1] > 0.99).map((v) => v.y.toFixed(1)))];
  return { all, treads };
}

describe('стъпала', () => {
  it('има под всеки ред, и когато първият е на самия под', () => {
    expect(steps({})!.treads).toEqual(['0.5', '0.9', '1.3', '1.7', '2.1']);
    expect(steps({ baseHeight: 0 })!.treads).toEqual(['0.4', '0.8', '1.2', '1.6']);
  });

  it('няма под равна зона на терена: там е само сянката под столовете', () => {
    const { all } = steps({ tier: 'floor', layouts: ['seated'], baseHeight: 0, rise: 0 })!;
    expect(Math.max(...all.map((v) => v.y))).toBeLessThan(0.02);
  });

  it('в клин с преден ръб в точка всяка видима плоскост има посока', () => {
    const { all, treads } = steps({ shape: { kind: 'seats', points: [[10, 10], [10, 10], [10, 15], [15, 10]], rows: 5 } })!;
    expect(treads).toHaveLength(5);
    // Само челото на първия ред няма площ.
    expect(all.filter((v) => Math.hypot(...v.n) < 0.99)).toHaveLength(4);
  });
});

describe('сцена', () => {
  it('всичко окачено е в частта, която се скрива при избор на място', () => {
    const venue = Venue.parse(tinyVenue());
    const parts = stageParts();
    buildStageSet(venue, parts);
    const top = (g: Geo) => {
      const p = g.build().getAttribute('position');
      return Math.max(...Array.from({ length: p.count }, (_, i) => p.getY(i)));
    };
    for (const g of [parts.solid, parts.glow, ...parts.props])
      if (!g.empty) expect(top(g)).toBeLessThan(venue.stage.height + 2.6);
    expect(top(parts.gear[0])).toBeGreaterThan(venue.stage.trussHeight);
  });

  it('бандата е на сцената, всеки с различна роля и с лице към публиката', () => {
    const venue = Venue.parse(tinyVenue());
    const { at, out, right } = stageSpace(venue);
    const [ox, , oz] = at(0, 0, 0);
    const spots = bandSpots(venue);
    expect(new Set(spots.map((s) => s.pose)).size).toBe(spots.length);
    for (const s of spots) {
      const [dx, dz] = [s.at[0] - ox, s.at[2] - oz];
      const z = dx * out[0] + dz * out[1];
      expect(z).toBeLessThan(0);
      expect(z).toBeGreaterThan(-venue.stage.depth);
      expect(Math.abs(dx * right[0] + dz * right[1])).toBeLessThan(venue.stage.width / 2);
      expect(s.at[1]).toBeGreaterThanOrEqual(venue.stage.height);
      expect(Math.sin(s.yaw) * out[0] + Math.cos(s.yaw) * out[1]).toBeGreaterThan(0.8);
    }
  });
});

describe('общ изглед', () => {
  const venue = Venue.parse(tinyVenue());
  const map = buildSeatMap(venue, 'seated');
  const rig = (w = 412, h = 839) => {
    const r = new CameraRig();
    r.still = true;
    r.resize(w, h);
    r.setInsets({ top: 160, right: 0, bottom: 320, left: 0 });
    r.setView({ kind: 'overview' }, venue, map, 'concert');
    r.snap();
    r.update(0, 0);
    return r;
  };

  it('секторите запълват свободната част от екрана', () => {
    const r = rig();
    r.camera.updateProjectionMatrix();
    const shown = map.sectors.flatMap((s) => s.def.shape.points.map((p, i) => {
      const v = new Vector3(p[0], i < 2 ? s.def.baseHeight : s.top, p[1]).project(r.camera);
      return [((v.x + 1) / 2) * 412, ((1 - v.y) / 2) * 839] as const;
    }));
    const [xs, ys] = [shown.map((p) => p[0]), shown.map((p) => p[1])];
    const [w, h] = [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
    expect(Math.max(w / 412, h / 359)).toBeGreaterThan(0.9);
    expect(Math.min(...xs)).toBeGreaterThan(0);
    expect(Math.max(...xs)).toBeLessThan(412);
    expect(Math.min(...ys)).toBeGreaterThan(160);
    expect(Math.max(...ys)).toBeLessThan(839 - 320);
  });

  it('се отдалечава много повече от изгледа на сектор', () => {
    const r = rig();
    for (let i = 0; i < 30; i++) r.nudge(0, 0, -1);
    r.update(0, 0);
    expect(r.distance).toBeCloseTo(FAR_OUT);
    r.setView({ kind: 'sector', sector: 0 }, venue, map, 'concert');
    for (let i = 0; i < 30; i++) r.nudge(0, 0, -1);
    r.update(0, 0);
    expect(r.distance).toBeCloseTo(1.35);
  });

  it('уводният полет е до 2,5 секунди и пипването го приключва', () => {
    const start = (wait = false) => {
      const r = rig();
      r.still = false;
      r.enter(wait);
      return r;
    };
    const run = (r: CameraRig) => {
      let t = 0;
      while (r.flying && t < 10) r.update(0.016, (t += 0.016));
      return t;
    };
    expect(run(start())).toBeLessThan(2.5);
    // Чака околността, но не безкрайно; щом тя дойде, тръгва веднага.
    const slow = run(start(true));
    expect(slow).toBeLessThan(2.5);
    const ready = start(true);
    ready.descend();
    expect(run(ready)).toBeLessThan(slow - 0.5);
    const touched = start();
    touched.update(0.3, 0.3);
    expect(touched.settle()).toBe(true);
    expect(run(touched)).toBeLessThan(0.35);
    expect(touched.settle()).toBe(false);
    const still = rig();
    still.enter();
    expect(still.flying).toBe(false);
  });
});

describe('плоскости за избор', () => {
  const rect = (x: number, y: number, w: number, h: number, depth = 10): Shown =>
    ({ ring: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], depth });

  it('дребен сектор се хваща и малко извън ръба си, но не по-далеч', () => {
    const list = [rect(100, 100, 10, 40)];
    expect(pickShown(list, 105, 120)).toBe(0);
    expect(pickShown(list, 105 + TARGET / 2 - 1, 120)).toBe(0);
    expect(pickShown(list, 105 + TARGET / 2 + 1, 120)).toBe(-1);
  });

  it('при застъпване печели по-близкият, а зад камерата няма нищо', () => {
    expect(pickShown([rect(0, 0, 80, 80, 20), rect(0, 0, 80, 80, 10)], 40, 40)).toBe(1);
    expect(pickShown([rect(0, 0, 80, 80, -5)], 40, 40)).toBe(-1);
  });

  it('от застъпващите се надписи остава по-едрият', () => {
    const box = (x: number, rank: number) => ({ x, y: 0, w: 20, h: 8, rank });
    expect(uncrowd([box(0, 5), box(15, 9), box(40, 1)])).toEqual([false, true, true]);
  });
});

describe('labelScale', () => {
  it('увеличава дребен надпис до четлив, но не извън плоскостта', () => {
    expect(labelScale(1, 4.5, 12, 100)).toBe(2);
    expect(labelScale(0.72, 4.5, 12, 18)).toBeCloseTo(0.72 * 1.5);
  });

  it('не смалява и не пипа достатъчно едър надпис', () => {
    expect(labelScale(1, 16, 40, 100)).toBe(1);
    expect(labelScale(0.72, 5, 30, 18)).toBe(0.72);
  });
});
