/** Плосък план на залата: резервният изглед без WebGL и видът „Схема“. Чист SVG. */
import type { EventConfig, Pt, Venue } from '../schema';
import type { PickerText } from '../i18n/picker';
import {
  activeSectors,
  anchorSeat,
  COURTS,
  rowAt,
  sectorAt,
  stageFrame,
  type SeatMap,
  type SeatSector,
} from '../seatmap';
import { stepSeat } from './seatNav';
import { categoryOf, isOpen } from './store';

type XY = [number, number];

export const CLOSED_COLOR = '#57515f';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const n2 = (n: number) => String(Math.round(n * 100) / 100);
const poly = (pts: readonly XY[]) => pts.map((p) => `${n2(p[0])},${n2(p[1])}`).join(' ');

/** Планът се чете като от мястото на зрителя: сцената е горе, публиката долу. */
export function hallProjection(venue: Venue): (p: Pt) => XY {
  const { out, right } = stageFrame(venue.stage);
  return ([x, z]) => [x * right[0] + z * right[1], x * out[0] + z * out[1]];
}

/** Планът на един сектор: първият ред е горе, към терена. */
export function sectorProjection(sector: SeatSector): (p: Pt) => XY {
  const [fx, fz] = sector.facing;
  const [cx, , cz] = sector.center;
  return ([x, z]) => [(x - cx) * -fz + (z - cz) * fx, (x - cx) * -fx + (z - cz) * -fz];
}

/** Ъглите на сцената или на игрището в план. */
export function targetOutline(venue: Venue, mode: EventConfig['mode']): [Pt, Pt, Pt, Pt] {
  if (mode === 'concert') {
    const { out, right } = stageFrame(venue.stage);
    const [cx, cz] = venue.stage.center;
    const at = (r: number, o: number): Pt => [
      cx + (right[0] * r * venue.stage.width + out[0] * o * venue.stage.depth) / 2,
      cz + (right[1] * r * venue.stage.width + out[1] * o * venue.stage.depth) / 2,
    ];
    return [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
  }
  const { length, width } = COURTS[mode];
  const [w, d] = venue.courtAxis === 'x' ? [length / 2, width / 2] : [width / 2, length / 2];
  const [cx, cz] = venue.floor.center;
  return [
    [cx - w, cz - d],
    [cx + w, cz - d],
    [cx + w, cz + d],
    [cx - w, cz + d],
  ];
}

/** Двата видими края на сцената или игрището, гледани от дадена точка. */
export function sightEdges(from: XY, target: readonly XY[]): [XY, XY] {
  const c: XY = [
    target.reduce((a, p) => a + p[0], 0) / target.length,
    target.reduce((a, p) => a + p[1], 0) / target.length,
  ];
  const base = Math.atan2(c[1] - from[1], c[0] - from[0]);
  const off = (p: XY) => {
    const a = Math.atan2(p[1] - from[1], p[0] - from[0]) - base;
    return Math.atan2(Math.sin(a), Math.cos(a));
  };
  const sorted = [...target].sort((a, b) => off(a) - off(b));
  return [sorted[0]!, sorted[sorted.length - 1]!];
}

export interface PlanOptions {
  venue: Venue;
  event: EventConfig;
  t: PickerText;
  lang: 'bg' | 'en';
  /** Етикетът на сектор за екранен четец. Без него планът е само картинка (статичната страница). */
  label?: (sectorId: string) => string;
}

/** Целият план на залата като SVG текст. Върви и при build, и в браузъра. */
export function hallMarkup({ venue, event, t, lang, label }: PlanOptions): string {
  const project = hallProjection(venue);
  const sectors = activeSectors(venue, event.layout);
  const target = targetOutline(venue, event.mode).map(project);
  const all = [...sectors.flatMap((s) => s.shape.points.map(project)), ...target];
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]);
  const pad = 1.5;
  const box = [Math.min(...xs) - pad, Math.min(...ys) - pad, 0, 0];
  box[2] = Math.max(...xs) + pad - box[0]!;
  box[3] = Math.max(...ys) + pad - box[1]!;

  const shapes = sectors.map((s, i) => {
    const open = isOpen(event, s.id);
    const pts = s.shape.points.map(project);
    const cx = pts.reduce((a, p) => a + p[0], 0) / 4;
    const cy = pts.reduce((a, p) => a + p[1], 0) / 4;
    const width = Math.max(...pts.map((p) => p[0])) - Math.min(...pts.map((p) => p[0]));
    const size = Math.max(1.7, Math.min(3.3, (width * 0.9) / (s.id.length * 0.4)));
    const color = open ? (categoryOf(event, s)?.color ?? CLOSED_COLOR) : CLOSED_COLOR;
    const act = open && label ? ` role="button" tabindex="${i === 0 ? 0 : -1}" aria-label="${esc(label(s.id))}"` : '';
    return (
      `<g class="sp-sec${open ? '' : ' is-closed'}" data-sector="${i}" style="--c:${color}"${act}>` +
      `<polygon points="${poly(pts)}"/>` +
      (open ? '' : `<polygon class="sp-hatch" points="${poly(pts)}"/>`) +
      `<text x="${n2(cx)}" y="${n2(cy)}" font-size="${n2(size)}"${label ? ' aria-hidden="true"' : ''}>${esc(s.id)}</text></g>`
    );
  });

  const mid: XY = [
    target.reduce((a, p) => a + p[0], 0) / 4,
    target.reduce((a, p) => a + p[1], 0) / 4,
  ];
  const targetName = event.mode === 'concert' ? t.stage : event.mode === 'ring' ? t.ring : t.court;
  const role = label ? `role="group"` : `role="img"`;
  return (
    `<svg class="sp-plan-svg" data-kind="hall" viewBox="${box.map(n2).join(' ')}" ${role} aria-label="${esc(`${t.plan}: ${venue.name[lang]}`)}">` +
    `<defs><pattern id="sp-hatch" width="1.6" height="1.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="1.6" stroke="#8d8697" stroke-width=".28"/></pattern></defs>` +
    `<g class="sp-secs">${shapes.join('')}</g><g class="sp-sight"></g>` +
    `<polygon class="sp-target" points="${poly(target)}"/>` +
    `<text class="sp-target-name" x="${n2(mid[0])}" y="${n2(mid[1])}" font-size="${event.mode === 'ring' ? 1.9 : 3.4}" aria-hidden="true">${esc(targetName)}</text></svg>`
  );
}

