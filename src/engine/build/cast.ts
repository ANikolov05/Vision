import type { Mode } from '../../schema';
import type { SeatMap, SeatSector } from '../../seatmap';
import { noise } from '../core/math';
import type { FarColumn, PoseKind, Who } from '../people/format';

/** Празно място: никой не седи там. */
export const NOBODY = 255;

/**
 * Кой как изглежда. `share`: колко често се среща спрямо другите; плешивият и този с шапката са по-редки. `tone`: чии черти
 * стоят добре с тъмна кожа.
 */
const LOOKS: Record<Who, { share: number; tone: 'light' | 'any' | 'deep'; grey: number; top: 'plain' | 'pattern' | 'coat' }> = {
  f1: { share: 1.1, tone: 'light', grey: 0, top: 'plain' },
  f2: { share: 0.55, tone: 'deep', grey: 0, top: 'plain' },
  f3: { share: 1, tone: 'light', grey: 0.15, top: 'pattern' },
  f4: { share: 0.9, tone: 'light', grey: 0.6, top: 'coat' },
  f5: { share: 0.8, tone: 'light', grey: 0, top: 'pattern' },
  f6: { share: 1, tone: 'any', grey: 0.1, top: 'plain' },
  m1: { share: 1.2, tone: 'light', grey: 0, top: 'plain' },
  m2: { share: 0.55, tone: 'light', grey: 0.25, top: 'pattern' },
  m3: { share: 1, tone: 'light', grey: 0.6, top: 'coat' },
  m4: { share: 0.6, tone: 'deep', grey: 0, top: 'plain' },
  m5: { share: 0.9, tone: 'light', grey: 0, top: 'pattern' },
  m6: { share: 0.55, tone: 'any', grey: 0.05, top: 'coat' },
};

/** Колко често се среща всяка поза. Телефоните се раздават отделно, вж. `holdsPhone`. */
const POSES: Record<'concert' | 'sport', Partial<Record<string, number>>> = {
  concert: { relaxed: 2.6, lap: 2.8, forward: 2, hang: 2, clap: 2, cheer: 1.5 },
  sport: { relaxed: 4, lap: 4, forward: 3.4, hang: 3, clap: 0.9, cheer: 0.25 },
};
const POSES_STANDING: Partial<Record<string, number>> = { relaxed: 1.7, hang: 2, clap: 2.2, cheer: 2.4 };

/** Цвят и колко често се среща. Публиката е предимно в тъмно и приглушено, със светли и ярки петна. */
type Palette = readonly (readonly [hex: number, share: number])[];
const TOPS: Palette = [
  [0x212227, 17], [0x2c2e34, 9], [0x383b42, 7], [0x1d2638, 9], [0x2a3a5a, 5], [0x5b6068, 5], [0x8b8f94, 5], [0xe6e4de, 8], [0xd3ccbd, 4],
  [0x4d6684, 5], [0x7f9cbb, 3], [0x47503a, 4], [0x5d2230, 4], [0x8a6a4a, 3], [0xb09878, 3], [0x1f4a3a, 3], [0xa8282c, 3.4], [0xc78f2c, 1.6],
  [0x9a5a6e, 2], [0xc9a2a8, 1.6], [0x2f6f78, 2], [0x4a3258, 1.6], [0x2c5fa8, 2.4], [0xb5532c, 1.2],
];
const BOTTOMS: Palette = [
  [0x222328, 26], [0x283345, 18], [0x35476a, 16], [0x4c617f, 9], [0x33343a, 10], [0x6d6552, 5], [0x9a8c70, 4], [0x4a4438, 4], [0x7c8894, 2], [0x3b2a26, 2],
];
const HAIR: Palette = [
  [0x261d17, 18], [0x33241a, 30], [0x432c1c, 21], [0x5f4128, 12], [0x86643c, 6], [0xb39159, 6], [0x5a2418, 3], [0x6e2b2a, 1.2],
];
const GREY: Palette = [[0x8a8781, 4], [0xb7b4ae, 4], [0x605c57, 3], [0xd8d5cf, 1]];
const SKIN: Palette = [[0xe3b89c, 10], [0xd9a986, 16], [0xcf9b76, 16], [0xc48d67, 9], [0xeac6ae, 5], [0xb57c57, 4]];
const SKIN_DEEP: Palette = [[0x8d5a3b, 3], [0x6b4029, 3], [0x4c2d1e, 2], [0xb98159, 5], [0xc99470, 4]];
const SHOES: Palette = [[0x1a1a1c, 5], [0xd9d7d2, 4], [0x3f2c20, 3], [0x55585f, 2], [0x24304a, 1]];
const INNER: Palette = [[0xdedbd4, 5], [0x1c1d20, 4], [0x6f747b, 3], [0x7d2a30, 1], [0x32496b, 2]];
const LIGHT = 0xe4e0d6;

