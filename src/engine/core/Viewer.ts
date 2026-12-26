import { ColorManagement, LinearSRGBColorSpace, Mesh, Scene, Vector3, WebGLRenderer, WebGLRenderTarget, type Group, type Object3D } from 'three';
import type { Venue } from '../../schema';
import { eyeOf, focusOf, SeatStatus, type SeatMap } from '../../seatmap';
import { buildContent, type Content } from '../build/content';
import { buildHall } from '../build/hall';
import { Surroundings } from '../build/surroundings';
import {
  WebGLUnavailable, type QualityTier, type SceneState, type View, type Viewer as ViewerApi, type ViewerEvents,
  type ViewerOptions, type ViewerStats,
} from '../types';
import { CameraRig } from './CameraRig';
import { PeopleAssets } from './Assets';
import { breathe, runInChunks } from './chunks';
import { Disposer } from './disposer';
import { Input } from './Input';
import { Materials } from './Materials';
import { clamp, insideRing } from './math';
import { gpuIdle, Offscreen } from './Offscreen';
import { canHdr, OVERLAY, Post } from './Post';
import { lookOf, Quality, type Look } from './Quality';

interface Hall {
  key: string;
  venue: Venue;
  group: Group;
  inside: Object3D;
  outside: Surroundings;
  owner: Disposer;
}

/** Времето за двоен клик, мс. */
const DOUBLE_TAP = 400;

type Listeners = { [K in keyof ViewerEvents]: Set<(e: ViewerEvents[K]) => void> };

const DEFAULT_FONT = '"Sofia Sans Extra Condensed Variable","Sofia Sans Extra Condensed","Arial Narrow",sans-serif';

/** Корпусът зависи само от тези части на залата; останалото може да се смени без нов строеж. */
const hallKey = (v: Venue) => JSON.stringify([v.id, v.shell, v.floor, v.exterior, v.theme]);

export class Viewer implements ViewerApi {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private rig = new CameraRig();
  private mats: Materials;
  private people: PeopleAssets;
  /** Без видеокарта: всички програми са готови и хората могат да дойдат, без кадърът да ги чака. */
  private rested = false;
  private quality: Quality;
  private input: Input;
  private hall: Hall | null = null;
  private content: Content | null = null;
  private listeners: Listeners = {
    sectorhover: new Set(), sectorpick: new Set(), seathover: new Set(), seatpick: new Set(),
    arrive: new Set(), qualitychange: new Set(), contextlost: new Set(), surroundings: new Set(),
  };

  private loadId = 0;
  private loading = false;
  private compiled = false;
  /** Зададени по време на зареждане; важат за новата сцена и се прилагат при смяната. */
  private pending: {
    view?: View;
    instant?: boolean;
    selection?: readonly number[];
    status?: Uint8Array;
    only?: ReadonlySet<number> | null;
  } = {};

  private selection: readonly number[] = [];
  private only: ReadonlySet<number> | null = null;
  private pointer: { x: number; y: number } | null = null;
  private pointerDirty = false;
  private hoverSector: number | null = null;
  private hoverSeat: number | null = null;

  private raf = 0;
  private last = 0;
  private onScreen = true;
  private lost = false;
  /** Колко зали загряват видеокартата в момента; дотогава кадри на екрана не се искат. */
  private warming = 0;
  private lostTimer = 0;
  private disposed = false;
  private stop = new AbortController();
  private observers: { disconnect(): void }[] = [];
  private tmp = new Vector3();
  private readonly font: string;
  /**
   * Без собствено движение: рисува се само при промяна и камерата скача направо. При намалено
   * движение по желание на потребителя или когато устройството рисува без видеокарта.
   */
  private still: boolean;
  /** Само когато процесорът рисува вместо видеокартата. */
  private offscreen: Offscreen | null = null;
  /** Само на най-високото ниво. */
  private post: Post | null = null;
  private hdr = false;
  /** Нараства при всяка смяна на вида; закъсняла компилация за стар вид се изхвърля. */
  private lookId = 0;
  private again = false;
  /** Кога изгледът е скочил в сектор и кой изглед е последният, показан през буфера. */
  private jumped = -DOUBLE_TAP;
  private presented: View | null = null;
  private drawn = { calls: 0, triangles: 0 };
  private shownAround = false;

