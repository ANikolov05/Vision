import { rowAt, sectorAt, type SeatMap } from '../seatmap';

/**
 * Следващото място при натиснат клавиш, или null, ако клавишът не е за придвижване.
 * `dir` е -1, когато местата на екрана вървят отдясно наляво.
 */
export function stepSeat(map: SeatMap, seat: number, key: string, dir: 1 | -1 = 1): number | null {
  const sector = sectorAt(map, seat);
  const r = map.rowOf[seat]!;
  const row = rowAt(map, seat);
  const last = row.start + row.count - 1;
  const inRow = (i: number) => Math.max(row.start, Math.min(last, i));
  switch (key) {
    case 'ArrowRight':
      return inRow(seat + dir);
    case 'ArrowLeft':
      return inRow(seat - dir);
    case 'Home':
      return dir > 0 ? row.start : last;
    case 'End':
      return dir > 0 ? last : row.start;
    case 'ArrowDown':
    case 'ArrowUp': {
      const step = key === 'ArrowDown' ? 1 : -1;
      let next = sector.rows[r + step];
      for (let k = r + step; next && !next.count; next = sector.rows[k]) k += step;
      if (!next) return seat;
      // Редовете са центрирани един спрямо друг, затова се пази отстоянието от средата.
      const k = Math.round(seat - row.start - (row.count - 1) / 2 + (next.count - 1) / 2);
      return next.start + Math.max(0, Math.min(next.count - 1, k));
    }
    default:
      return null;
  }
}
