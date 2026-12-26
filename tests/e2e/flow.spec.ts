import { expect } from '@playwright/test';
import { pickerText } from '../../src/i18n/picker';
import type { PickerElement } from '../../src/ui/contract';
import { bestInSector, MAX_TICKETS, rowAt, seatNumbers } from '../../src/seatmap';
import {
  button,
  centsIn,
  disableWebGL,
  expectEvent,
  expectStep,
  expectUrl,
  mode,
  money,
  open,
  openSectors,
  pairAcross,
  picker,
  ready,
  roomySector,
  sectorOf,
  shareUrl,
  show,
  stepPanel,
  tabTo,
  tapCanvas,
  test,
} from './helpers';

const t = pickerText.bg;
const DEMO = '/demo/arena-8888';
const concert = show('arena-8888-concert');
const basketball = show('arena-8888-basketball');

for (const venue of ['arena-8888', 'primerna-zala'])
  test(`${venue}: от залата до потвърден избор в 3D`, async ({ page }) => {
    const event = show(`${venue}-concert`);
    const id = roomySector(event, 2);
    const best = bestInSector(event.map, event.status, sectorOf(event, id).index, 2)!;
    const [a, b] = seatNumbers(event.map, best);
    const row = rowAt(event.map, best[0]!).label;
    const cents = centsIn(event, id);

    await open(page, `/demo/${venue}`);
    await expect(page.getByTestId('note-demo')).toBeVisible();
    await expectStep(page, 'overview');

    await page.getByTestId('sector-select').selectOption(id);
    await expectStep(page, 'sector');
    await expect(stepPanel(page, 'sector').getByRole('heading')).toHaveText(t.sector(id));
    await expect(stepPanel(page, 'sector').getByTestId('price')).toHaveText(money(cents));
    await expectUrl(page, { sector: id, row: null, seats: null });

    await page.getByTestId('best').click();
    await expectStep(page, 'seat');
    const seat = stepPanel(page, 'seat');
    await expect(seat).toContainText(t.seatLine(row, [a!, b!]));
    await expect(seat.getByTestId('price')).toHaveText(money(cents * 2));
    await expect(seat.getByTestId('facts').getByRole('definition')).toHaveText([/\d+ м$/, /\d+°$/, /\d+ м$/]);
    await expect(seat.getByTestId('facts')).toContainText(t.toStage);
    await expect(seat.getByTestId('warning')).toBeHidden();
    await expectUrl(page, { event: `${venue}-concert`, sector: id, row: String(row), seats: `${a}-${b}` });

    await page.getByTestId('confirm').click();
    await expectStep(page, 'chosen');
    await expect(page.getByTestId('chosen-seats')).toHaveText(
      `${t.sector(id)}, ${t.seatLine(row, [a!, b!]).toLowerCase()}. 2 × ${money(cents)}`,
    );
    await expect(stepPanel(page, 'chosen').getByTestId('price')).toHaveText(money(cents * 2));
    await expect(page.getByTestId('chosen-note')).toHaveText(t.chosenNote);
    await expect(picker(page)).toHaveAttribute('data-renderer', '3d');

    await button(page, 'chosen', 'reset').click();
    await expectStep(page, 'overview');
    await expectUrl(page, { sector: null, row: null, seats: null });
  });

test('секторът и мястото се избират с докосване на залата', async ({ page, hasTouch }) => {
  await open(page, DEMO);
  expect(await tapCanvas(page, 'sector', hasTouch)).toBe(true);
  const id = new URL(page.url()).searchParams.get('sector')!;
  await expect(stepPanel(page, 'sector').getByRole('heading')).toHaveText(new RegExp(`^(Сектор|Зона) ${id}$`));

  // Докосване до 400 ms след скока на камерата се брои за втората половина на двоен клик и не избира място.
  await page.waitForTimeout(500);
  expect(await tapCanvas(page, 'seat', hasTouch)).toBe(true);
  await expectUrl(page, { sector: id, row: expect.stringMatching(/^\d+$/), seats: expect.stringMatching(/^\d+-\d+$/) });
  await expect(stepPanel(page, 'seat').getByTestId('price')).toHaveText(money(centsIn(concert, id) * 2));
  await expect(page.getByTestId('confirm')).toBeEnabled();
});