  constructor(private readonly options: ViewerOptions) {
    const { canvas } = options;
    this.font = options.labelFont ?? DEFAULT_FONT;
    this.still = options.reducedMotion ?? false;
    this.rig.still = this.still;

    let context: WebGL2RenderingContext | null = null;
    try {
      context = canvas.getContext('webgl2', { alpha: false, antialias: true, depth: true, stencil: false, powerPreference: 'high-performance' });
    } catch {
      // Някои браузъри хвърлят, вместо да върнат null.
    }
    if (!context || context.isContextLost()) throw new WebGLUnavailable('Браузърът няма WebGL 2');

    // Видът е настроен на око без цветово управление: hex стойностите влизат в шейдъра каквито са
    // и излизат направо на екрана. Флагът е глобален за three, но в сайта само енджинът го ползва.
    ColorManagement.enabled = false;
    try {
      this.renderer = new WebGLRenderer({ canvas, context });
    } catch (cause) {
      throw new WebGLUnavailable('Браузърът не можа да пусне WebGL 2', { cause });
    }
    this.renderer.outputColorSpace = LinearSRGBColorSpace;
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV;
    this.renderer.setClearColor(0x07060a);
    // Един кадър може да е от няколко минавания; броячите се нулират веднъж, в render().
    this.renderer.info.autoReset = false;
    this.rig.camera.layers.enable(OVERLAY);
    // Сцената няма вложени движещи се обекти; матриците се смятат само за каквото ги ползва.
    this.scene.matrixAutoUpdate = false;

    const auto = (options.quality ?? 'auto') === 'auto';
    const slow = auto && softwareRendered(context);
    if (slow) {
      this.still = this.rig.still = true;
      this.offscreen = new Offscreen(this.renderer);
    }
    this.quality = new Quality(
      slow ? 'least' : (options.quality ?? 'auto'),
      () => this.applyQuality(),
      () => {
        this.still = this.rig.still = true;
      },
    );

    this.hdr = canHdr(context);
    this.mats = new Materials(this.lookNow(), () => this.wake());
    this.people = new PeopleAssets(this.mats.uniforms, this.renderer, () => void this.seatPeople());

    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    this.input = new Input(
      canvas,
      {
        drag: (dx, dy) => {
          this.rig.settle();
          this.rig.drag(dx, dy);
          this.wake();
        },
        zoom: (k) => {
          this.rig.settle();
          this.rig.zoom(k);
          this.pointerDirty = true;
          this.wake();
        },
        tap: (x, y) => this.tap(x, y),
        hover: (at) => {
          this.pointer = at;
          this.pointerDirty = true;
          this.wake();
        },
      },
      { wheelZoom: options.wheelZoom ?? true, touchPan: options.touchPan ?? true },
    );
    this.watch(canvas);
    this.resize();
  }

  private watch(canvas: HTMLCanvasElement): void {
    const { signal } = this.stop;
    const context = this.renderer.getContext() as WebGL2RenderingContext;
    const size = new ResizeObserver(() => this.resize());
    // Самият canvas, а не родителят: докато е скрит, размерът му е нула и смяната се вижда чак при показване.
    size.observe(canvas);
    const seen = new IntersectionObserver(([e]) => {
      this.onScreen = e?.isIntersecting ?? true;
      this.resume();
    });
    seen.observe(canvas);
    this.observers.push(size, seen);
    document.addEventListener('visibilitychange', () => this.resume(), { signal });
    canvas.addEventListener(
      'webglcontextlost',
      (e) => {
        e.preventDefault();
        this.lost = true;
        this.sleep();
        // Старите обекти умират с контекста; three не бива да ги трие в новия.
        this.content?.release();
        this.hall?.owner.release();
        this.offscreen?.release();
        this.post?.release();
        this.mats.release();
        this.people.release();
        this.mats.uniforms.uShow.value = 0;
        void this.seatPeople();
        // Обикновено браузърът връща контекста до секунда-две.
        this.lostTimer = window.setTimeout(() => this.emit('contextlost', {}), 4000);
      },
      { signal },
    );
    canvas.addEventListener(
      'webglcontextrestored',
      () => {
        clearTimeout(this.lostTimer);
        this.lost = false;
        this.hdr = canHdr(context);
        this.resize();
        this.resume();
      },
      { signal },
    );
  }

