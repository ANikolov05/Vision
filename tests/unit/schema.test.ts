import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { checkEventAgainstVenue, EventConfig, Venue, type EventInput, type VenueInput } from '../../src/schema';
import { sector, tinyEvent, tinyVenue } from './fixtures';

/** Проблемите като „път: съобщение“. */
const problems = (schema: z.ZodType, input: unknown): string[] => {
  const r = schema.safeParse(input);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};
const venueProblems = (extra: Partial<VenueInput>) => problems(Venue, tinyVenue(extra));
const eventProblems = (extra: Partial<EventInput>) => problems(EventConfig, tinyEvent(extra));
const against = (event: Partial<EventInput>, venue: Partial<VenueInput> = {}) =>
  checkEventAgainstVenue(EventConfig.parse(tinyEvent(event)), Venue.parse(tinyVenue(venue)));

const floorSector = sector('F1', { tier: 'floor', layouts: ['seated'], baseHeight: 0, rise: 0 });

describe('Venue', () => {
  it('приема минимална зала и попълва стойностите по подразбиране', () => {
    const v = Venue.parse(tinyVenue());
    expect(v.courtAxis).toBe('x');
    expect(v.fictional).toBe(false);
    expect(v.approximate).toBe(false);
    expect(v.theme.onPrimary).toBe('#ffffff');
    expect(v.exterior).toEqual({ cityLights: 0 });
    expect(v.sectors[0]!.shape).toMatchObject({ firstRow: 1, firstSeat: 1, notchRows: 0, reverseSeats: false });
  });

  it('отказва непознато поле и казва къде е', () => {
    expect(problems(Venue, { ...tinyVenue(), fictionall: true })).toEqual([expect.stringMatching(/fictionall/)]);
    expect(problems(Venue, tinyVenue({ sectors: [{ ...sector('S1'), rize: 0.4 } as never] }))).toEqual([
      expect.stringMatching(/^sectors\.0: .*rize/),
    ]);
    expect(problems(EventConfig, { ...tinyEvent(), fill: 0.4 })).toEqual([expect.stringMatching(/fill/)]);
  });

  it('отказва пръстени с различен брой върхове и казва кой и колко', () => {
    const shell = tinyVenue().shell;
    const found = venueProblems({ shell: { ...shell, back: shell.back.slice(1), rim: [8, 8, 8, 8, 8] } });
    expect(found).toEqual([
      'shell.back: Трябва да има 4 върха като shell.front, а има 3',
      'shell.rim: Трябва да има 4 върха като shell.front, а има 5',
    ]);
  });

  it('отказва повтарящ се сектор', () => {
    expect(venueProblems({ sectors: [sector('S1'), sector('S1')] })).toEqual(['sectors.1.id: Повтарящ се сектор S1']);
  });

  it('отказва непозната трибуна', () => {
    expect(venueProblems({ sectors: [sector('S1', { stand: 'x' })] })).toEqual([
      'sectors.0.stand: Няма трибуна „x“ в stands',
    ]);
  });

  it('иска layouts само за секторите на терена', () => {
    expect(venueProblems({ sectors: [floorSector] })).toEqual([]);
    expect(venueProblems({ sectors: [{ ...floorSector, layouts: undefined }] })[0]).toMatch(
      /^sectors\.0\.layouts: Сектор на терена/,
    );
    expect(venueProblems({ sectors: [sector('S1', { layouts: ['court'] })] })).toEqual([
      'sectors.0.layouts: layouts е само за сектори на терена',
    ]);
  });

  it('отказва сектор без площ', () => {
    const shape = { kind: 'seats', rows: 3, points: [[0, 0], [5, 0], [5, 0.1], [0, 0.1]] } as const;
    expect(venueProblems({ sectors: [sector('S1', { shape: structuredClone(shape) as never })] })).toEqual([
      'sectors.0.shape.points: Полигонът на сектора е почти без площ',
    ]);
  });

  it('отказва лош цвят, id и мерна единица', () => {
    expect(venueProblems({ theme: { primary: 'red' } })).toEqual(['theme.primary: Очаквам цвят като #d9122e']);
    expect(venueProblems({ id: 'Моята зала' })[0]).toMatch(/^id: Само малки латински букви/);
    expect(problems(Venue, { ...tinyVenue(), units: 'ft' })[0]).toMatch(/^units: /);
  });
});

describe('EventConfig', () => {
  it('приема минимално събитие; по подразбиране е демо', () => {
    expect(EventConfig.parse(tinyEvent()).demo).toBe(true);
  });

  it.each([
    ['concert', 'court'],
    ['basketball', 'seated'],
    ['volleyball', 'ring'],
    ['ring', 'standing'],
  ] as const)('режим %s не приема подредба %s', (mode, layout) => {
    expect(eventProblems({ mode, layout })).toEqual([
      `layout: Подредба „${layout}“ не върви с режим „${mode}“`,
    ]);
  });

  it('отказва примерна заетост без demo', () => {
    expect(eventProblems({ demo: false })).toEqual(['demo: Примерна заетост изисква demo: true']);
    expect(eventProblems({ demo: false, occupancy: { provider: 'api' } })).toEqual([]);
  });

  it('отказва цена към липсваща категория и повтарящи се категории', () => {
    expect(eventProblems({ pricing: { low: 'zz' } })).toEqual(['pricing.low: Няма категория „zz“']);
    const [c] = tinyEvent().categories;
    expect(eventProblems({ categories: [c!, c!] })).toEqual(['categories: Повтарящи се id на категории']);
  });

  it('отказва дробни или отрицателни центове и друга валута', () => {
    const [c] = tinyEvent().categories;
    expect(eventProblems({ categories: [{ ...c!, amountCents: 10.5 }] })[0]).toMatch(/^categories\.0\.amountCents/);
    expect(eventProblems({ categories: [{ ...c!, amountCents: -1 }] })[0]).toMatch(/^categories\.0\.amountCents/);
    expect(problems(EventConfig, { ...tinyEvent(), currency: 'BGN' })[0]).toMatch(/^currency/);
  });
});

describe('checkEventAgainstVenue', () => {
  it('минава, когато всичко отворено има цена', () => {
    expect(against({})).toEqual([]);
  });

  it('казва кой отворен сектор и коя група са без цена', () => {
    const venue = { sectors: [sector('S1'), sector('S2', { priceGroup: 'vip' })] };
    expect(against({}, venue)).toEqual(['tiny-concert: сектор S2 е отворен, но групата „vip“ няма цена']);
    expect(against({ openSectors: ['S1'] }, venue)).toEqual([]);
  });

  it('хваща непознат сектор, сектор от друга подредба и друга зала', () => {
    expect(against({ openSectors: ['S1', 'X9'] })).toEqual(['tiny-concert: няма сектор X9']);
    const venue = { sectors: [sector('S1'), floorSector] };
    expect(against({ layout: 'standing', openSectors: ['F1'] }, venue)).toEqual([
      'tiny-concert: сектор F1 не съществува при подредба standing',
    ]);
    expect(against({ venueId: 'other' })[0]).toMatch(/сочи към зала other/);
  });
});