test('двоен клик върху сектор отваря само сектора, в 3D и в схемата', async ({ page }) => {
  await open(page, DEMO);
  const stage = (await page.locator('canvas').boundingBox())!;
  const clear = () => picker(page).evaluate((el) => (el as PickerElement).picker!.clear());
  let opened = 0;
  for (const [x, y] of [[0.336, 0.756], [0.477, 0.527], [0.4, 0.5], [0.5, 0.4]] as const) {
    await page.mouse.dblclick(stage.x + stage.width * x, stage.y + stage.height * y);
    const step = await picker(page).getAttribute('data-step');
    expect(['overview', 'sector']).toContain(step);
    if (step === 'sector') opened++;
    await clear();
    // Докато залата се нарисува пак, докосванията се пропускат.
    await page.waitForTimeout(300);
  }
  expect(opened).toBeGreaterThan(0);

  await page.getByTestId('map-toggle').click();
  await expect(picker(page)).toHaveAttribute('data-renderer', '2d');
  await page.getByRole('button', { name: /^Сектор B\.2\.2,/ }).dblclick();
  await expectStep(page, 'sector');
});

test('когато 3D е готово, фокусът минава от схемата на залата', async ({ page }) => {
  let go = () => {};
  const held = new Promise<void>((done) => (go = done));
  await page.route(/engine.*\.js/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(DEMO);
  await expect(picker(page)).toHaveAttribute('data-mounted', 'true');
  const sector = page.locator('.sp-sec[role="button"][tabindex="0"]');
  await sector.focus();
  await page.keyboard.press('ArrowRight');
  await expect(sector).toBeFocused();
  go();
  await ready(page);
  await expect(page.locator('canvas')).toBeFocused();
});

test('друг вид събитие от същото място пази сектора, реда и местата', async ({ page }) => {
  const pair = pairAcross(concert, basketball, 'free');
  await open(page, DEMO + shareUrl('arena-8888-concert', pair));
  await expectStep(page, 'seat');
  const seat = stepPanel(page, 'seat');
  await expect(seat.getByTestId('price')).toHaveText(money(centsIn(concert, pair.sector) * 2));
  await expect(seat.getByTestId('facts')).toContainText(t.toStage);
  const before = await seat.getByTestId('facts').innerText();

  await mode(page, 'basketball').click();
  await expectEvent(page, 'arena-8888-basketball');
  await expectStep(page, 'seat');
  await expect(picker(page)).toHaveAttribute('data-renderer', '3d');
  await expect(mode(page, 'basketball')).toHaveAttribute('aria-pressed', 'true');
  await expect(mode(page, 'concert')).toHaveAttribute('aria-pressed', 'false');
  await expect(seat).toContainText(t.seatLine(pair.row, pair.seats));
  await expect(seat.getByTestId('price')).toHaveText(money(centsIn(basketball, pair.sector) * 2));
  await expect(seat.getByTestId('facts')).toContainText(t.toCourt);
  expect(await seat.getByTestId('facts').innerText()).not.toBe(before);
  await expectUrl(page, {
    event: 'arena-8888-basketball',
    sector: pair.sector,
    row: String(pair.row),
    seats: pair.seats.join('-'),
  });

  await mode(page, 'ring').click();
  await expectEvent(page, 'arena-8888-ring');
  await expect(seat.getByTestId('facts')).toContainText(t.toRing);
  await expectUrl(page, { event: 'arena-8888-ring', sector: pair.sector, row: String(pair.row), seats: pair.seats.join('-') });
});

test('местата, заети за новото събитие, не могат да се потвърдят', async ({ page }) => {
  const pair = pairAcross(concert, basketball, 'taken');
  await open(page, DEMO + shareUrl('arena-8888-concert', pair));
  await expect(page.getByTestId('confirm')).toBeEnabled();

  await mode(page, 'basketball').click();
  await expectEvent(page, 'arena-8888-basketball');
  await expectStep(page, 'seat');
  await expect(page.getByTestId('warning')).toHaveText(t.seatsTaken(pair.seats, 2));
  await expect(page.getByTestId('confirm')).toBeDisabled();

  await button(page, 'seat', 'back').click();
  await expectStep(page, 'sector');
  await page.getByTestId('qty-less').click();
  await page.getByTestId('best').click();
  await expectStep(page, 'seat');
  await expect(page.getByTestId('warning')).toBeHidden();
  await expect(page.getByTestId('confirm')).toBeEnabled();
});

// Следващите пет зависят само от панела, затова вървят без 3D и са по-бързи.

test('при заети места „Предложи други“ намира свободни в същия сектор', async ({ page }) => {
  const pair = pairAcross(concert, basketball, 'taken');
  await disableWebGL(page);
  await open(page, DEMO + shareUrl('arena-8888-concert', pair), '2d');
  await mode(page, 'basketball').click();
  await expectEvent(page, 'arena-8888-basketball');
  await expect(page.getByTestId('confirm')).toBeDisabled();
  await page.getByTestId('suggest-others').click();
  await expect(page.getByTestId('warning')).toBeHidden();
  await expect(page.getByTestId('confirm')).toBeEnabled();
  const url = new URL(page.url()).searchParams;
  expect(url.get('sector')).toBe(pair.sector);
  expect(url.get('seats')!.split('-')).toHaveLength(2);
  expect([url.get('row'), url.get('seats')]).not.toEqual([String(pair.row), pair.seats.join('-')]);
});

test('непознат сектор в адреса се обяснява', async ({ page }) => {
  await disableWebGL(page);
  await open(page, `${DEMO}?sector=ZZZ`, '2d');
  await expectStep(page, 'overview');
  await expect(page.getByTestId('toast')).toContainText('ZZZ');
});

test('споделен адрес работи и когато залата дава дълго име на сектора', async ({ page }) => {
  const long = 'Balkon-Centar-1';
  const pair = pairAcross(concert, concert, 'free');
  await disableWebGL(page);
  await page.route('**/catalog/**', async (route) => {
    const body = (await (await route.fetch()).text()).replaceAll(`"${pair.sector}"`, `"${long}"`);
    await route.fulfill({ body, contentType: 'application/json' });
  });
  await open(page, DEMO + shareUrl('arena-8888-concert', { ...pair, sector: long }), '2d');
  await expectStep(page, 'seat');
  await expectUrl(page, { sector: long, row: String(pair.row), seats: pair.seats.join('-') });
});

test('ако кодът на избора не се зареди, има грешка и нов опит', async ({ page, allowErrors }) => {
  allowErrors(/controller|Failed to|ERR_FAILED/);
  const url = '**/controller.*.js';
  await disableWebGL(page);
  await page.route(url, (route) => route.abort());
  await page.goto(DEMO);
  await expect(page.getByRole('alert')).toContainText(t.loadFailed);
  await page.unroute(url);
  await page.getByRole('button', { name: t.retry }).click();
  await ready(page, '2d');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(stepPanel(page, 'overview').getByRole('heading').first()).toBeFocused();
});

test('затворен за новото събитие сектор връща към залата с обяснение', async ({ page }) => {
  await disableWebGL(page);
  const closed = basketball.map.sectors.find((s) => !openSectors(concert).some((x) => x.id === s.id))!;
  await open(page, `${DEMO}?event=arena-8888-basketball&sector=${closed.id}`, '2d');
  await expectStep(page, 'sector');
  await mode(page, 'concert').click();
  await expectEvent(page, 'arena-8888-concert');
  await expectStep(page, 'overview');
  await expect(page.getByTestId('toast')).toHaveText(t.sectorClosed(closed.id, false));
  await expect(page.getByTestId('sector-select').locator(`option[value="${closed.id}"]`)).toHaveCount(0);
});

test('от 1 до 6 билета', async ({ page }) => {
  const id = roomySector(concert, MAX_TICKETS);
  const cents = centsIn(concert, id);
  await disableWebGL(page);
  await open(page, `${DEMO}?event=arena-8888-concert&sector=${id}`, '2d');
  const [qty, less, more] = ['qty', 'qty-less', 'qty-more'].map((x) => page.getByTestId(x));
  await expect(qty!).toHaveText('2');

  await less!.click();
  await expect(qty!).toHaveText('1');
  await expect(less!).toHaveAttribute('aria-disabled', 'true');
  // Playwright не цъка върху aria-disabled, а бутонът остава достъпен за клавиатурата.
  await less!.press('Enter');
  await expect(qty!).toHaveText('1');

  for (let n = 1; n <= MAX_TICKETS; n++) {
    if (n > 1) await more!.click();
    await expect(qty!).toHaveText(String(n));
    await page.getByTestId('best').click();
    await expectStep(page, 'seat');
    await expect(stepPanel(page, 'seat').getByTestId('price')).toHaveText(money(cents * n));
    await expect(page.getByTestId('confirm')).toHaveText(t.confirm(n));
    const seats = seatNumbers(concert.map, bestInSector(concert.map, concert.status, sectorOf(concert, id).index, n)!);
    expect(seats).toHaveLength(n);
    await expectUrl(page, { seats: n === 1 ? String(seats[0]) : `${seats[0]}-${seats.at(-1)}` });
    await button(page, 'seat', 'back').click();
    await expectStep(page, 'sector');
  }
  await expect(more!).toHaveAttribute('aria-disabled', 'true');
  await more!.press('Enter');
  await expect(qty!).toHaveText('6');
});

test('филтърът по цена оставя само секторите от категорията', async ({ page }) => {
  await disableWebGL(page);
  await open(page, DEMO, '2d');
  const category = concert.event.categories.find((c) => c.id === 'upper')!;
  const ids = openSectors(concert)
    .filter((s) => concert.event.pricing[s.def.priceGroup] === category.id)
    .map((s) => s.id)
    .sort();
  const values = async () =>
    (await page.getByTestId('sector-select').locator('optgroup option').evaluateAll((all) =>
      all.map((o) => (o as HTMLOptionElement).value),
    )).sort();
  const chip = page.getByRole('group', { name: t.categories }).getByRole('button', { name: category.label.bg });

  expect(await values()).toEqual(openSectors(concert).map((s) => s.id).sort());
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(values).toEqual(ids);
  await expect(page.getByTestId('live')).toHaveText(t.filtered(ids.length, money(category.amountCents)));

  await page.getByTestId('list-toggle').click();
  await expect(page.getByTestId('sector-list').getByRole('button')).toHaveCount(ids.length);

  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('sector-list').getByRole('button')).toHaveCount(openSectors(concert).length);
});

