import { z } from 'zod';
import { FloorLayout, Hex, Localized, Mode, Slug } from './common';
import type { Venue } from './venue';

export const PriceCategory = z.strictObject({
  id: Slug,
  label: Localized,
  /** Цена за едно място в евроцентове. */
  amountCents: z.number().int().min(0),
  color: Hex,
});
export type PriceCategory = z.infer<typeof PriceCategory>;

export const EventConfig = z
  .strictObject({
    id: Slug,
    venueId: Slug,
    name: Localized,
    mode: Mode,
    layout: FloorLayout,
    startsAt: z.iso.datetime({ offset: true }).optional(),
    /** 'all' или изричен списък. Затворените сектори се виждат, но не се избират. */
    openSectors: z.union([z.literal('all'), z.array(z.string()).min(1)]),
    currency: z.literal('EUR'),
    categories: z.array(PriceCategory).min(1),
    /** priceGroup на сектора → id на ценова категория. */
    pricing: z.record(z.string(), z.string()),
    occupancy: z.strictObject({
      provider: z.enum(['sample', 'api']),
      seed: z.number().int().positive().default(8888),
      /** Дял заети места при примерни данни. */
      fill: z.number().min(0).max(1).default(0.7),
    }),
    /** Цените и заетостта са примерни. Показва се в интерфейса. */
    demo: z.boolean().default(true),
  })
  .superRefine((e, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    const ids = new Set(e.categories.map((c) => c.id));
    if (ids.size !== e.categories.length) issue(['categories'], 'Повтарящи се id на категории');
    for (const [group, cat] of Object.entries(e.pricing))
      if (!ids.has(cat)) issue(['pricing', group], `Няма категория „${cat}“`);
    const allowed: Record<Mode, FloorLayout[]> = {
      concert: ['seated', 'standing'],
      basketball: ['court'],
      volleyball: ['court'],
      ring: ['ring', 'court'],
    };
    if (!allowed[e.mode].includes(e.layout))
      issue(['layout'], `Подредба „${e.layout}“ не върви с режим „${e.mode}“`);
    if (e.occupancy.provider === 'sample' && !e.demo)
      issue(['demo'], 'Примерна заетост изисква demo: true');
  });
export type EventConfig = z.infer<typeof EventConfig>;
export type EventInput = z.input<typeof EventConfig>;

/** Проверки, за които трябват и залата, и събитието. Връща списък с проблеми. */
export function checkEventAgainstVenue(event: EventConfig, venue: Venue): string[] {
  const problems: string[] = [];
  if (event.venueId !== venue.id) return [`${event.id}: сочи към зала ${event.venueId}, а не ${venue.id}`];
  const byId = new Map(venue.sectors.map((s) => [s.id, s]));
  const active = venue.sectors.filter((s) => !s.layouts || s.layouts.includes(event.layout));
  if (event.openSectors !== 'all') {
    for (const id of event.openSectors) {
      const s = byId.get(id);
      if (!s) problems.push(`${event.id}: няма сектор ${id}`);
      else if (!active.includes(s))
        problems.push(`${event.id}: сектор ${id} не съществува при подредба ${event.layout}`);
    }
  }
  for (const s of active) {
    const open = event.openSectors === 'all' || event.openSectors.includes(s.id);
    if (open && !event.pricing[s.priceGroup])
      problems.push(`${event.id}: сектор ${s.id} е отворен, но групата „${s.priceGroup}“ няма цена`);
  }
  return problems;
}