export interface MapScene {
  venue: Venue;
  event: EventConfig;
  map: SeatMap;
  status: Uint8Array;
}

export interface MapView {
  kind: 'hall' | 'sector';
  sector: number | null;
  selection: readonly number[];
  conflicts: readonly number[];
  /** Индекси на откроените сектори; null показва всички еднакво. */
  highlight: readonly number[] | null;
}

export interface MapEvents {
  sector(index: number, keyboard: boolean): void;
  seat(seat: number, keyboard: boolean): void;
  hoverSector(index: number | null, x: number, y: number): void;
  hoverSeat(seat: number | null, x: number, y: number): void;
}

export interface MapOptions {
  host: HTMLElement;
  t: PickerText;
  lang: 'bg' | 'en';
  events: MapEvents;
  sectorLabel(sectorId: string): string;
  wheelZoom: boolean;
  touchPan: boolean;
}

const SVG = 'http://www.w3.org/2000/svg';
const DRAG = 8;

export class Map2D {
  #o: MapOptions;
  #scene: MapScene | null = null;
  #view: MapView | null = null;
  #svg: SVGSVGElement | null = null;
  #seats = new Map<number, SVGGElement>();
  #seatXY = new Map<number, XY>();
  #home: [number, number, number, number] = [0, 0, 1, 1];
  #box: [number, number, number, number] = [0, 0, 1, 1];
  #pointers = new Map<number, XY>();
  #moved = 0;
  #off = new AbortController();

