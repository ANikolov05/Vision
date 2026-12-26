import { describe, expect, it, vi } from 'vitest';
import {
  checkToken,
  ContactGuard,
  handleContact,
  issueToken,
  MAX_AGE_MS,
  MIN_FILL_MS,
  readConfig,
  readLimited,
  sameOrigin,
  type ContactDeps,
} from '../../src/server/contact';
import { GET, POST } from '../../src/pages/api/contact';

const T0 = 1_800_000_000_000;
const config = { apiKey: 're_test', to: 'to@example.com', from: 'Form <form@example.com>', secret: 'secret' };
const valid = { name: 'Мария Петрова', hall: 'Зала Пример', email: 'maria@example.com', message: 'Здравейте,\nимаме въпрос.', website: '', lang: 'bg' };

function setup(over: Partial<ContactDeps> = {}) {
  const fetchMock = vi.fn<typeof fetch>(async () => new Response('{"id":"1"}', { status: 200 }));
  const deps: ContactDeps = { config, guard: new ContactGuard(), ip: '192.0.2.1', fetch: fetchMock, now: T0 + MIN_FILL_MS, ...over };
  const send = (body: Record<string, unknown> = {}) =>
    handleContact({ ...valid, token: issueToken(config.secret, T0), ...body }, deps);
  return { deps, send, fetchMock };
}

