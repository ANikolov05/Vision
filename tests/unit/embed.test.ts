import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { PickerElement, PickerHandle, SelectionDetail } from '@/ui/contract';
import { connectBridge } from '@/embed/bridge';
import { frameAncestors, isExactOrigin, originsFor, parseAllowlist, resolveParent } from '@/embed/origin';
import { inbound, MAX_SEATS, outbound, parseInbound, parseOutbound, selectionPayload } from '@/embed/protocol';
import { checkEventAgainstVenue, EventConfig, Venue } from '@/schema';
import { buildSeatMap, findSeat, MAX_TICKETS } from '@/seatmap';
import { sampleOccupancy } from '@/seats/SampleSeatProvider';
import { events, venueById } from './fixtures';

const HOST = 'https://tickets.example.bg';

const detail: SelectionDetail = {
  venueId: 'hall',
  eventId: 'hall-concert',
  sector: 'A.1',
  row: 4,
  seats: [11, 12],
  quantity: 2,
  price: { perSeatCents: 6500, totalCents: 13000, currency: 'EUR', categoryId: 'middle' },
};

describe('произход', () => {
  it('приема само точен https произход, а http само локално', () => {
    for (const ok of [HOST, 'https://a.bg:8443', 'http://localhost:4400', 'http://127.0.0.1:4410'])
      expect(isExactOrigin(ok), ok).toBe(true);
    for (const bad of [
      '', '*', 'null', 'https://*.example.bg', `${HOST}/`, `${HOST}/path`, 'http://example.bg', 'tickets.example.bg',
      'https://user@example.bg', "https://a.bg; script-src 'none'", 'javascript:alert(1)', 'https://A.bg',
    ])
      expect(isExactOrigin(bad), bad).toBe(false);
  });

  it('разчита списъка и отделя сгрешеното', () => {
    expect(parseAllowlist(undefined)).toEqual({ origins: [], invalid: [] });
    expect(parseAllowlist(` ${HOST} , https://b.bg/, ${HOST},,`)).toEqual({
      origins: [HOST],
      invalid: ['https://b.bg/'],
    });
  });

  it('с ?parent= показва само него', () => {
    const list = [HOST, 'https://b.bg'];
    expect(originsFor(list, null)).toEqual(list);
    expect(originsFor(list, HOST)).toEqual([HOST]);
    expect(originsFor(list, 'https://evil.bg')).toEqual([]);
    expect(frameAncestors([HOST])).toBe(`frame-ancestors 'self' ${HOST}`);
    expect(frameAncestors([])).toBe("frame-ancestors 'self'");
  });

  it('намира страницата отвън', () => {
    const base = { param: null, ancestor: null, referrer: '', self: 'https://gledka.test', allowed: [HOST] };
    expect(resolveParent({ ...base, param: HOST }).origin).toBe(HOST);
    expect(resolveParent({ ...base, param: HOST, ancestor: HOST }).origin).toBe(HOST);
    expect(resolveParent({ ...base, param: base.self }).origin).toBe(base.self);
    expect(resolveParent({ ...base, ancestor: HOST }).origin).toBe(HOST);
    expect(resolveParent({ ...base, referrer: `${HOST}/event/5` }).origin).toBe(HOST);
    // ancestorOrigins е по-сигурен от referrer
    expect(resolveParent({ ...base, ancestor: 'https://evil.bg', referrer: HOST }).origin).toBe(null);
    expect(resolveParent({ ...base, param: HOST, ancestor: 'https://evil.bg' }).origin).toBe(null);
    expect(resolveParent({ ...base, param: 'https://evil.bg', ancestor: HOST }).origin).toBe(null);
    expect(resolveParent({ ...base, param: '' }).origin).toBe(null);
    expect(resolveParent({ ...base, param: '*' }).origin).toBe(null);
    expect(resolveParent(base).origin).toBe(null);
  });
});

