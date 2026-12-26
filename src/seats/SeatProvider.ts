import type { EventConfig } from '../schema';
import type { SeatMap } from '../seatmap';

export interface SeatDelta {
  sectorId: string;
  /** Номер на ред и място, както са в залата. */
  row: number;
  seat: number;
  status: 0 | 1 | 2;
}

/**
 * Източник на заетост. Интерфейсът и енджинът виждат само това.
 * За реална билетна система се пише нов клас, който превежда нейния отговор към реда на местата
 * в `SeatMap` (виж `findSeat`), и се добавя в `createProvider`.
 */
export interface SeatProvider {
  /** Състояние на всяко място по реда на `map`: 0 свободно, 1 заето, 2 задържано. */
  load(event: EventConfig, map: SeatMap, signal?: AbortSignal): Promise<Uint8Array>;
  /** Промени в реално време, ако източникът ги поддържа. Връща функция за отписване. */
  subscribe?(event: EventConfig, map: SeatMap, onChange: (changes: SeatDelta[]) => void): () => void;
}
