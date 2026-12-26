/** Свързва състоянието, данните, 3D енджина, схемата и панела. */
import type { EventConfig, Mode, Venue } from '../schema';
import type { SceneState, View, Viewer } from '../engine/types';
import type { Lang } from '../i18n';
import { formatMoney } from '../i18n';
import { pickerText, type PickerText } from '../i18n/picker';
import { buildSeatMap, type SeatMap } from '../seatmap';
import { createProvider } from '../seats';
import type { PickerElement, PickerEventMap, PickerHandle, PickerVariant } from './contract';
import { breathe, h, setText } from './dom';
import { CLOSED_COLOR, Map2D } from './Map2D';
import { Panel } from './panel';
import { looksLikeId, parseShare, shareSearch } from './share';
import {
  categoryOf,
  currentSector,
  isOpen,
  PickerStore,
  sectorsIn,
  selectionDetail,
  viewKey,
  viewpoint,
  type EventData,
  type PickerState,
  type Warning,
} from './store';

/** panel: клавиатура или бутон, тогава фокусът следва стъпката; pointer: докосване на залата. */
type Origin = 'panel' | 'pointer' | 'api';

export interface EventRef {
  id: string;
  mode: Mode;
  /** На езика на страницата: „С правостоящи“ и цялото име. */
  layout: string;
  name: string;
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, signal ? { signal } : {});
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return (await res.json()) as T;
}

function hasWebGL2(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return gl !== null;
  } catch {
    return false;
  }
}

function part<T extends Element = HTMLElement>(root: Element, name: string): T {
  const el = root.querySelector<T>(`[data-part="${name}"]`);
  if (!el) throw new Error(`SeatPicker: липсва част „${name}“`);
  return el;
}

export class PickerController implements PickerHandle {
  #root: PickerElement;
  #lang: Lang;
  #t: PickerText;
  #variant: PickerVariant;
  #events: EventRef[];
  #venue!: Venue;
  #store!: PickerStore;
  #panel!: Panel;
  #map!: Map2D;
  #viewer: Viewer | null = null;
  /** off: не е пускан или е паднал; failed: браузърът няма WebGL и няма смисъл от нов опит. */
  #engine: 'off' | 'loading' | 'on' | 'failed' = 'off';
  #list = false;
  /** Потребителят сам е избрал схемата пред 3D. */
  #preferMap = false;
  #origin: Origin = 'api';
  #hover: { kind: 'sector' | 'seat'; seats: readonly number[]; sector: number; x: number; y: number } | null = null;
  #maps = new Map<string, SeatMap>();
  #cache = new Map<string, Promise<EventConfig>>();
  #loading: AbortController | null = null;
  #sceneLoads = 0;
  #unsubscribe: (() => void) | null = null;
  #toastTimer = 0;
  #el;

