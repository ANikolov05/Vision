/**
 * Превежда параметричното описание от reference/arena-demo.html в data/venues/arena-8888.json
 * и събитията към него. Пусни `pnpm gen:arena`, ако промениш нещо тук.
 *
 * Координатите в прототипа са пиксели от схема: 8 единици = 1 метър, център (831, 566).
 * Височините, стъпката между местата и правостоящата зона не са от схемата, а наши предположения.
 * Залата не е потвърдила нищо, затова всичко е `approximate`.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { EventInput, Mode, Pt, VenueInput } from '../src/schema';

type SectorInput = VenueInput['sectors'][number];
const r3 = (n: number) => Math.round(n * 1000) / 1000 + 0;
const P = (x: number, y: number): Pt => [r3((x - 831) / 8), r3((y - 566) / 8)];

const sectors: SectorInput[] = [];
/** Затворени при концерт: зад сцената или до нея. */
const behindStage = new Set<string>();

type Tier = 'lower' | 'middle' | 'upper';
const TIER = {
  lower: { baseHeight: 0.5, rise: 0.38 },
  // B.1 има 13 реда. С 0,38 последният ѝ ред закрива терена от първите редове на B.2.
  lowerEnd: { baseHeight: 0.5, rise: 0.27 },
  middle: { baseHeight: 4.6, rise: 0.46 },
  upper: { baseHeight: 12, rise: 0.56 },
} as const;

function stand(
  id: string, tier: Tier, priceGroup: string, rows: number,
  pts: Pt[], opts: { closed?: boolean; notch?: number; heights?: keyof typeof TIER } = {},
) {
  sectors.push({
    id, stand: id[0]!, tier, priceGroup, ...TIER[opts.heights ?? tier],
    shape: { kind: 'seats', points: pts as [Pt, Pt, Pt, Pt], rows, ...(opts.notch ? { notchRows: opts.notch } : {}) },
    ...(tier === 'upper' ? { ledFascia: true } : {}),
    approximate: true,
  });
  if (opts.closed) behindStage.add(id);
}

// Дълги трибуни A и C: по 6 сектора на 3 нива, огледално спрямо дългата ос.
const X1 = [[621, 651], [656, 737], [742, 823], [828, 909], [915, 995], [1000, 1029]] as const;
const X3 = [[577, 650], ...X1.slice(1, 5), [1000, 1080]] as const;
for (const [letter, s] of [['A', 1], ['C', -1]] as const) {
  for (let k = 0; k < 6; k++) {
    const n = letter === 'A' ? k + 1 : 6 - k;
    const y = (d: number) => 566 + s * d;
    const quad = (a: number, b: number, c: number, d: number, f: number, r: number): Pt[] => {
      const v = [P(a, y(f)), P(b, y(f)), P(c, y(r)), P(d, y(r))] as const;
      return s > 0 ? [...v] : [v[1], v[0], v[3], v[2]];
    };
    const [x0, x1] = X1[k]!;
    const closed = k === 0;
    stand(`${letter}.1.${n}`, 'lower', 'lower-side', 8, quad(x0, x1, x1, x0, 145, 200), { closed });
    const m = k === 0 ? [622, 650, 650, 582] : k === 5 ? [1000, 1031, 1080, 1000] : [x0, x1, x1, x0];
    stand(`${letter}.2.${n}`, 'middle', 'middle-side', 11, quad(m[0]!, m[1]!, m[2]!, m[3]!, 207, 281), {
      closed, notch: k % 5 ? 4 : 0,
    });
    const [u0, u1] = X3[k]!;
    stand(`${letter}.3.${n}`, 'upper', 'upper-side', 7, quad(u0, u1, u1, u0, 290, 337), { closed });
  }
}