test('Escape и „Назад“ връщат стъпка по стъпка', async ({ page }) => {
  await disableWebGL(page);
  await open(page, DEMO, '2d');
  await page.getByTestId('sector-select').selectOption(roomySector(concert, 2));
  await page.getByTestId('best').click();
  await page.getByTestId('confirm').click();
  await expectStep(page, 'chosen');
  await button(page, 'chosen', 'back').click();
  await expectStep(page, 'seat');
  await button(page, 'seat', 'back').click();
  await expectStep(page, 'sector');
  await button(page, 'sector', 'back').click();
  await expectStep(page, 'overview');

  await page.getByTestId('sector-select').selectOption(roomySector(concert, 2));
  await page.getByTestId('best').click();
  await page.getByTestId('confirm').click();
  for (const step of ['seat', 'sector', 'overview'] as const) {
    await page.keyboard.press('Escape');
    await expectStep(page, step);
  }
  await expectUrl(page, { sector: null, row: null, seats: null });
});

test('непознат адрес не чупи избора', async ({ page }) => {
  await disableWebGL(page);
  await open(page, `${DEMO}?event=nyama&sector=ZZ.9&row=1&seats=1-2`, '2d');
  await expectEvent(page, 'arena-8888-concert');
  await expectStep(page, 'overview');

  const id = roomySector(concert, 2);
  await open(page, `${DEMO}?event=arena-8888-concert&sector=${id}&row=999&seats=1`, '2d');
  await expectStep(page, 'sector');
  await page.getByTestId('best').click();
  await expectStep(page, 'seat');
});

