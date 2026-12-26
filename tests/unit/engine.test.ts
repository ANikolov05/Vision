import { describe, expect, it } from 'vitest';
import { Geo } from '../../src/engine/build/geo';
import { buildSteps } from '../../src/engine/build/hall';
import { buildStageSet } from '../../src/engine/build/stage';
import { labelScale } from '../../src/engine/core/math';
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

  it('няма под равна зона на терена', () => {
    expect(steps({ tier: 'floor', layouts: ['seated'], baseHeight: 0, rise: 0 })).toBeNull();
  });

  it('в клин с преден ръб в точка всяка видима плоскост има посока', () => {
    const { all, treads } = steps({ shape: { kind: 'seats', points: [[10, 10], [10, 10], [10, 15], [15, 10]], rows: 5 } })!;
    expect(treads).toHaveLength(5);
    // Само челото на първия ред няма площ.
    expect(all.filter((v) => Math.hypot(...v.n) < 0.99)).toHaveLength(6);
  });
});

describe('сцена', () => {
  it('всичко окачено е в частта, която се скрива при избор на място', () => {
    const venue = Venue.parse(tinyVenue());
    const [solid, glow, gear] = [new Geo(), new Geo(), new Geo()];
    buildStageSet(venue, solid, glow, gear);
    const top = (g: Geo) => {
      const p = g.build().getAttribute('position');
      return Math.max(...Array.from({ length: p.count }, (_, i) => p.getY(i)));
    };
    expect(top(solid)).toBeLessThan(venue.stage.height + 2);
    expect(top(glow)).toBeLessThan(venue.stage.height + 2);
    expect(top(gear)).toBeGreaterThan(venue.stage.trussHeight);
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
