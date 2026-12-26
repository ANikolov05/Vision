import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { formatMoney, type Lang } from '../../src/i18n';
import type { EventConfig } from '../../src/schema';
import { bestInSector, buildSeatMap, rowAt, seatNumbers, type SeatMap, type SeatSector } from '../../src/seatmap';
import { sampleOccupancy } from '../../src/seats/SampleSeatProvider';
import { events, venueById } from '../unit/fixtures';

export type Step = 'overview' | 'sector' | 'seat' | 'chosen';

interface Fixtures {
  /** Очаквани грешки в конзолата. Всяка друга проваля теста. */
  allowErrors: (pattern: RegExp) => void;
}

/** Всеки тест следи и за грешки в конзолата, необработени изключения и заявки към чужди адреси. */
export const test = base.extend<Fixtures>({
  allowErrors: [
    async ({ page, baseURL }, use) => {
      const seen: string[] = [];
      const allowed: RegExp[] = [];
      page.on('console', (m) => {
        if (m.type() === 'error') seen.push(`${m.text()} (${m.location().url})`);
      });
      page.on('pageerror', (e) => seen.push(String(e)));
      const foreign: string[] = [];
      page.on('request', (r) => {
        const url = new URL(r.url());
        if (url.protocol.startsWith('http') && url.origin !== new URL(baseURL!).origin) foreign.push(r.url());
      });
      await use((pattern) => void allowed.push(pattern));
      expect(seen.filter((text) => !allowed.some((p) => p.test(text)))).toEqual([]);
      expect(foreign).toEqual([]);
    },
    { auto: true },
  ],
});

// Очакваното се смята от същите данни, които вижда браузърът, вместо да се преписва тук.

export interface Show {
  event: EventConfig;
  map: SeatMap;
  status: Uint8Array;
}

export function show(eventId: string): Show {
  const event = events.find((e) => e.id === eventId);
  if (!event) throw new Error(`Няма събитие ${eventId}`);
  const map = buildSeatMap(venueById(event.venueId), event.layout);
  return { event, map, status: sampleOccupancy(event, map) };
}

export const sectorOf = ({ map }: Show, id: string): SeatSector => map.sectors[map.sectorIndex.get(id)!]!;
export const isOpen = ({ event }: Show, id: string) => event.openSectors === 'all' || event.openSectors.includes(id);
export const openSectors = (s: Show) => s.map.sectors.filter((x) => isOpen(s, x.id));

export function centsIn(s: Show, id: string): number {
  const category = s.event.pricing[sectorOf(s, id).def.priceGroup];
  return s.event.categories.find((c) => c.id === category)!.amountCents;
}

export const money = (cents: number, lang: Lang = 'bg') => formatMoney(cents, lang);

/** Първият отворен сектор с места, в който има `n` съседни свободни. */
export function roomySector(s: Show, n: number): string {
  const found = openSectors(s).find((x) => x.numbered && bestInSector(s.map, s.status, x.index, n));
  if (!found) throw new Error(`Няма сектор с ${n} съседни места`);
  return found.id;
}

export interface Pair {
  sector: string;
  row: number;
  seats: [number, number];
}

/** Две съседни места, свободни в първото събитие, а във второто свободни или заети според `then`. */
export function pairAcross(from: Show, to: Show, then: 'free' | 'taken'): Pair {
  for (const sector of openSectors(from)) {
    if (!sector.numbered || !isOpen(to, sector.id)) continue;
    const other = sectorOf(to, sector.id);
    for (const row of sector.rows)
      for (let i = row.start; i < row.start + row.count - 1; i++) {
        const j = i - sector.start + other.start;
        const now = !from.status[i] && !from.status[i + 1];
        const later = !to.status[j] && !to.status[j + 1];
        const lost = Boolean(to.status[j] && to.status[j + 1]);
        if (now && (then === 'free' ? later : lost)) {
          const [a, b] = seatNumbers(from.map, [i, i + 1]);
          return { sector: sector.id, row: rowAt(from.map, i).label, seats: [a!, b!] };
        }
      }
  }
  throw new Error('Няма подходящи места');
}