// Отново в 3D.

test('споделен адрес отваря същата гледка, и след презареждане', async ({ page }) => {
  const pair = pairAcross(basketball, basketball, 'free');
  const check = async () => {
    await expectEvent(page, 'arena-8888-basketball');
    await expectStep(page, 'seat');
    await expect(stepPanel(page, 'seat')).toContainText(t.seatLine(pair.row, pair.seats));
    await expect(stepPanel(page, 'seat').getByTestId('price')).toHaveText(money(centsIn(basketball, pair.sector) * 2));
    await expect(page.getByTestId('confirm')).toBeEnabled();
    await expectUrl(page, { event: 'arena-8888-basketball', sector: pair.sector, row: String(pair.row), seats: pair.seats.join('-'), utm: 'x' });
  };
  await open(page, `${DEMO}${shareUrl('arena-8888-basketball', pair)}&utm=x`);
  await check();
  await page.reload();
  await ready(page);
  await check();
});

test('споделен адрес със заети места показва гледката, но не и избор', async ({ page }) => {
  const pair = pairAcross(concert, basketball, 'taken');
  await open(page, DEMO + shareUrl('arena-8888-basketball', pair));
  await expectStep(page, 'seat');
  await expect(page.getByTestId('warning')).toHaveText(t.seatsTaken(pair.seats, 2));
  await expect(page.getByTestId('confirm')).toBeDisabled();
});

