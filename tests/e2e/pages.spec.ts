import { expect, type Page } from '@playwright/test';
import { LANGS, localePath, type Lang } from '../../src/i18n';
import { pickerText } from '../../src/i18n/picker';
import { siteText } from '../../src/i18n/site';
import { contactMessages } from '../../src/server/contact-messages';
import { venues } from '../unit/fixtures';
import { disableWebGL, expectAccessible, expectStep, open, picker, ready, roomySector, show, test } from './helpers';

const HALL = 'arena-8888';
const PUBLIC = LANGS.flatMap((lang) => ['/', ...venues.map((v) => `/demo/${v.id}`)].map((path) => localePath(lang, path)));

/** Превърта, както би го направил човек: с пръст или с колелцето, тръгвайки от точката. */
async function scrollFrom(page: Page, x: number, y: number, touch: boolean): Promise<void> {
  if (!touch) {
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, 300);
    return;
  }
  // page.touchscreen може само да докосва, затова плъзгането минава през CDP.
  const cdp = await page.context().newCDPSession(page);
  const move = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  await move('touchStart', [{ x, y }]);
  for (let dy = 25; dy <= 300; dy += 25) await move('touchMove', [{ x, y: y - dy }]);
  await move('touchEnd', []);
  await cdp.detach();
}

async function expectScrollsOverHall(page: Page, touch: boolean): Promise<void> {
  const canvas = page.locator('canvas');
  await canvas.scrollIntoViewIfNeeded();
  const point = await canvas.evaluate((el) => {
    const r = el.getBoundingClientRect();
    for (let k = 4; k < 16; k++) {
      const [x, y] = [r.left + r.width / 2, r.top + (r.height * k) / 20];
      if (y > 0 && y < innerHeight && document.elementFromPoint(x, y) === el) return { x, y };
    }
    return null;
  });
  expect(point).not.toBeNull();
  const before = await page.evaluate(() => scrollY);
  await scrollFrom(page, point!.x, point!.y, touch);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(before + 100);
}

for (const lang of LANGS) {
  const home = localePath(lang, '/');

  test(`${home}: живото демо се зарежда и не спира превъртането`, async ({ page, hasTouch }) => {
    await page.goto(home);
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(siteText[lang].hero.h1);
    await ready(page);
    const note = page.getByTestId('note-demo');
    await expect(note).toBeVisible();
    await expect(note.locator('summary')).toHaveText(pickerText[lang].demoBadge);

    await expectScrollsOverHall(page, hasTouch);
    await expect(picker(page)).toHaveAttribute('data-step', 'overview');
  });
}

test('демото в първия екран стига до потвърден избор, без да пипа адреса', async ({ page }) => {
  await open(page, '/');
  await page.getByTestId('sector-select').selectOption(roomySector(show(`${HALL}-concert`), 2));
  await page.getByTestId('best').click();
  await page.getByTestId('confirm').click();
  await expectStep(page, 'chosen');
  await expect(page.getByTestId('chosen-note')).toHaveText(pickerText.bg.chosenNote);
  expect(new URL(page.url()).search).toBe('');
});

test('превключването на езика остава на същата страница', async ({ page }) => {
  for (const path of ['/', `/za/${HALL}`]) {
    await page.goto(path);
    await page.getByRole('banner').getByRole('link', { name: siteText.bg.otherLang }).click();
    await expect(page).toHaveURL((url) => url.pathname === localePath('en', path));
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.getByRole('banner').getByRole('link', { name: siteText.en.otherLang }).click();
    await expect(page).toHaveURL((url) => url.pathname === path);
    await expect(page.locator('html')).toHaveAttribute('lang', 'bg');
  }
});

test('страниците за срещи са с името на залата и извън търсачките', async ({ page }) => {
  for (const lang of LANGS)
    for (const venue of venues) {
      const path = localePath(lang, `/za/${venue.id}`);
      await page.goto(path);
      await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/);
      await expect(page.locator('link[rel=canonical]')).toHaveCount(0);
      await expect(page.locator('h1')).toHaveCount(1);
      await expect(page.getByRole('heading', { level: 1 })).toContainText(venue.name[lang]);
      const text = siteText[lang].venue;
      await expect(page.getByRole('main')).toContainText((venue.fictional ? text.fictional : text.notice)(venue.name[lang]));
      await expect(page.getByTestId('note-demo')).toBeVisible();
    }
});