const totals = new Map<Palette, number>();
function pick(p: Palette, u: number): number {
  let total = totals.get(p);
  if (total === undefined) totals.set(p, (total = p.reduce((a, [, w]) => a + w, 0)));
  let at = u * total;
  for (let i = 0; i < p.length; i++) if ((at -= p[i]![1]) <= 0) return i;
  return p.length - 1;
}

const luma = (hex: number): number => (((hex >> 16) & 255) * 0.3 + ((hex >> 8) & 255) * 0.59 + (hex & 255) * 0.11) / 255;

/** Леко по-светъл или по-тъмен: две еднакви тениски пак не са един цвят. */
function vary(hex: number, k: number): number {
  const r = Math.min(255, Math.round((hex >> 16) * k));
  const g = Math.min(255, Math.round(((hex >> 8) & 255) * k));
  return (r << 16) | (g << 8) | Math.min(255, Math.round((hex & 255) * k));
}

/** 8 бита на канал в 5-6-5. */
export const pack565 = (hex: number): number => (((hex >> 19) & 31) << 11) | (((hex >> 10) & 63) << 5) | ((hex >> 3) & 31);

export interface Outfit {
  skin: number;
  hair: number;
  top: number;
  /** Втори цвят на горната дреха: шарка, маншети, яка. */
  trim: number;
  bottom: number;
  inner: number;
  shoe: number;
}

/** Цветовете на човек. Едно и също число дава един и същ човек. `not`: дрехи, които съседите вече носят. */
export function outfit(who: Who, id: number, not: readonly number[] = []): { colors: Outfit; topIndex: number } {
  const l = LOOKS[who];
  const r = (salt: number) => noise(id, salt);
  const skins = l.tone === 'deep' || (l.tone === 'any' && r(21) < 0.12) ? SKIN_DEEP : SKIN;
  const hair = r(22) < l.grey ? GREY[pick(GREY, r(23))]![0] : HAIR[pick(HAIR, r(23))]![0];
  let topIndex = 0;
  for (let k = 0; k < 10; k++) {
    topIndex = pick(TOPS, r(100 + k));
    if (!not.includes(topIndex)) break;
  }
  const top = vary(TOPS[topIndex]![0], 0.88 + 0.24 * r(24));
  const bold = l.top === 'pattern' && r(25) < 0.72;
  const trim = bold ? (luma(top) > 0.5 ? TOPS[pick(TOPS, r(26))]![0] : r(26) < 0.6 ? LIGHT : vary(top, 1.9)) : vary(top, luma(top) > 0.4 ? 0.8 : 1.35);
  return {
    topIndex,
    colors: {
      skin: vary(skins[pick(skins, r(27))]![0], 0.95 + 0.1 * r(28)),
      hair: vary(hair, 0.85 + 0.3 * r(29)),
      top, trim,
      bottom: vary(BOTTOMS[pick(BOTTOMS, r(36))]![0], 0.88 + 0.24 * r(37)),
      inner: INNER[pick(INNER, r(38))]![0],
      shoe: SHOES[pick(SHOES, r(39))]![0],
    },
  };
}

/** Четири числа на човек за шейдъра: кожа и коса, горе и долу, шарка и тениска, обувки и колона (вж. shaders/crowd.ts). */
export function packPerson(out: Uint32Array, at: number, c: Outfit, column: number, mirror: boolean, id: number): void {
  out[at * 4] = ((pack565(c.skin) << 16) | pack565(c.hair)) >>> 0;
  out[at * 4 + 1] = ((pack565(c.top) << 16) | pack565(c.bottom)) >>> 0;
  out[at * 4 + 2] = ((pack565(c.trim) << 16) | pack565(c.inner)) >>> 0;
  out[at * 4 + 3] = ((pack565(c.shoe) << 16) | (Math.floor(noise(id, 40) * 128) << 9) | (mirror ? 256 : 0) | column) >>> 0;
}

/** Държи ли човекът телефон: същите места светят като точки отдалеч. Не зависи от свалените фигури. */
export const holdsPhone = (seat: number, mode: Mode): boolean => noise(seat) > (mode === 'concert' ? 0.9 : 0.985);

/** Някои места са празни и при пълна зала; назад по правостоящия терен е по-рядко. */
export function isEmpty(seat: number, s: SeatSector, row: number): boolean {
  return noise(seat, 12) < (s.numbered ? 0.03 : 0.02 + 0.2 * (row / Math.max(1, s.rows.length)) ** 2);
}