for (const venue of ['arena-8888', 'primerna-zala'])
  test(`${venue}: зона за правостоящи`, async ({ page }) => {
    const event = show(`${venue}-concert-standing`);
    const zone = openSectors(event).find((s) => !s.numbered)!.id;
    const cents = centsIn(event, zone);
    await open(page, `/demo/${venue}`);
    await page.getByTestId('event-select').selectOption(event.event.id);
    await expectEvent(page, event.event.id);

    await page.getByTestId('sector-select').selectOption(zone);
    await expectStep(page, 'sector');
    await expect(stepPanel(page, 'sector').getByRole('heading')).toHaveText(t.zone(zone));
    await expect(stepPanel(page, 'sector')).toContainText(t.zoneHint);
    await page.getByTestId('qty-more').click();
    await page.getByTestId('best').click();
    await expectStep(page, 'seat');
    await expect(stepPanel(page, 'seat')).toContainText(t.fromZone);
    await expect(stepPanel(page, 'seat').getByTestId('price')).toHaveText(money(cents * 3));
    await expectUrl(page, { event: event.event.id, sector: zone, row: null, seats: null, view: 'zone' });

    await expect(page.getByTestId('confirm')).toHaveText(t.confirmZone(3));
    await page.getByTestId('confirm').click();
    await expect(page.getByTestId('chosen-seats')).toHaveText(`${t.zone(zone)}. 3 × ${money(cents)}`);

    await page.reload();
    await ready(page);
    await expectStep(page, 'seat');
    await expect(stepPanel(page, 'seat')).toContainText(t.fromZone);
  });