  constructor(options: MapOptions) {
    this.#o = options;
    const { host } = options;
    const opt = { signal: this.#off.signal };
    host.addEventListener('click', this.#click, opt);
    host.addEventListener('keydown', this.#key, opt);
    host.addEventListener('pointerdown', this.#down, opt);
    host.addEventListener('pointermove', this.#move, opt);
    for (const type of ['pointerup', 'pointercancel'] as const) host.addEventListener(type, this.#up, opt);
    host.addEventListener('pointerleave', () => this.#hover(null, 0, 0), opt);
    if (options.wheelZoom)
      host.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault();
          this.#zoomBy(Math.exp(e.deltaY * 0.0012), this.#toSvg(e.clientX, e.clientY));
        },
        { ...opt, passive: false },
      );
  }

  dispose(): void {
    this.#off.abort();
    this.#o.host.replaceChildren();
  }

  show(scene: MapScene, view: MapView): void {
    const old = this.#view;
    const rebuild =
      !this.#svg || this.#scene?.event !== scene.event || this.#scene.map !== scene.map || old?.kind !== view.kind ||
      (view.kind === 'sector' && old.sector !== view.sector);
    const statusChanged = this.#scene?.status !== scene.status;
    this.#scene = scene;
    this.#view = view;
    if (rebuild) {
      this.#seats.clear();
      this.#seatXY.clear();
      if (view.kind === 'sector' && view.sector !== null) this.#buildSector(scene, view.sector);
      else this.#buildHall(scene);
    }
    if (view.kind === 'sector') this.#paintSeats(view.selection, rebuild || statusChanged);
    else this.#paintHall(view);
  }

  /** Временно осветява местата под мишката; null връща избраните. */
  preview(seats: readonly number[] | null): void {
    if (this.#view?.kind === 'sector') this.#paintSeats(seats ?? this.#view.selection, false);
  }

  zoom(steps: number): void {
    const [x, y, w, h] = this.#box;
    this.#zoomBy(Math.pow(0.75, steps), [x + w / 2, y + h / 2]);
  }

  /** Там, откъдето стрелките продължават. */
  focus(): void {
    const { host } = this.#o;
    (host.querySelector<SVGGElement>('[role="button"][tabindex="0"]') ?? host).focus({ preventScroll: true });
  }

  focusSeat(seat: number): void {
    const el = this.#seats.get(seat);
    if (!el) return;
    for (const g of this.#seats.values()) g.setAttribute('tabindex', '-1');
    el.setAttribute('tabindex', '0');
    el.focus();
  }

  #mount(markup: string): void {
    const { host } = this.#o;
    const focused = host.contains(document.activeElement);
    host.innerHTML = markup;
    // Фокусът от сменения чертеж не бива да изпада извън избора: оттам Escape вече не се чува.
    if (focused) host.focus({ preventScroll: true });
    this.#svg = host.querySelector('svg');
    const [x = 0, y = 0, w = 1, h = 1] = (this.#svg?.getAttribute('viewBox') ?? '').split(' ').map(Number);
    this.#home = [x, y, w, h];
    this.#box = [x, y, w, h];
  }

  #buildHall({ venue, event }: MapScene): void {
    const { t, lang, sectorLabel } = this.#o;
    this.#mount(hallMarkup({ venue, event, t, lang, label: sectorLabel }));
    this.#rove(this.#openSectors()[0] ?? null);
  }

  #openSectors(): SVGGElement[] {
    return [...(this.#svg?.querySelectorAll<SVGGElement>('.sp-sec[role]') ?? [])];
  }

  #rove(active: SVGGElement | null): void {
    for (const g of this.#openSectors()) g.setAttribute('tabindex', g === active ? '0' : '-1');
  }

  #buildSector({ map, event }: MapScene, index: number): void {
    const { t } = this.#o;
    const sector = map.sectors[index]!;
    const project = sectorProjection(sector);
    const outline = sector.def.shape.points.map(project);
    const towards =
      event.mode === 'concert' ? t.towardsStage : event.mode === 'ring' ? t.towardsRing : t.towardsCourt;
    const seats: string[] = [];
    sector.rows.forEach((row) => {
      for (let i = row.start; i < row.start + row.count; i++) {
        const p = project([map.position[i * 3]!, map.position[i * 3 + 2]!]);
        this.#seatXY.set(i, p);
        const act = sector.numbered ? ` role="button" tabindex="-1"` : '';
        seats.push(
          `<g class="sp-seat" data-seat="${i}"${act} transform="translate(${n2(p[0])} ${n2(p[1])})">` +
            (sector.numbered ? `<rect x="-.22" y="-.25" width=".44" height=".5" rx=".12"/>` : `<circle r=".13"/>`) +
            `</g>`,
        );
      }
    });
    const xs = outline.map((p) => p[0]);
    const ys = outline.map((p) => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const span = Math.max(x1 - x0, y1 - y0);
    const fs = Math.max(0.42, span * 0.03);
    const rows = sector.numbered
      ? sector.rows
          .filter((r) => r.count)
          .map((r) => {
            const a = this.#seatXY.get(r.start)!;
            const b = this.#seatXY.get(r.start + r.count - 1)!;
            const left = a[0] < b[0] ? a : b;
            return `<text class="sp-row-no" x="${n2(left[0] - 0.55)}" y="${n2(left[1])}" font-size="${n2(fs)}">${r.label}</text>`;
          })
      : [];
    const color = categoryOf(event, sector.def)?.color ?? CLOSED_COLOR;
    const m = fs * 2.2;
    this.#mount(
      `<svg class="sp-plan-svg" data-kind="sector" style="--c:${color}" viewBox="${[x0 - m, y0 - m * 1.5, x1 - x0 + 2 * m, y1 - y0 + m * 2].map(n2).join(' ')}" ` +
        `role="group" aria-label="${esc(sector.numbered ? t.sector(sector.id) : t.zone(sector.id))}">` +
        `<polygon class="sp-outline" points="${poly(outline)}"/>` +
        `<text class="sp-towards" x="${n2((x0 + x1) / 2)}" y="${n2(y0 - m * 0.6)}" font-size="${n2(fs * 1.35)}" aria-hidden="true">${esc(towards)}</text>` +
        `<g aria-hidden="true">${rows.join('')}</g><g class="sp-seats">${seats.join('')}</g></svg>`,
    );
    for (const g of this.#svg!.querySelectorAll<SVGGElement>('.sp-seat')) this.#seats.set(Number(g.dataset.seat), g);
  }

  #paintSeats(selected: readonly number[], full: boolean): void {
    const { map, status } = this.#scene!;
    const { t } = this.#o;
    const mine = new Set(selected);
    let tabbable: SVGGElement | null = null;
    for (const [i, g] of this.#seats) {
      const on = mine.has(i);
      if (full) {
        g.classList.toggle('is-taken', status[i] !== 0);
        const sector = sectorAt(map, i);
        if (sector.numbered) {
          const state = (['free', 'taken', 'held'] as const)[status[i]!] ?? 'taken';
          g.setAttribute('aria-label', t.seatLabel(rowAt(map, i).label, map.numberOf[i]!, state));
          if (status[i]) g.setAttribute('aria-disabled', 'true');
          else g.removeAttribute('aria-disabled');
        }
      }
      if (g.classList.contains('is-mine') !== on || full) {
        g.classList.toggle('is-mine', on);
        if (g.hasAttribute('role')) g.setAttribute('aria-pressed', String(on));
      }
      if (g.getAttribute('tabindex') === '0') tabbable = g;
    }
    if (!tabbable && this.#seats.size) {
      const first = this.#seats.get(selected[0] ?? -1) ?? [...this.#seats.values()].find((g) => !g.hasAttribute('aria-disabled'));
      if (first?.hasAttribute('role')) first.setAttribute('tabindex', '0');
    }
  }

  #paintHall(view: MapView): void {
    const lit = view.highlight ? new Set(view.highlight) : null;
    this.#svg?.querySelectorAll<SVGGElement>('.sp-sec').forEach((g) => {
      const i = Number(g.dataset.sector);
      g.classList.toggle('is-dim', lit !== null && !lit.has(i));
      g.classList.toggle('is-current', view.sector === i);
    });
    const sight = this.#svg?.querySelector('.sp-sight');
    if (!sight || !this.#scene) return;
    sight.replaceChildren();
    if (!view.selection.length) return;
    const { venue, event, map } = this.#scene;
    const project = hallProjection(venue);
    const i = anchorSeat(view.selection);
    const p = project([map.position[i * 3]!, map.position[i * 3 + 2]!]);
    const edges = sightEdges(p, targetOutline(venue, event.mode).map(project));
    const cone = document.createElementNS(SVG, 'polygon');
    cone.setAttribute('points', poly([p, ...edges]));
    const dot = document.createElementNS(SVG, 'circle');
    dot.setAttribute('cx', n2(p[0]));
    dot.setAttribute('cy', n2(p[1]));
    dot.setAttribute('r', '1.1');
    sight.append(cone, dot);
  }

  #toSvg(x: number, y: number): XY {
    const m = this.#svg?.getScreenCTM();
    if (!m) return [0, 0];
    const p = new DOMPoint(x, y).matrixTransform(m.inverse());
    return [p.x, p.y];
  }

  /** Местата са по-малки от пръст, затова се взима най-близкото в радиус от 30 пиксела. */
  #seatNear(x: number, y: number, radius: number): number | null {
    const scale = this.#svg?.getScreenCTM()?.a ?? 1;
    const [px, py] = this.#toSvg(x, y);
    let best: number | null = null;
    let bestD = (radius / scale) ** 2;
    for (const [i, p] of this.#seatXY) {
      if (this.#scene!.status[i]) continue;
      const d = (p[0] - px) ** 2 + (p[1] - py) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  #sectorOf(target: EventTarget | null): SVGGElement | null {
    return target instanceof Element ? target.closest<SVGGElement>('.sp-sec') : null;
  }

  #click = (e: MouseEvent): void => {
    // Екранен четец натиска самия елемент: без координати и с нужда от фокус в новата стъпка.
    if (e.detail === 0) return this.#activate(e.target as Element);
    // Вторият клик от двоен би улучил нещо от чертежа, който първият току-що е сменил.
    if (this.#moved >= DRAG || e.detail > 1) return;
    if (this.#view?.kind === 'sector') {
      const seat = this.#seatNear(e.clientX, e.clientY, 30);
      if (seat !== null) this.#o.events.seat(seat, false);
      return;
    }
    const g = this.#sectorOf(e.target);
    if (g) this.#o.events.sector(Number(g.dataset.sector), false);
  };

  #activate(target: Element): void {
    const seat = target.closest<SVGGElement>('.sp-seat');
    const sector = target.closest<SVGGElement>('.sp-sec');
    if (seat) this.#o.events.seat(Number(seat.dataset.seat), true);
    else if (sector) this.#o.events.sector(Number(sector.dataset.sector), true);
  }

  #key = (e: KeyboardEvent): void => {
    const target = e.target as Element;
    const seatEl = target.closest<SVGGElement>('.sp-seat');
    const sectorEl = target.closest<SVGGElement>('.sp-sec');
    if ((seatEl || sectorEl) && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      this.#activate(target);
      return;
    }
    if (seatEl) {
      const seat = Number(seatEl.dataset.seat);
      const map = this.#scene!.map;
      const row = rowAt(map, seat);
      const a = this.#seatXY.get(row.start)!;
      const b = this.#seatXY.get(row.start + row.count - 1)!;
      const next = stepSeat(map, seat, e.key, a[0] <= b[0] ? 1 : -1);
      if (next === null) return;
      e.preventDefault();
      this.focusSeat(next);
    } else if (sectorEl) {
      const next = this.#nextSector(sectorEl, e.key);
      if (!next) return;
      e.preventDefault();
      this.#rove(next);
      next.focus();
    }
  };

  /** Най-близкият отворен сектор в посоката на стрелката. */
  #nextSector(from: SVGGElement, key: string): SVGGElement | null {
    const dir: XY | undefined = ({ ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] } as Record<string, XY>)[key];
    if (!dir) return null;
    const mid = (g: SVGGElement): XY => {
      const b = g.getBBox();
      return [b.x + b.width / 2, b.y + b.height / 2];
    };
    const [x, y] = mid(from);
    let best: SVGGElement | null = null;
    let bestD = Infinity;
    for (const g of this.#openSectors()) {
      const [gx, gy] = mid(g);
      const along = (gx - x) * dir[0] + (gy - y) * dir[1];
      const across = Math.abs((gx - x) * dir[1]) + Math.abs((gy - y) * dir[0]);
      if (along < 0.5) continue;
      const d = along + across * 2.5;
      if (d < bestD) {
        bestD = d;
        best = g;
      }
    }
    return best;
  }

