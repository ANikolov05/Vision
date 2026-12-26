/**
 * Контактната форма без HTTP рамка около нея: проверка, защита от автоматични съобщения и
 * изпращане през Resend. Всичко външно (env, fetch, час) се подава, за да се тества без мрежа.
 */
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { domainToASCII } from 'node:url';
import { z } from 'zod';
import type { Lang } from '../i18n';
import { contactMessages, type ContactCode } from './contact-messages';

export const MIN_FILL_MS = 3_000;
export const MAX_AGE_MS = 2 * 60 * 60 * 1000;
export const MAX_BODY_BYTES = 32 * 1024;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX = 8;
const SEND_TIMEOUT_MS = 10_000;

export const LIMITS = { name: 100, hall: 150, email: 254, message: 4000 } as const;
export type Field = keyof typeof LIMITS;

// Без нови редове и други управляващи знаци: тези полета стигат до темата и адресите на писмото.
const line = (max: number) =>
  z
    .string()
    .max(max * 2, 'too_long')
    .trim()
    .min(1, 'required')
    .max(max, 'too_long')
    .regex(/^[^\p{Cc}\u2028\u2029]*$/u, 'invalid');

/** Като проверката на Zod, но и с домейни от първо ниво в punycode: .бг е xn--90ae. */
const EMAIL =
  /^(?!\.)(?!.*\.\.)[A-Za-z0-9_'+\-.]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+(?:[A-Za-z]{2,}|xn--[A-Za-z0-9-]*[A-Za-z0-9])$/i;

/** Домейн на кирилица става punycode: пощенските услуги приемат само такъв адрес. */
const asciiDomain = (email: string) =>
  email.replace(/@([\p{L}\p{M}\p{N}.-]+)$/u, (_, domain: string) => `@${domainToASCII(domain)}`);

const Payload = z.object({
  name: line(LIMITS.name),
  hall: line(LIMITS.hall),
  email: line(LIMITS.email).transform(asciiDomain).pipe(z.string().regex(EMAIL, 'invalid')),
  message: z.string().max(LIMITS.message * 2, 'too_long').trim().min(1, 'required').max(LIMITS.message, 'too_long'),
});
type Payload = z.infer<typeof Payload>;

const Envelope = z.object({
  lang: z.enum(['bg', 'en']).catch('bg'),
  token: z.string().max(300).catch(''),
  /** Скрито поле. Човек не го вижда и го оставя празно. */
  website: z.string().catch('x'),
});

export interface ContactConfig {
  apiKey: string;
  to: string;
  from: string;
  secret: string;
}

export function readConfig(env: Record<string, string | undefined>): ContactConfig | null {
  const apiKey = env['RESEND_API_KEY']?.trim();
  const to = env['CONTACT_TO']?.trim();
  const from = env['CONTACT_FROM']?.trim();
  const secret = env['CONTACT_TOKEN_SECRET']?.trim();
  return apiKey && to && from && secret ? { apiKey, to, from, secret } : null;
}

const sign = (secret: string, body: string) => createHmac('sha256', secret).update(body).digest('base64url');

export function issueToken(secret: string, now = Date.now()): string {
  const body = `${now}.${randomUUID()}`;
  return `${body}.${sign(secret, body)}`;
}

export type TokenCheck = { ok: true; nonce: string } | { ok: false; code: 'token' | 'too_fast' | 'expired' };

export function checkToken(secret: string, token: string, now = Date.now()): TokenCheck {
  const [ts, nonce, mac, ...rest] = token.split('.');
  if (!ts || !nonce || !mac || rest.length) return { ok: false, code: 'token' };
  const expected = Buffer.from(sign(secret, `${ts}.${nonce}`));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, code: 'token' };
  const age = now - Number(ts);
  if (age > MAX_AGE_MS) return { ok: false, code: 'expired' };
  if (age < MIN_FILL_MS) return { ok: false, code: 'too_fast' };
  return { ok: true, nonce };
}

/**
 * Паметта за честота и за използвани токени е в процеса. На serverless всяка инстанция има своя и
 * я губи при рестарт, така че това спира само прости повторения. За твърда граница трябва общо
 * хранилище или правило в защитната стена на хостинга.
 */
export class ContactGuard {
  private hits = new Map<string, number[]>();
  private used = new Map<string, number>();

  allow(ip: string, now: number): boolean {
    if (this.hits.size > 5000)
      for (const [key, times] of this.hits) if ((times.at(-1) ?? 0) <= now - RATE_WINDOW_MS) this.hits.delete(key);
    const recent = (this.hits.get(ip) ?? []).filter((t) => t > now - RATE_WINDOW_MS);
    if (recent.length >= RATE_MAX) return false;
    recent.push(now);
    this.hits.set(ip, recent);
    return true;
  }