test('целият избор само с клавиатура през списъка', async ({ page }) => {
  const id = roomySector(concert, 2);
  await open(page, DEMO);
  await tabTo(page, page.getByTestId('list-toggle'));
  await page.keyboard.press('Enter');
  await expect(stepPanel(page, 'overview').getByRole('heading', { name: t.overviewTitle })).toBeFocused();

  await tabTo(page, page.getByTestId('sector-list').locator(`[data-sector-id="${id}"]`));
  await page.keyboard.press('Enter');
  await expectStep(page, 'sector');
  await expect(stepPanel(page, 'sector').getByRole('heading')).toBeFocused();

  await tabTo(page, page.getByTestId('qty-less'));
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('qty')).toHaveText('1');

  // В списъка с места се влиза с един Tab, вътре се ходи със стрелки.
  const list = page.getByTestId('seat-list');
  const entry = list.locator('[tabindex="0"]');
  await expect(entry).toHaveCount(1);
  await tabTo(page, entry, 'Shift+Tab');
  const focused = list.locator(':focus');
  const first = await focused.getAttribute('aria-label');
  await page.keyboard.press('ArrowDown');
  await expect(focused).not.toHaveAttribute('aria-label', first!);
  await page.keyboard.press('Home');
  for (let i = 0; i < 30 && (await focused.getAttribute('aria-disabled')); i++) await page.keyboard.press('ArrowRight');
  const label = (await focused.getAttribute('aria-label'))!;
  expect(label).toMatch(/^Ред \d+, място \d+, свободно$/);
  await page.keyboard.press('Enter');

  await expectStep(page, 'seat');
  await expect(stepPanel(page, 'seat').getByRole('heading')).toBeFocused();
  await expect(stepPanel(page, 'seat')).toContainText(label.replace(', свободно', ''));
  await tabTo(page, page.getByTestId('confirm'));
  await page.keyboard.press('Enter');
  await expectStep(page, 'chosen');
  await expect(stepPanel(page, 'chosen').getByRole('heading')).toBeFocused();
  await expect(page.getByTestId('live')).toContainText(t.chosenTitle);
});

test('без WebGL същият избор минава през схемата', async ({ page }) => {
  await disableWebGL(page);
  await open(page, DEMO, '2d');
  await expect(stepPanel(page, 'overview')).toContainText(t.no3d);
  await expect(page.getByTestId('map-toggle')).toBeHidden();

  const id = roomySector(concert, 2);
  const best = bestInSector(concert.map, concert.status, sectorOf(concert, id).index, 2)!;
  const row = rowAt(concert.map, best[0]!).label;
  const plan = page.getByRole('group', { name: new RegExp(`^${t.plan}`) });
  await plan.getByRole('button', { name: `Сектор ${id},` }).click();
  await expectStep(page, 'sector');

  const seat = concert.map.numberOf[best[0]!]!;
  await page
    .getByRole('group', { name: t.sector(id), exact: true })
    .getByRole('button', { name: t.seatLabel(row, seat, 'free'), exact: true })
    .click();
  await expectStep(page, 'seat');
  await expect(stepPanel(page, 'seat')).toContainText(t.planSight);
  await expect(stepPanel(page, 'seat')).toContainText(`Ред ${row}, места`);
  await expect(stepPanel(page, 'seat').getByTestId('price')).toHaveText(money(centsIn(concert, id) * 2));

  await mode(page, 'volleyball').click();
  await expectEvent(page, 'arena-8888-volleyball');
  await expect(stepPanel(page, 'seat').getByTestId('facts')).toContainText(t.toCourt);
  await mode(page, 'concert').click();
  await expectEvent(page, 'arena-8888-concert');
  await page.getByTestId('confirm').click();
  await expectStep(page, 'chosen');
  await expect(picker(page)).toHaveAttribute('data-renderer', '2d');
});

