import { expect, test, type Frame, type Page } from '@playwright/test';
import { buildSeatMap } from '../../src/seatmap';
import { sampleOccupancy } from '../../src/seats/SampleSeatProvider';
import { events, venueById } from '../unit/fixtures';

/** Един сървър, два произхода: 127.0.0.1 е в EMBED_ALLOWED_ORIGINS (виж playwright.config.ts), localhost не е. */
const HOST_PORT = process.env.EMBED_HOST_PORT ?? '4410';
const ALLOWED = `http://127.0.0.1:${HOST_PORT}`;
const FORBIDDEN = `http://localhost:${HOST_PORT}`;
const EVENT = 'arena-8888-concert';

interface Received {
  origin: string;
  fromFrame: boolean;
  data: { source: string; version: number; type: string; payload: Record<string, unknown> };
}
declare global {
  interface Window {
    received: Received[];
    send(data: unknown, targetOrigin: string): void;
  }
}

/** Без WebGL компонентът минава на 2D: същият път за избор, но без бавното софтуерно рисуване. */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      return type.startsWith('webgl') ? null : Reflect.apply(original, this, [type, ...rest]);
    } as typeof original;
  });
});

const received = (page: Page, type?: string) =>
  page.evaluate((t) => window.received.filter((m) => !t || m.data?.type === t), type);
const send = (page: Page, origin: string, type: string, payload: unknown) =>
  page.evaluate(([o, t, p]) => window.send({ source: 'gledka', version: 1, type: t, payload: p }, o as string), [
    origin,
    type,
    payload,
  ] as const);

function hostUrl(host: string, embed: string) {
  return `${host}/?src=${encodeURIComponent(embed)}`;
}

async function openEmbed(page: Page, baseURL: string, event = EVENT): Promise<Frame> {
  await page.goto(hostUrl(ALLOWED, `${baseURL}/embed/${event}?parent=${encodeURIComponent(ALLOWED)}`));
  await expect.poll(() => received(page, 'ready').then((m) => m.length)).toBe(1);
  return page.frames().find((f) => f.url().includes('/embed/'))!;
}

test('разрешен сайт получава избора в точния формат', async ({ page, baseURL }) => {
  const frame = await openEmbed(page, baseURL!);
  const origin = new URL(baseURL!).origin;
  const [ready] = await received(page, 'ready');
  expect(ready).toEqual({
    origin,
    fromFrame: true,
    data: {
      source: 'gledka',
      version: 1,
      type: 'ready',
      payload: { eventId: EVENT, venueId: 'arena-8888', renderer: '2d' },
    },
  });

  await frame.getByTestId('sector-select').selectOption('A.1.3');
  await frame.getByTestId('best').click();
  await frame.getByTestId('confirm').click();
  await expect.poll(() => received(page, 'selection').then((m) => m.length)).toBe(1);

  const [selection] = await received(page, 'selection');
  expect(selection!.origin).toBe(origin);
  const p = selection!.data.payload as {
    row: number;
    seats: number[];
    quantity: number;
    price: { perSeatCents: number; totalCents: number };
  };
  expect(Object.keys(p).sort()).toEqual(
    ['demo', 'eventId', 'price', 'quantity', 'row', 'seats', 'sector', 'trigger', 'venueId'],
  );
  expect(p).toMatchObject({
    eventId: EVENT,
    venueId: 'arena-8888',
    sector: 'A.1.3',
    demo: true,
    trigger: 'user',
    price: { currency: 'EUR', categoryId: 'lower', perSeatCents: 9500 },
  });
  expect(p.row).toBeGreaterThan(0);
  expect(p.seats).toHaveLength(p.quantity);
  expect(p.seats.every(Number.isInteger)).toBe(true);
  expect(p.price.totalCents).toBe(9500 * p.quantity);

  // Същият избор може да се върне в рамката с команда.
  await send(page, origin, 'select', { sector: 'A.1.3', row: p.row, seats: p.seats });
  await expect.poll(() => received(page, 'selection').then((m) => m.at(-1)!.data.payload)).toEqual({
    ...p,
    trigger: 'host',
  });

  // Заето място: рамката показва гледката, но не го връща като избор.
  const event = events.find((e) => e.id === EVENT)!;
  const map = buildSeatMap(venueById(event.venueId), event.layout);
  const status = sampleOccupancy(event, map);
  const sector = map.sectors[map.sectorIndex.get('A.1.3')!]!;
  const taken = sector.rows.flatMap((r) =>
    Array.from({ length: r.count }, (_, k) => r.start + k)
      .filter((i) => status[i] === 1)
      .map((i) => ({ row: r.label, seat: map.numberOf[i]! })),
  )[0]!;
  await send(page, origin, 'select', { sector: 'A.1.3', row: taken.row, seats: [taken.seat] });
  await expect
    .poll(() => received(page, 'error').then((m) => m.at(-1)?.data.payload.code))
    .toBe('unavailable');

  await send(page, origin, 'clear', {});
  await expect.poll(() => received(page, 'cleared').then((m) => m.at(-1)?.data.payload)).toEqual({ eventId: EVENT });

  await send(page, origin, 'setEvent', { eventId: 'arena-8888-ring' });
  await expect
    .poll(() => received(page, 'event').then((m) => m.at(-1)?.data.payload))
    .toEqual({ eventId: 'arena-8888-ring', mode: 'ring' });
  await send(page, origin, 'setEvent', { eventId: 'nyama-takova' });
  await expect
    .poll(() => received(page, 'error').then((m) => m.at(-1)?.data.payload.code))
    .toBe('unknown_event');
});