  // Зареждане

  async load(state: SceneState): Promise<void> {
    if (this.disposed) return;
    const id = ++this.loadId;
    const stale = () => id !== this.loadId || this.disposed;
    // Копие, за да не се променя обектът на викащия при setStatus.
    const own: SceneState = { ...state };
    // Зададеното за прекъсната сцена е с нейните индекси и не важи за тази.
    if (this.loading) this.pending = {};
    this.loading = true;
    this.setHoverSector(null);
    this.setHoverSeat(null);
    try {
      await breathe();
      if (!stale()) await this.replace(own, stale);
    } finally {
      // При грешка в данните старата сцена остава и изгледът пак приема команди.
      if (id === this.loadId) {
        this.loading = false;
        this.pending = {};
      }
    }
  }

  /** Строи новата сцена до старата и ги разменя. */
  private async replace(state: SceneState, stale: () => boolean): Promise<void> {
    const key = hallKey(state.venue);
    const fresh = this.hall?.key === key ? this.hall : await this.buildHall(state.venue, key, stale);
    const content = fresh && (await runInChunks(buildContent(state, this.mats, this.font), stale));
    const drop = () => {
      content?.dispose();
      if (fresh && fresh !== this.hall) fresh.owner.dispose();
    };
    if (!fresh || !content) return drop();
    if (!this.compiled) {
      await this.compile(fresh, content);
      if (stale()) return drop();
      this.compiled = true;
    }
    await breathe();
    await runInChunks(content.seats.setPeople(this.people), stale, 5);
    if (stale()) return drop();

    // Преди смяната: ако състоянията са за друга подредба, старата сцена остава.
    try {
      if (this.pending.status) content.seats.setStatus(this.pending.status);
    } catch (error) {
      drop();
      throw error;
    }

    const moved = this.hall !== fresh;
    this.swap(fresh, content);
    this.loading = false;
    // Без видеокарта всеки кадър и бездруго се чака асинхронно.
    if (moved && !this.offscreen) {
      this.warming++;
      this.sleep();
      try {
        await this.warmUp();
      } finally {
        this.warming--;
      }
    }
    if (this.disposed) return;
    this.quality.hold();
    this.last = 0;
    // Междувременно може да е дошла друга сцена. Тя не е могла да поиска кадър и чака този.
    if (this.content !== content) return this.wake();
    // Кадърът се рисува в реда на браузъра, за да не се наредят два един след друг. В скрит таб
    // такъв ред няма и сцената се рисува веднага.
    if (this.offscreen) {
      this.sleep();
      await this.draw(performance.now());
      if (this.content !== content || this.disposed) return;
    } else {
      this.wake();
      if (this.raf) await nextFrame();
      else this.render(performance.now());
    }
    this.loadFont(content);
    void this.seatPeople();
    // След първия кадър, за да не му пречат.
    this.mats.fetchDetail();
    if (this.offscreen) void this.compileRest(content).then(() => {
      this.rested = true;
      this.wake();
    });
  }

  private async buildHall(venue: Venue, key: string, stale: () => boolean): Promise<Hall | null> {
    const owner = new Disposer();
    const built = await runInChunks(buildHall(venue, this.mats, owner), stale);
    if (!built) {
      owner.dispose();
      return null;
    }
    const outside = new Surroundings(venue.exterior.surroundings, venue, this.mats, owner, () => this.wake());
    built.group.add(outside.group);
    await breathe();
    return { key, venue, ...built, outside, owner };
  }

  private async compile(hall: Hall, content: Content): Promise<void> {
    // Нивото може да се смени, докато се компилира; тогава новият вид идва с първия кадър.
    const probe = new Scene();
    // Всички материали, дори тези, които сегашният режим не ползва: смяната после е без засечка.
    // Без видеокарта компилира процесорът и първият кадър не чака ненужните; те идват след него.
    const all: Object3D[] = [hall.group, content.group];
    const any = content.seats.shape;
    const used = new Set<unknown>();
    for (const o of all) o.traverse((m) => used.add((m as Partial<Mesh>).material));
    const first = this.mats.list.filter((m) => !this.offscreen || used.has(m));
    if (any) for (const m of first) all.push(new Mesh(any, m));
    probe.add(...all);
    // Първо по един материал, с дъх между тях; общото извикване после само чака готовото.
    const one = new Scene();
    for (const m of any ? first : []) {
      if (this.lost || this.disposed) return;
      one.add(new Mesh(any, m));
      this.renderer.compile(one, this.rig.camera);
      one.clear();
      await breathe();
    }
    const done = this.renderer.compileAsync(probe, this.rig.camera).then(() => undefined);
    // Ако контекстът се загуби по средата, обещанието не се изпълнява.
    await Promise.race([done, new Promise<void>((r) => setTimeout(r, 15000))]);
    probe.remove(...all);
    // Без паралелна компилация първото ползване на всяка програма чака видеокартата. Чакаме ги
    // една по една, а не всичките наведнъж в първия кадър.
    for (const program of this.renderer.info.programs ?? []) {
      if (this.lost || this.disposed) return;
      program.getUniforms();
      await breathe();
    }
  }