describe('изпращане', () => {
  it('праща валидно съобщение с адрес за отговор на посетителя', async () => {
    const { send, fetchMock } = setup();
    expect(await send()).toMatchObject({ status: 200, body: { ok: true } });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.resend.com/emails');
    const mail = JSON.parse(String(init!.body)) as Record<string, unknown>;
    expect(mail).toMatchObject({ from: config.from, to: [config.to], reply_to: valid.email });
    expect(mail['subject']).toContain(valid.hall);
    expect(mail['text']).toContain(valid.message);
  });

  it('без настроена среда връща 503 и не вика доставчика', async () => {
    const { send, fetchMock } = setup({ config: null });
    expect(await send({ lang: 'en' })).toMatchObject({ status: 503, body: { ok: false, code: 'not_configured', message: expect.stringContaining('not set up') } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['отказ', async () => new Response('secret detail', { status: 422 })],
    ['прекъсната връзка', async () => { throw new TypeError('network'); }],
  ])('при %s от доставчика признава неуспеха и допуска нов опит', async (_, impl) => {
    const { send, fetchMock } = setup();
    const token = issueToken(config.secret, T0);
    fetchMock.mockImplementationOnce(impl);
    const first = await send({ token });
    expect(first).toMatchObject({ status: 502, body: { ok: false, code: 'provider' } });
    expect(JSON.stringify(first.body)).not.toContain('secret detail');
    expect(await send({ token })).toMatchObject({ status: 200 });
  });
});

describe('повторен опит', () => {
  it('без промяна носи същия ключ, а с поправен текст нов', async () => {
    const { send, fetchMock } = setup();
    fetchMock.mockImplementation(async () => new Response('', { status: 500 }));
    const token = issueToken(config.secret, T0);
    await send({ token });
    await send({ token });
    await send({ token, email: 'nova@example.com' });
    const keys = fetchMock.mock.calls.map(([, init]) => new Headers(init!.headers).get('idempotency-key'));
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });
});

describe('проверка на полетата', () => {
  it.each([
    ['ivan@пример.бг', 'ivan@xn--e1afmkfd.xn--90ae'],
    ['ivan@xn--e1afmkfd.xn--90ae', 'ivan@xn--e1afmkfd.xn--90ae'],
    ['ivan.petrov+zala@mail.example.bg', 'ivan.petrov+zala@mail.example.bg'],
  ])('приема %s', async (email, reply) => {
    const { send, fetchMock } = setup();
    expect((await send({ email })).status).toBe(200);
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]!.body))).toMatchObject({ reply_to: reply });
  });

  it('посочва всяко празно поле на избрания език', async () => {
    const { send, fetchMock } = setup();
    const r = await send({ name: ' ', hall: '', email: '', message: '', lang: 'en' });
    expect(r).toMatchObject({ status: 422, body: { code: 'invalid', fields: { name: 'Enter your name.', email: expect.any(String), hall: expect.any(String), message: 'Enter a message.' } } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['email', 'не-е-имейл'],
    ['email', 'ivan@пример'],
    ['email', 'ivan@пример.бг/път'],
    ['email', 'иван@пример.бг'],
    ['email', 'a..b@example.com'],
    ['email', 'a@example.com\r\nBcc: x@example.com'],
    ['hall', 'Зала\nBcc: x@example.com'],
    ['name', 'Име\u0000'],
    ['name', 'а'.repeat(101)],
    ['message', 'а'.repeat(4001)],
    ['message', 42],
  ])('отказва %s = %j', async (field, value) => {
    const { send, fetchMock } = setup();
    const r = await send({ [field]: value });
    expect(r.status).toBe(422);
    expect(r.body).toHaveProperty(`fields.${field}`);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([null, [], 'x', 5])('не се чупи от %j', async (raw) => {
    const { deps } = setup();
    expect((await handleContact(raw, deps)).status).toBe(400);
  });
});

describe('защита', () => {
  it('попълнено или липсващо скрито поле не се изпраща и не се представя за успех', async () => {
    const { send, fetchMock } = setup();
    expect(await send({ website: 'https://spam.example' })).toMatchObject({ status: 400, body: { ok: false, code: 'rejected' } });
    expect(await send({ website: undefined })).toMatchObject({ body: { code: 'rejected' } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('токенът важи от 3 секунди до 2 часа и само с верен подпис', () => {
    const token = issueToken('a', T0);
    expect(checkToken('a', token, T0 + MIN_FILL_MS)).toMatchObject({ ok: true });
    expect(checkToken('a', token, T0 + MIN_FILL_MS - 1)).toEqual({ ok: false, code: 'too_fast' });
    expect(checkToken('a', token, T0 - 5000)).toEqual({ ok: false, code: 'too_fast' });
    expect(checkToken('a', token, T0 + MAX_AGE_MS + 1)).toEqual({ ok: false, code: 'expired' });
    expect(checkToken('b', token, T0 + MIN_FILL_MS)).toEqual({ ok: false, code: 'token' });
    expect(checkToken('a', token.replace(String(T0), String(T0 - 9000)), T0)).toEqual({ ok: false, code: 'token' });
    for (const bad of ['', '..', 'a.b.c.d', 'x']) expect(checkToken('a', bad, T0)).toEqual({ ok: false, code: 'token' });
  });

  it('един токен изпраща едно съобщение', async () => {
    const { send, fetchMock } = setup();
    const token = issueToken(config.secret, T0);
    expect((await send({ token })).status).toBe(200);
    expect(await send({ token })).toMatchObject({ status: 409, body: { code: 'replayed' } });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('ограничава опитите по адрес и ги пуска след прозореца', () => {
    const guard = new ContactGuard();
    for (let i = 0; i < 8; i++) expect(guard.allow('192.0.2.1', T0 + i)).toBe(true);
    expect(guard.allow('192.0.2.1', T0 + 9)).toBe(false);
    expect(guard.allow('192.0.2.2', T0 + 9)).toBe(true);
    expect(guard.allow('192.0.2.1', T0 + 11 * 60_000)).toBe(true);
  });

  it('връща 429 при твърде много опити', async () => {
    const { send } = setup();
    for (let i = 0; i < 8; i++) await send();
    expect(await send()).toMatchObject({ status: 429, retryAfter: 600, body: { code: 'rate_limited' } });
  });

  it('спира тяло над границата, дори без Content-Length', async () => {
    const req = (body: string) => new Request('http://x.test/', { method: 'POST', body });
    expect(await readLimited(req('абв'), 10)).toBe('абв');
    expect(await readLimited(req('а'.repeat(10)), 10)).toBeNull();
  });

  it('приема само собствения си адрес', () => {
    const req = (headers: Record<string, string>) => new Request('http://site.test/api/contact', { headers });
    expect(sameOrigin(req({ origin: 'https://site.test', host: 'site.test' }), undefined)).toBe(true);
    expect(sameOrigin(req({ origin: 'https://evil.test', host: 'site.test' }), new URL('https://site.test'))).toBe(false);
    expect(sameOrigin(req({ origin: 'null', host: 'site.test' }), undefined)).toBe(false);
    expect(sameOrigin(req({ host: 'site.test' }), undefined)).toBe(false);
  });

  it('иска и четирите стойности от средата', () => {
    const env = { RESEND_API_KEY: 'a', CONTACT_TO: 'b', CONTACT_FROM: 'c', CONTACT_TOKEN_SECRET: 'd' };
    expect(readConfig(env)).not.toBeNull();
    for (const key of Object.keys(env)) expect(readConfig({ ...env, [key]: ' ' })).toBeNull();
  });
});

describe('/api/contact', () => {
  type Ctx = Parameters<typeof POST>[0];
  const ctx = (request: Request) =>
    ({ request, url: new URL(request.url), clientAddress: '192.0.2.9', site: new URL('https://site.test') }) as unknown as Ctx;
  const post = (headers: Record<string, string>, body = '{}') =>
    POST(ctx(new Request('https://site.test/api/contact?lang=en', { method: 'POST', headers, body }))) as Promise<Response>;

  it('без тайни GET и POST признават, че изпращането не е настроено', async () => {
    vi.stubEnv('RESEND_API_KEY', '');
    const get = (await GET(ctx(new Request('https://site.test/api/contact?lang=en')))) as Response;
    expect(get.status).toBe(503);
    expect(await get.json()).toMatchObject({ ok: false, code: 'not_configured' });
    const res = await post({ origin: 'https://site.test', 'content-type': 'application/json' }, JSON.stringify(valid));
    expect(res.status).toBe(503);
    expect(res.headers.get('cache-control')).toBe('no-store');
    vi.unstubAllEnvs();
  });

  it('отказва чужд произход, друг тип и развален JSON', async () => {
    expect((await post({ origin: 'https://evil.test', 'content-type': 'application/json' })).status).toBe(403);
    expect((await post({ origin: 'https://site.test', 'content-type': 'text/plain' })).status).toBe(400);
    expect((await post({ origin: 'https://site.test', 'content-type': 'application/json' }, '{')).status).toBe(400);
  });
});
