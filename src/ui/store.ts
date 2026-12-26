/** Състоянието на избора. Без DOM, без Three.js и без текстове. */
import type { EventConfig, PriceCategory, Sector } from '../schema';
import {
  anchorSeat,
  bestInSector,
  findSeat,
  freeInSector,
  MAX_TICKETS,
  rowAt,
  seatNumbers,
  SeatStatus,
  windowAround,
  type SeatMap,
  type SeatSector,
} from '../seatmap';
import type { SeatDelta } from '../seats';
import type { SelectionDetail } from './contract';

export type Step = 'overview' | 'sector' | 'seat' | 'chosen';

export interface EventData {
  event: EventConfig;
  map: SeatMap;
  status: Uint8Array;
}

export type Warning =
  | { kind: 'sector-closed' | 'sector-missing'; sector: string; zone: boolean }
  | { kind: 'no-adjacent'; where: 'here' | 'sector'; quantity: number }
  | { kind: 'seats-taken'; seats: number[]; count: number };

export interface PickerState extends EventData {
  step: Step;
  /** Индекс в `map.sectors`. */
  sector: number | null;
  quantity: number;
  /** Индекси на места. При правостоящи е една точка: оттам е гледката. */
  selection: readonly number[];
  /** Избрани места, които не са свободни за текущото събитие. */
  conflicts: readonly number[];
  /** id на ценова категория. */
  filter: string | null;
  /** Последният проблем. Всяко следващо действие го маха. */
  warning: Warning | null;
}

export type Listener = (state: PickerState, prev: PickerState) => void;

export function isOpen(event: EventConfig, sectorId: string): boolean {
  return event.openSectors === 'all' || event.openSectors.includes(sectorId);
}

export function categoryOf(event: EventConfig, sector: Sector): PriceCategory | null {
  const id = event.pricing[sector.priceGroup];
  return event.categories.find((c) => c.id === id) ?? null;
}

export function currentSector(s: PickerState): SeatSector | null {
  return s.sector === null ? null : (s.map.sectors[s.sector] ?? null);
}

/** Отворените сектори от дадена категория; без категория: всички отворени. */
export function sectorsIn(s: Pick<PickerState, 'event' | 'map'>, category: string | null): SeatSector[] {
  return s.map.sectors.filter(
    (x) => isOpen(s.event, x.id) && (category === null || categoryOf(s.event, x.def)?.id === category),
  );
}

export function selectionDetail(s: PickerState): SelectionDetail | null {
  const sector = currentSector(s);
  const first = s.selection[0];
  if (!sector || first === undefined || (s.step !== 'seat' && s.step !== 'chosen')) return null;
  const category = categoryOf(s.event, sector.def);
  if (!category) return null;
  return {
    venueId: s.event.venueId,
    eventId: s.event.id,
    sector: sector.id,
    row: sector.numbered ? rowAt(s.map, first).label : null,
    seats: seatNumbers(s.map, s.selection),
    quantity: s.quantity,
    price: {
      perSeatCents: category.amountCents,
      totalCents: category.amountCents * s.quantity,
      currency: s.event.currency,
      categoryId: category.id,
    },
  };
}