test('в страницата за среща залата не спира превъртането, а Escape не пипа избора', async ({ page, hasTouch, allowErrors }) => {
  // Пощата не е настроена в тестовете и формата го научава при първия фокус.
  allowErrors(/api\/contact/);
  await open(page, `/za/${HALL}`);
  await expectScrollsOverHall(page, hasTouch);
  await page.getByTestId('sector-select').selectOption(roomySector(show(`${HALL}-concert`), 2));
  await page.getByTestId('best').click();
  await page.getByTestId('confirm').click();
  await expectStep(page, 'chosen');
  const message = page.locator('textarea[name=message]');
  await message.fill('Здравейте');
  await message.press('Escape');
  await expect(message).toBeFocused();
  await expect(picker(page)).toHaveAttribute('data-step', 'chosen');
});

test('в страницата за среща Escape връща и след избор с мишка в схемата', async ({ page }) => {
  await disableWebGL(page);
  await open(page, `/za/${HALL}`, '2d');
  await page.locator('.sp-sec[role="button"]').nth(20).click();
  await expectStep(page, 'sector');
  await page.keyboard.press('Escape');
  await expectStep(page, 'overview');
});

test('публичните страници не издават страниците за срещи', async ({ request }) => {
  for (const path of [...PUBLIC, '/nyama-takava', '/sitemap-index.xml', '/sitemap-0.xml', '/robots.txt']) {
    const body = await (await request.get(path)).text();
    expect(body.length, path).toBeGreaterThan(50);
    expect(body, path).not.toContain('/za/');
  }
});

test('sitemap и robots', async ({ request }) => {
  const sitemap = await request.get('/sitemap-0.xml');
  expect(sitemap.ok()).toBe(true);
  const paths = [...(await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]!).pathname);
  expect(paths.sort()).toEqual([...PUBLIC].sort());

  const robots = await request.get('/robots.txt');
  expect(robots.headers()['content-type']).toContain('text/plain');
  const text = await robots.text();
  expect(text).toMatch(/^User-agent: \*\nAllow: \/$/m);
  expect(text).toMatch(/^Sitemap: https?:\/\/\S+\/sitemap-index\.xml$/m);
  expect(text).not.toMatch(/^Disallow/m);
  expect(await (await request.get('/sitemap-index.xml')).text()).toContain('/sitemap-0.xml');
});

test('непознат адрес дава 404 с път обратно', async ({ page, allowErrors }) => {
  allowErrors(/404/);
  const res = await page.goto('/nyama-takava');
  expect(res!.status()).toBe(404);
  await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/);
  await expect(page.locator('h1')).toHaveCount(1);
  await page.getByRole('main').getByRole('link', { name: siteText.bg.notFound.home }).click();
  await expect(page).toHaveURL((url) => url.pathname === '/');
});

// Контактна форма

const field = (page: Page, lang: Lang, name: 'name' | 'hall' | 'email' | 'message') =>
  page.getByLabel(siteText[lang].contact[name], { exact: true });

async function fill(page: Page, lang: Lang, email = 'ime@example.com'): Promise<void> {
  await field(page, lang, 'name').fill('Мария Петрова');
  await field(page, lang, 'hall').fill('Спортна зала');
  await field(page, lang, 'email').fill(email);
  await field(page, lang, 'message').fill('Имаме план в DWG.');
}
const send = (page: Page, lang: Lang) => page.getByRole('button', { name: siteText[lang].contact.send }).click();
const formStatus = (page: Page) => page.locator('.contact-form').getByRole('status');

test('формата показва грешките до полетата и не праща нищо', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST') posts.push(r.url());
  });
  // Отговорът на GET тук няма значение, но без настройка е 503 и влиза в конзолата.
  await page.route('**/api/contact*', (route) => route.fulfill({ json: { ok: true, token: 't', minFillMs: 0 } }));
  await page.goto('/');
  await send(page, 'bg');
  for (const name of ['name', 'hall', 'email', 'message'] as const) {
    await expect(field(page, 'bg', name)).toHaveAttribute('aria-invalid', 'true');
    await expect(field(page, 'bg', name)).toHaveAccessibleDescription(new RegExp(contactMessages.bg.fields[name].required));
  }
  await expect(field(page, 'bg', 'name')).toBeFocused();

  await fill(page, 'bg', 'не-е-имейл');
  await send(page, 'bg');
  await expect(field(page, 'bg', 'email')).toBeFocused();
  await expect(field(page, 'bg', 'email')).toHaveAccessibleDescription(contactMessages.bg.fields.email.invalid);
  await expect(field(page, 'bg', 'name')).not.toHaveAttribute('aria-invalid');
  await field(page, 'bg', 'email').fill('ime@example.com');
  await expect(field(page, 'bg', 'email')).not.toHaveAttribute('aria-invalid');
  expect(posts).toEqual([]);
});

