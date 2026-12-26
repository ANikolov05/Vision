/**
 * Чете всички JSON файлове от data/ при build и ги валидира. Нова зала или събитие се
 * добавя само с нов файл. Ползва се единствено на сървъра и при build: Zod не стига до браузъра.
 */
import { z } from 'zod';
import { checkEventAgainstVenue, EventConfig, Venue } from './index';

const venueFiles = import.meta.glob<string>('/data/venues/*.json', { eager: true, query: '?raw', import: 'default' });
const eventFiles = import.meta.glob<string>('/data/events/*.json', { eager: true, query: '?raw', import: 'default' });

/** Файловете се четат като текст, за да каже грешката кой от тях е счупен. */
function readJson(path: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new Error(`${path} не е валиден JSON: ${(cause as Error).message}`, { cause });
  }
}

function parseAll<S extends z.ZodType<{ id: string }>>(files: Record<string, string>, schema: S) {
  const out = new Map<string, z.output<S>>();
  for (const [path, text] of Object.entries(files)) {
    const parsed = schema.safeParse(readJson(path, text));
    if (!parsed.success) throw new Error(`${path} не минава схемата:\n${z.prettifyError(parsed.error)}`);
    const id = path.split('/').pop()!.replace(/\.json$/, '');
    if (parsed.data.id !== id) throw new Error(`${path}: id „${parsed.data.id}“ не съвпада с името на файла`);
    out.set(id, parsed.data);
  }
  return out;
}

export const venues = parseAll(venueFiles, Venue);
export const events = parseAll(eventFiles, EventConfig);

for (const event of events.values()) {
  const venue = venues.get(event.venueId);
  if (!venue) throw new Error(`Събитие ${event.id} сочи към липсваща зала ${event.venueId}`);
  const problems = checkEventAgainstVenue(event, venue);
  if (problems.length) throw new Error(problems.join('\n'));
}

const MODE_ORDER = ['concert', 'basketball', 'volleyball', 'ring'];

export function eventsFor(venueId: string): EventConfig[] {
  return [...events.values()]
    .filter((e) => e.venueId === venueId)
    .sort((a, b) => MODE_ORDER.indexOf(a.mode) - MODE_ORDER.indexOf(b.mode) || a.id.localeCompare(b.id));
}