// Къси трибуни: B е срещу сцената, D е зад нея.
for (const [letter, m] of [['B', 1], ['D', -1]] as const) {
  const q = (...a: [number, number][]): Pt[] => {
    const v = a.map(([x, y]) => P(m > 0 ? x : 1662 - x, y));
    return m > 0 ? v : [v[1]!, v[0]!, v[3]!, v[2]!];
  };
  const closed = m < 0;
  const N = (b: string, d: string) => `${letter}.${m > 0 ? b : d}`;
  if (m > 0) {
    ([[656, 624], [622, 567], [565, 510], [508, 476]] as const).forEach(([a, b], i) =>
      stand(`B.1.${i + 1}`, 'lower', 'lower-end', 13, q([1028, b], [1028, a], [1122, a], [1122, b]), { heights: 'lowerEnd' }),
    );
  }
  const mid = (id: string, pts: Pt[], notch = 0) =>
    stand(id, 'middle', 'middle-end', 13, pts, { closed, notch });
  mid(N('2.8', '2.5'), q([1035, 377], [1086, 428], [1154, 370], [1084, 300]), 3);
  mid(N('2.7', '2.6'), q([1088, 430], [1137, 476], [1226, 438], [1157, 373]));
  mid(N('2.4', '2.1'), q([1140, 482], [1140, 501], [1231, 501], [1231, 446]));
  mid(N('2.3', '2.2'), q([1140, 506], [1140, 563], [1231, 563], [1231, 506]), 3);
  mid(N('2.2', '2.3'), q([1140, 569], [1140, 626], [1231, 626], [1231, 569]), 3);
  mid(N('2.1', '2.4'), q([1140, 631], [1140, 650], [1231, 686], [1231, 631]));
  mid(N('2.6', '2.7'), q([1137, 656], [1088, 702], [1157, 759], [1226, 694]));
  mid(N('2.5', '2.8'), q([1086, 704], [1035, 755], [1084, 832], [1154, 762]), 3);
}

// Терен при концерт със седящи места.
const floor = (id: string, priceGroup: string, x0: number, x1: number, z0: number, z1: number, rows: number) =>
  sectors.push({
    id, stand: 'floor', tier: 'floor', priceGroup, layouts: ['seated'], approximate: true,
    shape: { kind: 'seats', points: [[x0, z0], [x0, z1], [x1, z1], [x1, z0]], rows, rowInset: 0.05 },
  });
for (const [l, group, x0, x1] of [['D', 'floor-front', -16.9, -3.1], ['E', 'floor', -1.9, 11.9]] as const) {
  floor(`${l}.0.3`, group, x0, x1, -13.2, -7.5, 15);
  floor(`${l}.0.2`, group, x0, x1, -5.4, 5.4, 15);
  floor(`${l}.0.1`, group, x0, x1, 7.5, 13.2, 15);
}
floor('F.0.2', 'floor-back', 13, 21.8, -13.2, -6, 9);
floor('F.0.1', 'floor-back', 13, 21.8, 6, 13.2, 9);

// Правостоящи: същата площ като секторите D и E, без номера. Не е в прототипа.
sectors.push({
  id: 'Fan', stand: 'floor', tier: 'floor', priceGroup: 'standing', layouts: ['standing'], approximate: true,
  shape: { kind: 'standing', points: [[-16.9, -13.2], [-16.9, 13.2], [11.9, 13.2], [11.9, -13.2]], spacing: 0.8 },
});

const oct = (a: [number, number][]) => a.map(([x, y]) => P(x, y));

/** Прави се от tools/surroundings/build.py. */
const surroundings = JSON.parse(readFileSync(new URL('../data/surroundings/arena-8888.json', import.meta.url), 'utf8')) as NonNullable<VenueInput['exterior']>['surroundings'];

