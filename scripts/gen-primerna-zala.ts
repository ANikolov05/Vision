/**
 * Измислена овална зала в data/venues/primerna-zala.json и събитията към нея: пример как
 * изглежда продуктът с друга форма, други цветове и друга номерация. Пусни `pnpm gen:primerna`.
 *
 * Планът е овал от дванадесет дъги. Стените, пътеките и секторите са негови успоредни
 * отмествания, затова съседните сектори имат общ ръб и не се застъпват.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import type { EventInput, Mode, Pt, VenueInput } from '../src/schema';

type SectorInput = VenueInput['sectors'][number];
type StandId = 'north' | 'east' | 'south' | 'west';
const r3 = (n: number) => Math.round(n * 1000) / 1000 + 0;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Полуоси на терена, радиус на ъглите и ъгъл, който заема половината дълга или къса страна. */
const HALF_W = 13.4;
const HALF_L = 22;
const CORNER_R = 7;
const SIDE = 10;
const END = 15;
/** Деления: по 5 сектора на дълга страна, 3 на къса и 3 на ъгъл, общо 28 на ниво. */
const DIVISIONS = { side: 5, end: 3, corner: 3 };

/** Радиусите на дългите и късите дъги, при които овалът е гладък в точките на преливане. */
const [sideR, endR] = (() => {
  const [ca, sa, cb, sb] = [Math.cos(rad(SIDE)), Math.sin(rad(SIDE)), Math.cos(rad(END)), Math.sin(rad(END))];
  // sideR(ca − 1) − endR·sb = CORNER_R(ca − sb) − HALF_W;  sideR·sa + endR(1 − cb) = HALF_L + CORNER_R(sa − cb)
  const [a, b, e] = [ca - 1, -sb, CORNER_R * (ca - sb) - HALF_W];
  const [c, d, f] = [sa, 1 - cb, HALF_L + CORNER_R * (sa - cb)];
  const det = a * d - b * c;
  return [(e * d - b * f) / det, (a * f - e * c) / det];
})();

interface Rib {
  p: Pt;
  /** Нормала навън от терена. */
  n: Pt;
}
/** Радиалните граници между секторите, по часовниковата стрелка от средата на северната страна. */
const ribs: Rib[] = [];
const quarter = (sx: number, sz: number, corner: Pt): Rib[] => {
  // Ъгълът е от оста z (къса страна) към оста x (дълга страна) в първи квадрант.
  const angles: number[] = [];
  for (let i = 0; i < DIVISIONS.end; i++) angles.push((-1 + (2 * i) / DIVISIONS.end) * END);
  for (let i = 0; i < DIVISIONS.corner; i++) angles.push(END + ((90 - END - SIDE) * i) / DIVISIONS.corner);
  for (let i = 0; i <= DIVISIONS.side; i++) angles.push(90 - SIDE + (2 * SIDE * i) / DIVISIONS.side);
  return angles
    .filter((a) => a > 0 && a <= 90 + 1e-9)
    .map((deg) => {
      const n: Pt = [Math.sin(rad(deg)), Math.cos(rad(deg))];
      const [c, r]: [Pt, number] =
        deg <= END ? [[0, HALF_L - endR], endR] : deg < 90 - SIDE ? [corner, CORNER_R] : [[HALF_W - sideR, 0], sideR];
      return { p: [sx * (c[0] + r * n[0]), sz * (c[1] + r * n[1])], n: [sx * n[0], sz * n[1]] } as Rib;
    });
};
{
  const corner: Pt = [(endR - CORNER_R) * Math.sin(rad(END)), HALF_L - endR + (endR - CORNER_R) * Math.cos(rad(END))];
  // По посока на часовниковата стрелка: север → изток → юг → запад. z расте на юг.
  const ne = quarter(1, -1, corner);
  const se = quarter(1, 1, corner).reverse();
  const sw = quarter(-1, 1, corner);
  const nw = quarter(-1, -1, corner).reverse();
  ribs.push(...ne, ...se, ...sw, ...nw);
}
const COUNT = ribs.length;
const at = (i: number, offset: number): Pt => {
  const { p, n } = ribs[((i % COUNT) + COUNT) % COUNT]!;
  return [r3(p[0] + n[0] * offset), r3(p[1] + n[1] * offset)];
};
const ringAt = (offset: number): Pt[] => ribs.map((_, i) => at(i, offset));