  /** Останалите програми, по една в свободно време. */
  private async compileRest(content: Content): Promise<void> {
    const any = content.seats.shape;
    const { info } = this.renderer;
    for (const m of any ? this.mats.list : []) {
      await idle();
      if (this.content !== content || this.lost || this.disposed) return;
      const n = info.programs?.length ?? 0;
      this.renderer.compile(new Mesh(any, m), this.rig.camera);
      if ((info.programs?.length ?? 0) > n) info.programs?.at(-1)?.getUniforms();
    }
  }

  /**
   * Първото рисуване компилира шейдърите докрай и качва геометрията. Прави се извън екрана и се
   * чака асинхронно, за да не блокира страницата, когато браузърът поиска кадъра.
   */
  private async warmUp(): Promise<void> {
    const target = new WebGLRenderTarget(64, 64, { samples: 4 });
    try {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      this.renderer.setRenderTarget(target);
      this.render(performance.now());
      this.renderer.setRenderTarget(null);
      await gpuIdle(gl, 4000);
    } finally {
      if (!this.disposed) this.renderer.setRenderTarget(null);
      target.dispose();
    }
  }

  /** Хората, които са вече свалени, сядат по местата. */
  private async seatPeople(): Promise<void> {
    const { content } = this;
    if (!content) return;
    const stale = () => this.disposed || this.content !== content;
    await runInChunks(content.seats.setPeople(this.people), stale, 5);
    if (!stale()) this.wake();
  }

  private swap(hall: Hall, content: Content): void {
    const old = this.content;
    const first = old === null;
    const { venue, map, mode } = content.state;
    const same = old?.state.venue.id === venue.id;

    // Къде стои зрителят в новата подредба.
    let view: View = { kind: 'overview' };
    let selection: number[] = [];
    let kept = false;
    if (old && same) {
      const move = (seat: number) => sameSeat(old.state.map, map, seat, content.state.open);
      selection = this.selection.map(move).filter((s) => s >= 0);
      const v = this.rig.view;
      if (v.kind === 'seat') {
        const seat = move(v.seat);
        if (seat >= 0) view = { kind: 'seat', seat };
      } else if (v.kind === 'sector') {
        const sector = map.sectorIndex.get(old.state.map.sectors[v.sector]?.id ?? '') ?? -1;
        if (sector >= 0 && content.state.open[sector]) view = { kind: 'sector', sector };
      }
      kept = view.kind === v.kind;
    }

    if (this.hall && this.hall !== hall) {
      this.scene.remove(this.hall.group);
      this.hall.owner.dispose();
    }
    if (this.hall !== hall) this.scene.add(hall.group);
    if (old) {
      this.scene.remove(old.group);
      old.dispose();
    }
    this.scene.add(content.group);
    this.hall = hall;
    this.content = content;
    this.mats.configure(venue, mode);
    content.seats.bind();
    this.applyDetail();

    const p = this.pending;
    this.pending = {};
    this.only = p.only ?? null;
    this.applySelection(p.selection ?? selection);
    if (p.view || !kept) {
      this.show(p.view ?? view, first || !same || p.instant === true);
      if (first) this.enter();
    }
    else if (view.kind === 'seat') {
      // Мястото остава, погледът плавно се насочва към новия център.
      this.rig.view = view;
      this.rig.refocus(venue, mode, new Vector3(...eyeOf(map, view.seat)));
      this.rig.fly(1400);
      this.refreshNear();
    } else {
      this.rig.view = view;
      this.rig.enclose(venue, map, mode, content.state.open);
      if (view.kind === 'sector') this.mats.uniforms.uAct.value = view.sector;
    }
  }