  constructor(root: PickerElement) {
    this.#root = root;
    this.#lang = root.dataset.lang === 'en' ? 'en' : 'bg';
    this.#t = pickerText[this.#lang];
    this.#variant = (root.dataset.variant ?? 'demo') as PickerVariant;
    this.#events = JSON.parse(root.dataset.events ?? '[]') as EventRef[];
    this.#el = {
      stage: part(root, 'stage'),
      canvas: part<HTMLCanvasElement>(root, 'canvas'),
      plan: part(root, 'plan'),
      head: part(root, 'head'),
      tools: part(root, 'tools'),
      panel: part(root, 'panel'),
      tip: part(root, 'tip'),
      toast: part(root, 'toast'),
      live: part(root, 'live'),
      busy: part(root, 'busy'),
      mapToggle: part<HTMLButtonElement>(root, 'map-toggle'),
      listToggle: part<HTMLButtonElement>(root, 'list-toggle'),
      select: root.querySelector<HTMLSelectElement>('[data-part="event-select"]'),
      eventName: part(root, 'event-name'),
      modes: [...root.querySelectorAll<HTMLButtonElement>('[data-mode]')],
    };
  }

  /** Хвърля, ако данните не се заредят; съобщението и новият опит са в boot.ts. */
  async start(): Promise<void> {
    const shared = this.#variant === 'hero' ? null : parseShare(location.search);
    const known = this.#events.some((e) => e.id === shared?.event);
    const eventId = known ? shared!.event! : this.#root.dataset.event!;
    this.#busy(this.#t.loading3d);
    let data: EventData;
    try {
      const venue = getJson<Venue>(`/catalog/venues/${this.#root.dataset.venue}.json`);
      const event = await this.#event(eventId);
      this.#venue = await venue;
      data = await this.#eventData(event);
    } catch (error) {
      this.#busy(null);
      throw error;
    }

    await breathe();
    this.#store = new PickerStore(data);
    // Панелът сменя статичното си съдържание; фокусът от бутона „Опитай пак“ минава на заглавието.
    const focused = this.#el.panel.contains(document.activeElement);
    this.#mount();
    await breathe();
    if (shared?.sector) this.#openShared(shared);
    this.#showEvent();
    this.#live(data);
    this.#root.dataset.mounted = 'true';
    this.#root.picker = this;
    // Непозната или остаряла споделена гледка не остава в адреса.
    if (shared && /[?&](event|sector|row|seats|view)=/.test(location.search)) this.#share();
    this.#sync(this.#store.state);
    if (focused) this.#panel.focusTitle(this.#store.state.step);
    await breathe();
    this.#measure();
    await this.#startEngine();
    this.#root.dataset.ready = 'true';
    this.#emit('picker:ready', { eventId: this.#store.state.event.id, renderer: this.renderer });
  }

  /** Част от по-дълга страница: пръстът и колелцето върху залата я превъртат. */
  get #inPage(): boolean {
    return this.#variant === 'hero' || this.#variant === 'venue';
  }

  get renderer(): '3d' | '2d' {
    return this.#engine === 'on' && !this.#preferMap ? '3d' : '2d';
  }

  // Данни

  #event(id: string): Promise<EventConfig> {
    let p = this.#cache.get(id);
    if (!p) {
      p = getJson<EventConfig>(`/catalog/events/${id}.json`);
      this.#cache.set(id, p);
      p.catch(() => this.#cache.delete(id));
    }
    return p;
  }

  async #eventData(event: EventConfig, signal?: AbortSignal): Promise<EventData> {
    let map = this.#maps.get(event.layout);
    if (!map) this.#maps.set(event.layout, (map = buildSeatMap(this.#venue, event.layout)));
    return { event, map, status: await createProvider(event).load(event, map, signal) };
  }

  #live({ event, map }: EventData): void {
    this.#unsubscribe?.();
    this.#unsubscribe =
      createProvider(event).subscribe?.(event, map, (changes) => {
        this.#store.applyDeltas(changes);
        this.#viewer?.setStatus(this.#store.state.status);
      }) ?? null;
  }

  #openShared(v: ReturnType<typeof parseShare>): void {
    if (!v.sector) return;
    if ((v.row !== null && v.seats.length) || v.zone) {
      if (this.#store.show(v.sector, v.row, v.seats)) return;
    }
    const def = this.#venue.sectors.find((x) => x.id === v.sector);
    if (!def && !looksLikeId(v.sector)) return;
    this.#store.openSectorId(v.sector, def ? def.shape.kind === 'standing' : v.zone);
  }

  // Договор към страницата

  async setEvent(eventId: string): Promise<boolean> {
    const ref = this.#events.find((e) => e.id === eventId);
    if (!ref) return false;
    this.#toast(null);
    if (eventId === this.#store.state.event.id && !this.#loading) return true;
    this.#loading?.abort();
    const job = (this.#loading = new AbortController());
    this.#busy(this.#t.loadingEvent);
    try {
      const data = await this.#eventData(await this.#event(eventId), job.signal);
      if (job.signal.aborted) return false;
      this.#loading = null;
      this.#store.setEvent(data);
      this.#live(data);
      this.#showEvent();
      this.#emit('picker:event', { eventId, mode: ref.mode });
      await this.#loadScene();
      return true;
    } catch (error) {
      if (job.signal.aborted) return false;
      console.error(error);
      this.#loading = null;
      this.#showEvent();
      this.#toast(this.#t.eventFailed);
      return false;
    } finally {
      if (!this.#loading) this.#busy(null);
    }
  }

  clear(): void {
    const had = this.#store.state.selection.length > 0;
    const chosen = this.#store.state.step === 'chosen';
    this.#act('api', () => this.#store.reset());
    if (had && !chosen) this.#emit('picker:clear', { eventId: this.#store.state.event.id });
  }

  select(sector: string, row: number | null, seats: number[]): boolean {
    let ok = false;
    this.#act('api', () => (ok = this.#store.show(sector, row, seats)));
    return ok;
  }

  getSelection() {
    const s = this.#store.state;
    return s.conflicts.length ? null : selectionDetail(s);
  }

  #emit<K extends keyof PickerEventMap>(type: K, detail: PickerEventMap[K]): void {
    this.#root.dispatchEvent(new CustomEvent(type, { detail, bubbles: true }));
  }

  // Действия

  #act(origin: Origin, fn: () => void): void {
    this.#origin = origin;
    this.#hover = null;
    fn();
    this.#origin = 'api';
    this.#showTip();
  }

  #mount(): void {
    const { el, venue, t, lang } = { el: this.#el, venue: this.#venue, t: this.#t, lang: this.#lang };
    const hero = this.#variant === 'hero';
    const inPage = this.#inPage;
    const store = this.#store;
    const panel = (fn: () => void) => () => this.#act('panel', fn);

    this.#panel = new Panel({
      host: el.panel,
      t,
      lang,
      venue,
      heading: hero ? 'h3' : 'h2',
      compact: hero,
      actions: {
        openSector: (i) => this.#act('panel', () => store.openSector(i)),
        filter: (id) => this.#act('panel', () => store.setFilter(id)),
        quantity: (d) => this.#act('panel', () => store.setQuantity(store.state.quantity + d)),
        suggest: panel(() => store.suggest()),
        suggestOthers: panel(() => store.suggestOthers()),
        pickSeat: (i) => this.#act('panel', () => store.pickSeat(i)),
        back: panel(() => store.back()),
        confirm: panel(() => {
          if (!store.confirm()) return;
          const detail = this.getSelection();
          if (detail) this.#emit('picker:select', detail);
        }),
        reset: panel(() => store.reset()),
      },
    });

    el.plan.replaceChildren();
    this.#map = new Map2D({
      host: el.plan,
      t,
      lang,
      wheelZoom: !inPage,
      touchPan: !inPage,
      sectorLabel: (id) => {
        const s = store.state;
        const sector = s.map.sectors[s.map.sectorIndex.get(id) ?? -1];
        return sector ? this.#panel.describeSector(s, sector) : id;
      },
      events: {
        sector: (i, keyboard) => this.#act(keyboard ? 'panel' : 'pointer', () => store.openSector(i)),
        seat: (i, keyboard) => this.#act(keyboard ? 'panel' : 'pointer', () => store.pickSeat(i)),
        hoverSector: (i, x, y) => this.#hoverSector(i, x, y),
        hoverSeat: (i, x, y) => this.#hoverSeat(i, x, y),
      },
    });
    store.subscribe((s, prev) => this.#changed(s, prev));

    el.listToggle.addEventListener('click', () => {
      this.#list = !this.#list;
      this.#sync(store.state);
      if (this.#list && (store.state.step === 'overview' || store.state.step === 'sector'))
        this.#panel.focusTitle(store.state.step);
    });
    el.mapToggle.addEventListener('click', () => {
      if (this.#engine === 'off') {
        this.#preferMap = false;
        this.#toast(null);
        void this.#startEngine();
      } else if (this.#engine === 'on') {
        this.#preferMap = !this.#preferMap;
        this.#sync(store.state);
      }
    });
    for (const b of el.tools.querySelectorAll<HTMLButtonElement>('[data-nudge]'))
      b.addEventListener('click', () => this.#nudge(b.dataset.nudge ?? ''));

    for (const b of el.modes) b.addEventListener('click', () => void this.setEvent(this.#eventForMode(b.dataset.mode ?? '')));
    el.select?.addEventListener('change', () => void this.setEvent(el.select!.value));

    // На собствена страница Escape работи отвсякъде; като част от друга страница само вътре в избора.
    const scope: EventTarget = inPage ? this.#root : document;
    scope.addEventListener('keydown', (e) => this.#escape(e as KeyboardEvent));
    document.addEventListener('click', (e) => {
      for (const d of this.#root.querySelectorAll<HTMLDetailsElement>('details[open]'))
        if (!d.contains(e.target as Node)) d.open = false;
    });

    const ro = new ResizeObserver(() => this.#measure());
    for (const node of [this.#root, el.panel, el.head]) ro.observe(node);
  }

  #escape(e: KeyboardEvent): void {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    const note = this.#root.querySelector<HTMLDetailsElement>('details[open]');
    if (note) {
      note.open = false;
      note.querySelector('summary')?.focus();
      return;
    }
    if (this.#store.state.step === 'overview') {
      if (this.#list) this.#el.listToggle.click();
      return;
    }
    e.preventDefault();
    this.#act('panel', () => this.#store.back());
  }

  #lastInMode = new Map<string, string>();

  #eventForMode(mode: string): string {
    const now = this.#store.state.event;
    if (now.mode === mode) return now.id;
    return this.#lastInMode.get(mode) ?? this.#events.find((e) => e.mode === mode)?.id ?? now.id;
  }

  #nudge(what: string): void {
    const steps: Record<string, { turn?: number; zoom?: number }> = {
      in: { zoom: 1 },
      out: { zoom: -1 },
      left: { turn: -1 },
      right: { turn: 1 },
    };
    const d = steps[what];
    if (!d) return;
    if (this.renderer === '3d') this.#viewer?.nudge(d);
    else this.#map.zoom(d.zoom ?? 0);
  }

  #canvasKey = (e: KeyboardEvent): void => {
    const d = {
      ArrowLeft: { turn: -1 },
      ArrowRight: { turn: 1 },
      ArrowUp: { tilt: 1 },
      ArrowDown: { tilt: -1 },
      '+': { zoom: 1 },
      '=': { zoom: 1 },
      '-': { zoom: -1 },
    }[e.key];
    if (!d || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    this.#viewer?.nudge(d);
  };

  // Показване

  #changed(s: PickerState, prev: PickerState): void {
    this.#sync(s);
    if (prev.step === 'chosen' && s.step !== 'chosen') this.#emit('picker:clear', { eventId: s.event.id });
    const moved = s.step !== prev.step || s.sector !== prev.sector || (s.selection !== prev.selection && s.step === 'seat');
    if (moved && this.#origin === 'panel') this.#panel.focusTitle(s.step);
    if (moved && s.event === prev.event) this.#share();
    this.#announce(s, prev, moved);
  }

  #warningText(w: Warning): string {
    const t = this.#t;
    switch (w.kind) {
      case 'sector-closed':
        return t.sectorClosed(w.sector, w.zone);
      case 'sector-missing':
        return t.sectorMissing(w.sector, w.zone);
      case 'no-adjacent':
        return w.where === 'here' ? t.noAdjacentHere(w.quantity) : t.noAdjacentSector(w.quantity);
      case 'seats-taken':
        return t.seatsTaken(w.seats, w.count);
    }
  }

  #announce(s: PickerState, prev: PickerState, moved: boolean): void {
    const t = this.#t;
    const parts: string[] = [];
    if (s.event !== prev.event) parts.push(s.event.name[this.#lang]);
    const sector = currentSector(s);
    if (moved || s.event !== prev.event) {
      if (s.step === 'overview') parts.push(t.overviewTitle);
      else if (s.step === 'sector' && sector) parts.push(this.#panel.describeSector(s, sector));
      else if (s.step === 'seat' || s.step === 'chosen') {
        const d = selectionDetail(s);
        if (s.step === 'chosen') parts.push(t.chosenTitle);
        if (d) parts.push(this.#panel.describePlace(s), t.total(formatMoney(d.price.totalCents, this.#lang)));
        if (s.step === 'chosen') parts.push(s.event.demo ? t.chosenNote : t.chosenNoteLive);
      }
    } else if (s.quantity !== prev.quantity) parts.push(t.tickets(s.quantity));
    else if (s.filter !== prev.filter) {
      const cat = s.event.categories.find((c) => c.id === s.filter);
      parts.push(cat ? t.filtered(sectorsIn(s, cat.id).length, formatMoney(cat.amountCents, this.#lang)) : t.filterOff);
    }
    if (s.warning) {
      const text = this.#warningText(s.warning);
      // Заетите места се казват в самия панел, останалото изчезва само.
      if (s.warning.kind !== 'seats-taken') this.#toast(text, false);
      parts.unshift(text);
    } else if (moved) this.#toast(null);
    if (parts.length) this.#say(parts.join('. ').replaceAll('..', '.'));
  }

  #say(text: string): void {
    const { live } = this.#el;
    // Същият текст втори път не се прочита, затова полето първо се изчиства.
    live.textContent = '';
    window.setTimeout(() => (live.textContent = text), 60);
  }

  #toast(text: string | null, speak = true): void {
    const { toast } = this.#el;
    window.clearTimeout(this.#toastTimer);
    toast.hidden = !text;
    if (!text) return;
    setText(toast, text);
    this.#toastTimer = window.setTimeout(() => (toast.hidden = true), Math.max(3200, text.length * 75));
    if (speak) this.#say(text);
  }

  #busy(text: string | null): void {
    const { busy } = this.#el;
    busy.hidden = !text;
    if (text) setText(busy, text);
    this.#root.toggleAttribute('data-busy', Boolean(text));
  }

  #share(): void {
    if (this.#variant !== 'demo' && this.#variant !== 'venue') return;
    const s = this.#store.state;
    const search = shareSearch(location.search, {
      event: s.event.id,
      sector: currentSector(s)?.id ?? null,
      selection: selectionDetail(s),
    });
    if (search !== location.search) history.replaceState(history.state, '', search + location.hash);
  }

  #showEvent(): void {
    const { event } = this.#store.state;
    const { modes, select, eventName } = this.#el;
    this.#lastInMode.set(event.mode, event.id);
    for (const b of modes) b.setAttribute('aria-pressed', String(b.dataset.mode === event.mode));
    const choices = this.#events.filter((e) => e.mode === event.mode);
    if (select) {
      // Видът събитие вече е казан от бутона, затова стига разликата, ако е само в подредбата.
      const byLayout = new Set(choices.map((e) => e.layout)).size === choices.length;
      select.replaceChildren(...choices.map((e) => h('option', { value: e.id }, byLayout ? e.layout : e.name)));
      select.value = event.id;
      select.hidden = choices.length < 2;
      eventName.hidden = !select.hidden;
    }
    setText(eventName, event.name[this.#lang]);
    this.#root.dataset.eventId = event.id;
    if (this.#root.dataset.mounted) this.#share();
  }

  #sync(s: PickerState): void {
    const root = this.#root;
    const is3d = this.renderer === '3d';
    root.dataset.step = s.step;
    root.dataset.renderer = this.renderer;
    // Списък има само за сектори и номерирани места.
    const listable = s.step === 'overview' || (s.step === 'sector' && currentSector(s)?.numbered === true);
    const list = this.#list && listable;
    root.toggleAttribute('data-list', list);
    const { canvas, plan, tools, mapToggle, listToggle } = this.#el;
    // Докато 3D се строи, canvas има размер, но се вижда и работи схемата под него.
    const planFocused = plan.contains(document.activeElement);
    canvas.hidden = !is3d && this.#engine !== 'loading';
    canvas.style.visibility = is3d ? '' : 'hidden';
    plan.hidden = is3d;
    // 3D замества схемата, докато човекът е в нея с клавиатурата.
    if (is3d && planFocused) canvas.focus({ preventScroll: true });
    mapToggle.hidden = this.#engine === 'failed';
    mapToggle.setAttribute('aria-pressed', String(!is3d));
    listToggle.hidden = !listable;
    listToggle.setAttribute('aria-pressed', String(this.#list));
    for (const b of tools.querySelectorAll<HTMLElement>('[data-nudge="left"],[data-nudge="right"]')) b.hidden = !is3d;

    this.#panel.setMap(s.map);
    this.#panel.update(s, { list, renderer: this.renderer, no3d: this.#engine === 'failed' });
    this.#measure();
    if (is3d) this.#syncViewer(s);
    else this.#syncMap(s);
  }

  #highlight(s: PickerState): number[] | null {
    return s.filter === null ? null : sectorsIn(s, s.filter).map((x) => x.index);
  }

  #syncMap(s: PickerState): void {
    this.#map.show(
      { venue: this.#venue, event: s.event, map: s.map, status: s.status },
      {
        kind: s.step === 'sector' ? 'sector' : 'hall',
        sector: s.sector,
        selection: s.selection,
        conflicts: s.conflicts,
        highlight: this.#highlight(s),
      },
    );
  }

  // 3D

  /** Последният зададен изглед, без индекси: те се менят заедно с подредбата. */
  #shown: string | null = null;

  #syncViewer(s: PickerState): void {
    // Докато сцената се сменя, индексите на местата още са от старото събитие.
    if (!this.#viewer || this.#sceneLoads) return;
    const seat = viewpoint(s);
    const view: View =
      s.step === 'overview' || s.sector === null
        ? { kind: 'overview' }
        : s.step === 'sector' || seat === null
          ? { kind: 'sector', sector: s.sector }
          : { kind: 'seat', seat };
    this.#viewer.setSelection(s.selection);
    this.#viewer.highlightSectors(this.#highlight(s));
    // След смяна на събитието енджинът сам пази същия изглед, заедно със завъртането.
    const key = viewKey(s);
    if (key === this.#shown) return;
    this.#shown = key;
    this.#viewer.setView(view);
  }

  #scene(s: PickerState): SceneState {
    return {
      venue: this.#venue,
      map: s.map,
      mode: s.event.mode,
      status: s.status,
      open: s.map.sectors.map((x) => isOpen(s.event, x.id)),
      colors: s.map.sectors.map((x) => categoryOf(s.event, x.def)?.color ?? CLOSED_COLOR),
    };
  }

  async #loadScene(): Promise<void> {
    if (!this.#viewer) return;
    this.#sceneLoads++;
    try {
      await this.#viewer.load(this.#scene(this.#store.state));
    } catch (error) {
      console.error(error);
      this.#drop3d('off');
    } finally {
      this.#sceneLoads--;
      this.#syncViewer(this.#store.state);
    }
  }

  async #startEngine(): Promise<void> {
    if (this.#engine === 'loading' || this.#engine === 'on') return;
    if (!hasWebGL2()) {
      this.#busy(null);
      this.#drop3d('failed');
      return;
    }
    this.#engine = 'loading';
    this.#busy(this.#t.loading3d);
    this.#sync(this.#store.state);
    try {
      const { createViewer } = await import('../engine');
      await breathe();
      const viewer = createViewer({
        canvas: this.#el.canvas,
        quality: 'auto',
        reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
        labelFont: getComputedStyle(this.#root).getPropertyValue('--display') || 'sans-serif',
        wheelZoom: !this.#inPage,
        touchPan: !this.#inPage,
      });
      this.#viewer = viewer;
      this.#listen(viewer);
      this.#measure();
      await this.#loadScene();
      if (this.#viewer !== viewer) return;
      this.#engine = 'on';
      this.#sync(this.#store.state);
    } catch (error) {
      console.error(error);
      this.#drop3d(error instanceof Error && error.name === 'WebGLUnavailable' ? 'failed' : 'off');
    } finally {
      this.#busy(null);
    }
  }

  #listen(viewer: Viewer): void {
    const { canvas } = this.#el;
    canvas.addEventListener('keydown', this.#canvasKey);
    viewer.on('sectorhover', (e) => this.#hoverSector(e.sector, e.x, e.y));
    viewer.on('seathover', (e) => this.#hoverSeat(e.seat, e.x, e.y));
    viewer.on('sectorpick', (e) => this.#act('pointer', () => this.#store.openSector(e.sector)));
    viewer.on('seatpick', (e) => this.#act('pointer', () => this.#store.pickSeat(e.seat)));
    viewer.on('contextlost', () => this.#drop3d('off'));
    viewer.on('surroundings', (e) => this.#root.toggleAttribute('data-around', e.shown));
  }

  /** Минава на схемата, без да губи избора. */
  #drop3d(state: 'off' | 'failed'): void {
    const lost = this.#engine === 'on';
    const viewer = this.#viewer;
    const focused = document.activeElement === this.#el.canvas;
    this.#viewer = null;
    this.#engine = state;
    this.#shown = null;
    this.#root.removeAttribute('data-around');
    try {
      viewer?.dispose();
    } catch (error) {
      console.error(error);
    }
    if (viewer) {
      // Canvas със загубен контекст не може да се ползва повторно.
      const fresh = this.#el.canvas.cloneNode() as HTMLCanvasElement;
      this.#el.canvas.replaceWith(fresh);
      this.#el.canvas = fresh;
    }
    this.#sync(this.#store.state);
    if (focused) this.#map.focus();
    if (state === 'failed') this.#say(this.#t.no3d);
    else this.#toast(lost ? this.#t.lost3d : this.#t.failed3d);
  }

  // Посочване с мишка

  #hoverSector(index: number | null, x: number, y: number): void {
    const s = this.#store.state;
    const sector = index === null ? undefined : s.map.sectors[index];
    this.#hover =
      sector && isOpen(s.event, sector.id) && (s.step === 'overview' || this.renderer === '2d')
        ? { kind: 'sector', sector: sector.index, seats: [], x, y }
        : null;
    this.#showTip();
  }

  #hoverSeat(seat: number | null, x: number, y: number): void {
    const s = this.#store.state;
    if (s.step !== 'sector') return;
    const seats = seat === null ? null : this.#store.windowFor(seat);
    this.#hover = seats ? { kind: 'seat', sector: -1, seats, x, y } : null;
    if (this.renderer === '3d') this.#viewer?.setSelection(seats ?? s.selection);
    else this.#map.preview(seats);
    this.#showTip();
  }

  #showTip(): void {
    const { tip } = this.#el;
    const at = this.#hover;
    tip.hidden = !at;
    if (!at) return;
    const [title, text] = this.#panel.tooltip(this.#store.state, at.kind === 'sector' ? { sector: at.sector } : { seats: at.seats });
    tip.replaceChildren(h('b', null, title), text);
    const host = this.renderer === '3d' ? this.#el.canvas : this.#el.plan;
    const a = host.getBoundingClientRect();
    const b = this.#root.getBoundingClientRect();
    const x = Math.min(b.width - tip.offsetWidth - 8, a.left - b.left + at.x + 16);
    const y = Math.max(8, a.top - b.top + at.y - tip.offsetHeight - 12);
    tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  // Свободната част от екрана

  #measure(): void {
    const root = this.#root.getBoundingClientRect();
    if (!root.width) return;
    const { head, panel, tools } = this.#el;
    const p = panel.getBoundingClientRect();
    const hd = head.getBoundingClientRect();
    const top = hd.bottom - root.top;
    const side = p.width < root.width * 0.6;
    this.#root.style.setProperty('--top', `${Math.round(top)}px`);
    this.#root.style.setProperty('--panel-h', side ? null : `${Math.round(p.height)}px`);
    const wasList = this.#root.hasAttribute('data-list');
    const inset = {
      // Когато главата стои над панела, не закрива залата.
      top: side && hd.left >= p.left - 1 ? 0 : top,
      right: side ? root.right - p.left : 0,
      bottom: root.bottom - tools.getBoundingClientRect().top,
      left: 0,
    };
    // Разгънатият списък покрива телефона почти изцяло; залата отзад остава на мястото си.
    if (!side && wasList) return;
    // До страничен панел гледката от мястото е по цялата височина.
    const { step } = this.#store.state;
    const full = side && (step === 'seat' || step === 'chosen');
    this.#viewer?.setInsets(full ? { ...inset, top: 0, bottom: 0 } : inset);
    const { style } = this.#el.stage;
    style.setProperty('--right', `${Math.round(inset.right)}px`);
    style.setProperty('--bottom', `${Math.round(inset.bottom)}px`);
  }
}
