import { getSecret } from 'astro:env/server';
import { events, eventsFor } from '@/schema/load';
import { frameAncestors, originsFor, parseAllowlist } from './origin';

let warned = '';

function allowlist(): string[] {
  const raw = getSecret('EMBED_ALLOWED_ORIGINS');
  const { origins, invalid } = parseAllowlist(raw);
  if (invalid.length && warned !== raw) {
    warned = raw ?? '';
    console.warn(`EMBED_ALLOWED_ORIGINS: пропускам ${invalid.join(', ')}. Очаквам точен произход като https://example.bg`);
  }
  return origins;
}

/** Всичко, което зависи от заявката: събитието, разрешените адреси и заглавките на отговора. */
export function prepareEmbed(eventId: string | undefined, url: URL, response: ResponseInit & { headers: Headers }) {
  const event = events.get(eventId ?? '');
  const allowed = originsFor(allowlist(), url.searchParams.get('parent'));

  response.headers.set('Content-Security-Policy', frameAncestors(allowed));
  response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  // Списъкът с адреси се чете при заявка, затова CDN пази страницата кратко, а браузърът проверява всеки път.
  response.headers.set('Cache-Control', event ? 'public, max-age=0, s-maxage=300' : 'no-store');
  if (!event) response.status = 404;

  const siblings = event ? eventsFor(event.venueId).map((e) => [e.id, { mode: e.mode, demo: e.demo }] as const) : [];
  return { event, allowed, siblings };
}