  #hover(e: PointerEvent | null, x: number, y: number): void {
    const { host, events } = this.#o;
    if (this.#view?.kind === 'sector') {
      const seat = e ? this.#seatNear(e.clientX, e.clientY, 24) : null;
      host.style.cursor = seat === null ? '' : 'pointer';
      events.hoverSeat(seat, x, y);
    } else {
      const g = e ? this.#sectorOf(e.target) : null;
      events.hoverSector(g?.hasAttribute('role') ? Number(g.dataset.sector) : null, x, y);
    }
  }

  #down = (e: PointerEvent): void => {
    if (!this.#pointers.size) this.#moved = 0;
    this.#pointers.set(e.pointerId, [e.clientX, e.clientY]);
  };

  #spread(): number {
    const [a, b] = [...this.#pointers.values()];
    return a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 0;
  }

  #move = (e: PointerEvent): void => {
    // Бутонът е пуснат извън прозореца и pointerup не е дошъл.
    if (e.pointerType === 'mouse' && !e.buttons) this.#pointers.delete(e.pointerId);
    const last = this.#pointers.get(e.pointerId);
    if (!last) {
      if (e.pointerType !== 'mouse') return;
      const r = this.#o.host.getBoundingClientRect();
      this.#hover(e, e.clientX - r.left, e.clientY - r.top);
      return;
    }
    const before = this.#spread();
    const from = this.#toSvg(last[0], last[1]);
    this.#pointers.set(e.pointerId, [e.clientX, e.clientY]);
    this.#moved += Math.abs(e.clientX - last[0]) + Math.abs(e.clientY - last[1]);
    if (this.#pointers.size === 2) {
      const [a, b] = [...this.#pointers.values()] as [XY, XY];
      const now = this.#spread();
      if (now > 0 && before > 0) this.#zoomBy(before / now, this.#toSvg((a[0] + b[0]) / 2, (a[1] + b[1]) / 2));
    } else if (this.#moved >= DRAG && (e.pointerType === 'mouse' || this.#o.touchPan)) {
      this.#o.host.setPointerCapture(e.pointerId);
      const to = this.#toSvg(e.clientX, e.clientY);
      this.#setBox(this.#box[0] - (to[0] - from[0]), this.#box[1] - (to[1] - from[1]), this.#box[2]);
    }
  };

  #up = (e: PointerEvent): void => {
    this.#pointers.delete(e.pointerId);
  };

  #zoomBy(k: number, at: XY): void {
    const w = Math.max(this.#home[2] / 6, Math.min(this.#home[2], this.#box[2] * k));
    const f = w / this.#box[2];
    this.#setBox(at[0] - (at[0] - this.#box[0]) * f, at[1] - (at[1] - this.#box[1]) * f, w);
  }

  #setBox(x: number, y: number, w: number): void {
    const [hx, hy, hw, hh] = this.#home;
    const h = (w * hh) / hw;
    this.#box = [Math.max(hx, Math.min(hx + hw - w, x)), Math.max(hy, Math.min(hy + hh - h, y)), w, h];
    this.#svg?.setAttribute('viewBox', this.#box.map(n2).join(' '));
  }
}