// Страницата

export const picker = (page: Page) => page.locator('[data-seat-picker]');
export const stepPanel = (page: Page, step: Step) => page.getByTestId(`step-${step}`);
export const mode = (page: Page, name: string) => page.getByTestId(`mode-${name}`);

export async function expectStep(page: Page, step: Step): Promise<void> {
  await expect(picker(page)).toHaveAttribute('data-step', step);
  await expect(stepPanel(page, step)).toBeVisible();
}

export async function expectEvent(page: Page, id: string): Promise<void> {
  await expect(picker(page)).toHaveAttribute('data-event-id', id);
  await expect(picker(page)).not.toHaveAttribute('data-busy');
}

/** Чака компонентът да е готов и с очаквания изглед. */
export async function ready(page: Page, renderer: '3d' | '2d' = '3d'): Promise<void> {
  await expect(picker(page)).toHaveAttribute('data-ready', 'true');
  await expect(picker(page)).toHaveAttribute('data-renderer', renderer);
  await expect(page.locator('canvas')).toBeVisible({ visible: renderer === '3d' });
}

export async function open(page: Page, path: string, renderer: '3d' | '2d' = '3d'): Promise<void> {
  await page.goto(path);
  await ready(page, renderer);
}

/** Браузър без WebGL. */
export const disableWebGL = (page: Page) =>
  page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      return type.startsWith('webgl') ? null : Reflect.apply(original, this, [type, ...rest]);
    } as typeof original;
  });

/** Споделената гледка в адреса. null: параметъра го няма. */
export async function expectUrl(page: Page, expected: Record<string, unknown>): Promise<void> {
  await expect
    .poll(() => {
      const q = new URL(page.url()).searchParams;
      return Object.fromEntries(Object.keys(expected).map((k) => [k, q.get(k)]));
    })
    .toEqual(expected);
}

export const shareUrl = (event: string, p: Pair) =>
  `?event=${event}&sector=${p.sector}&row=${p.row}&seats=${p.seats.join('-')}`;

/** Бутон на стъпката: един и същ testid („back“) го има на няколко стъпки. */
export const button = (page: Page, step: Step, testid: string): Locator => stepPanel(page, step).getByTestId(testid);

/**
 * Докосва откритата част на залата, от средата навън, докато стъпката се смени.
 * Връща false, ако никоя точка не е сработила.
 */
export async function tapCanvas(page: Page, to: Step, touch: boolean): Promise<boolean> {
  const points = await page.locator('canvas').evaluate((canvas) => {
    const r = canvas.getBoundingClientRect();
    const out: { x: number; y: number; d: number }[] = [];
    for (let i = 1; i < 12; i++)
      for (let j = 1; j < 16; j++) {
        const [x, y] = [r.left + (r.width * i) / 12, r.top + (r.height * j) / 16];
        if (document.elementFromPoint(x, y) === canvas)
          out.push({ x, y, d: Math.hypot(x - r.left - r.width / 2, y - r.top - r.height / 2) });
      }
    return out.sort((a, b) => a.d - b.d);
  });
  for (const { x, y } of points) {
    if (touch) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
    if ((await picker(page).getAttribute('data-step')) === to) return true;
  }
  return false;
}

/** Придвижва фокуса само с клавиатурата. */
export async function tabTo(page: Page, target: Locator, key: 'Tab' | 'Shift+Tab' = 'Tab'): Promise<void> {
  for (let i = 0; i < 150; i++) {
    if ((await target.count()) && (await target.evaluate((el) => el === document.activeElement))) return;
    await page.keyboard.press(key);
  }
  await expect(target).toBeFocused();
}

export async function expectAccessible(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  const bad = violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => ({ id: v.id, nodes: v.nodes.map((n) => `${n.target.join(' ')}: ${n.failureSummary}`) }));
  expect(bad).toEqual([]);
}