const ROW = 0.85;
const LOWER = { rows: 9, baseHeight: 0.7, rise: 0.4, from: 0.3 };
/** Обходна пътека между двете нива. */
const WALKWAY = 1.5;
const lowerBack = LOWER.from + LOWER.rows * ROW;
const UPPER = { rows: 7, baseHeight: 5, rise: 0.48, from: lowerBack + WALKWAY };
const upperBack = UPPER.from + UPPER.rows * ROW;

const STAGE = { z: -16.6, depth: 9, width: 15 };
const sectors: SectorInput[] = [];
/** Зад сцената или встрани от нея: оттам тя не се вижда. */
const behindStage = new Set<string>();

// Сектор 101 е в средата на северната трибуна, номерата вървят по часовниковата стрелка.
// Местата растат в същата посока, а за седналия в тях това е отдясно наляво.
for (const [level, tier, t] of [[1, 'lower', LOWER], [2, 'upper', UPPER]] as const)
  for (let k = 0; k < COUNT; k++) {
    const id = String(level * 100 + k + 1);
    const [i, j] = [k - 1, k];
    const back = t.from + t.rows * ROW;
    const points: [Pt, Pt, Pt, Pt] = [at(j, t.from), at(i, t.from), at(i, back), at(j, back)];
    // По 7 сектора на страна: къса 2 + 3 + 2, дълга 1 + 5 + 1.
    const stand: StandId = (['north', 'east', 'south', 'west'] as const)[Math.floor(((k + 3) % COUNT) / 7)]!;
    const long = stand === 'east' || stand === 'west';
    sectors.push({
      id, stand, tier, priceGroup: `${tier}-${long ? 'side' : 'end'}`,
      baseHeight: t.baseHeight, rise: t.rise,
      shape: {
        kind: 'seats', points, rows: t.rows, reverseSeats: true,
        // Изходи към терена при първите сектори до ъглите.
        ...(level === 1 && long && (k + 3) % 7 % 6 === 1 ? { notchRows: 2, notchInset: 0.9 } : {}),
      },
      ...(tier === 'upper' ? { ledFascia: true } : {}),
    });
    const z = points.reduce((sum, p) => sum + p[1], 0) / 4;
    if (z < STAGE.z + STAGE.depth / 2 + 1.5) behindStage.add(id);
  }

type FloorSeat = { layout: 'seated' | 'ring'; group: string; rows: number };
/** Блок на терена. Първият ред е към `towards`. */
function block(id: string, x: [number, number], z: [number, number], towards: '-z' | '+z' | '-x' | '+x', o: FloorSeat) {
  const [x0, x1] = x;
  const [z0, z1] = z;
  const points = {
    '-z': [[x0, z0], [x1, z0], [x1, z1], [x0, z1]],
    '+z': [[x1, z1], [x0, z1], [x0, z0], [x1, z0]],
    '-x': [[x0, z1], [x0, z0], [x1, z0], [x1, z1]],
    '+x': [[x1, z0], [x1, z1], [x0, z1], [x0, z0]],
  }[towards] as [Pt, Pt, Pt, Pt];
  sectors.push({
    id, stand: 'floor', tier: 'floor', priceGroup: o.group, layouts: [o.layout],
    shape: { kind: 'seats', points, rows: o.rows, seatPitch: 0.52, rowInset: 0.05 },
  });
}