describe('формат', () => {
  it('ограничението за брой съвпада с това на избора', () => expect(MAX_SEATS).toBe(MAX_TICKETS));

  it('selection минава собствената си проверка и не изнася непознати полета', () => {
    const msg = outbound('selection', selectionPayload({ ...detail, secret: 1 } as SelectionDetail, { demo: true, trigger: 'user' }));
    expect(msg).toEqual({
      source: 'gledka',
      version: 1,
      type: 'selection',
      payload: { ...detail, demo: true, trigger: 'user' },
    });
    expect(parseOutbound(structuredClone(msg))).toEqual({ ok: true, message: msg });
  });

  it('правостоящи: без ред и места, но с брой', () => {
    const standing = { ...detail, row: null, seats: [], quantity: 3, price: { ...detail.price, totalCents: 19500 } };
    const p = selectionPayload(standing, { demo: true, trigger: 'user' });
    expect(parseOutbound(outbound('selection', p))?.ok).toBe(true);
    expect(parseOutbound(outbound('selection', { ...p, quantity: 0 }))?.ok).toBe(false);
  });

  it('отхвърля сума, която не излиза', () => {
    const p = selectionPayload(detail, { demo: true, trigger: 'user' });
    expect(parseOutbound(outbound('selection', { ...p, quantity: 3 }))?.ok).toBe(false);
    expect(parseOutbound(outbound('selection', { ...p, price: { ...p.price, totalCents: 1 } }))?.ok).toBe(false);
    expect(parseOutbound(outbound('selection', { ...p, price: { ...p.price, perSeatCents: 65.5 } }))?.ok).toBe(false);
  });

  it('подминава чужди съобщения', () => {
    for (const x of [null, undefined, 'hi', 5, [], {}, { source: 'other', version: 1, type: 'clear', payload: {} }])
      expect(parseInbound(x)).toBe(null);
  });

  it('приема трите команди', () => {
    for (const m of [
      inbound('setEvent', { eventId: 'hall-ring' }),
      inbound('select', { sector: 'A.1', row: 4, seats: [11, 12] }),
      inbound('select', { sector: 'Fan', row: null, seats: [] }),
      inbound('clear', {}),
    ])
      expect(parseInbound(m)).toEqual({ ok: true, message: m });
  });

  it('връща код за сгрешено съобщение', () => {
    const code = (d: unknown) => {
      const r = parseInbound(d);
      return r && !r.ok ? r.code : r;
    };
    const base = { source: 'gledka', version: 1 };
    expect(code({ ...base, version: 2, type: 'clear', payload: {} })).toBe('unsupported_version');
    expect(code({ ...base, type: 'buy', payload: {} })).toBe('unknown_type');
    expect(code({ ...base, type: 'toString', payload: {} })).toBe('unknown_type');
    expect(code({ ...base, type: 'clear' })).toBe('invalid_payload');
    expect(code({ ...base, type: 'setEvent', payload: { eventId: '../x' } })).toBe('invalid_payload');
    for (const p of [
      { sector: '', row: 1, seats: [1] },
      { sector: 'A', row: 1, seats: [] },
      { sector: 'A', row: null, seats: [1] },
      { sector: 'A', row: '1', seats: [1] },
      { sector: 'A', row: 1, seats: [1, 1] },
      { sector: 'A', row: 1, seats: [1.5] },
      { sector: 'A', row: 1, seats: [1, 2, 3, 4, 5, 6, 7] },
    ])
      expect(code({ ...base, type: 'select', payload: p }), JSON.stringify(p)).toBe('invalid_payload');
  });
});

