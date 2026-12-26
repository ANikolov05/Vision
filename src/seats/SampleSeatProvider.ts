import type { EventConfig } from '../schema';
import type { SeatMap } from '../seatmap';
import type { SeatProvider } from './SeatProvider';
import { hashSeed, lcg } from './rng';

/**
 * Примерна заетост: групи от заети и свободни места, както се купуват в действителност.
 * Всеки сектор има собствено начало на редицата, затова едно и също събитие изглежда еднакво
 * при всяко зареждане, независимо кои други сектори са отворени.
 */
export class SampleSeatProvider implements SeatProvider {
  async load(event: EventConfig, map: SeatMap): Promise<Uint8Array> {
    return sampleOccupancy(event, map);
  }
}

export function sampleOccupancy(event: EventConfig, map: SeatMap): Uint8Array {
  const { seed, fill } = event.occupancy;
  const status = new Uint8Array(map.count);
  for (const sector of map.sectors) {
    const rnd = lcg(hashSeed(seed, sector.id));
    // Дължините на групите са различни за заети и свободни, затова вероятността се коригира,
    // за да излезе желаният дял. Всеки сектор се отклонява с до 10%.
    const target = Math.min(1, Math.max(0, fill + (fill > 0 && fill < 1 ? (rnd() - 0.5) * 0.2 : 0)));
    const TAKEN_RUN = 3.5;
    const FREE_RUN = 2.5;
    const p = (target / TAKEN_RUN) / (target / TAKEN_RUN + (1 - target) / FREE_RUN);
    for (const row of sector.rows) {
      let run = 0;
      let taken = false;
      for (let i = row.start; i < row.start + row.count; i++) {
        if (run-- <= 0) {
          taken = rnd() < p;
          run = Math.floor(rnd() * (taken ? 6 : 4));
        }
        status[i] = taken ? 1 : 0;
      }
    }
  }
  return status;
}
