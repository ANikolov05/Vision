/** Панелът с четирите стъпки и достъпният списък. Знае за DOM, не знае за 3D. */
import type { Venue } from '../schema';
import { formatMoney, formatNumber, type Lang } from '../i18n';
import type { PickerText } from '../i18n/picker';
import { freeInSector, MAX_TICKETS, rowAt, seatNumbers, viewFacts, type SeatSector } from '../seatmap';
import { h, setText } from './dom';
import { stepSeat } from './seatNav';
import {
  categoryOf,
  currentSector,
  isOpen,
  nearestFree,
  sectorsIn,
  selectionDetail,
  viewpoint,
  type PickerState,
  type Step,
} from './store';

export interface PanelActions {
  openSector(index: number): void;
  filter(category: string): void;
  quantity(delta: number): void;
  suggest(): void;
  suggestOthers(): void;
  pickSeat(seat: number): void;
  back(): void;
  confirm(): void;
  reset(): void;
}

export interface PanelView {
  /** Списъкът е включен и на тази стъпка има какво да покаже. */
  list: boolean;
  renderer: '3d' | '2d';
  /** Браузърът няма WebGL: схемата е единственият изглед. */
  no3d: boolean;
}

export interface PanelOptions {
  host: HTMLElement;
  t: PickerText;
  lang: Lang;
  venue: Venue;
  heading: 'h2' | 'h3';
  compact: boolean;
  actions: PanelActions;
}

/** Номерата в реда намаляват: тогава списъкът се обръща, за да се чете във възходящ ред. */
const descending = (map: PickerState['map'], row: { start: number; count: number }) =>
  row.count > 1 && map.numberOf[row.start]! > map.numberOf[row.start + 1]!;

const byId = (a: SeatSector, b: SeatSector) => a.id.localeCompare(b.id, undefined, { numeric: true });

export class Panel {
  #o: PanelOptions;
  #steps: Record<Step, HTMLElement>;
  #titles: Record<Step, HTMLElement>;
  #el: ReturnType<Panel['build']>;
  /** Какво е нарисувано в списъците, за да не се строят наново при всяка промяна. */
  #drawn = { chips: '', select: '', sectors: '', seats: '' };
  #seatButtons = new Map<number, HTMLButtonElement>();

