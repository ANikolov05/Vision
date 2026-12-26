import { describe, expect, it } from 'vitest';
import { EventConfig } from '../../src/schema';
import { buildSeatMap, type SeatMap } from '../../src/seatmap';
import { createProvider } from '../../src/seats';
import { events, tinyEvent, venueById } from './fixtures';

const load = (event: EventConfig, map: SeatMap) => createProvider(event).load(event, map);
const share = (s: Uint8Array) => s.reduce((n, x) => n + (x ? 1 : 0), 0) / s.length;

describe('примерна заетост', () => {
  it.each(events.map((e) => [e.id, e] as const))('%s: повторяема, пълна колкото е зададено', async (_, event) => {
    const map = buildSeatMap(venueById(event.venueId), event.layout);
    const a = await load(event, map);
    expect(a).toHaveLength(map.count);
    expect(a).toEqual(await load(event, map));
    // Местата се заемат на групи и малка зала се отклонява повече от голяма.
    expect(Math.abs(share(a) - event.occupancy.fill)).toBeLessThan(Math.max(0.05, 4 / Math.sqrt(map.count)));
    expect(a.every((s) => s === 0 || s === 1)).toBe(true);
    // В демо залите никой по-голям сектор не бива да е случайно празен или пълен.
    if (!['arena-8888', 'primerna-zala'].includes(event.venueId)) return;
    for (const s of map.sectors.filter((x) => x.count >= 100)) {
      const x = share(a.subarray(s.start, s.start + s.count));
      expect(Math.abs(x - event.occupancy.fill), s.id).toBeLessThan(0.3);
    }
  });

  it('не зависи от отворените сектори и от подредбата на терена', async () => {
    for (const id of ['arena-8888', 'primerna-zala']) {
      const venue = venueById(id);
      const event = events.find((e) => e.venueId === id && e.mode === 'concert' && e.layout === 'seated')!;
      const [seated, court] = [buildSeatMap(venue, 'seated'), buildSeatMap(venue, 'court')];
      const [a, b] = [await load(event, seated), await load({ ...event, openSectors: 'all' }, court)];
      expect(await load({ ...event, openSectors: 'all' }, seated)).toEqual(a);
      for (const s of court.sectors) {
        const t = seated.sectors[seated.sectorIndex.get(s.id)!]!;
        expect(b.subarray(s.start, s.start + s.count), s.id).toEqual(a.subarray(t.start, t.start + t.count));
      }
    }
  });

  it('друго начало дава друга заетост; 0 и 1 са точни', async () => {
    const event = events[0]!;
    const map = buildSeatMap(venueById(event.venueId), event.layout);
    const w = (o: Partial<EventConfig['occupancy']>) => load({ ...event, occupancy: { ...event.occupancy, ...o } }, map);
    expect(await w({ seed: 1 })).not.toEqual(await w({ seed: 2 }));
    expect(share(await w({ fill: 0 }))).toBe(0);
    expect(share(await w({ fill: 1 }))).toBe(1);
  });

  it('казва ясно, че още няма билетна система', () => {
    const event = EventConfig.parse(tinyEvent({ occupancy: { provider: 'api' }, demo: false }));
    expect(() => createProvider(event)).toThrow(/няма свързана билетна система/);
  });
});