/** Свободната точка, най-близка до средата на зоната: показва типичната, а не най-добрата гледка. */
function middleSpot(map: SeatMap, status: Uint8Array, sector: SeatSector): number {
  let best = -1;
  let bestD = Infinity;
  for (let i = sector.start; i < sector.start + sector.count; i++) {
    if (status[i] !== SeatStatus.Free) continue;
    const d = Math.hypot(map.position[i * 3]! - sector.center[0], map.position[i * 3 + 2]! - sector.center[2]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** Най-близките до сегашния избор съседни свободни места в същия сектор, или null. */
export function nearestFree(s: Pick<PickerState, 'map' | 'status' | 'selection'>): number[] | null {
  const { map, status, selection } = s;
  const n = selection.length;
  const sector = map.sectors[map.sectorOf[selection[0] ?? -1] ?? -1];
  if (!sector?.numbered) return null;
  const middle = (seats: readonly number[]) =>
    [0, 1, 2].map((axis) => seats.reduce((sum, i) => sum + map.position[i * 3 + axis]!, 0) / n);
  const from = middle(selection);
  let best: number[] | null = null;
  let bestD = Infinity;
  for (const row of sector.rows)
    for (let a = row.start; a + n <= row.start + row.count; a++) {
      const seats = Array.from({ length: n }, (_, k) => a + k);
      if (seats.some((i) => status[i] !== SeatStatus.Free)) continue;
      const d = Math.hypot(...middle(seats).map((x, axis) => x - from[axis]!));
      if (d < bestD) [best, bestD] = [seats, d];
    }
  return best;
}

const clampQuantity = (n: number) => Math.max(1, Math.min(MAX_TICKETS, Math.round(n) || 1));

export class PickerStore {
  #state: PickerState;
  #listeners = new Set<Listener>();

  constructor(data: EventData, quantity = 2) {
    this.#state = {
      ...data,
      step: 'overview',
      sector: null,
      quantity: clampQuantity(quantity),
      selection: [],
      conflicts: [],
      filter: null,
      warning: null,
    };
  }

  get state(): PickerState {
    return this.#state;
  }

  subscribe(fn: Listener): () => void {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  #set(patch: Partial<PickerState>): void {
    const prev = this.#state;
    this.#state = { ...prev, warning: null, ...patch };
    for (const fn of [...this.#listeners]) fn(this.#state, prev);
  }

  #conflicts(map: SeatMap, status: Uint8Array, selection: readonly number[]): number[] {
    const first = selection[0];
    if (first === undefined || !map.sectors[map.sectorOf[first]!]!.numbered) return [];
    return selection.filter((i) => status[i] !== SeatStatus.Free);
  }

  openSector(index: number): boolean {
    const sector = this.#state.map.sectors[index];
    if (!sector) return false;
    if (!isOpen(this.#state.event, sector.id)) {
      this.#set({ warning: { kind: 'sector-closed', sector: sector.id, zone: !sector.numbered } });
      return false;
    }
    this.#set({ step: 'sector', sector: index, selection: [], conflicts: [], filter: null });
    return true;
  }

  /** По id от споделен адрес: такъв сектор може и да няма при това събитие. */
  openSectorId(id: string, zone: boolean): boolean {
    const index = this.#state.map.sectorIndex.get(id);
    if (index !== undefined) return this.openSector(index);
    this.#set({ warning: { kind: 'sector-missing', sector: id, zone } });
    return false;
  }

  setFilter(category: string | null): void {
    this.#set({ filter: category === this.#state.filter ? null : category });
  }

  /** Нов брой обезсилва стария избор: съседните места са други. */
  setQuantity(n: number): void {
    const quantity = clampQuantity(n);
    const s = this.#state;
    if (quantity === s.quantity) return;
    const standing = currentSector(s)?.numbered === false;
    if (standing || !s.selection.length) this.#set({ quantity });
    else this.#set({ quantity, selection: [], conflicts: [], step: 'sector' });
  }

  /** Местата, които ще се изберат при докосване на `seat`; null, ако няма достатъчно съседни. */
  windowFor(seat: number): number[] | null {
    const { map, status, quantity } = this.#state;
    const sector = map.sectors[map.sectorOf[seat] ?? -1];
    if (!sector || sector.index !== this.#state.sector) return null;
    return sector.numbered ? windowAround(map, status, seat, quantity) : [seat];
  }

  pickSeat(seat: number): boolean {
    const seats = this.windowFor(seat);
    if (!seats) {
      this.#set({ warning: { kind: 'no-adjacent', where: 'here', quantity: this.#state.quantity } });
      return false;
    }
    this.#set({ step: 'seat', selection: seats, conflicts: [] });
    return true;
  }

  /** Най-добрите съседни места в отворения сектор; при правостоящи: точка в средата на зоната. */
  suggest(): boolean {
    const { map, status, quantity } = this.#state;
    const sector = currentSector(this.#state);
    if (!sector) return false;
    let seats: number[] | null;
    if (sector.numbered) seats = bestInSector(map, status, sector.index, quantity);
    else {
      const spot = freeInSector(map, status, sector.index) >= quantity ? middleSpot(map, status, sector) : -1;
      seats = spot < 0 ? null : [spot];
    }
    if (!seats) {
      this.#set({ warning: { kind: 'no-adjacent', where: 'sector', quantity } });
      return false;
    }
    this.#set({ step: 'seat', selection: seats, conflicts: [] });
    return true;
  }

  /** Вместо заетите: същият брой места, най-близо до избраните. */
  suggestOthers(): boolean {
    const seats = nearestFree(this.#state);
    if (!seats) return false;
    this.#set({ step: 'seat', selection: seats, conflicts: [] });
    return true;
  }

  /** Показва точно тези места, дори да са заети: тогава изборът не може да се потвърди. */
  show(sectorId: string, row: number | null, numbers: readonly number[]): boolean {
    const { map, status, event, quantity } = this.#state;
    const sector = map.sectors[map.sectorIndex.get(sectorId) ?? -1];
    if (!sector || !isOpen(event, sectorId)) return false;
    if (!sector.numbered) {
      const spot = middleSpot(map, status, sector);
      if (spot < 0) return false;
      this.#set({ step: 'seat', sector: sector.index, selection: [spot], conflicts: [], filter: null });
      return true;
    }
    if (row === null || !numbers.length || numbers.length > MAX_TICKETS) return false;
    const seats = [...new Set(numbers)].map((n) => findSeat(map, sectorId, row, n)).sort((a, b) => a - b);
    if (seats.includes(-1)) return false;
    this.#set({
      step: 'seat',
      sector: sector.index,
      quantity: seats.length || quantity,
      selection: seats,
      filter: null,
      ...this.#withConflicts(map, status, seats),
    });
    return true;
  }

  #withConflicts(map: SeatMap, status: Uint8Array, seats: readonly number[]): Pick<PickerState, 'conflicts' | 'warning'> {
    const conflicts = this.#conflicts(map, status, seats);
    return {
      conflicts,
      warning: conflicts.length
        ? { kind: 'seats-taken', seats: seatNumbers(map, conflicts), count: seats.length }
        : null,
    };
  }

  confirm(): boolean {
    const s = this.#state;
    if (s.step !== 'seat' || !s.selection.length || s.conflicts.length) return false;
    this.#set({ step: 'chosen' });
    return true;
  }

  back(): void {
    const { step } = this.#state;
    if (step === 'chosen') this.#set({ step: 'seat' });
    // Местата остават отбелязани, докато не се изберат други.
    else if (step === 'seat') this.#set({ step: 'sector', ...(this.#state.conflicts.length ? { selection: [], conflicts: [] } : {}) });
    else if (step === 'sector') this.reset();
  }

  reset(): void {
    this.#set({ step: 'overview', sector: null, selection: [], conflicts: [], filter: null });
  }

  /** Сменя събитието и пази сектора и местата, ако ги има и са отворени и в новото. */
  setEvent(data: EventData): void {
    const s = this.#state;
    const old = currentSector(s);
    const home = { ...data, step: 'overview', sector: null, selection: [], conflicts: [], filter: null } as const;
    if (!old) return this.#set(home);
    const next = data.map.sectors[data.map.sectorIndex.get(old.id) ?? -1];
    if (!next) return this.#set({ ...home, warning: { kind: 'sector-missing', sector: old.id, zone: !old.numbered } });
    if (!isOpen(data.event, next.id))
      return this.#set({ ...home, warning: { kind: 'sector-closed', sector: old.id, zone: !old.numbered } });

    const keep = s.step !== 'sector' && next.count === old.count;
    const selection = keep ? s.selection.map((i) => i - old.start + next.start) : [];
    this.#set({
      ...data,
      filter: null,
      sector: next.index,
      step: keep ? 'seat' : 'sector',
      selection,
      ...this.#withConflicts(data.map, data.status, selection),
    });
  }

  /** Промени в заетостта в реално време. */
  applyDeltas(changes: readonly SeatDelta[]): void {
    const { map, selection, step } = this.#state;
    const status = this.#state.status.slice();
    for (const c of changes) {
      const i = findSeat(map, c.sectorId, c.row, c.seat);
      if (i >= 0) status[i] = c.status;
    }
    const lost = this.#withConflicts(map, status, selection);
    if (step === 'sector') this.#set({ status, ...(lost.conflicts.length ? { selection: [] } : {}) });
    else this.#set({ status, ...lost, ...(step === 'chosen' && lost.conflicts.length ? { step: 'seat' } : {}) });
  }
}

/** Мястото, от което гледа камерата, или null. */
export const viewpoint = (s: PickerState): number | null => (s.selection.length ? anchorSeat(s.selection) : null);

/** Кой изглед показва състоянието, по id и ред в сектора: остава същият, когато индексите се разместят. */
export function viewKey(s: PickerState): string {
  const sector = currentSector(s);
  const seat = viewpoint(s);
  if (s.step === 'overview' || !sector) return 'overview';
  if (s.step === 'sector' || seat === null) return `sector ${sector.id}`;
  return `seat ${sector.id} ${seat - sector.start}/${sector.count}`;
}