  /** Първото отваряне: кратък полет от града към залата, който всяко докосване или клавиш прекъсва. */
  private enter(): void {
    if (this.still || this.rig.view.kind !== 'overview') return;
    this.rig.enter(true);
    const settle = () => void this.rig.settle();
    for (const type of ['pointerdown', 'keydown', 'wheel'] as const)
      window.addEventListener(type, settle, { signal: this.stop.signal, once: true, capture: true, passive: true });
  }

  private loadFont(content: Content): void {
    document.fonts
      ?.load(`800 66px ${this.font}`, 'A1')
      .then((faces) => {
        if (!faces.length || this.content !== content) return;
        content.plates.draw();
        this.wake();
      })
      .catch(() => undefined);
  }

  // Изглед и състояние

  setView(view: View, opts: { instant?: boolean } = {}): void {
    if (this.disposed) return;
    if (this.loading || !this.content) {
      this.pending.view = view;
      if (opts.instant !== undefined) this.pending.instant = opts.instant;
      return;
    }
    this.show(view, opts.instant ?? false);
  }

  private show(view: View, instant: boolean): void {
    const c = this.content;
    if (!c) return;
    const { venue, map, mode } = c.state;
    if (view.kind === 'sector' && !map.sectors[view.sector]) return;
    if (view.kind === 'seat' && !(view.seat >= 0 && view.seat < map.count)) return;
    this.setHoverSector(null);
    this.setHoverSeat(null);
    this.rig.setView(view, venue, map, mode, c.state.open);
    this.mats.uniforms.uAct.value = view.kind === 'sector' ? view.sector : view.kind === 'seat' ? map.sectorOf[view.seat]! : -1;
    this.refreshNear();
    if (instant || this.still) {
      this.rig.snap();
      if (view.kind === 'sector') this.jumped = performance.now();
      queueMicrotask(() => {
        if (this.rig.view === view && !this.disposed) this.emit('arrive', { view });
      });
    } else this.rig.fly(view.kind === 'seat' ? this.rig.travel : 1700);
    this.pointerDirty = true;
    this.wake();
  }

  setSelection(seats: readonly number[]): void {
    if (this.loading || !this.content) this.pending.selection = [...seats];
    else this.applySelection(seats);
  }

  private applySelection(seats: readonly number[]): void {
    const c = this.content;
    if (!c) return;
    const next = seats.filter((s) => s >= 0 && s < c.state.map.count);
    if (next.length === this.selection.length && next.every((s, i) => s === this.selection[i]) && c.seats.isSelected(next)) return;
    this.selection = next;
    c.seats.select(next);
    this.refreshNear();
    this.wake();
  }

  private refreshNear(): void {
    const c = this.content;
    if (!c) return;
    const { venue, mode } = c.state;
    const seat = this.rig.view.kind === 'seat';
    // Под тази височина в центъра не бива да има глави: подът на сцената или игрището.
    const sill = mode === 'concert' ? venue.stage.height + 0.25 : 0.4;
    c.seats.setNear(seat ? this.rig.eyePoint : null, this.tmp.set(...focusOf(venue, mode)), sill, this.quality.detail, this.rig.wedge);
  }

  highlightSectors(sectors: readonly number[] | null): void {
    const only = sectors && new Set(sectors);
    if (this.loading || !this.content) this.pending.only = only;
    else this.only = only;
    this.wake();
  }

  setStatus(status: Uint8Array): void {
    if (this.loading || !this.content) this.pending.status = status;
    else this.content.seats.setStatus(status);
    this.wake();
  }

  setInsets(i: { top?: number; right?: number; bottom?: number; left?: number }): void {
    this.rig.setInsets({ top: 0, right: 0, bottom: 0, left: 0, ...i });
    // Преди първия кадър няма какво да се движи плавно.
    if (!this.content || this.still) this.rig.snap();
    this.wake();
  }

  nudge(d: { turn?: number; tilt?: number; zoom?: number }): void {
    this.rig.settle();
    this.rig.nudge(d.turn ?? 0, d.tilt ?? 0, d.zoom ?? 0);
    this.wake();
  }

  // Качество

