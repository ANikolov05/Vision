import { z } from 'zod';
import { FloorLayout, Hex, Localized, Pt, Slug } from './common';

const positive = z.number().positive();

/**
 * Сектор с места. `points` е [преден A, преден B, заден B, заден A]: предният ръб е този
 * към терена, редовете се интерполират от предния към задния. Извита трибуна се описва
 * с няколко съседни сектора.
 */
const SeatedShape = z.strictObject({
  kind: z.literal('seats'),
  points: z.tuple([Pt, Pt, Pt, Pt]),
  rows: z.number().int().positive(),
  /** Разстояние между центровете на две съседни места, м. */
  seatPitch: positive.default(0.54),
  /** Празно място в двата края на реда (стълби), м. */
  rowInset: z.number().min(0).default(0.55),
  /** Първите N реда са по-къси с `notchInset` от всяка страна (изходи от вомитория). */
  notchRows: z.number().int().min(0).default(0),
  notchInset: z.number().min(0).default(1.1),
  firstRow: z.number().int().min(0).default(1),
  firstSeat: z.number().int().min(0).default(1),
  /** true: номерата растат от B към A вместо от A към B. */
  reverseSeats: z.boolean().default(false),
});

/** Зона за правостоящи: четириъгълник без номерирани места. Капацитетът идва от плътността. */
const StandingShape = z.strictObject({
  kind: z.literal('standing'),
  points: z.tuple([Pt, Pt, Pt, Pt]),
  /** Отстояние между зрителите, м. Определя и примерния капацитет. */
  spacing: positive.default(0.7),
});

export const Sector = z.strictObject({
  id: z.string().regex(/^[A-Za-zА-Яа-я0-9]+([.-][A-Za-zА-Яа-я0-9]+)*$/),
  /** Трибуна или зона, по която секторите се групират в списъка. Сочи към `stands[].id`. */
  stand: z.string().min(1),
  tier: z.enum(['floor', 'lower', 'middle', 'upper']),
  /** Събитието свързва тази група с ценова категория. */
  priceGroup: z.string().min(1),
  shape: z.discriminatedUnion('kind', [SeatedShape, StandingShape]),
  /** Височина на първия ред над терена, м. */
  baseHeight: z.number().min(0).default(0),
  /** Издигане на всеки следващ ред, м. */
  rise: z.number().min(0).default(0),
  /** Светеща лента по предния ръб на трибуната. */
  ledFascia: z.boolean().default(false),
  /** Само за сектори на терена: при кои подредби съществуват. Трибуните го пропускат. */
  layouts: z.array(FloorLayout).min(1).optional(),
  approximate: z.boolean().default(false),
});
export type Sector = z.infer<typeof Sector>;

const Shell = z.strictObject({
  /** Три пръстена с еднакъв брой върхове: ръб на терена, гръб на трибуните, външна стена. */
  front: z.array(Pt).min(3),
  back: z.array(Pt).min(3),
  outer: z.array(Pt).min(3),
  /** Височина на бордовата стена около терена. */
  frontWall: positive,
  /** Кота на горния обход зад трибуните. */
  concourse: positive,
  /** Кота на тавана отвътре. */
  roof: positive,
  /** Кота на външния ръб при всеки връх. */
  rim: z.array(positive).min(3),
  /** Колко се разширява фасадата в основата спрямо `outer`. 1 = отвесна. */
  flare: z.number().min(1).max(1.5).default(1.1),
  trusses: z.boolean().default(true),
});

const Stage = z.strictObject({
  /** Център на сцената в план. */
  center: Pt,
  /** Посока от сцената към публиката. */
  facing: z.enum(['+x', '-x', '+z', '-z']),
  /** Ширина (успоредно на предния ръб) и дълбочина, м. */
  width: positive,
  depth: positive,
  height: positive,
  /** Височина на точката, към която гледа камерата. */
  focusHeight: positive.default(6),
  trussHeight: positive.default(15),
  /** Пулт за звук и светлина: разстояние от предния ръб на сцената, м. */
  fohDistance: positive.optional(),
  screens: z
    .array(
      z.strictObject({
        width: positive,
        height: positive,
        /** Локални координати: [надясно от центъра, височина на центъра, навътре от предния ръб]. */
        at: z.tuple([z.number(), z.number(), z.number()]),
        /** Завъртане към публиката в градуси. */
        turn: z.number().default(0),
      }),
    )
    .default([]),
});
export type Stage = z.infer<typeof Stage>;