  constructor(options: PanelOptions) {
    this.#o = options;
    this.#el = this.build();
    const { overview, sector, seat, chosen } = this.#el;
    this.#steps = { overview: overview.root, sector: sector.root, seat: seat.root, chosen: chosen.root };
    this.#titles = { overview: overview.title, sector: sector.title, seat: seat.title, chosen: chosen.title };
    options.host.replaceChildren(...Object.values(this.#steps));
  }

  private build() {
    const { t, heading, actions } = this.#o;
    const title = (text = '') => h(heading, { class: 'sp-title', tabindex: -1 }, text);
    const step = (name: Step, ...children: HTMLElement[]) =>
      h('div', { class: 'sp-step', 'data-testid': `step-${name}`, hidden: true }, ...children);
    const button = (cls: string, testid: string, text: string, fn: () => void) => {
      const b = h('button', { type: 'button', class: `sp-btn ${cls}`, 'data-testid': testid }, text);
      b.addEventListener('click', fn);
      return b;
    };
    const top = (left: HTMLElement, right?: HTMLElement) => h('div', { class: 'sp-top' }, left, right);
    const price = () => h('strong', { class: 'sp-price', 'data-testid': 'price' });

    const ov = {
      title: title(t.overviewTitle),
      hint: h('p', { class: 'sp-hint' }),
      chips: h('div', { class: 'sp-chips', role: 'group', 'aria-label': t.categories }),
      select: h('select', { class: 'sp-select', 'aria-label': t.sectorSelect, 'data-testid': 'sector-select', autocomplete: 'off' }),
      list: h('div', { class: 'sp-scroll', 'data-testid': 'sector-list' }),
    };
    ov.select.addEventListener('change', () => {
      if (ov.select.value) actions.openSector(Number(ov.select.selectedOptions[0]!.dataset.index));
    });
    const overview = { ...ov, root: step('overview', top(ov.title), ov.hint, ov.chips, ov.select, ov.list) };

    const less = h('button', { type: 'button', 'aria-label': t.fewer, 'data-testid': 'qty-less' }, '−');
    const more = h('button', { type: 'button', 'aria-label': t.more, 'data-testid': 'qty-more' }, '+');
    less.addEventListener('click', () => actions.quantity(-1));
    more.addEventListener('click', () => actions.quantity(1));
    const mine = h('span', { hidden: '' }, h('i', { class: 'sp-key is-mine' }), t.seatMine);
    const s = {
      title: title(),
      price: price(),
      hint: h('p', { class: 'sp-hint' }),
      mine,
      legend: h(
        'div',
        { class: 'sp-legend' },
        h('span', null, h('i', { class: 'sp-key is-free' }), t.seatFree),
        h('span', null, h('i', { class: 'sp-key is-taken' }), t.seatTaken),
        mine,
      ),
      list: h('div', { class: 'sp-scroll', 'data-testid': 'seat-list' }),
      less,
      more,
      count: h('span', { class: 'sp-count', 'data-testid': 'qty' }),
      best: button('is-main', 'best', t.suggest, () => actions.suggest()),
    };
    s.list.addEventListener('keydown', (e) => this.#seatKey(e));
    const sector = {
      ...s,
      root: step(
        'sector',
        top(s.title, s.price),
        s.hint,
        s.legend,
        s.list,
        h(
          'div',
          { class: 'sp-row' },
          button('', 'back', t.back, () => actions.back()),
          h('div', { class: 'sp-stepper', role: 'group', 'aria-label': t.quantity }, less, s.count, more),
          s.best,
        ),
      ),
    };

    const v = {
      title: title(),
      price: price(),
      where: h('p', { class: 'sp-hint' }),
      facts: h('dl', { class: 'sp-facts', 'data-testid': 'facts', 'aria-label': t.facts }),
      warning: h('p', { 'data-testid': 'warning' }),
      others: button('', 'suggest-others', '', () => actions.suggestOthers()),
      back: button('', 'back', t.otherSeat, () => actions.back()),
      confirm: button('is-main', 'confirm', '', () => actions.confirm()),
    };
    const lost = h('div', { class: 'sp-warning', hidden: true }, v.warning, v.others);
    const seat = {
      ...v,
      lost,
      root: step('seat', top(v.title, v.price), v.where, v.facts, lost, h('div', { class: 'sp-row' }, v.back, v.confirm)),
    };

    const c = {
      title: title(t.chosenTitle),
      price: price(),
      where: h('p', { class: 'sp-hint', 'data-testid': 'chosen-seats' }),
      note: h('p', { class: 'sp-hint', 'data-testid': 'chosen-note' }),
    };
    const chosen = {
      ...c,
      root: step(
        'chosen',
        top(c.title, c.price),
        c.where,
        c.note,
        h(
          'div',
          { class: 'sp-row' },
          button('', 'back', t.toView, () => actions.back()),
          button('is-main', 'reset', t.startOver, () => actions.reset()),
        ),
      ),
    };
    return { overview, sector, seat, chosen };
  }

  focusTitle(step: Step): void {
    this.#titles[step].focus({ preventScroll: true });
  }

  #money(cents: number): string {
    return formatMoney(cents, this.#o.lang);
  }

  #free(s: PickerState, sector: SeatSector, short = false): string {
    const n = freeInSector(s.map, s.status, sector.index);
    const { t, lang } = this.#o;
    return (short ? t.freeShort : sector.numbered ? t.free : t.freeTickets)(formatNumber(n, lang), n === 1);
  }

  sectorName(sector: SeatSector): string {
    return sector.numbered ? this.#o.t.sector(sector.id) : this.#o.t.zone(sector.id);
  }

  /** „Сектор B.2.3, 50 € за място, 114 свободни места“: за екранен четец. */
  describeSector(s: PickerState, sector: SeatSector): string {
    const cat = categoryOf(s.event, sector.def);
    const { t } = this.#o;
    if (!cat || !isOpen(s.event, sector.id)) return `${this.sectorName(sector)}, ${t.closed}`;
    const price = (sector.numbered ? t.perSeat : t.perTicket)(this.#money(cat.amountCents));
    return `${this.sectorName(sector)}, ${price}, ${this.#free(s, sector)}`;
  }

  /** „Ред 6, места 5–6“ или „Гледка от зоната“. */
  describePlace(s: PickerState): string {
    const d = selectionDetail(s);
    if (!d) return '';
    return d.row === null ? this.#o.t.fromZone : this.#o.t.seatLine(d.row, d.seats);
  }

  tooltip(s: PickerState, at: { sector: number } | { seats: readonly number[] }): [string, string] {
    if ('sector' in at) {
      const sector = s.map.sectors[at.sector]!;
      const cat = categoryOf(s.event, sector.def);
      return [sector.id, `${cat ? this.#money(cat.amountCents) : ''}, ${this.#free(s, sector, true)}`];
    }
    const { t } = this.#o;
    const sector = currentSector(s);
    const first = at.seats[0];
    if (!sector || first === undefined) return ['', ''];
    const total = this.#money((categoryOf(s.event, sector.def)?.amountCents ?? 0) * s.quantity);
    if (!sector.numbered) return [t.fromZone, total];
    const line = t.seatLine(rowAt(s.map, first).label, seatNumbers(s.map, at.seats)).split(', ');
    const seats = line.slice(1).join(', ');
    return [line[0]!, `${seats[0]!.toUpperCase()}${seats.slice(1)}, ${total}`];
  }

  update(s: PickerState, view: PanelView): void {
    for (const [name, el] of Object.entries(this.#steps)) el.hidden = name !== s.step;
    this.#o.host.classList.toggle('is-list', view.list);
    if (s.step === 'overview') this.#overview(s, view);
    else if (s.step === 'sector') this.#sector(s, view);
    else this.#seat(s, view);
  }

  #overview(s: PickerState, view: PanelView): void {
    const { t, compact } = this.#o;
    const el = this.#el.overview;
    setText(
      el.hint,
      view.list ? t.overviewList : view.no3d ? t.no3d : view.renderer === '2d' ? t.overviewMap : compact ? t.overviewHero : t.overview3d,
    );
    el.select.hidden = view.list;
    el.list.hidden = !view.list;
    this.#chips(s);
    if (view.list) this.#sectorList(s);
    else this.#options(s);
  }

  #chips(s: PickerState): void {
    const { chips } = this.#el.overview;
    if (this.#drawn.chips !== s.event.id) {
      this.#drawn.chips = s.event.id;
      const used = s.event.categories.filter((c) => sectorsIn(s, c.id).length);
      chips.classList.toggle('is-wide', used.length <= 4);
      chips.replaceChildren(
        ...used.map((c) => {
          const b = h(
            'button',
            { type: 'button', 'data-category': c.id },
            h('i', { style: `background:${c.color}` }),
            h('span', null, h('b', null, this.#money(c.amountCents)), ' ', c.label[this.#o.lang]),
          );
          b.addEventListener('click', () => this.#o.actions.filter(c.id));
          return b;
        }),
      );
    }
    for (const b of chips.querySelectorAll('button'))
      b.setAttribute('aria-pressed', String(b.dataset.category === s.filter));
  }

  /** Секторите по трибуни, в реда на залата; първо отворените, накрая затворените. */
  #stands(s: PickerState) {
    const { venue, lang } = this.#o;
    return venue.stands
      .map((stand) => {
        const all = s.map.sectors.filter((x) => x.def.stand === stand.id).sort(byId);
        const cat = (x: SeatSector) => categoryOf(s.event, x.def);
        return {
          name: stand.name[lang],
          open: all.filter((x) => isOpen(s.event, x.id) && (s.filter === null || cat(x)?.id === s.filter)),
          closed: s.filter === null ? all.filter((x) => !isOpen(s.event, x.id)) : [],
        };
      })
      .filter((g) => g.open.length || g.closed.length);
  }

  #options(s: PickerState): void {
    const { select } = this.#el.overview;
    const key = `${s.event.id}|${s.filter ?? ''}`;
    if (this.#drawn.select !== key || this.#statusOf.select !== s.status) {
      this.#drawn.select = key;
      this.#statusOf.select = s.status;
      select.replaceChildren(
        h('option', { value: '' }, this.#o.t.sectorSelect),
        ...this.#stands(s)
          .filter((g) => g.open.length)
          .map((g) =>
            h(
              'optgroup',
              { label: g.name },
              ...g.open.map((x) =>
                h(
                  'option',
                  { value: x.id, 'data-index': x.index },
                  `${x.id}, ${this.#money(categoryOf(s.event, x.def)?.amountCents ?? 0)}, ${this.#free(s, x, true)}`,
                ),
              ),
            ),
          ),
      );
    }
    select.value = '';
  }

  #statusOf: { select: Uint8Array | null; sectors: Uint8Array | null; seats: Uint8Array | null } = {
    select: null,
    sectors: null,
    seats: null,
  };

  #sectorList(s: PickerState): void {
    const { t, heading, actions } = this.#o;
    const { list } = this.#el.overview;
    const key = `${s.event.id}|${s.filter ?? ''}`;
    if (this.#drawn.sectors === key && this.#statusOf.sectors === s.status) return;
    this.#drawn.sectors = key;
    this.#statusOf.sectors = s.status;
    const sub = heading === 'h2' ? 'h3' : 'h4';
    const stands = this.#stands(s);
    const hide = { 'aria-hidden': 'true' };
    list.replaceChildren(
      ...stands.map((g) => {
        const items = g.open.map((x) => {
          const cat = categoryOf(s.event, x.def);
          const price = this.#money(cat?.amountCents ?? 0);
          const free = this.#free(s, x, true);
          const b = h(
            'button',
            { type: 'button', class: 'sp-item', 'data-sector-id': x.id },
            h('i', { style: `background:${cat?.color ?? 'none'}` }),
            // За екранен четец е едно изречение: „Сектор B.2.3, 50 €, 34 свободни“.
            h('span', { class: 'sr-only' }, `${this.sectorName(x)}, ${price}, ${free}`),
            h('b', hide, x.id),
            h('span', { class: 'sp-item-price', ...hide }, price),
            h('span', { class: 'sp-item-free', ...hide }, free),
          );
          b.addEventListener('click', () => actions.openSector(x.index));
          return h('li', null, b);
        });
        return h(
          'section',
          null,
          h(sub, null, g.name),
          items.length > 0 && h('ul', null, ...items),
          g.closed.length > 0 && h('p', { class: 'sp-closed' }, t.closedSectors(g.closed.map((x) => x.id).join(', '))),
        );
      }),
      ...(stands.length ? [] : [h('p', null, t.noFiltered)]),
    );
  }

  #sector(s: PickerState, view: PanelView): void {
    const sector = currentSector(s);
    if (!sector) return;
    const { t } = this.#o;
    const el = this.#el.sector;
    const cat = categoryOf(s.event, sector.def);
    setText(el.title, this.sectorName(sector));
    setText(el.price, this.#money(cat?.amountCents ?? 0));
    const hint = !sector.numbered ? t.zoneHint : view.list ? t.sectorHintList : t.sectorHint;
    setText(el.hint, `${this.#free(s, sector)}. ${hint}`);
    el.root.style.setProperty('--c', cat?.color ?? 'transparent');
    el.legend.hidden = !sector.numbered;
    el.mine.hidden = !s.selection.some((i) => s.map.sectorOf[i] === sector.index);
    el.list.hidden = !view.list;
    setText(el.count, String(s.quantity));
    el.less.setAttribute('aria-disabled', String(s.quantity <= 1));
    el.more.setAttribute('aria-disabled', String(s.quantity >= MAX_TICKETS));
    setText(el.best, sector.numbered ? t.suggest : t.zoneView);
    if (!el.list.hidden) this.#seatList(s, sector);
  }

  #seatList(s: PickerState, sector: SeatSector): void {
    const { t, actions } = this.#o;
    const { list } = this.#el.sector;
    const key = `${s.event.id}|${sector.id}`;
    if (this.#drawn.seats !== key || this.#statusOf.seats !== s.status) {
      this.#drawn.seats = key;
      this.#statusOf.seats = s.status;
      this.#seatButtons.clear();
      list.replaceChildren(
        ...sector.rows
          .filter((r) => r.count)
          .map((row) => {
            const seats: HTMLButtonElement[] = [];
            for (let i = row.start; i < row.start + row.count; i++) {
              const n = s.map.numberOf[i]!;
              const state = (['free', 'taken', 'held'] as const)[s.status[i]!] ?? 'taken';
              const b = h(
                'button',
                {
                  type: 'button',
                  class: 'sp-seat-btn',
                  'data-seat': i,
                  tabindex: -1,
                  'aria-label': t.seatLabel(row.label, n, state),
                  'aria-disabled': state === 'free' ? null : 'true',
                },
                String(n),
              );
              b.addEventListener('click', () => actions.pickSeat(i));
              b.addEventListener('focus', () => this.#rove(i));
              this.#seatButtons.set(i, b);
              seats.push(b);
            }
            if (descending(s.map, row)) seats.reverse();
            return h(
              'div',
              { class: 'sp-seat-row', role: 'group', 'aria-label': t.row(row.label) },
              h('span', { class: 'sp-seat-row-no', 'aria-hidden': 'true' }, t.row(row.label)),
              h('div', { class: 'sp-seat-row-seats' }, ...seats),
            );
          }),
      );
      list.scrollTop = 0;
    }
    const mine = new Set(s.selection);
    for (const [i, b] of this.#seatButtons) b.setAttribute('aria-pressed', String(mine.has(i)));
    const active = s.selection[0] ?? [...this.#seatButtons.keys()].find((i) => !s.status[i]);
    if (active !== undefined && !list.contains(document.activeElement)) this.#rove(active);
  }

  #rove(seat: number): void {
    for (const [i, b] of this.#seatButtons) b.tabIndex = i === seat ? 0 : -1;
  }

  #seatKey(e: KeyboardEvent): void {
    const from = (e.target as HTMLElement).dataset.seat;
    const map = this.#map;
    if (from === undefined || !map) return;
    const seat = Number(from);
    const next = stepSeat(map, seat, e.key, descending(map, rowAt(map, seat)) ? -1 : 1);
    if (next === null) return;
    e.preventDefault();
    this.#seatButtons.get(next)?.focus();
  }

  #map: PickerState['map'] | null = null;

  /** Картата, по която стрелките намират съседното място. */
  setMap(map: PickerState['map']): void {
    this.#map = map;
  }

  #seat(s: PickerState, view: PanelView): void {
    const sector = currentSector(s);
    const detail = selectionDetail(s);
    const seat = viewpoint(s);
    if (!sector || !detail || seat === null) return;
    const { t } = this.#o;
    const total = this.#money(detail.price.totalCents);
    const place = this.describePlace(s);
    const v = this.#el.seat;
    setText(v.title, this.sectorName(sector));
    setText(v.price, total);
    setText(v.where, `${place}. ${view.renderer === '3d' ? t.lookAround : t.planSight}`);
    setText(v.back, sector.numbered ? t.otherSeat : t.otherSpot);
    setText(v.confirm, (sector.numbered ? t.confirm : t.confirmZone)(s.quantity));
    v.facts.replaceChildren(...this.#facts(s, sector, seat));
    const lost = s.conflicts.length > 0;
    v.lost.hidden = !lost;
    if (lost) {
      setText(v.warning, t.seatsTaken(seatNumbers(s.map, s.conflicts), s.selection.length));
      setText(v.others, t.suggestOthers(s.selection.length));
      v.others.hidden = !nearestFree(s);
    }
    v.confirm.disabled = lost;

    const c = this.#el.chosen;
    setText(c.price, total);
    const each = `${s.quantity} × ${this.#money(detail.price.perSeatCents)}`;
    setText(c.where, sector.numbered ? `${t.sector(sector.id)}, ${place.toLowerCase()}. ${each}` : `${t.zone(sector.id)}. ${each}`);
    setText(c.note, s.event.demo ? t.chosenNote : t.chosenNoteLive);
  }

  #facts(s: PickerState, sector: SeatSector, seat: number): HTMLElement[] {
    const { t, venue, lang } = this.#o;
    const { mode } = s.event;
    const f = viewFacts(venue, s.map, seat, mode);
    const rough = venue.approximate || sector.def.approximate;
    const digits = rough && f.eyeHeight >= 3 ? 0 : 1;
    const rows: [string, string][] = [
      [t.metres(formatNumber(f.distance, lang)), mode === 'concert' ? t.toStage : mode === 'ring' ? t.toRing : t.toCourt],
      ...(mode === 'ring' ? [] : [[`${formatNumber(f.angle, lang)}°`, t.place(f.place, mode)] as [string, string]]),
      [t.metres(formatNumber(f.eyeHeight, lang, digits)), t.eyes],
    ];
    return rows.map(([value, label]) =>
      h('div', null, h('dt', null, label), h('dd', null, rough && h('small', null, t.about), rough && ' ', value)),
    );
  }
}