const venue: VenueInput = {
  id: 'arena-8888',
  name: { bg: 'Арена 8888', en: 'Arena 8888' },
  city: { bg: 'София', en: 'Sofia' },
  units: 'm',
  floor: { center: [0, 0], width: 78, depth: 52 },
  courtAxis: 'x',
  shell: {
    front: oct([[620, 362], [1032, 362], [1138, 478], [1138, 654], [1032, 770], [620, 770], [524, 654], [524, 478]]),
    back: oct([[580, 285], [1082, 285], [1232, 443], [1232, 689], [1082, 847], [580, 847], [430, 689], [430, 443]]),
    outer: oct([[572, 224], [1090, 224], [1246, 434], [1246, 698], [1090, 908], [572, 908], [416, 698], [416, 434]]),
    frontWall: 4.6, concourse: 10.2, roof: 23,
    rim: [18.5, 18.5, 12, 12, 18.5, 18.5, 12, 12], flare: 1.13,
  },
  stage: {
    center: [-27.3, 0], facing: '+x', width: 23.7, depth: 15.4, height: 1.8,
    focusHeight: 6, trussHeight: 15, fohDistance: 34.6,
    screens: [
      { width: 20, height: 9.6, at: [0, 7.6, 14], turn: 0 },
      { width: 6.4, height: 8, at: [-19, 8.2, 2.4], turn: 20 },
      { width: 6.4, height: 8, at: [19, 8.2, 2.4], turn: -20 },
    ],
  },
  exterior: { cityLights: 2600, roadX: -96, surroundings },
  stands: [
    { id: 'A', name: { bg: 'Трибуна A', en: 'Stand A' } },
    { id: 'B', name: { bg: 'Трибуна B', en: 'Stand B' } },
    { id: 'C', name: { bg: 'Трибуна C', en: 'Stand C' } },
    { id: 'D', name: { bg: 'Трибуна D', en: 'Stand D' } },
    { id: 'floor', name: { bg: 'Терен', en: 'Floor' } },
  ],
  sectors,
  theme: { primary: '#d9122e' },
  approximate: true,
  sourceNote: {
    bg: 'Планът е свален от схема на залата. Височините, стъпката между местата и правостоящата зона са наши предположения. Оста на залата следва истинската сграда, но в кой край е сцената не е известно: приели сме югозападния. Залата не е потвърдила нищо от това.',
    en: 'The plan was traced from a seating plan. The heights, the seat spacing and the standing zone are our assumptions. The hall follows the axis of the real building, but which end holds the stage is not known: we assumed the south-west one. The venue has confirmed none of this.',
  },
};

const stands = sectors.filter((s) => s.tier !== 'floor').map((s) => s.id!);
const idsFor = (layout: 'seated' | 'standing') =>
  sectors.filter((s) => s.layouts?.includes(layout)).map((s) => s.id);
const frontOfStage = stands.filter((id) => !behindStage.has(id));

const CONCERT: EventInput['categories'] = [
  { id: 'floor-front', label: { bg: 'Терен отпред', en: 'Front floor' }, amountCents: 14000, color: '#ff4055' },
  { id: 'lower', label: { bg: 'Ниво 1 и терен', en: 'Level 1 and floor' }, amountCents: 9500, color: '#ff9838' },
  { id: 'opposite', label: { bg: 'Срещу сцената', en: 'Facing the stage' }, amountCents: 7500, color: '#ffd84a' },
  { id: 'middle', label: { bg: 'Ниво 2', en: 'Level 2' }, amountCents: 6500, color: '#2fd0b0' },
  { id: 'middle-end', label: { bg: 'Ниво 2, трибуна B', en: 'Level 2, stand B' }, amountCents: 5000, color: '#4f94ff' },
  { id: 'upper', label: { bg: 'Ниво 3', en: 'Level 3' }, amountCents: 3500, color: '#c08cff' },
];
const concertPricing = {
  'floor-front': 'floor-front', floor: 'lower', 'floor-back': 'opposite', 'lower-side': 'lower',
  'lower-end': 'opposite', 'middle-side': 'middle', 'middle-end': 'middle-end', 'upper-side': 'upper',
};