const Theme = z.strictObject({
  /** Водещ цвят за бутони и акценти в интерфейса; текстът върху него е `onPrimary`. */
  primary: Hex,
  onPrimary: Hex.default('#ffffff'),
  /** Четирите цвята на шоу осветлението и основният цвят на LED екрана. */
  washA: Hex.default('#ff3842'),
  washB: Hex.default('#ff9e52'),
  spotA: Hex.default('#ff2933'),
  spotB: Hex.default('#4099ff'),
  led: Hex.default('#ff1424'),
  /** Материали в залата. */
  floor: Hex.default('#26232c'),
  wall: Hex.default('#4a4552'),
  steps: Hex.default('#6d6876'),
  courtFloor: Hex.default('#b98a55'),
  courtSurround: Hex.default('#2f4a63'),
});

/** Файл от същия сайт, получен от tools/surroundings. */
const Asset = z.string().regex(/^\/[\w./-]+$/, 'Път от корена на сайта, без друг адрес');

/** Квадратна снимка, север нагоре, в метри от центъра на залата: западен ръб, северен ръб, страна. */
const AerialPhoto = z.strictObject({
  west: z.number(),
  north: z.number(),
  size: positive,
  /** За телефон и за голям екран. */
  low: Asset,
  high: Asset,
});

/**
 * Истинската околност: въздушна снимка и сгради. Прави се от tools/surroundings и не се пише на ръка.
 * Без нея, или ако файловете не се заредят, около залата е условен нощен град.
 */
export const Surroundings = z.strictObject({
  /** На колко градуса от изток към север сочи оста +x на залата. */
  turn: z.number().min(-360).max(360),
  /** Подробна снимка около залата и по-груба до хоризонта. */
  near: AerialPhoto,
  far: AerialPhoto,
  /** Карта на уличните лампи (R), сенките до сградите (G) и платното (B) по осите на залата; `half` е половината ѝ страна в метри. */
  light: z.strictObject({ src: Asset, half: positive }),
  /** Сгради, пътища, лампи и дървета; форматът е описан в tools/surroundings/README.md. */
  model: Asset,
  /** Задължителните надписи за източниците. `short` се вижда винаги, `label` и връзката към лиценза при отваряне. */
  credits: z
    .array(z.strictObject({ short: Localized, label: Localized, href: z.url({ protocol: /^https$/ }), license: z.url({ protocol: /^https$/ }) }))
    .min(1),
  /** Височини на сгради са пресметнати по етажи или предположени. Показва се в интерфейса. */
  approximateHeights: z.boolean().default(true),
});
export type Surroundings = z.infer<typeof Surroundings>;

export const Venue = z
  .strictObject({
    id: Slug,
    name: Localized,
    city: Localized.optional(),
    /** Размерите са в метри, осите: x и z в план, y нагоре. */
    units: z.literal('m'),
    floor: z.strictObject({ center: Pt, width: positive, depth: positive }),
    /** По коя ос е дългата страна на игрището. */
    courtAxis: z.enum(['x', 'z']).default('x'),
    shell: Shell,
    stage: Stage,
    exterior: z
      .strictObject({
        cityLights: z.number().int().min(0).max(4000).default(0),
        /** Булевард край залата: разстояние по x от центъра. */
        roadX: z.number().optional(),
        surroundings: Surroundings.optional(),
      })
      .default({ cityLights: 0 }),
    stands: z.array(z.strictObject({ id: z.string().min(1), name: Localized })).min(1),
    sectors: z.array(Sector).min(1),
    theme: Theme,
    logo: z.strictObject({ src: z.string().min(1), alt: Localized }).optional(),
    /** Размерите или секторите не са потвърдени от залата. Показва се в интерфейса. */
    approximate: z.boolean().default(false),
    /** Залата е измислена за демонстрация. Показва се в интерфейса. */
    fictional: z.boolean().default(false),
    /** Откъде идват числата. */
    sourceNote: Localized.optional(),
  })
  .superRefine((v, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });

    const n = v.shell.front.length;
    for (const key of ['back', 'outer', 'rim'] as const) {
      if (v.shell[key].length !== n)
        issue(['shell', key], `Трябва да има ${n} върха като shell.front, а има ${v.shell[key].length}`);
    }

    const stands = new Set(v.stands.map((s) => s.id));
    const seen = new Set<string>();
    v.sectors.forEach((s, i) => {
      if (seen.has(s.id)) issue(['sectors', i, 'id'], `Повтарящ се сектор ${s.id}`);
      seen.add(s.id);
      if (!stands.has(s.stand)) issue(['sectors', i, 'stand'], `Няма трибуна „${s.stand}“ в stands`);
      if (s.tier === 'floor' && !s.layouts)
        issue(['sectors', i, 'layouts'], 'Сектор на терена трябва да каже при кои подредби съществува');
      if (s.tier !== 'floor' && s.layouts)
        issue(['sectors', i, 'layouts'], 'layouts е само за сектори на терена');
      if (Math.abs(area(s.shape.points)) < 1)
        issue(['sectors', i, 'shape', 'points'], 'Полигонът на сектора е почти без площ');
    });
  });
export type Venue = z.infer<typeof Venue>;
export type VenueInput = z.input<typeof Venue>;

function area(pts: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}