  setQuality(q: QualityTier | 'auto'): void {
    this.quality.set(q);
    this.applyQuality();
  }

  private lookNow(): Look {
    return lookOf(this.quality.tier, this.offscreen !== null, this.hdr);
  }

  /**
   * Сменя шейдърите за новото ниво. Те се компилират предварително, докато сцената още се рисува със
   * старите; иначе смяната насред движение е засечка точно на бавните устройства.
   */
  private async applyLook(): Promise<void> {
    const look = this.lookNow();
    const id = ++this.lookId;
    const now = this.mats.look;
    if (look.tier === now.tier && look.hdr === now.hdr) return;
    const shape = this.content?.seats.shape;
    if (this.compiled && shape && !this.lost) {
      const next = this.mats.preview(look);
      const probe = new Scene();
      probe.add(...next.map((m) => new Mesh(shape, m)));
      try {
        await Promise.race([this.renderer.compileAsync(probe, this.rig.camera), new Promise((r) => setTimeout(r, 8000))]);
        if (this.disposed || id !== this.lookId) return;
        this.mats.setLook(look);
        // Програмите се делят по съдържание: истинските материали ги поемат, преди образците да ги пуснат.
        this.renderer.compile(this.scene, this.rig.camera);
      } finally {
        for (const m of next) m.dispose();
      }
    } else this.mats.setLook(look);
    if (!look.hdr) {
      this.post?.release();
      this.post = null;
    }
    this.quality.hold(700);
    this.wake();
  }

  private applyQuality(): void {
    void this.applyLook();
    this.resize();
    this.applyDetail();
    this.refreshNear();
    this.emit('qualitychange', { tier: this.quality.tier, pixelRatio: this.quality.ratio });
    this.wake();
  }

  private applyDetail(): void {
    const p = this.content?.phones;
    p?.geometry.setDrawRange(0, Math.ceil(p.total * this.quality.detail.phones));
    this.content?.detail(this.quality.detail.stage);
  }

  private resize(): void {
    if (this.disposed) return;
    const { canvas } = this.options;
    const [w, h] = [canvas.clientWidth, canvas.clientHeight];
    if (!w || !h) return;
    const { ratio } = this.quality;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.rig.resize(w, h);
    this.mats.uniforms.uPx.value = h * ratio;
    this.quality.hold(600);
    // Смяната на размера изчиства canvas; кадърът се рисува веднага, за да няма мигване.
    if (this.lost) return;
    if (this.offscreen) this.offscreen.present();
    else if (this.content) this.render(performance.now());
    this.wake();
  }

  // Цикъл

  private get awake(): boolean {
    return this.content !== null && this.warming === 0 && this.onScreen && !document.hidden && !this.lost && !this.disposed;
  }

  /** Иска кадър. При намалено движение се рисува само след такова искане. */
  private wake(): void {
    if (!this.raf && this.awake) this.raf = requestAnimationFrame(this.tick);
  }