// Партер при концерт: три колони и две дълбочини, пултът е зад тях.
const COLUMNS: [number, number][] = [[-9.9, -4.5], [-3.3, 3.3], [4.5, 9.9]];
COLUMNS.forEach((x, i) => {
  block(`P${i + 1}`, x, [-9.2, -0.6], '-z', { layout: 'seated', group: 'floor-front', rows: 10 });
  block(`P${i + 4}`, x, [1, 9.6], '-z', { layout: 'seated', group: 'floor', rows: 10 });
});
sectors.push({
  id: 'GA', stand: 'floor', tier: 'floor', priceGroup: 'standing', layouts: ['standing'],
  shape: { kind: 'standing', points: [[-9.9, -9.2], [9.9, -9.2], [9.9, 9.6], [-9.9, 9.6]], spacing: 0.75 },
});
// Около ринга: по два блока от четирите страни, пътеките водят към ъглите и средите.
const SIDES: [number, number][] = [[-6.2, -0.7], [0.7, 6.2]];
SIDES.forEach((s, i) => {
  const o: FloorSeat = { layout: 'ring', group: 'ringside', rows: 6 };
  const flipped: [number, number] = [-s[1], -s[0]];
  block(`R${i + 1}`, s, [-12.1, -6.7], '+z', { ...o });
  block(`R${i + 3}`, [6.7, 11.2], s, '-x', { ...o, rows: 5 });
  block(`R${i + 5}`, flipped, [6.7, 12.1], '-z', { ...o });
  block(`R${i + 7}`, [-11.2, -6.7], flipped, '+x', { ...o, rows: 5 });
});

const wall = lowerBack + WALKWAY - 0.25;
const front = ringAt(wall);
const extent = (axis: 0 | 1) => r3(2 * Math.max(...front.map((p) => Math.abs(p[axis]))));

const venue: VenueInput = {
  id: 'primerna-zala',
  name: { bg: 'Примерна зала', en: 'Sample Hall' },
  units: 'm',
  floor: { center: [0, 0], width: extent(0), depth: extent(1) },
  courtAxis: 'z',
  shell: {
    front,
    back: ringAt(upperBack + 0.25),
    outer: ringAt(upperBack + 3.2),
    frontWall: UPPER.baseHeight,
    concourse: r3(UPPER.baseHeight + UPPER.rise * UPPER.rows),
    roof: 17,
    // Покривът е леко извит: по-висок над късите страни.
    rim: ribs.map(({ n }) => Math.round((11.5 + 2.5 * n[1] ** 2) * 100) / 100),
    flare: 1.03,
  },
  stage: {
    center: [0, STAGE.z], facing: '+z', width: STAGE.width, depth: STAGE.depth, height: 1.6,
    focusHeight: 5, trussHeight: 12.5, fohDistance: 24.5,
    screens: [
      { width: 13, height: 6.4, at: [0, 6.2, 8.5], turn: 0 },
      { width: 4.6, height: 5.8, at: [-13.7, 7.6, 1.6], turn: 22 },
      { width: 4.6, height: 5.8, at: [13.7, 7.6, 1.6], turn: -22 },
    ],
  },
  exterior: { cityLights: 260 },
  stands: [
    { id: 'north', name: { bg: 'Северна трибуна', en: 'North stand' } },
    { id: 'east', name: { bg: 'Източна трибуна', en: 'East stand' } },
    { id: 'south', name: { bg: 'Южна трибуна', en: 'South stand' } },
    { id: 'west', name: { bg: 'Западна трибуна', en: 'West stand' } },
    { id: 'floor', name: { bg: 'Партер', en: 'Floor' } },
  ],
  sectors,
  theme: {
    primary: '#f2b544', onPrimary: '#1b1304',
    washA: '#3d74ff', washB: '#ffb84d', spotA: '#35c4e8', spotB: '#ffa14a', led: '#3f86ff',
    floor: '#1f262e', wall: '#3d4854', steps: '#626e7b',
    courtFloor: '#a87e50', courtSurround: '#1f5e57',
  },
  approximate: false,
  fictional: true,
  sourceNote: {
    bg: 'Залата е измислена за демонстрация. Няма такова място.',
    en: 'This hall was invented for the demo. No such place exists.',
  },
};

const stands = sectors.filter((s) => s.tier !== 'floor').map((s) => s.id);
const open = (layout: 'seated' | 'standing') => [
  ...stands.filter((id) => !behindStage.has(id)),
  ...sectors.filter((s) => s.layouts?.includes(layout)).map((s) => s.id),
];

const COLOR = { floor: '#ff6f61', front: '#ffb52e', side: '#35c9a5', end: '#4d9dff', upper: '#b58cff', upperEnd: '#e887c8' };
type Category = EventInput['categories'][number];
const cat = (id: string, bg: string, en: string, amountCents: number, color: string): Category =>
  ({ id, label: { bg, en }, amountCents, color });