  /** false, ако токенът вече е ползван. */
  claim(nonce: string, now: number): boolean {
    for (const [key, until] of this.used) if (until <= now) this.used.delete(key);
    if (this.used.has(nonce)) return false;
    this.used.set(nonce, now + MAX_AGE_MS);
    return true;
  }

  /** При неуспешно изпращане същият токен трябва да може да се опита пак. */
  release(nonce: string): void {
    this.used.delete(nonce);
  }
}

export interface ContactResult {
  status: number;
  body: { ok: true; message: string } | { ok: false; code: ContactCode; message: string; fields?: Partial<Record<Field, string>> };
  /** Секунди за Retry-After. */
  retryAfter?: number;
}

export interface ContactDeps {
  config: ContactConfig | null;
  guard: ContactGuard;
  ip: string;
  fetch: typeof fetch;
  now?: number;
}

const HTTP_STATUS: Record<ContactCode, number> = {
  not_configured: 503,
  bad_request: 400,
  too_large: 413,
  origin: 403,
  rate_limited: 429,
  rejected: 400,
  token: 400,
  too_fast: 425,
  expired: 400,
  replayed: 409,
  invalid: 422,
  provider: 502,
};

export function failure(code: ContactCode, lang: Lang, fields?: Partial<Record<Field, string>>): ContactResult {
  return {
    status: HTTP_STATUS[code],
    body: { ok: false, code, message: contactMessages[lang].errors[code], ...(fields ? { fields } : {}) },
    ...(code === 'rate_limited' ? { retryAfter: RATE_WINDOW_MS / 1000 } : {}),
  };
}

export async function handleContact(raw: unknown, deps: ContactDeps): Promise<ContactResult> {
  const { config, guard, ip } = deps;
  const now = deps.now ?? Date.now();
  const envelope = Envelope.safeParse(raw);
  if (!envelope.success) return failure('bad_request', 'bg');
  const { lang, token, website } = envelope.data;

  if (!config) return failure('not_configured', lang);
  if (!guard.allow(ip, now)) return failure('rate_limited', lang);
  if (website !== '') return failure('rejected', lang);

  const payload = Payload.safeParse(raw);
  if (!payload.success) return failure('invalid', lang, fieldErrors(payload.error, lang));

  const check = checkToken(config.secret, token, now);
  if (!check.ok) return failure(check.code, lang);
  if (!guard.claim(check.nonce, now)) return failure('replayed', lang);

  const sent = await sendMail(payload.data, lang, check.nonce, config, deps.fetch);
  if (!sent) {
    guard.release(check.nonce);
    return failure('provider', lang);
  }
  return { status: 200, body: { ok: true, message: contactMessages[lang].success } };
}

function fieldErrors(error: z.ZodError, lang: Lang): Partial<Record<Field, string>> {
  const out: Partial<Record<Field, string>> = {};
  for (const issue of error.issues) {
    const field = issue.path[0] as Field;
    if (out[field]) continue;
    const texts = contactMessages[lang].fields[field];
    out[field] =
      issue.message === 'too_long' ? texts.tooLong(LIMITS[field]) : issue.message === 'invalid' ? texts.invalid : texts.required;
  }
  return out;
}

/** Само true или false: отговорът на доставчика не стига до посетителя и не се записва. */
async function sendMail(
  p: Payload,
  lang: Lang,
  nonce: string,
  config: ContactConfig,
  doFetch: typeof fetch,
): Promise<boolean> {
  const body = JSON.stringify({
    from: config.from,
    to: [config.to],
    reply_to: p.email,
    subject: `Запитване от сайта: ${p.hall}`,
    text: `Име: ${p.name}\nЗала или организация: ${p.hall}\nИмейл: ${p.email}\nЕзик на страницата: ${lang}\n\n${p.message}\n`,
  });
  try {
    const res = await doFetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${config.apiKey}`,
        'content-type': 'application/json',
        // Същият опит не праща второ писмо, а поправеният текст е ново: Resend отказва стар ключ с друго съдържание.
        'idempotency-key': `contact-${nonce}-${createHash('sha256').update(body).digest('hex').slice(0, 32)}`,
      },
      body,
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Чете тялото, но спира веднага щом надхвърли границата, дори без Content-Length. */
export async function readLimited(request: Request, max = MAX_BODY_BYTES): Promise<string | null> {
  if (Number(request.headers.get('content-length') ?? 0) > max) return null;
  const reader = request.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Заявката идва от страница на същия адрес. Липсващ Origin се отказва: браузърите го пращат при POST. */
export function sameOrigin(request: Request, site: URL | undefined): boolean {
  const origin = request.headers.get('origin');
  if (!origin || !URL.canParse(origin)) return false;
  const host = new URL(origin).host;
  return host === request.headers.get('host') || host === site?.host;
}