describe('връзка', () => {
  function setup(over: Partial<PickerHandle> = {}) {
    const self = new EventTarget();
    const parent = { postMessage: vi.fn() };
    const picker = new EventTarget() as unknown as PickerElement;
    const emit = (type: string, d: unknown) => picker.dispatchEvent(new CustomEvent(type, { detail: d }));
    const handle = {
      setEvent: vi.fn(async (eventId: string) => {
        emit('picker:event', { eventId, mode: 'ring' });
        return true;
      }),
      clear: vi.fn(),
      select: vi.fn(() => true),
      getSelection: vi.fn(() => detail),
      ...over,
    };
    const stop = connectBridge({
      self: self as unknown as Window,
      parent: parent as unknown as Window,
      origin: HOST,
      picker,
      venueId: 'hall',
      events: new Map([
        ['hall-concert', { mode: 'concert', demo: true }],
        ['hall-ring', { mode: 'ring', demo: true }],
      ]),
    });
    const receive = async (data: unknown, over: { origin?: string; source?: unknown } = {}) => {
      const e = new Event('message');
      Object.assign(e, { data, origin: over.origin ?? HOST, source: 'source' in over ? over.source : parent });
      self.dispatchEvent(e);
      await new Promise((r) => setTimeout(r));
    };
    const ready = () => {
      picker.picker = handle;
      emit('picker:ready', { eventId: 'hall-concert', renderer: '2d' });
      parent.postMessage.mockClear();
    };
    const types = () => parent.postMessage.mock.calls.map(([m]) => (m.type === 'error' ? m.payload.code : m.type));
    return { parent, emit, handle, receive, ready, types, stop };
  }

  it('праща само до точния произход', () => {
    const t = setup();
    t.emit('picker:ready', { eventId: 'hall-concert', renderer: '3d' });
    t.emit('picker:select', detail);
    t.emit('picker:clear', { eventId: 'hall-concert' });
    expect(t.types()).toEqual(['ready', 'selection', 'cleared']);
    for (const [, target] of t.parent.postMessage.mock.calls) expect(target).toBe(HOST);
    expect(t.parent.postMessage.mock.calls[1]![0].payload.trigger).toBe('user');
    for (const [m] of t.parent.postMessage.mock.calls) expect(parseOutbound(m)?.ok).toBe(true);
  });

  it('не отговаря на чужд произход или чужд прозорец', async () => {
    const t = setup();
    t.ready();
    await t.receive(inbound('clear', {}), { origin: 'https://evil.bg' });
    await t.receive(inbound('clear', {}), { origin: 'null' });
    await t.receive(inbound('clear', {}), { source: { postMessage() {} } });
    await t.receive(inbound('clear', {}), { source: null });
    await t.receive({ hello: 1 });
    expect(t.handle.clear).not.toHaveBeenCalled();
    expect(t.parent.postMessage).not.toHaveBeenCalled();
  });

  it('всяка команда получава точно един отговор', async () => {
    const t = setup();
    t.ready();
    await t.receive(inbound('select', { sector: 'A.1', row: 4, seats: [11, 12] }));
    expect(t.parent.postMessage.mock.calls[0]![0].payload.trigger).toBe('host');
    await t.receive(inbound('clear', {}));
    await t.receive(inbound('setEvent', { eventId: 'hall-ring' }));
    await t.receive(inbound('setEvent', { eventId: 'hall-ring' }));
    await t.receive(inbound('setEvent', { eventId: 'other-hall' }));
    expect(t.types()).toEqual(['selection', 'cleared', 'event', 'event', 'unknown_event']);
    expect(t.handle.setEvent).not.toHaveBeenCalledWith('other-hall');
  });

  /** Като контролера: нов setEvent прекъсва предишния, който тогава връща false. */
  function slowEvents(t: ReturnType<typeof setup>) {
    let shown = 'hall-concert';
    let pending: ((ok: boolean) => void) | null = null;
    t.handle.setEvent = async (eventId) => {
      if (eventId === shown && !pending) return true;
      pending?.(false);
      if (!(await new Promise<boolean>((done) => (pending = done)))) return false;
      shown = eventId;
      t.emit('picker:event', { eventId, mode: 'ring' });
      return true;
    };
    return async (ok = true) => {
      pending?.(ok);
      pending = null;
      await new Promise((r) => setTimeout(r));
    };
  }

  it('печели последният setEvent, дори да връща към показаното събитие', async () => {
    const t = setup();
    t.ready();
    const finish = slowEvents(t);
    await t.receive(inbound('setEvent', { eventId: 'hall-ring' }));
    await t.receive(inbound('setEvent', { eventId: 'hall-concert' }));
    expect(t.types()).toEqual([]);
    await finish();
    expect(t.types()).toEqual(['event']);
    expect(t.parent.postMessage.mock.calls[0]![0].payload.eventId).toBe('hall-concert');
  });

  it('select и clear изчакват започнатия setEvent', async () => {
    const t = setup();
    t.ready();
    const finish = slowEvents(t);
    await t.receive(inbound('setEvent', { eventId: 'hall-ring' }));
    await t.receive(inbound('select', { sector: 'A.1', row: 4, seats: [11, 12] }));
    await t.receive(inbound('clear', {}));
    expect(t.handle.select).not.toHaveBeenCalled();
    await finish();
    expect(t.types()).toEqual(['event', 'selection', 'cleared']);
  });

  it('select след неуспешен setEvent не избира места от старото събитие', async () => {
    const t = setup();
    t.ready();
    const finish = slowEvents(t);
    await t.receive(inbound('setEvent', { eventId: 'hall-ring' }));
    await t.receive(inbound('select', { sector: 'A.1', row: 4, seats: [11, 12] }));
    await finish(false);
    expect(t.types()).toEqual(['unavailable', 'unavailable']);
    expect(t.handle.select).not.toHaveBeenCalled();
    await t.receive(inbound('select', { sector: 'A.1', row: 4, seats: [11, 12] }));
    expect(t.types().at(-1)).toBe('selection');
  });

  it('съобщава, че данните не са се заредили, и пак чака ready', async () => {
    const t = setup();
    t.emit('picker:failed', {});
    await t.receive(inbound('clear', {}));
    expect(t.types()).toEqual(['unavailable', 'unavailable']);
    t.ready();
    await t.receive(inbound('clear', {}));
    expect(t.types()).toEqual(['cleared']);
  });

  it('не дублира, ако компонентът сам съобщи промяната', async () => {
    const t = setup({
      select: () => (t.emit('picker:select', detail), true),
      clear: () => void t.emit('picker:clear', { eventId: 'hall-concert' }),
    });
    t.ready();
    await t.receive(inbound('select', { sector: 'A.1', row: 4, seats: [11, 12] }));
    await t.receive(inbound('clear', {}));
    expect(t.types()).toEqual(['selection', 'cleared']);
  });

  it('заети места не се връщат като избор', async () => {
    const t = setup({ getSelection: () => null });
    t.ready();
    await t.receive(inbound('select', { sector: 'A.1', row: 4, seats: [11, 12] }));
    expect(t.types()).toEqual(['unavailable']);
  });

  it('грешките имат код', async () => {
    const t = setup({ select: () => false, setEvent: async () => Promise.reject(new Error('мрежа')) });
    await t.receive(inbound('clear', {}));
    expect(t.types()).toEqual(['not_ready']);
    t.ready();
    await t.receive(inbound('select', { sector: 'A.1', row: 4, seats: [11] }));
    await t.receive({ ...inbound('clear', {}), version: 9 });
    await t.receive(inbound('setEvent', { eventId: 'hall-ring' }));
    expect(t.types()).toEqual(['unavailable', 'unsupported_version', 'unavailable']);
  });

  it('спира след откачане', async () => {
    const t = setup();
    t.ready();
    t.stop();
    t.emit('picker:select', detail);
    await t.receive(inbound('clear', {}));
    expect(t.parent.postMessage).not.toHaveBeenCalled();
  });
});

