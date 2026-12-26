import type { EventConfig } from '../schema';
import { SampleSeatProvider } from './SampleSeatProvider';
import type { SeatProvider } from './SeatProvider';

export type { SeatDelta, SeatProvider } from './SeatProvider';
export { SampleSeatProvider } from './SampleSeatProvider';

export function createProvider(event: EventConfig): SeatProvider {
  switch (event.occupancy.provider) {
    case 'sample':
      return new SampleSeatProvider();
    case 'api':
      throw new Error('Още няма свързана билетна система. Добави SeatProvider в src/seats.');
  }
}
