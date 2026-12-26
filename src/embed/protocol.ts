/**
 * Съобщенията между вградения избор на място и страницата, която го вгражда.
 * Без DOM и без зависимости: ползва се от рамката, от тестовата страница и от тестовете.
 */
import type { SelectionDetail } from '@/ui/contract';
import { site } from '@/config/site';

export const SOURCE = site.messageSource;
export const VERSION = 1;
/** Колкото места най-много се избират наведнъж; повече в съобщение е грешка. */
export const MAX_SEATS = 6;

export type ErrorCode =
  /** Рамката още зарежда; изчакай `ready`. */
  | 'not_ready'
  | 'unsupported_version'
  | 'unknown_type'
  | 'invalid_payload'
  /** Няма такова събитие или е в друга зала. */
  | 'unknown_event'
  /** Местата ги няма или са заети, секторът е затворен, събитието не се зареди. */
  | 'unavailable';

export interface SelectionPayload {
  eventId: string;
  venueId: string;
  sector: string;
  /** null при правостоящи. */
  row: number | null;
  /** Празно при правостоящи; броят е в `quantity`. */
  seats: number[];
  quantity: number;
  /** Цели числа в евроцентове. */
  price: { perSeatCents: number; totalCents: number; currency: 'EUR'; categoryId: string };
  /** true, докато цените и заетостта са примерни. */
  demo: boolean;
  /** user: зрителят натисна бутона; host: отговор на `select` от външната страница. */
  trigger: 'user' | 'host';
}

/** От рамката към външната страница. */
export interface OutboundMap {
  ready: { eventId: string; venueId: string; renderer: '3d' | '2d' };
  selection: SelectionPayload;
  cleared: { eventId: string };
  event: { eventId: string; mode: string };
  error: { code: ErrorCode; message: string };
}

/** От външната страница към рамката. */
export interface InboundMap {
  setEvent: { eventId: string };
  select: { sector: string; row: number | null; seats: number[] };
  clear: Record<string, never>;
}

type EnvelopeOf<M> = {
  [K in keyof M]: { source: typeof SOURCE; version: typeof VERSION; type: K; payload: M[K] };
}[keyof M];

export type OutboundMessage = EnvelopeOf<OutboundMap>;
export type InboundMessage = EnvelopeOf<InboundMap>;

export function outbound<K extends keyof OutboundMap>(type: K, payload: OutboundMap[K]) {
  return { source: SOURCE, version: VERSION, type, payload } as const;
}

export function inbound<K extends keyof InboundMap>(type: K, payload: InboundMap[K]) {
  return { source: SOURCE, version: VERSION, type, payload } as const;
}

/** Изрежда полетата едно по едно, за да не излезе навън нищо, което форматът не описва. */
export function selectionPayload(
  d: SelectionDetail,
  extra: { demo: boolean; trigger: SelectionPayload['trigger'] },
): SelectionPayload {
  return {
    eventId: d.eventId,
    venueId: d.venueId,
    sector: d.sector,
    row: d.row,
    seats: [...d.seats],
    quantity: d.quantity,
    price: {
      perSeatCents: d.price.perSeatCents,
      totalCents: d.price.totalCents,
      currency: d.price.currency,
      categoryId: d.price.categoryId,
    },
    demo: extra.demo,
    trigger: extra.trigger,
  };
}

export type Parsed<M> =
  | { ok: true; message: M }
  /** Наше съобщение, но сгрешено: на него се отговаря с `error`. */
  | { ok: false; code: ErrorCode; reason: string }
  /** Чуждо съобщение: подминава се мълчаливо. */
  | null;

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const isText = (v: unknown, max = 64): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const isSlug = (v: unknown): v is string => isText(v, 80) && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(v);