  private sleep(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private resume(): void {
    if (!this.awake) return this.sleep();
    if (this.raf) return;
    this.last = 0;
    this.quality.hold();
    this.wake();
  }

  private tick = (now: number): void => {
    this.raf = 0;
    if (!this.awake) return;
    if (this.last && !this.still && !this.loading) this.quality.frame(now, now - this.last);
    if (this.offscreen) {
      // Чак след като браузърът е копирал готовия кадър от canvas: иначе копието спира страницата и чака и новия.
      setTimeout(() => {
        if (!this.awake || !this.offscreen) return;
        // Докато предишният кадър се рисува, новото искане чака и се слива с по-късните.
        if (!this.offscreen.busy) void this.draw(now);
        else this.again = true;
      });
      return;
    }
    this.render(now);
    if (!this.still) this.wake();
    else if (this.rig.flying) this.wake();
  };

  /** Кадър през буфера извън екрана; исканото междувременно се рисува веднага след него. */
  private async draw(now: number): Promise<void> {
    this.again = false;
    const { view } = this.rig;
    await this.offscreen?.draw(() => this.render(now));
    this.presented = view;
    if (this.again || this.rig.flying) this.wake();
  }

  private render(now: number): void {
    const { content, hall, mats } = this;
    if (!content || !hall || this.lost) return;
    const gap = this.last ? (now - this.last) / 1000 : 0.016;
    const dt = Math.min(0.05, gap);
    this.last = now;
    mats.tick(this.still ? 0 : dt);
    const U = mats.uniforms;
    // Уводът не бива да се проточва на бавно устройство.
    const arrived = this.rig.update(this.rig.entering ? Math.min(0.3, gap) : dt, U.uT.value);
    U.uHouse.value = this.rig.house;

    const { camera } = this.rig;
    const { x, y, z } = camera.position;
    const inside = y < hall.venue.shell.roof - 0.6 && insideRing(hall.venue.shell.outer, x, z);
    U.uIn.value = inside ? 1 : 0;
    hall.inside.visible = inside;
    // Пробните кадри при загряване не бива да започват свалянето.
    if (!this.warming) {
      const passing = this.rig.view.kind === 'seat';
      // Мрежите чакат, докато някой отвори сектор, а без видеокарта, докато седне: началната страница не ги сваля.
      const high = this.quality.tier === 'high' && !this.offscreen;
      const close = passing || (!this.offscreen && this.rig.view.kind === 'sector');
      if (this.rested || !this.offscreen) this.people.want(high, high || close);
      hall.outside.frame({ visible: !inside, passing, camera, renderer: this.renderer, tier: this.quality.tier, still: this.still });
      this.around(hall.outside.shown);
    }
    if (content.seats.crowd.shown && U.uShow.value < 1) {
      U.uShow.value = this.still ? 1 : Math.min(1, U.uShow.value + dt / 0.9);
    }
    content.seats.update(camera, this.quality.detail);
    for (const o of content.gear) o.visible = this.rig.house < 1;

    // Плочките се появяват, след като камерата излезе от залата.
    const { plates } = content;
    const overview = this.rig.view.kind === 'overview';
    const alpha = overview ? (this.rig.flying ? Math.max(0, (this.rig.progress - 0.45) / 0.35) : 1) : 0;
    // Отдалеч цветът само намеква къде са секторите, за да се вижда залата сред града.
    U.uPlates.value = Math.min(1, alpha) * (1 - 0.35 * clamp((this.rig.distance - 1.5) / 1.5, 0, 1));
    plates.visible = alpha > 0;
    if (plates.visible) plates.arrange(camera, this.rig.size.w, this.rig.size.h, this.still ? 1 : Math.min(1, dt * 7));
    if (this.pointerDirty) this.hover();
    if (plates.visible) plates.paint(this.hoverSector, this.only);

    const { roof } = hall.venue.shell;
    this.mats.view(inside, this.rig.house, clamp(y / roof - 0.8, 0, 1));
    this.renderer.info.reset();
    if (this.mats.look.hdr) {
      this.post ??= new Post(this.renderer, U.uT);
      this.post.draw(this.scene, camera, plates.visible);
    } else this.renderer.render(this.scene, camera);
    this.drawn.calls = this.renderer.info.render.calls;
    this.drawn.triangles = this.renderer.info.render.triangles;
    if (arrived) {
      this.pointerDirty = true;
      this.emit('arrive', { view: this.rig.view });
    }
  }

  /** Източниците на снимката се показват само докато тя се вижда. */
  private around(shown: boolean): void {
    if (shown === this.shownAround) return;
    this.shownAround = shown;
    if (shown) this.rig.descend();
    this.emit('surroundings', { shown });
  }

  // Посочване

  private sectorAt(x: number, y: number): number | null {
    return this.content?.plates.pick(x, y) ?? null;
  }

  /** Най-близкото свободно място до точка на екрана, в радиус `r` пиксела. */
  private seatAt(x: number, y: number, r: number): number | null {
    const c = this.content;
    const v = this.rig.view;
    if (!c || v.kind !== 'sector') return null;
    const { map, status } = c.state;
    const s = map.sectors[v.sector];
    if (!s || !c.state.open[v.sector]) return null;
    const { w, h } = this.rig.size;
    const lift = s.numbered ? 0.6 : 0;
    let best = r * r;
    let found: number | null = null;
    for (let i = s.start; i < s.start + s.count; i++) {
      if (status[i] !== SeatStatus.Free) continue;
      this.tmp.fromArray(map.position, i * 3);
      this.tmp.y += lift;
      this.tmp.project(this.rig.camera);
      if (this.tmp.z > 1) continue;
      const d = (((this.tmp.x + 1) * w) / 2 - x) ** 2 + (((1 - this.tmp.y) * h) / 2 - y) ** 2;
      if (d < best) {
        best = d;
        found = i;
      }
    }
    return found;
  }

  private hover(): void {
    this.pointerDirty = false;
    const p = this.pointer;
    const kind = this.rig.view.kind;
    const live = p && !this.rig.flying && !this.loading ? p : null;
    this.setHoverSector(live && kind === 'overview' ? this.sectorAt(live.x, live.y) : null);
    this.setHoverSeat(live && kind === 'sector' ? this.seatAt(live.x, live.y, 24) : null);
    if (live) this.options.canvas.style.cursor = this.hoverSector !== null || this.hoverSeat !== null ? 'pointer' : 'grab';
  }

  private setHoverSector(sector: number | null): void {
    if (sector === null && this.hoverSector === null) return;
    this.hoverSector = sector;
    this.emit('sectorhover', { sector, x: this.pointer?.x ?? 0, y: this.pointer?.y ?? 0 });
  }

  private setHoverSeat(seat: number | null): void {
    if (seat === null && this.hoverSeat === null) return;
    this.hoverSeat = seat;
    this.emit('seathover', { seat, x: this.pointer?.x ?? 0, y: this.pointer?.y ?? 0 });
  }

  private tap(x: number, y: number): void {
    if (this.rig.settle()) return;
    if (this.rig.flying || this.loading) return;
    // Когато камерата скача, вторият клик от двоен би улучил място, което човекът още не е видял.
    if (performance.now() - this.jumped < DOUBLE_TAP) return;
    if (this.offscreen && this.presented !== this.rig.view) return;
    if (this.rig.view.kind === 'overview') {
      const sector = this.sectorAt(x, y);
      if (sector !== null) this.emit('sectorpick', { sector });
    } else if (this.rig.view.kind === 'sector') {
      const seat = this.seatAt(x, y, 30);
      if (seat !== null) this.emit('seatpick', { seat });
    }
  }

  // Останалото

  on<K extends keyof ViewerEvents>(type: K, fn: (e: ViewerEvents[K]) => void): () => void {
    this.listeners[type].add(fn);
    return () => this.listeners[type].delete(fn);
  }

  private emit<K extends keyof ViewerEvents>(type: K, e: ViewerEvents[K]): void {
    for (const fn of [...this.listeners[type]]) fn(e);
  }

  stats(): ViewerStats {
    const { memory } = this.renderer.info;
    return {
      tier: this.quality.tier,
      pixelRatio: this.quality.ratio,
      drawCalls: this.drawn.calls,
      triangles: this.drawn.triangles,
      geometries: memory.geometries,
      textures: memory.textures,
      frameMs: this.quality.frameMs,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.loadId++;
    this.sleep();
    clearTimeout(this.lostTimer);
    this.stop.abort();
    this.input.dispose();
    for (const o of this.observers) o.disconnect();
    for (const l of Object.values(this.listeners)) l.clear();
    this.content?.dispose();
    this.hall?.owner.dispose();
    this.people.dispose();
    this.mats.dispose();
    this.offscreen?.release();
    this.post?.release();
    this.scene.clear();
    this.renderer.renderLists.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

/** Когато страницата няма друга работа. Safari още няма requestIdleCallback. */
function idle(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: 4000 });
    else setTimeout(resolve, 200);
  });
}

/** Следващият кадър или, ако браузърът ги е спрял, четвърт секунда. */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
    setTimeout(resolve, 250);
  });
}

/** Процесорът рисува вместо видеокартата: по няколко кадъра в секунда и блокирана страница. */
function softwareRendered(gl: WebGL2RenderingContext): boolean {
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  return /swiftshader|llvmpipe|lavapipe|softpipe|software|basic render/i.test(name);
}

/** Същото място в друга подредба на залата; -1, ако го няма или секторът е затворен. */
function sameSeat(from: SeatMap, to: SeatMap, seat: number, open: readonly boolean[]): number {
  const a = from.sectors[from.sectorOf[seat] ?? -1];
  const b = a && to.sectors[to.sectorIndex.get(a.id) ?? -1];
  if (!a || !b || a.count !== b.count || !open[b.index]) return -1;
  return b.start + (seat - a.start);
}
