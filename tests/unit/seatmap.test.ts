import { describe, expect, it } from 'vitest';
import { Venue, type FloorLayout, type Pt, type VenueInput } from '../../src/schema';
import {
  activeSectors, buildSeatMap, dist, EYE_SEATED, EYE_STANDING, eyeOf, findSeat, focusOf, mix, rowAt, sectorAt, stageFrame,
  viewFacts, type SeatMap,
} from '../../src/seatmap';
import { LAYOUTS, sector, tinyVenue, venueById, venues } from './fixtures';

const tiny = (sectors: VenueInput['sectors'], extra: Partial<VenueInput> = {}, layout: FloorLayout = 'seated') =>
  buildSeatMap(Venue.parse(tinyVenue({ sectors, ...extra })), layout);
const at = (m: SeatMap, i: number): Pt => [m.position[i * 3]!, m.position[i * 3 + 2]!];
const numbers = (m: SeatMap, row: number) => {
  const r = m.sectors[0]!.rows[row]!;
  return [...m.numberOf.slice(r.start, r.start + r.count)];
};
const shape = (extra: object) => sector('S1', { shape: { ...sector('S1').shape, ...extra } as never });

describe('buildSeatMap', () => {
  it('смята местата в реда от ширината, отстъпа и разстоянието', () => {
    const m = tiny([sector('S1')]);
    // 10 м ред с по 0,5 м отстъп и 0,5 м на място: 18 места в 5 реда.
    expect(m.sectors[0]!.rows.map((r) => r.count)).toEqual([18, 18, 18, 18, 18]);
    expect(m.count).toBe(90);
    expect(dist(at(m, 0), at(m, 1))).toBeCloseTo(0.5, 4);
    expect(at(m, 0)[0]).toBeCloseTo(-4.25, 4);
    expect(at(m, 17)[0]).toBeCloseTo(4.25, 4);
  });

  it('вдига всеки ред и започва от предния ръб', () => {
    const m = tiny([sector('S1')]);
    expect(m.sectors[0]!.rows.map((r) => m.position[r.start * 3 + 1]!.toFixed(2))).toEqual([
      '0.50', '0.90', '1.30', '1.70', '2.10',
    ]);
    expect(m.sectors[0]!.top).toBeCloseTo(2.1);
    expect(at(m, 0)[1]).toBeGreaterThan(10);
    expect(at(m, 0)[1]).toBeLessThan(10.8);
  });

  it('клин с преден ръб в точка гледа откъм задния си ръб', () => {
    for (const front of [10, 10.05]) {
      const m = tiny([shape({ points: [[10, 10], [front, 10], [10, 15], [15, 10]] })]);
      const [x, z] = m.sectors[0]!.facing;
      expect(x).toBeCloseTo(-Math.SQRT1_2, 5);
      expect(z).toBeCloseTo(-Math.SQRT1_2, 5);
    }
  });

  it('стеснява първите редове при изход и ги държи центрирани', () => {
    const m = tiny([shape({ notchRows: 2, notchInset: 1 })]);
    expect(m.sectors[0]!.rows.map((r) => r.count)).toEqual([14, 14, 18, 18, 18]);
    const r = m.sectors[0]!.rows[0]!;
    expect(at(m, r.start)[0] + at(m, r.start + r.count - 1)[0]).toBeCloseTo(0, 4);
  });

  it('номерира отляво надясно, наобратно и от друго начало', () => {
    expect(numbers(tiny([sector('S1')]), 0).slice(0, 3)).toEqual([1, 2, 3]);
    expect(numbers(tiny([shape({ reverseSeats: true })]), 0).slice(0, 3)).toEqual([18, 17, 16]);
    const m = tiny([shape({ firstRow: 11, firstSeat: 101 })]);
    expect(m.sectors[0]!.rows[0]!.label).toBe(11);
    expect(numbers(m, 0)[0]).toBe(101);
    expect(findSeat(m, 'S1', 11, 103)).toBe(2);
    expect(findSeat(m, 'S1', 1, 103)).toBe(-1);
    expect(findSeat(m, 'няма', 11, 103)).toBe(-1);
  });

  it('пълни зона за правостоящи с точки без номера и с по-високи очи', () => {
    const floor = sector('GA', {
      tier: 'floor', layouts: ['standing'], baseHeight: 0, rise: 0,
      shape: { kind: 'standing', points: [[-4, 0], [4, 0], [4, 6], [-4, 6]], spacing: 1 },
    });
    const m = tiny([sector('S1'), floor], {}, 'standing');
    const ga = m.sectors[1]!;
    expect(ga.numbered).toBe(false);
    expect(ga.rows).toHaveLength(6);
    expect(ga.count).toBe(6 * 7);
    expect(eyeOf(m, ga.start)[1]).toBeCloseTo(EYE_STANDING);
    expect(eyeOf(m, 0)[1]).toBeCloseTo(0.5 + EYE_SEATED);
    expect(tiny([sector('S1'), floor], {}, 'seated').sectors.map((s) => s.id)).toEqual(['S1']);
  });

  it('гърми ясно при индекс извън залата', () => {
    const m = tiny([sector('S1')]);
    expect(() => sectorAt(m, m.count)).toThrow(/Няма място с индекс 90/);
  });
});

