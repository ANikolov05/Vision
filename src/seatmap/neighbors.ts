import type { SeatMap } from './seatmap';
import { isStand, rowAt, sectorAt } from './seatmap';

/** Състояние на място, както идва от доставчика. */
export const SeatStatus = { Free: 0, Taken: 1, Held: 2 } as const;
export type SeatStatus = (typeof SeatStatus)[keyof typeof SeatStatus];

export const MAX_TICKETS = 6;

const free = (status: Uint8Array, i: number) => status[i] === SeatStatus.Free;

/** N съседни свободни места в същия ред, които включват `seat` и са възможно най-центрирани около него. */
export function windowAround(map: SeatMap, status: Uint8Array, seat: number, n: number): number[] | null {
  const row = rowAt(map, seat);
  const end = row.start + row.count;
  let best = -1;
  let bestOff = Infinity;
  for (let a = Math.max(row.start, seat - n + 1); a <= seat && a + n <= end; a++) {
    let ok = true;
    for (let i = a; i < a + n; i++) if (!free(status, i)) ok = false;
    const off = Math.abs(a + (n - 1) / 2 - seat);
    if (ok && off < bestOff) {
      bestOff = off;
      best = a;
    }
  }
  return best < 0 ? null : Array.from({ length: n }, (_, i) => best + i);
}

/** Най-добрите N съседни места в сектор: близо до средата на реда и до добър ред. */
export function bestInSector(map: SeatMap, status: Uint8Array, sectorIndex: number, n: number): number[] | null {
  const sector = map.sectors[sectorIndex];
  if (!sector) return null;
  // На трибуна най-добре се вижда малко над първите редове, на терена най-отпред.
  const ideal = isStand(sector) ? sector.rows.length * 0.35 : 0;
  let best = -1;
  let bestScore = Infinity;
  sector.rows.forEach((row, r) => {
    let run = 0;
    for (let i = row.start; i < row.start + row.count; i++) {
      run = free(status, i) ? run + 1 : 0;
      if (run < n) continue;
      const a = i - n + 1;
      const score =
        Math.abs(a - row.start + (n - 1) / 2 - (row.count - 1) / 2) * 0.35 + Math.abs(r - ideal);
      if (score < bestScore) {
        bestScore = score;
        best = a;
      }
    }
  });
  return best < 0 ? null : Array.from({ length: n }, (_, i) => best + i);
}

/** Колко свободни места има в сектора. */
export function freeInSector(map: SeatMap, status: Uint8Array, sectorIndex: number): number {
  const s = map.sectors[sectorIndex];
  if (!s) return 0;
  let n = 0;
  for (let i = s.start; i < s.start + s.count; i++) if (free(status, i)) n++;
  return n;
}

/** Средното място от избраните: оттам гледа камерата. */
export function anchorSeat(seats: readonly number[]): number {
  const s = seats[Math.floor((seats.length - 1) / 2)];
  if (s === undefined) throw new RangeError('Празен избор');
  return s;
}

/** Номерата на избраните места, подредени. Празно при правостоящи. */
export function seatNumbers(map: SeatMap, seats: readonly number[]): number[] {
  const first = seats[0];
  if (first === undefined || !sectorAt(map, first).numbered) return [];
  return seats.map((i) => map.numberOf[i]!).sort((a, b) => a - b);
}