for (const lang of LANGS)
  test(`без настроена поща формата го казва честно (${lang})`, async ({ page, allowErrors }) => {
    allowErrors(/503/);
    // Ако сървърът все пак е пуснат с истински ключове, тестът пада, вместо да прати писмо.
    await page.route('**/api/contact*', (route) => (route.request().method() === 'GET' ? route.continue() : route.abort()));
    await page.goto(localePath(lang, '/'));
    await fill(page, lang);
    await send(page, lang);
    await expect(formStatus(page)).toHaveText(contactMessages[lang].errors.not_configured);
    await expect(formStatus(page)).toBeFocused();
    await expect(field(page, lang, 'message')).toHaveValue('Имаме план в DWG.');
  });

test('успешно изпращане: данните стигат, формата се изчиства', async ({ page }) => {
  const sent: unknown[] = [];
  await page.route('**/api/contact*', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { ok: true, token: 'tok', minFillMs: 0 } });
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true, message: contactMessages.bg.success } });
  });
  await page.goto('/');
  await fill(page, 'bg');
  await send(page, 'bg');
  await expect(formStatus(page)).toHaveText(contactMessages.bg.success);
  await expect(field(page, 'bg', 'message')).toHaveValue('');
  expect(sent).toEqual([
    {
      name: 'Мария Петрова',
      hall: 'Спортна зала',
      email: 'ime@example.com',
      message: 'Имаме план в DWG.',
      website: '',
      lang: 'bg',
      token: 'tok',
    },
  ]);
});

test('паднала връзка при изпращане не губи текста', async ({ page, allowErrors }) => {
  allowErrors(/api\/contact/);
  await page.route('**/api/contact*', (route) => route.abort());
  await page.goto('/');
  await fill(page, 'bg');
  await send(page, 'bg');
  await expect(formStatus(page)).toHaveText(siteText.bg.contact.offline);
  await expect(field(page, 'bg', 'message')).toHaveValue('Имаме план в DWG.');
});

// Достъпност. Грешките в конзолата се следят от самия test.

for (const path of ['/', '/en', `/za/${HALL}`, `/embed/${HALL}-concert`])
  test(`axe: ${path}`, async ({ page }) => {
    await open(page, path);
    await expectAccessible(page);
  });

test('axe: 404', async ({ page, allowErrors }) => {
  allowErrors(/404/);
  await page.goto('/nyama-takava');
  await expectAccessible(page);
});

test('axe: демото в 3D на всяка стъпка', async ({ page }) => {
  await open(page, `/demo/${HALL}`);
  await expectAccessible(page);
  await page.getByTestId('note-approximate').locator('summary').click();
  await expectAccessible(page);
  await page.getByTestId('sector-select').selectOption(roomySector(show(`${HALL}-concert`), 2));
  await expectStep(page, 'sector');
  await expectAccessible(page);
  await page.getByTestId('best').click();
  await expectStep(page, 'seat');
  await expectAccessible(page);
  await page.getByTestId('confirm').click();
  await expectStep(page, 'chosen');
  await expectAccessible(page);
});

test('axe: демото със списък', async ({ page }) => {
  await open(page, `/demo/${HALL}`);
  await page.getByTestId('list-toggle').click();
  await expect(page.getByTestId('sector-list')).toBeVisible();
  await expectAccessible(page);
  await page.getByTestId('sector-list').getByRole('button').first().click();
  await expect(page.getByTestId('seat-list')).toBeVisible();
  await expectAccessible(page);
});

test('axe: демото със схема', async ({ page }) => {
  await disableWebGL(page);
  await open(page, `/demo/${HALL}`, '2d');
  await expectAccessible(page);
  await page.getByTestId('sector-select').selectOption(roomySector(show(`${HALL}-concert`), 2));
  await expectStep(page, 'sector');
  await expectAccessible(page);
});

// Зареждане

test('Three.js не се тегли, преди изборът да тръгне', async ({ page }) => {
  await page.addInitScript(() => {
    const waiting: IdleRequestCallback[] = [];
    window.requestIdleCallback = (fn) => waiting.push(fn);
    Object.assign(window, { goIdle: () => waiting.splice(0).forEach((fn) => fn({ didTimeout: false, timeRemaining: () => 50 })) });
  });
  const scripts = new Map<string, Promise<string>>();
  page.on('response', (r) => {
    if (r.request().resourceType() === 'script') scripts.set(r.url(), r.text().catch(() => ''));
  });
  const has3d = async () => (await Promise.all(scripts.values())).some((code) => code.includes('THREE.WebGLRenderer'));

  await page.goto('/', { waitUntil: 'networkidle' });
  expect(scripts.size).toBeGreaterThan(0);
  expect(await has3d()).toBe(false);
  await expect(picker(page)).not.toHaveAttribute('data-started');
  await expect(page.getByTestId('static-prices')).toBeVisible();

  await page.evaluate(() => (window as unknown as { goIdle(): void }).goIdle());
  await ready(page);
  expect(await has3d()).toBe(true);
});