test('чужди съобщения не стигат до избора', async ({ page, baseURL }) => {
  const frame = await openEmbed(page, baseURL!);
  const origin = new URL(baseURL!).origin;
  const before = (await received(page)).length;

  // Правилен произход, но друг прозорец: рамка до нашата.
  await page.evaluate((target) => {
    const other = document.createElement('iframe');
    document.body.append(other);
    const script = other.contentDocument!.createElement('script');
    script.textContent = `parent.frames[0].postMessage({source:'gledka',version:1,type:'clear',payload:{}}, ${JSON.stringify(target)})`;
    other.contentDocument!.body.append(script);
  }, origin);
  await frame.evaluate((good) => {
    const data = { source: 'gledka', version: 1, type: 'clear', payload: {} };
    // Правилен прозорец, но друг произход.
    window.dispatchEvent(new MessageEvent('message', { data, origin: 'https://evil.example', source: window.parent }));
    // Самата рамка.
    window.dispatchEvent(new MessageEvent('message', { data, origin: good, source: window }));
  }, ALLOWED);
  // Чужд формат от правилната страница.
  await page.evaluate((o) => window.send({ hello: 'world' }, o), origin);

  // Контролно съобщение: пристига след горните, значи те вече са подминати.
  await send(page, origin, 'nepoznato', {});
  await expect.poll(() => received(page).then((m) => m.length)).toBe(before + 1);
  expect((await received(page)).at(-1)!.data).toMatchObject({ type: 'error', payload: { code: 'unknown_type' } });
});

for (const [name, query] of [
  ['без parent', ''],
  ['със собствения си адрес', `?parent=${encodeURIComponent(FORBIDDEN)}`],
  ['с чужд разрешен адрес', `?parent=${encodeURIComponent(ALLOWED)}`],
] as const)
  test(`неразрешен сайт не може да вгради рамката: ${name}`, async ({ page, baseURL }) => {
    const blocked = page.waitForEvent('console', (m) => m.text().includes('frame-ancestors'));
    await page.goto(hostUrl(FORBIDDEN, `${baseURL}/embed/${EVENT}${query}`));
    await blocked;
    expect(page.frames().some((f) => f.url().includes('/embed/'))).toBe(false);
    expect(await received(page)).toEqual([]);
  });

test('и без CSP рамката не праща нищо на неразрешен сайт', async ({ page, baseURL }) => {
  // Все едно браузърът или прокси по пътя е пропуснало заглавката.
  await page.route('**/embed/**', async (route) => {
    const response = await route.fetch();
    const headers = response.headers();
    delete headers['content-security-policy'];
    await route.fulfill({ response, headers });
  });
  const warned = page.waitForEvent('console', (m) => m.type() === 'warning' && m.text().includes('[gledka]'));
  await page.goto(hostUrl(FORBIDDEN, `${baseURL}/embed/${EVENT}`));
  expect((await warned).text()).toContain(FORBIDDEN);
  const frame = page.frames().find((f) => f.url().includes('/embed/'))!;
  await frame.locator('[data-seat-picker][data-ready="true"]').waitFor({ state: 'attached' });
  await send(page, new URL(baseURL!).origin, 'clear', {});
  await page.waitForTimeout(300);
  expect(await received(page)).toEqual([]);
});

test('непознато събитие дава 404 и съобщение за грешка', async ({ page, request, baseURL }) => {
  const res = await request.get('/embed/nyama-takova');
  expect(res.status()).toBe(404);
  expect(res.headers()['x-robots-tag']).toContain('noindex');
  await page.goto(hostUrl(ALLOWED, `${baseURL}/en/embed/nyama-takova?parent=${encodeURIComponent(ALLOWED)}`));
  await expect
    .poll(() => received(page).then((m) => m.map((x) => x.data.payload.code)))
    .toEqual(['unknown_event']);
});

test('когато залата не се зареди, сайтът отвън научава, а новият опит праща ready', async ({ page, baseURL }) => {
  const url = '**/catalog/venues/arena-8888.json';
  await page.route(url, (route) => route.abort());
  await page.goto(hostUrl(ALLOWED, `${baseURL}/embed/${EVENT}?parent=${encodeURIComponent(ALLOWED)}`));
  await expect.poll(() => received(page).then((m) => m.map((x) => x.data.payload.code))).toEqual(['unavailable']);
  await page.unroute(url);
  await page.frames().find((f) => f.url().includes('/embed/'))!.getByRole('alert').getByRole('button').click();
  await expect.poll(() => received(page, 'ready').then((m) => m.length)).toBe(1);
});

test('тестовата страница показва съобщенията', async ({ page }) => {
  await page.goto('/embed-test');
  await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/);
  const log = page.getByTestId('embed-log');
  await expect(log).toContainText('Получено ready');
  await page.getByTestId('send-select').click();
  await expect(page.getByTestId('embed-cart')).toContainText('примерна цена');
  await page.getByTestId('send-clear').click();
  await expect(log).toContainText('Получено cleared');
  await page.getByTestId('embed-event').selectOption('arena-8888-basketball');
  await page.getByTestId('send-set-event').click();
  await expect(log).toContainText('"mode": "basketball"');
});
