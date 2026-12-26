import { site } from '@/config/site';
import { eventsFor, venues } from '@/schema/load';
import { buildPlan } from './plan';

/** Залите с поне едно събитие, първо тази от началния екран. */
export const showcase = [...venues.values()]
  .map((venue) => ({ venue, plans: eventsFor(venue.id).map((event) => buildPlan(venue, event)) }))
  .filter((v) => v.plans.length > 0)
  .sort((a, b) => Number(b.venue.id === site.heroVenue) - Number(a.venue.id === site.heroVenue));

export type Showcase = (typeof showcase)[number];