describe('примерите в README', () => {
  const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8');
  const example = (name: string): unknown =>
    JSON.parse(readme.split(`<!-- example:${name} -->`)[1]!.match(/```json\n([\s\S]*?)```/)![1]!);

  it('залата и събитието са валидни и имат места', () => {
    const venue = Venue.parse(example('venue'));
    const event = EventConfig.parse(example('event'));
    expect(checkEventAgainstVenue(event, venue)).toEqual([]);
    for (const layout of ['seated', 'standing'] as const) {
      const map = buildSeatMap(venue, layout);
      expect(map.sectors.map((x) => x.id)).toEqual([layout === 'seated' ? 'P' : 'Fan', 'T1']);
      expect(map.sectors.every((x) => x.count > 50)).toBe(true);
    }
    const map = buildSeatMap(venue, event.layout);
    expect(sampleOccupancy(event, map).some((x) => x === 0)).toBe(true);
  });

  it('примерният selection минава проверката', () => {
    const payload = JSON.parse(readme.split('`payload` на `selection`:')[1]!.match(/```json\n([\s\S]*?)```/)![1]!) as never;
    expect(parseOutbound(outbound('selection', payload))?.ok).toBe(true);
  });

  it('местата в примерите за вграждане са свободни и с посочената цена', () => {
    const shown = JSON.parse(readme.split('`payload` на `selection`:')[1]!.match(/```json\n([\s\S]*?)```/)![1]!) as SelectionDetail;
    const event = events.find((e) => e.id === shown.eventId)!;
    const map = buildSeatMap(venueById(event.venueId), event.layout);
    const status = sampleOccupancy(event, map);
    const sector = map.sectors[map.sectorIndex.get(shown.sector)!]!;
    for (const n of shown.seats) expect(status[findSeat(map, shown.sector, shown.row!, n)], `място ${n}`).toBe(0);
    const category = event.categories.find((c) => c.id === event.pricing[sector.def.priceGroup])!;
    expect(shown.price).toMatchObject({ perSeatCents: category.amountCents, categoryId: category.id });
    const { sector: id, row, seats } = shown;
    expect(readme).toContain(`&sector=${id}&row=${row}&seats=${seats[0]}-${seats.at(-1)}`);
    expect(readme).toContain(`send('select', { sector: '${id}', row: ${row}, seats: [${seats.join(', ')}] })`);
  });
});