const STANDS_CONCERT: Category[] = [
  cat('lower-side', 'Долно ниво, отстрани', 'Lower tier, sides', 5800, COLOR.side),
  cat('lower-end', 'Долно ниво, срещу сцената', 'Lower tier, facing the stage', 5200, COLOR.end),
  cat('upper-side', 'Горно ниво, отстрани', 'Upper tier, sides', 3200, COLOR.upper),
  cat('upper-end', 'Горно ниво, срещу сцената', 'Upper tier, facing the stage', 2800, COLOR.upperEnd),
];
/** Групите на трибуните се казват като категориите си. */
const own = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, id]));
const STAND_GROUPS = ['lower-side', 'lower-end', 'upper-side', 'upper-end'];

const sport = (mode: Exclude<Mode, 'concert'>, name: EventInput['name'], prices: readonly number[], seed: number): EventInput => {
  const ring = mode === 'ring';
  return {
    id: `${venue.id}-${mode}`, venueId: venue.id, name, mode, layout: ring ? 'ring' : 'court',
    openSectors: 'all', currency: 'EUR',
    categories: [
      ...(ring ? [cat('ringside', 'Места до ринга', 'Ringside', 8500, COLOR.floor)] : []),
      cat('lower-side', 'Долно ниво, дълга страна', 'Lower tier, sideline', prices[0]!, COLOR.side),
      cat('lower-end', 'Долно ниво, къса страна', 'Lower tier, ends', prices[1]!, COLOR.end),
      cat('upper-side', 'Горно ниво, дълга страна', 'Upper tier, sideline', prices[2]!, COLOR.upper),
      cat('upper-end', 'Горно ниво, къса страна', 'Upper tier, ends', prices[3]!, COLOR.upperEnd),
    ],
    pricing: own(...(ring ? ['ringside'] : []), ...STAND_GROUPS),
    occupancy: { provider: 'sample', seed, fill: ring ? 0.68 : 0.55 },
    demo: true,
  };
};

const events: EventInput[] = [
  {
    id: 'primerna-zala-concert', venueId: venue.id, mode: 'concert', layout: 'seated',
    name: { bg: 'Концерт със седящи места', en: 'Seated concert' },
    openSectors: open('seated'), currency: 'EUR',
    categories: [
      cat('floor-front', 'Партер отпред', 'Front floor', 9000, COLOR.floor),
      cat('floor', 'Партер', 'Floor', 7200, COLOR.front),
      ...STANDS_CONCERT,
    ],
    pricing: own('floor-front', 'floor', ...STAND_GROUPS),
    occupancy: { provider: 'sample', seed: 4101, fill: 0.7 }, demo: true,
  },
  {
    id: 'primerna-zala-concert-standing', venueId: venue.id, mode: 'concert', layout: 'standing',
    name: { bg: 'Концерт с правостоящи', en: 'Standing concert' },
    openSectors: open('standing'), currency: 'EUR',
    categories: [cat('standing', 'Правостоящи', 'Standing', 4800, COLOR.floor), ...STANDS_CONCERT],
    pricing: own('standing', ...STAND_GROUPS),
    occupancy: { provider: 'sample', seed: 4102, fill: 0.7 }, demo: true,
  },
  sport('basketball', { bg: 'Баскетболен мач', en: 'Basketball game' }, [2600, 1800, 1500, 900], 4103),
  sport('volleyball', { bg: 'Волейболен мач', en: 'Volleyball match' }, [2400, 1600, 1400, 800], 4104),
  sport('ring', { bg: 'Боксова вечер', en: 'Fight night' }, [5500, 4800, 3000, 2600], 4105),
];

mkdirSync('data/venues', { recursive: true });
mkdirSync('data/events', { recursive: true });
/** JSON с отстъпи, но точките и кратките списъци от числа остават на един ред. */
const compact = (o: unknown) =>
  JSON.stringify(o, null, 2).replace(/\[\s+(-?[\d.]+),\s+(-?[\d.]+)(?:,\s+(-?[\d.]+))?\s+\]/g, (_, a, b, c) =>
    `[${[a, b, c].filter((x) => x !== undefined).join(', ')}]`);
const save = (dir: string, o: { id: string }) => writeFileSync(`data/${dir}/${o.id}.json`, compact(o) + '\n');
save('venues', venue);
for (const e of events) save('events', e);
console.log(`${sectors.length} сектора, ${events.length} събития`);
