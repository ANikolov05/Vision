import type { APIRoute } from 'astro';
import type { Lang } from '@/i18n';
import {
  ContactGuard,
  failure,
  handleContact,
  issueToken,
  MIN_FILL_MS,
  readConfig,
  readLimited,
  sameOrigin,
  type ContactResult,
} from '@/server/contact';

export const prerender = false;

// В production променливите идват от средата на процеса. При разработка се чете .env, ако го има.
// process.env вместо import.meta.env: второто би записало тайните в изхода на build.
if (import.meta.env.DEV) {
  try {
    process.loadEnvFile();
  } catch {
    // Няма .env. Формата честно ще каже, че изпращането не е настроено.
  }
}

const guard = new ContactGuard();

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });

const reply = (r: ContactResult) =>
  json(r.status, r.body, r.retryAfter ? { 'retry-after': String(r.retryAfter) } : {});

const langOf = (value: string | null): Lang => (value === 'en' ? 'en' : 'bg');

export const GET: APIRoute = ({ url }) => {
  const config = readConfig(process.env);
  if (!config) return reply(failure('not_configured', langOf(url.searchParams.get('lang'))));
  return json(200, { ok: true, token: issueToken(config.secret), minFillMs: MIN_FILL_MS });
};

export const POST: APIRoute = async ({ request, url, clientAddress, site }) => {
  const lang = langOf(url.searchParams.get('lang'));
  if (!sameOrigin(request, site)) return reply(failure('origin', lang));
  if (!request.headers.get('content-type')?.startsWith('application/json')) return reply(failure('bad_request', lang));
  const text = await readLimited(request);
  if (text === null) return reply(failure('too_large', lang));
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return reply(failure('bad_request', lang));
  }
  return reply(await handleContact(raw, { config: readConfig(process.env), guard, ip: clientAddress, fetch }));
};
