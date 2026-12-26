/**
 * Местата на една зала при дадена подредба на терена. Чист TypeScript: без Three.js и без DOM,
 * за да го ползват еднакво 3D изгледът, списъкът, 2D схемата, тестовете и доставчиците на заетост.
 */
import type { FloorLayout, Pt, Sector, Venue } from '../schema';

export interface SeatRow {
  /** Номер на реда, както се показва. */
  label: number;
  /** Индекс на първото място от реда в общите масиви. Местата в реда са последователни. */
  start: number;
  count: number;
}

export interface SeatSector {
  index: number;
  id: string;
  def: Sector;
  /** Единичен вектор [x, z] от трибуната към терена. */
  facing: Pt;
  /** Център на сектора: [x, y, z]. */
  center: [number, number, number];
  /** Кота на последния ред. */
  top: number;
  rows: SeatRow[];
  /** Първо място и брой места в общите масиви. */
  start: number;
  count: number;
  /** false при правостоящи: местата са само точки за изглед и капацитет. */
  numbered: boolean;
}

export interface SeatMap {
  venueId: string;
  layout: FloorLayout;
  sectors: SeatSector[];
  sectorIndex: ReadonlyMap<string, number>;
  count: number;
  /** x, y, z на всяко място (кота на пода под него), по три числа. */
  position: Float32Array;
  /** Индекс на сектора за всяко място. */
  sectorOf: Uint16Array;
  /** Индекс на реда в неговия сектор. */
  rowOf: Uint16Array;
  /** Номер на мястото, както се показва. */
  numberOf: Uint16Array;
}

/** Височина на очите над пода при седнал и при прав зрител, м. */
export const EYE_SEATED = 1.24;
export const EYE_STANDING = 1.65;

export const mix = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export const dist = (a: Pt, b: Pt): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Секторите, които съществуват при тази подредба: всички трибуни плюс подходящите зони на терена. */
export function activeSectors(venue: Venue, layout: FloorLayout): Sector[] {
  return venue.sectors.filter((s) => !s.layouts || s.layouts.includes(layout));
}

/** Трибуна, а не зона на терена. Трибуната може да започва и от пода. */
export const isStand = (sector: SeatSector): boolean => sector.def.tier !== 'floor';

function facingOf(points: readonly [Pt, Pt, Pt, Pt]): Pt {
  const [a, b, c, d] = points;
  // Ъглов сектор може да е клин с преден ръб почти в точка: тогава посоката я дава задният.
  const [p, q] = dist(a, b) > Math.min(0.5, dist(d, c)) ? [a, b] : [d, c];
  const w = dist(p, q) || 1;
  const front = mix(a, b, 0.5);
  const back = mix(d, c, 0.5);
  let nx = (q[1] - p[1]) / w;
  let nz = -(q[0] - p[0]) / w;
  if ((front[0] - back[0]) * nx + (front[1] - back[1]) * nz < 0) {
    nx = -nx;
    nz = -nz;
  }
  return [nx + 0, nz + 0];
}

export function buildSeatMap(venue: Venue, layout: FloorLayout): SeatMap {
  const pos: number[] = [];
  const sectorOf: number[] = [];
  const rowOf: number[] = [];
  const numberOf: number[] = [];

  const sectors = activeSectors(venue, layout).map((def, index): SeatSector => {
    const { shape } = def;
    const [a, b, c, d] = shape.points;
    const seated = shape.kind === 'seats';
    const depth = dist(mix(a, b, 0.5), mix(d, c, 0.5));
    const rowCount = seated ? shape.rows : Math.max(1, Math.floor(depth / shape.spacing));
    const pitch = seated ? shape.seatPitch : shape.spacing;
    const start = sectorOf.length;
    const rows: SeatRow[] = [];

    for (let r = 0; r < rowCount; r++) {
      const t = (r + 0.55) / rowCount;
      const left = mix(a, d, t);
      const right = mix(b, c, t);
      const width = dist(left, right);
      const inset = seated ? shape.rowInset + (r < shape.notchRows ? shape.notchInset : 0) : 0.2;
      const n = Math.max(0, Math.floor((width - 2 * inset) / pitch));
      rows.push({ label: seated ? shape.firstRow + r : r + 1, start: sectorOf.length, count: n });
      for (let k = 0; k < n; k++) {
        const p = mix(left, right, 0.5 + ((k - (n - 1) / 2) * pitch) / width);
        pos.push(p[0], def.baseHeight + def.rise * r, p[1]);
        sectorOf.push(index);
        rowOf.push(r);
        numberOf.push(seated ? shape.firstSeat + (shape.reverseSeats ? n - 1 - k : k) : k + 1);
      }
    }

    const top = def.baseHeight + def.rise * (rowCount - 1);
    const mid = mix(mix(a, b, 0.5), mix(d, c, 0.5), 0.5);
    return {
      index,
      id: def.id,
      def,
      facing: facingOf(shape.points),
      center: [mid[0], (def.baseHeight + top) / 2, mid[1]],
      top,
      rows,
      start,
      count: sectorOf.length - start,
      numbered: seated,
    };
  });

  return {
    venueId: venue.id,
    layout,
    sectors,
    sectorIndex: new Map(sectors.map((s) => [s.id, s.index])),
    count: sectorOf.length,
    position: Float32Array.from(pos),
    sectorOf: Uint16Array.from(sectorOf),
    rowOf: Uint16Array.from(rowOf),
    numberOf: Uint16Array.from(numberOf),
  };
}

export function sectorAt(map: SeatMap, seat: number): SeatSector {
  const s = map.sectors[map.sectorOf[seat] ?? -1];
  if (!s) throw new RangeError(`Няма място с индекс ${seat}`);
  return s;
}

export function rowAt(map: SeatMap, seat: number): SeatRow {
  return sectorAt(map, seat).rows[map.rowOf[seat]!]!;
}

/** Точката на очите за дадено място: [x, y, z]. */
export function eyeOf(map: SeatMap, seat: number): [number, number, number] {
  const h = sectorAt(map, seat).numbered ? EYE_SEATED : EYE_STANDING;
  return [map.position[seat * 3]!, map.position[seat * 3 + 1]! + h, map.position[seat * 3 + 2]!];
}

/** Индекс на място по сектор, номер на ред и номер на място; -1, ако го няма. */
export function findSeat(map: SeatMap, sectorId: string, row: number, seat: number): number {
  const sector = map.sectors[map.sectorIndex.get(sectorId) ?? -1];
  const r = sector?.rows.find((x) => x.label === row);
  if (!r) return -1;
  for (let i = r.start; i < r.start + r.count; i++) if (map.numberOf[i] === seat) return i;
  return -1;
}