const sport = (mode: Exclude<Mode, 'concert'>, id: string, name: EventInput['name'], prices: number[], seed: number): EventInput => ({
  id, venueId: venue.id, name, mode, layout: 'court', openSectors: 'all', currency: 'EUR',
  categories: [
    { id: 'lower-side', label: { bg: 'Ниво 1, по дължина', en: 'Level 1, sideline' }, amountCents: prices[0]!, color: '#ff9838' },
    { id: 'middle-side', label: { bg: 'Ниво 2, по дължина', en: 'Level 2, sideline' }, amountCents: prices[1]!, color: '#2fd0b0' },
    { id: 'ends', label: { bg: 'Къси страни', en: 'Ends' }, amountCents: prices[2]!, color: '#4f94ff' },
    { id: 'upper', label: { bg: 'Ниво 3', en: 'Level 3' }, amountCents: prices[3]!, color: '#c08cff' },
  ],
  pricing: {
    'lower-side': 'lower-side', 'lower-end': 'ends', 'middle-side': 'middle-side', 'middle-end': 'ends', 'upper-side': 'upper',
  },
  occupancy: { provider: 'sample', seed, fill: 0.6 },
  demo: true,
});

const events: EventInput[] = [
  {
    id: 'arena-8888-concert', venueId: venue.id, mode: 'concert', layout: 'seated',
    name: { bg: 'Концерт със седящи места', en: 'Seated concert' },
    openSectors: [...frontOfStage, ...idsFor('seated')], currency: 'EUR',
    categories: CONCERT, pricing: concertPricing,
    occupancy: { provider: 'sample', seed: 8888, fill: 0.72 }, demo: true,
  },
  {
    id: 'arena-8888-concert-standing', venueId: venue.id, mode: 'concert', layout: 'standing',
    name: { bg: 'Концерт с правостоящи', en: 'Standing concert' },
    openSectors: [...frontOfStage, ...idsFor('standing')], currency: 'EUR',
    categories: [
      { id: 'standing', label: { bg: 'Правостоящи', en: 'Standing' }, amountCents: 8000, color: '#ff4055' },
      ...CONCERT.slice(1).map((c) => (c.id === 'lower' ? { ...c, label: { bg: 'Ниво 1', en: 'Level 1' } } : c)),
    ],
    pricing: {
      standing: 'standing', 'lower-side': 'lower', 'lower-end': 'opposite', 'middle-side': 'middle',
      'middle-end': 'middle-end', 'upper-side': 'upper',
    },
    occupancy: { provider: 'sample', seed: 8889, fill: 0.72 }, demo: true,
  },
  sport('basketball', 'arena-8888-basketball', { bg: 'Баскетболен мач', en: 'Basketball game' }, [4500, 3000, 2000, 1200], 8890),
  sport('volleyball', 'arena-8888-volleyball', { bg: 'Волейболен мач', en: 'Volleyball match' }, [4000, 2800, 1800, 1000], 8891),
  sport('ring', 'arena-8888-ring', { bg: 'Боксова вечер', en: 'Fight night' }, [9000, 6000, 4500, 2500], 8892),
];

mkdirSync('data/venues', { recursive: true });
mkdirSync('data/events', { recursive: true });
const save = (dir: string, o: { id: string }) =>
  writeFileSync(`data/${dir}/${o.id}.json`, compact(o) + '\n');
/** JSON с отстъпи, но точките и кратките обекти остават на един ред. */
function compact(o: unknown): string {
  return JSON.stringify(o, null, 2).replace(/\[\s+(-?[\d.]+),\s+(-?[\d.]+)(?:,\s+(-?[\d.]+))?\s+\]/g, (_, a, b, c) =>
    `[${[a, b, c].filter((x) => x !== undefined).join(', ')}]`);
}
save('venues', venue);
for (const e of events) save('events', e);
console.log(`${sectors.length} сектора, ${events.length} събития`);