export interface Cast {
  /** Колона в далечния атлас за всяко място или NOBODY. */
  column: Uint8Array;
  mirror: Uint8Array;
}

/**
 * Кой седи на всяко място. Човек и поза се теглят по жребий от номера на мястото, а от няколко тегления остава това,
 * което най-малко повтаря съседите. Затова няма редици от близнаци, а същата зала изглежда винаги еднакво.
 */
export function* castCrowd(map: SeatMap, mode: Mode, open: readonly boolean[], far: readonly FarColumn[]): Generator<void, Cast, void> {
  const column = new Uint8Array(map.count).fill(NOBODY);
  const mirror = new Uint8Array(map.count);
  const decks = {
    seat: deck(far, 'seat', POSES[mode === 'concert' ? 'concert' : 'sport']),
    stand: deck(far, 'stand', mode === 'concert' ? POSES_STANDING : POSES.sport),
  };
  for (const s of map.sectors) {
    if (!open[s.index]) continue;
    const { free, phones } = decks[s.numbered ? 'seat' : 'stand'];
    if (!free.length) continue;
    s.rows.forEach((row, r) => {
      const front = s.rows[r - 1];
      for (let k = 0; k < row.count; k++) {
        const seat = row.start + k;
        if (isEmpty(seat, s, r)) continue;
        const near = around(row, front, k).map((i) => column[i]!).filter((c) => c !== NOBODY);
        const from = phones.length && holdsPhone(seat, mode) ? phones : free;
        let c = NOBODY;
        for (let turn = 0, least = Infinity; turn < 12 && least > 0; turn++) {
          const next = draw(from, noise(seat, 80 + turn));
          const like = near.reduce((n, other) => n + (other === next ? 4 : far[other]!.who === far[next]!.who ? 1 : 0), 0);
          if (like < least) [least, c] = [like, next];
        }
        column[seat] = c;
        mirror[seat] = noise(seat, 60) < 0.5 ? 1 : 0;
      }
    });
    yield;
  }
  return { column, mirror };
}

/** Местата, с които човек се сравнява: трите отляво и петте пред него. */
export function around(row: { start: number; count: number }, front: { start: number; count: number } | undefined, k: number): number[] {
  const out: number[] = [];
  for (let d = 1; d <= Math.min(3, k); d++) out.push(row.start + k - d);
  if (front) {
    const f = Math.round(k + (front.count - row.count) / 2);
    for (let i = f - 2; i <= f + 2; i++) if (i >= 0 && i < front.count) out.push(front.start + i);
  }
  return out;
}

type Deck = { column: number; to: number }[];

function deck(far: readonly FarColumn[], kind: PoseKind, poses: Partial<Record<string, number>>): { free: Deck; phones: Deck } {
  const count = new Map<string, number>();
  for (const c of far) if (c.kind === kind) count.set(c.pose, (count.get(c.pose) ?? 0) + 1);
  const make = (weight: (c: FarColumn) => number): Deck => {
    let to = 0;
    return far.flatMap((c, column) => {
      const w = c.kind === kind ? weight(c) : 0;
      return w > 0 ? [{ column, to: (to += w) }] : [];
    });
  };
  return {
    // Делено на броя: ако за една поза има повече хора, тя не става по-честа.
    free: make((c) => (c.pose === 'phone' ? 0 : ((poses[c.pose] ?? 1) / Math.sqrt(count.get(c.pose)!)) * LOOKS[c.who].share)),
    phones: make((c) => (c.pose === 'phone' ? LOOKS[c.who].share : 0)),
  };
}

function draw(d: Deck, u: number): number {
  const at = u * d.at(-1)!.to;
  return d.find((x) => at < x.to)?.column ?? d.at(-1)!.column;
}

/** Цветовете на всички места, сектор по сектор; съседите не носят еднакво. */
export function* dressCrowd(map: SeatMap, cast: Cast, far: readonly FarColumn[], out: Uint32Array): Generator<void, void, void> {
  const tops = new Uint8Array(map.count).fill(255);
  for (const s of map.sectors) {
    s.rows.forEach((row, r) => {
      for (let k = 0; k < row.count; k++) {
        const seat = row.start + k;
        const c = cast.column[seat]!;
        if (c === NOBODY) {
          out[seat * 4 + 3] = NOBODY;
          continue;
        }
        const { colors, topIndex } = outfit(far[c]!.who, seat, around(row, s.rows[r - 1], k).map((i) => tops[i]!));
        tops[seat] = topIndex;
        packPerson(out, seat, colors, c, cast.mirror[seat] === 1, seat);
      }
    });
    yield;
  }
}