test('загубен 3D изглед минава на схемата и пази избора', async ({ page }) => {
  const pair = pairAcross(concert, concert, 'free');
  await open(page, DEMO + shareUrl('arena-8888-concert', pair));
  await page.locator('canvas').evaluate((c) =>
    (c as HTMLCanvasElement).getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext(),
  );
  await expect(picker(page)).toHaveAttribute('data-renderer', '2d');
  await expect(page.getByTestId('toast')).toHaveText(t.lost3d);
  await expectStep(page, 'seat');
  await expect(stepPanel(page, 'seat')).toContainText(t.seatLine(pair.row, pair.seats));
  await page.getByTestId('map-toggle').click();
  await expect(picker(page)).toHaveAttribute('data-renderer', '3d');
  await page.getByTestId('confirm').click();
  await expectStep(page, 'chosen');
});

test('при намалено движение нищо не се движи само', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    // Енджинът спира движението и при софтуерно рисуване. Тук трябва да проработи самата настройка.
    const original = WebGL2RenderingContext.prototype.getParameter;
    WebGL2RenderingContext.prototype.getParameter = function (this: WebGL2RenderingContext, name: number) {
      const value: unknown = original.call(this, name);
      return typeof value === 'string' && /swiftshader/i.test(value) ? 'GPU' : value;
    };
  });
  await open(page, DEMO);
  /** Колко кадъра иска страницата, докато минат няколко истински. */
  const frames = () =>
    page.evaluate(async () => {
      const original = window.requestAnimationFrame.bind(window);
      let asked = 0;
      window.requestAnimationFrame = (fn) => (asked++, original(fn));
      for (let i = 0; i < 6; i++) await new Promise((done) => original(done));
      window.requestAnimationFrame = original;
      return asked + document.getAnimations().filter((a) => a.playState === 'running').length;
    });
  await expect.poll(frames).toBe(0);
  await page.getByTestId('sector-select').selectOption(roomySector(concert, 2));
  await page.getByTestId('best').click();
  await expectStep(page, 'seat');
  await expect.poll(frames).toBe(0);
  await page.getByTestId('confirm').click();
  await expectStep(page, 'chosen');
});

test('събитие, което не се зарежда, не спира текущото', async ({ page, allowErrors }) => {
  allowErrors(/basketball|Failed to fetch/);
  const url = '**/catalog/events/arena-8888-basketball.json';
  await page.route(url, (route) => route.abort());
  const pair = pairAcross(concert, basketball, 'free');
  await open(page, DEMO + shareUrl('arena-8888-concert', pair));

  await mode(page, 'basketball').click();
  await expect(page.getByTestId('toast')).toHaveText(t.eventFailed);
  await expect(mode(page, 'concert')).toHaveAttribute('aria-pressed', 'true');
  await expectEvent(page, 'arena-8888-concert');
  await expectUrl(page, { event: 'arena-8888-concert', sector: pair.sector, seats: pair.seats.join('-') });
  await page.getByTestId('confirm').click();
  await expectStep(page, 'chosen');

  await page.unroute(url);
  await mode(page, 'basketball').click();
  await expectEvent(page, 'arena-8888-basketball');
  await expectStep(page, 'seat');
});

test('при провалено зареждане на залата има грешка и нов опит', async ({ page, allowErrors }) => {
  allowErrors(/arena-8888|Failed to fetch/);
  const url = '**/catalog/venues/arena-8888.json';
  await page.route(url, (route) => route.abort());
  await page.goto(DEMO);
  await expect(page.getByRole('alert')).toContainText(t.loadFailed);
  await expect(page.getByTestId('static-prices')).toBeVisible();

  const retry = page.getByRole('button', { name: t.retry });
  await retry.press('Enter');
  await expect(page.getByRole('alert')).toContainText(t.loadFailed);
  await expect(retry).toBeFocused();
  await page.unroute(url);
  await retry.press('Enter');
  await ready(page);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByTestId('sector-select').selectOption(roomySector(concert, 2));
  await page.getByTestId('best').click();
  await expectStep(page, 'seat');
});
