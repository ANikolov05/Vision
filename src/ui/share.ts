/** Споделената гледка в адреса: ?event=…&sector=B.2.3&row=6&seats=5-6. */
import type { SelectionDetail } from './contract';

export interface SharedView {
  event: string | null;
  sector: string | null;
  row: number | null;
  seats: number[];
  /** Гледка от зона за правостоящи: там няма ред и място. */
  zone: boolean;
}

/**
 * Дали текст от адреса прилича на id на сектор. Непознатият сектор се показва в съобщение, а там не бива
 * да попада произволен текст.
 */
export const looksLikeId = (s: string): boolean => /^[\p{L}\d.-]{1,12}$/u.test(s);

export function parseShare(search: string): SharedView {
  const q = new URLSearchParams(search);
  const int = (s: string | null | undefined) => (s && /^\d{1,4}$/.test(s) ? Number(s) : null);
  const seats: number[] = [];
  for (const part of (q.get('seats') ?? '').split(',')) {
    const [a, b] = part.split(/[-–]/).map((x) => int(x.trim()));
    if (a === null || a === undefined) continue;
    const end = b ?? a;
    for (let n = a; n <= end && n < a + 20; n++) seats.push(n);
  }
  return { event: q.get('event'), sector: q.get('sector'), row: int(q.get('row')), seats, zone: q.get('view') === 'zone' };
}

/** Обновява само своите параметри и пази останалите. */
export function shareSearch(
  search: string,
  view: { event: string; sector: string | null; selection: SelectionDetail | null },
): string {
  const q = new URLSearchParams(search);
  for (const key of ['event', 'sector', 'row', 'seats', 'view']) q.delete(key);
  q.set('event', view.event);
  if (view.sector) q.set('sector', view.sector);
  const sel = view.selection;
  if (sel && sel.row !== null) {
    q.set('row', String(sel.row));
    const [first, last] = [sel.seats[0]!, sel.seats[sel.seats.length - 1]!];
    const run = last - first === sel.seats.length - 1;
    q.set('seats', run && last > first ? `${first}-${last}` : sel.seats.join(','));
  } else if (sel) q.set('view', 'zone');
  return `?${q.toString()}`;
}
