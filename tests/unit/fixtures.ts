import { readdirSync, readFileSync } from 'node:fs';
import { EventConfig, Venue, type EventInput, type Pt, type VenueInput } from '../../src/schema';

export const ROOT = new URL('../../', import.meta.url).pathname;

type Sector = VenueInput['sectors'][number];

export function sector(id: string, extra: Partial<Sector> = {}): Sector {
  return {
    id, stand: 's', tier: 'lower', priceGroup: 'low', baseHeight: 0.5, rise: 0.4,
    shape: { kind: 'seats', points: [[-5, 10], [5, 10], [5, 14], [-5, 14]], rows: 5, seatPitch: 0.5, rowInset: 0.5 },
    ...extra,
  };
}

/** Най-малката валидна зала: една трибуна на юг и сцена на север. */
export function tinyVenue(extra: Partial<VenueInput> = {}): VenueInput {
  const box = (r: number): Pt[] => [[-r, -r], [r, -r], [r, r], [-r, r]];
  const name = { bg: 'Тест', en: 'Test' };
  return {
    id: 'tiny', name, units: 'm',
    floor: { center: [0, 0], width: 20, depth: 20 },
    shell: { front: box(10), back: box(15), outer: box(18), frontWall: 1, concourse: 4, roof: 9, rim: [8, 8, 8, 8] },
    stage: { center: [0, -7], facing: '+z', width: 8, depth: 4, height: 1 },
    stands: [{ id: 's', name }],
    sectors: [sector('S1')],
    theme: { primary: '#0055aa' },
    ...extra,
  };
}

export function tinyEvent(extra: Partial<EventInput> = {}): EventInput {
  const text = { bg: 'Тест', en: 'Test' };
  return {
    id: 'tiny-concert', venueId: 'tiny', name: text, mode: 'concert', layout: 'seated',
    openSectors: 'all', currency: 'EUR',
    categories: [{ id: 'a', label: text, amountCents: 1000, color: '#ff0000' }],
    pricing: { low: 'a' },
    occupancy: { provider: 'sample', seed: 5, fill: 0.5 },
    ...extra,
  };
}

/** Чете файловете направо от диска, за да не зависят тестовете от зареждането при build. */
function readAll(dir: 'venues' | 'events'): { file: string; json: unknown }[] {
  return readdirSync(`${ROOT}data/${dir}`)
    .filter((f) => f.endsWith('.json'))
    .map((f) => ({ file: `${dir}/${f}`, json: JSON.parse(readFileSync(`${ROOT}data/${dir}/${f}`, 'utf8')) as unknown }));
}

export const venueFiles = readAll('venues');
export const eventFiles = readAll('events');
export const venues = venueFiles.map((f) => Venue.parse(f.json));
export const events = eventFiles.map((f) => EventConfig.parse(f.json));
export const venueById = (id: string): Venue => {
  const v = venues.find((x) => x.id === id);
  if (!v) throw new Error(`Няма зала ${id}`);
  return v;
};
export const LAYOUTS = ['seated', 'standing', 'court', 'ring'] as const;