/** Навътре положително: разстояние от точката до най-близката страна на изпъкналия полигон. */
function insideBy(p: Pt, poly: readonly Pt[]): number {
  const area = poly.reduce((s, a, i) => {
    const b = poly[(i + 1) % poly.length]!;
    return s + a[0] * b[1] - b[0] * a[1];
  }, 0);
  return Math.min(
    ...poly.map((a, i) => {
      const b = poly[(i + 1) % poly.length]!;
      return (Math.sign(area) * ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]))) / (dist(a, b) || 1);
    }),
  );
}

describe.each(venues.map((v) => [v.id, v] as const))('местата в %s', (_, venue) => {
  // Зала само с партер няма места при подредби, които не описва.
  const used = LAYOUTS.filter((l) => activeSectors(venue, l).length);
  describe.each(used)('подредба %s', (layout) => {
    const m = buildSeatMap(venue, layout);

    it('индексите са последователни и съвпадат в двете посоки', () => {
      let next = 0;
      for (const s of m.sectors) {
        expect(s.start).toBe(next);
        expect(s.count).toBeGreaterThan(0);
        expect(m.sectorIndex.get(s.id)).toBe(s.index);
        for (const [r, row] of s.rows.entries()) {
          expect(row.start, `${s.id} ред ${row.label}`).toBe(next);
          expect(row.count, `${s.id} ред ${row.label}`).toBeGreaterThan(0);
          for (let i = row.start; i < row.start + row.count; i++) {
            if (m.sectorOf[i] !== s.index || m.rowOf[i] !== r) throw new Error(`Място ${i} сочи грешен ред`);
          }
          next += row.count;
        }
      }
      expect(m.count).toBe(next);
      expect(m.position).toHaveLength(next * 3);
      expect(rowAt(m, m.count - 1).start).toBeLessThan(m.count);
    });

    it('номерата в реда са уникални и растат с единица', () => {
      for (const s of m.sectors)
        for (const row of s.rows) {
          const n = [...m.numberOf.slice(row.start, row.start + row.count)].sort((a, b) => a - b);
          expect(n.every((x, i) => x === n[0]! + i), `${s.id} ред ${row.label}`).toBe(true);
        }
      for (const s of m.sectors) expect(new Set(s.rows.map((r) => r.label)).size).toBe(s.rows.length);
    });

    it('всяко място е в полигона на сектора, а съседите са на еднакво разстояние', () => {
      for (const s of m.sectors) {
        const { shape: sh } = s.def;
        const pitch = sh.kind === 'seats' ? sh.seatPitch : sh.spacing;
        for (const row of s.rows)
          for (let i = row.start; i < row.start + row.count; i++) {
            expect(insideBy(at(m, i), sh.points), `${s.id} място ${i}`).toBeGreaterThan(0.1);
            if (i > row.start) expect(dist(at(m, i - 1), at(m, i))).toBeCloseTo(pitch, 3);
          }
      }
    });

    it('всички гледат към терена, а на терена към сцената или ринга', () => {
      for (const s of m.sectors) {
        expect(Math.hypot(...s.facing)).toBeCloseTo(1, 6);
        const target = s.def.tier === 'floor' && layout !== 'ring' ? venue.stage.center : venue.floor.center;
        const dir: Pt = [target[0] - s.center[0], target[1] - s.center[2]];
        const cos = (dir[0] * s.facing[0] + dir[1] * s.facing[1]) / Math.hypot(...dir);
        expect(cos, s.id).toBeGreaterThan(0.5);
      }
    });
  });

  it('секторите от едно ниво не се застъпват', () => {
    for (const layout of LAYOUTS) {
      const { sectors } = buildSeatMap(venue, layout);
      for (const [i, a] of sectors.entries())
        for (const b of sectors.slice(i + 1))
          if (a.def.tier === b.def.tier)
            expect(overlap(a.def.shape.points, b.def.shape.points), `${a.id} и ${b.id}`).toBeLessThan(0.02);
    }
  });
});

