import { describe, expect, it } from 'vitest';
import { Venue } from '../../src/schema';
import {
  anchorSeat, bestInSector, buildSeatMap, freeInSector, MAX_TICKETS, rowAt, seatNumbers, SeatStatus, windowAround,
} from '../../src/seatmap';
import { lcg } from '../../src/seats/rng';
import { sector, tinyVenue } from './fixtures';

const base = sector('S1');
const map = buildSeatMap(
  Venue.parse(
    tinyVenue({
      sectors: [
        base, // 5 реда по 18 места
        sector('F1', {
          tier: 'floor', layouts: ['seated', 'standing'], baseHeight: 0, rise: 0,
          shape: { ...base.shape, points: [[-3, 0], [3, 0], [3, 4], [-3, 4]] } as typeof base.shape,
        }),
        sector('GA', {
          tier: 'floor', layouts: ['seated'], baseHeight: 0, rise: 0,
          shape: { kind: 'standing', points: [[-3, -4], [3, -4], [3, -1], [-3, -1]], spacing: 1 },
        }),
      ],
    }),
  ),
  'seated',
);
const empty = () => new Uint8Array(map.count);
const { Taken, Held } = SeatStatus;
const COUNTS = Array.from({ length: MAX_TICKETS }, (_, i) => i + 1);

/** Поредни индекси в един ред, всички свободни. */
function expectValid(seats: number[], status: Uint8Array, n: number) {
  expect(seats).toHaveLength(n);
  seats.forEach((s, i) => expect(s).toBe(seats[0]! + i));
  expect(new Set(seats.map((s) => rowAt(map, s))).size).toBe(1);
  expect(seats.every((s) => status[s] === SeatStatus.Free)).toBe(true);
}

describe('windowAround', () => {
  it('държи избраното място в средата', () => {
    expect(windowAround(map, empty(), 9, 1)).toEqual([9]);
    expect(windowAround(map, empty(), 9, 3)).toEqual([8, 9, 10]);
    expect(windowAround(map, empty(), 9, 5)).toEqual([7, 8, 9, 10, 11]);
    expect(windowAround(map, empty(), 9, 2)).toContain(9);
  });

  it('не прескача края на реда', () => {
    expect(windowAround(map, empty(), 17, 3)).toEqual([15, 16, 17]);
    expect(windowAround(map, empty(), 18, 3)).toEqual([18, 19, 20]);
  });

  it('отмества групата, за да не мине през заето или задържано място', () => {
    const status = empty();
    status[8] = Taken;
    expect(windowAround(map, status, 9, 3)).toEqual([9, 10, 11]);
    status[11] = Held;
    expect(windowAround(map, status, 9, 2)).toEqual([9, 10]);
    expect(windowAround(map, status, 9, 3)).toBeNull();
    expect(windowAround(map, status, 8, 1)).toBeNull();
  });

  it('при случайна заетост намира група точно когато има такава, за 1 до 6 места', () => {
    const rnd = lcg(77);
    for (let round = 0; round < 40; round++) {
      const status = empty().map(() => (rnd() < 0.4 ? Taken : 0));
      for (const n of COUNTS)
        for (const seat of [0, 3, 17, 18, 40, 89]) {
          const row = rowAt(map, seat);
          const starts = Array.from({ length: n }, (_, k) => seat - k).filter(
            (a) =>
              a >= row.start && a + n <= row.start + row.count &&
              Array.from({ length: n }, (_, i) => status[a + i]).every((s) => s === 0),
          );
          const found = windowAround(map, status, seat, n);
          if (!starts.length) expect(found).toBeNull();
          else {
            expectValid(found!, status, n);
            const off = (a: number) => Math.abs(a + (n - 1) / 2 - seat);
            expect(off(found![0]!)).toBe(Math.min(...starts.map(off)));
          }
        }
    }
  });
});

describe('bestInSector', () => {
  it('избира средата на добър ред на трибуна и първия ред на терена', () => {
    const [tribune, floor] = [map.sectors[0]!, map.sectors[1]!];
    const best = bestInSector(map, empty(), 0, 2)!;
    expect(map.rowOf[best[0]!]).toBe(2);
    const row = tribune.rows[2]!;
    expect(best).toEqual([row.start + 8, row.start + 9]);
    expect(map.rowOf[bestInSector(map, empty(), 1, 2)![0]!]).toBe(0);
    expect(floor.rows).toHaveLength(5);
  });

  it('връща валидна група за 1 до 6 места или null', () => {
    const rnd = lcg(5);
    for (let round = 0; round < 30; round++) {
      const status = empty().map(() => (rnd() < 0.55 ? Taken : 0));
      for (const s of map.sectors)
        for (const n of COUNTS) {
          const best = bestInSector(map, status, s.index, n);
          const possible = s.rows.some((r) => {
            let run = 0;
            for (let i = r.start; i < r.start + r.count; i++) if ((run = status[i] ? 0 : run + 1) >= n) return true;
            return false;
          });
          expect(best !== null, `${s.id}, ${n} места`).toBe(possible);
          if (best) {
            expectValid(best, status, n);
            expect(map.sectorOf[best[0]!]).toBe(s.index);
          }
        }
    }
  });

  it('трибуна, която започва от пода, пак е трибуна', () => {
    const low = buildSeatMap(Venue.parse(tinyVenue({ sectors: [sector('S1', { baseHeight: 0 })] })), 'seated');
    const [first] = bestInSector(low, new Uint8Array(low.count), 0, 2)!;
    expect(low.rowOf[first!]).toBe(2);
  });

  it('връща null при пълен или непознат сектор и при група, по-дълга от реда', () => {
    expect(bestInSector(map, empty().fill(Taken), 0, 1)).toBeNull();
    expect(bestInSector(map, empty(), 99, 1)).toBeNull();
    expect(bestInSector(map, empty(), 1, 40)).toBeNull();
  });
});

describe('помощни', () => {
  it('брои само свободните места в сектора', () => {
    const status = empty();
    status[0] = Taken;
    status[1] = Held;
    expect(freeInSector(map, status, 0)).toBe(88);
    expect(freeInSector(map, status, 99)).toBe(0);
  });

  it('камерата гледа от средното място', () => {
    expect(anchorSeat([4, 5, 6])).toBe(5);
    expect(anchorSeat([4, 5, 6, 7])).toBe(5);
    expect(() => anchorSeat([])).toThrow(RangeError);
  });

  it('правостоящите нямат номера', () => {
    expect(seatNumbers(map, [2, 0, 1])).toEqual([1, 2, 3]);
    expect(seatNumbers(map, [map.sectors[2]!.start])).toEqual([]);
    expect(seatNumbers(map, [])).toEqual([]);
  });
});