/** Ред и места: или номерирани (ред и поне едно място), или правостоящи (без ред и без места). */
function isPlace(p: Obj): boolean {
  if (!isText(p.sector) || !Array.isArray(p.seats)) return false;
  const seats: unknown[] = p.seats;
  if (p.row === null) return seats.length === 0;
  return (
    isInt(p.row) &&
    seats.length > 0 &&
    seats.length <= MAX_SEATS &&
    seats.every(isInt) &&
    new Set(seats).size === seats.length
  );
}

const inboundPayload: Record<keyof InboundMap, (p: Obj) => InboundMap[keyof InboundMap] | null> = {
  setEvent: (p) => (isSlug(p.eventId) ? { eventId: p.eventId } : null),
  select: (p) =>
    isPlace(p) ? { sector: p.sector as string, row: p.row as number | null, seats: [...(p.seats as number[])] } : null,
  clear: () => ({}),
};

const ERROR_CODES: readonly ErrorCode[] = [
  'not_ready',
  'unsupported_version',
  'unknown_type',
  'invalid_payload',
  'unknown_event',
  'unavailable',
];

const outboundPayload: Record<keyof OutboundMap, (p: Obj) => boolean> = {
  ready: (p) => isSlug(p.eventId) && isSlug(p.venueId) && (p.renderer === '3d' || p.renderer === '2d'),
  selection: (p) => {
    const { price } = p;
    return (
      isSlug(p.eventId) &&
      isSlug(p.venueId) &&
      isPlace(p) &&
      isInt(p.quantity) &&
      p.quantity > 0 &&
      (p.row === null || p.quantity === (p.seats as unknown[]).length) &&
      isObj(price) &&
      isInt(price.perSeatCents) &&
      price.totalCents === price.perSeatCents * p.quantity &&
      price.currency === 'EUR' &&
      isSlug(price.categoryId) &&
      typeof p.demo === 'boolean' &&
      (p.trigger === 'user' || p.trigger === 'host')
    );
  },
  cleared: (p) => isSlug(p.eventId),
  event: (p) => isSlug(p.eventId) && isText(p.mode),
  error: (p) => ERROR_CODES.includes(p.code as ErrorCode) && isText(p.message, 500),
};

function open(data: unknown): { type: string; payload: Obj } | Exclude<Parsed<never>, { ok: true }> {
  if (!isObj(data) || data.source !== SOURCE) return null;
  if (data.version !== VERSION)
    return { ok: false, code: 'unsupported_version', reason: `Очаквам version: ${VERSION}` };
  if (!isText(data.type)) return { ok: false, code: 'unknown_type', reason: 'Липсва type' };
  if (!isObj(data.payload)) return { ok: false, code: 'invalid_payload', reason: 'payload трябва да е обект' };
  return { type: data.type, payload: data.payload };
}

const unknownType = (type: string) =>
  ({ ok: false, code: 'unknown_type', reason: `Непознат тип „${type}“` }) as const;
const badPayload = (type: string) =>
  ({ ok: false, code: 'invalid_payload', reason: `Сгрешено съдържание на „${type}“` }) as const;

export function parseInbound(data: unknown): Parsed<InboundMessage> {
  const env = open(data);
  if (!env || 'ok' in env) return env;
  if (!Object.hasOwn(inboundPayload, env.type)) return unknownType(env.type);
  const type = env.type as keyof InboundMap;
  const payload = inboundPayload[type](env.payload);
  if (!payload) return badPayload(type);
  return { ok: true, message: { source: SOURCE, version: VERSION, type, payload } as InboundMessage };
}

export function parseOutbound(data: unknown): Parsed<OutboundMessage> {
  const env = open(data);
  if (!env || 'ok' in env) return env;
  if (!Object.hasOwn(outboundPayload, env.type)) return unknownType(env.type);
  const type = env.type as keyof OutboundMap;
  if (!outboundPayload[type](env.payload)) return badPayload(type);
  return {
    ok: true,
    message: { source: SOURCE, version: VERSION, type, payload: env.payload } as unknown as OutboundMessage,
  };
}