/** Дълбочина на застъпване на два изпъкнали полигона по най-добрата разделяща ос; ≤ 0 значи отделени. */
function overlap(a: readonly Pt[], b: readonly Pt[]): number {
  let best = Infinity;
  for (const poly of [a, b])
    poly.forEach((p, i) => {
      const q = poly[(i + 1) % poly.length]!;
      const len = dist(p, q);
      if (len < 1e-9) return;
      const n: Pt = [(q[1] - p[1]) / len, -(q[0] - p[0]) / len];
      const range = (pts: readonly Pt[]) => {
        const d = pts.map((x) => x[0] * n[0] + x[1] * n[1]);
        return [Math.min(...d), Math.max(...d)] as const;
      };
      const [a0, a1] = range(a);
      const [b0, b1] = range(b);
      best = Math.min(best, Math.min(a1, b1) - Math.max(a0, b0));
    });
  return best;
}

describe('Примерна зала', () => {
  const venue = venueById('primerna-zala');

  it('редовете са достатъчно дълбоки', () => {
    for (const { id, shape: s } of venue.sectors) {
      if (s.kind !== 'seats') continue;
      const [a, b, c, d] = s.points;
      expect(dist(mix(a, b, 0.5), mix(d, c, 0.5)) / s.rows, id).toBeGreaterThanOrEqual(0.75);
    }
  });

  it('от всеки ред на дългите трибуни се вижда страничната линия над главите отпред', () => {
    const m = buildSeatMap(venue, 'court');
    const sides = m.sectors.filter((s) => Math.abs(s.facing[0]) > 0.95);
    expect(sides).toHaveLength(20);
    for (const s of sides) {
      // Височина на окото и хоризонтално разстояние до страничната линия (7,5 м от оста).
      const eyes = s.rows.map((r) => {
        const [x, y] = eyeOf(m, r.start + (r.count >> 1));
        return { d: Math.abs(x) - 7.5, y };
      });
      for (let r = 1; r < eyes.length; r++) {
        const [front, me] = [eyes[r - 1]!, eyes[r]!];
        expect((me.y * front.d) / me.d - front.y, `${s.id} ред ${r + 1}`).toBeGreaterThan(0.05);
      }
    }
  });

  it('подът на терена не излиза извън външната стена', () => {
    const { width, depth } = venue.floor;
    for (const p of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const)
      expect(insideBy([(p[0] * width) / 2, (p[1] * depth) / 2], venue.shell.outer)).toBeGreaterThan(0);
  });
});

describe('фокус и описание на гледката', () => {
  const venue = venueById('arena-8888');

  it('рамката на сцената е дясна за всички посоки', () => {
    const f = (facing: '+x' | '-x' | '+z' | '-z') =>
      stageFrame({ ...Venue.parse(tinyVenue()).stage, center: [0, 0], depth: 4, facing });
    expect(f('+x')).toEqual({ out: [1, 0], right: [0, -1], front: [2, 0] });
    expect(f('-x')).toEqual({ out: [-1, 0], right: [0, 1], front: [-2, 0] });
    expect(f('+z')).toEqual({ out: [0, 1], right: [1, 0], front: [0, 2] });
    expect(f('-z')).toEqual({ out: [0, -1], right: [-1, 0], front: [0, -2] });
  });

  it('фокусът се мести между сцената и центъра на терена', () => {
    expect(focusOf(venue, 'concert')).toEqual([-27.3, 6, 0]);
    expect(focusOf(venue, 'basketball')).toEqual([0, 1, 0]);
    expect(focusOf(venue, 'ring')[1]).toBeGreaterThan(1.5);
  });

  it('разпознава място срещу сцената и встрани от нея', () => {
    const m = buildSeatMap(venue, 'seated');
    const middle = m.sectors[m.sectorIndex.get('E.0.2')!]!.rows[0]!;
    const facts = viewFacts(venue, m, middle.start + (middle.count >> 1), 'concert');
    expect(facts.place).toBe('front');
    expect(facts.angle).toBeLessThan(3);
    // Сцената свършва на x = −19,6, секторът започва на −1,9.
    expect(facts.distance).toBeGreaterThan(17);
    expect(facts.distance).toBeLessThan(19);
    expect(facts.eyeHeight).toBeCloseTo(EYE_SEATED);
    expect(viewFacts(venue, m, m.sectors[m.sectorIndex.get('A.1.2')!]!.start, 'concert').place).toBe('side');
  });

  it('описва игрището според дългата му ос', () => {
    const cases = [['arena-8888', 'A.2.3', 'B.2.2'], ['primerna-zala', '108', '115']] as const;
    for (const [id, side, end] of cases) {
      const v = venueById(id);
      const m = buildSeatMap(v, 'court');
      const place = (s: string) => {
        const { start, count } = m.sectors[m.sectorIndex.get(s)!]!;
        return viewFacts(v, m, start + (count >> 1), 'basketball').place;
      };
      expect([place(side), place(end)], id).toEqual(['midcourt', 'baseline']);
      expect(viewFacts(v, m, 0, 'ring')).toMatchObject({ place: 'ringside', angle: 0 });
    }
  });
});
