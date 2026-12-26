import { PerspectiveCamera, Quaternion, Vector3 } from 'three';
import type { Mode, Venue } from '../../schema';
import { dist, eyeOf, focusOf, isStand, mix, stageFrame, type SeatMap } from '../../seatmap';
import type { View } from '../types';
import { mainScreen } from './Lights';
import { clamp, ease, stageSpace } from './math';

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

interface Orbit {
  c: Vector3;
  az: number;
  el: number;
  /** Приближаване: 1 е цялата зала или целият сектор. */
  z: number;
}

const FOV = 40;
/** Докъде се отдалечава общият изглед спрямо началния: дотам се вижда целият квартал. */
export const FAR_OUT = 3.2;
/**
 * Полетът от града към залата: отдалечаване, наклон и завъртане встрани в началото му, времетраене и
 * колко най-много чака горе, докато се зареди истинската околност.
 */
const ENTRY = { z: 3.0, el: 0.5, turn: 0.42, ms: 1600, hold: 850 };
const D2R = Math.PI / 180;

/**
 * Център и разстояние, при които точките запълват точно правоъгълник `w`×`h` пиксела в средата на
 * изгледа, гледани под азимут `az` и наклон `el`. `k`: пиксели за единица тангенс.
 */
export function frameOn(points: readonly (readonly [number, number, number])[], az: number, el: number, w: number, h: number, k: number): { c: Vector3; d: number } {
  const [ca, sa, ce, se] = [Math.cos(az), Math.sin(az), Math.cos(el), Math.sin(el)];
  const c = new Vector3();
  for (const p of points) c.add(new Vector3(...p).divideScalar(points.length));
  let d = 120;
  for (let step = 0; step < 24; step++) {
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [px, py, pz] of points) {
      const [x, y, z] = [px - c.x, py - c.y, pz - c.z];
      const out = x * ca + z * sa;
      const depth = Math.max(1, d - out * ce - y * se);
      const [u, v] = [((x * sa - z * ca) * k) / depth, ((y * ce - out * se) * k) / depth];
      [x0, x1, y0, y1] = [Math.min(x0, u), Math.max(x1, u), Math.min(y0, v), Math.max(y1, v)];
    }
    const [right, away] = [((x0 + x1) / 2) * (d / k), ((y0 + y1) / 2) * (d / k / se)];
    c.x += right * sa - away * ca;
    c.z += -right * ca - away * sa;
    d = clamp(d * Math.max((x1 - x0) / w, (y1 - y0) / h), 20, 900);
  }
  return { c, d };
}

/**
 * Камерата: орбита около залата или сектор, или поглед от място. Преходите са плавни и с лека дъга.
 * Стойностите `want` са целта на жестовете, `cur` ги догонва.
 */
export class CameraRig {
  readonly camera = new PerspectiveCamera(FOV, 1, 1, 1800);
  view: View = { kind: 'overview' };
  /** 0 в залата по време на събитието, 1 при избор в сектор. */
  house = 0;
  still = false;
  private W = 1;
  private H = 1;
  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private off = { x: 0, y: 0 };
  private cur: Orbit = { c: new Vector3(), az: 0, el: 1, z: 1 };
  private want = { az: 0, el: 1, z: 1 };
  private look = { yaw: 0, pitch: 0, zoom: 1 };
  private wantLook = { yaw: 0, pitch: 0, zoom: 1 };
  private eye = new Vector3();
  private pos = new Vector3(0, 90, 120);
  private quat = new Quaternion();
  private fov = FOV;
  private touched = false;
  private sway = 0;
  private home = 0;
  private sector = { w: 10, d: 10 };
  /** Върховете на секторите, които се избират: те определят кадъра на общия изглед. */
  private hull: (readonly [number, number, number])[] = [];
  private hulls = 0;
  /** Кадърът за сегашния размер и този, през който минава камерата към него. */
  private framed = { key: '', c: new Vector3(), d: 120 };
  private frame = { c: new Vector3(), d: 0 };
  private venue: Venue | null = null;
  /** Тече ли уводният полет: спира при първото пипване. */
  entering = false;
  private tween: { t: number; ms: number; p: Vector3; q: Quaternion; f: number; h: number } | null = null;
  private aim = new PerspectiveCamera();
  private tmp = new Vector3();

  get flying(): boolean {
    return this.tween !== null;
  }
  /** Напредък на прехода, 0..1. */
  get progress(): number {
    return this.tween ? clamp(this.tween.t, 0, 1) : 1;
  }
  /** Колко е отдалечен общият изглед: 1 е началният. */
  get distance(): number {
    return this.cur.z;
  }
  get eyePoint(): Vector3 {
    return this.eye;
  }
  get size(): { w: number; h: number } {
    return { w: this.W, h: this.H };
  }

  /** Ширината на погледа от място, в радиани. */
  get wedge(): number {
    return 2 * Math.atan(Math.tan((this.fovFrom * D2R) / 2) * (this.W / this.H));
  }
  private get fovFrom(): number {
    return clamp((2 * Math.atan(Math.tan(0.46) / (this.free().w / this.H))) / D2R, 50, 76);
  }

  resize(w: number, h: number): void {
    this.W = w;
    this.H = h;
    this.camera.aspect = w / h;
  }

  setInsets(i: Insets): void {
    this.insets = i;
  }

  /** Свободната част от екрана и отместването на центъра ѝ. */
  private free() {
    const { top, right, bottom, left } = this.insets;
    return {
      w: Math.max(80, this.W - left - right),
      h: Math.max(80, this.H - top - bottom),
      ox: (right - left) / 2,
      oy: (bottom - top) / 2,
    };
  }

  /** Разстояние, от което правоъгълник w×h метра влиза в свободната част. */
  private fit(w: number, h: number): number {
    const f = this.free();
    const perPx = (2 * Math.tan((FOV / 2) * D2R)) / this.H;
    return Math.max(w / (perPx * f.w), h / (perPx * f.h));
  }

  /** Тесен или нисък екран, или изправен таблет: залата се кадрира по-плътно. */
  private get compact(): boolean {
    return this.W < 760 || this.H < 480 || (this.W < 900 && this.W / this.H < 1.25);
  }

  /**
   * Наклонът на общия изглед. Когато има истинска околност, залата се вижда по-полегато, но горните
   * редове на близката трибуна още трябва да се виждат отгоре.
   */
  private get tilt(): number {
    const city = this.venue?.exterior.surroundings !== undefined;
    if (!this.compact) return city ? 0.8 : 0.86;
    // В ниска свободна част по-полегатият поглед дава по-едра зала.
    const { w, h } = this.free();
    return (city ? 0.96 : 1.02) - 0.14 * clamp((w / h - 1.1) * 2, 0, 1);
  }

  /** `open`: по индекс на сектор, кои се избират. */
  setView(view: View, venue: Venue, map: SeatMap, mode: Mode, open: readonly boolean[] = []): void {
    this.view = view;
    this.venue = venue;
    this.touched = false;
    this.sway = 0;
    this.want.z = 1;
    if (view.kind === 'overview') {
      const { out } = stageFrame(venue.stage);
      this.enclose(venue, map, mode, open);
      this.frame.d = 0;
      this.home = Math.atan2(out[1], out[0]);
      this.want.az = this.home;
      this.want.el = this.tilt;
    } else if (view.kind === 'sector') {
      const s = map.sectors[view.sector]!;
      const [a, b, c, d] = s.def.shape.points;
      this.cur.c.set(...s.center);
      // Столовете се гледат отпред; празна зона за правостоящи няма лице и се гледа откъм публиката.
      this.want.az = Math.atan2(s.facing[1], s.facing[0]) + (s.numbered ? 0 : Math.PI);
      this.want.el = isStand(s) ? 0.72 : 0.95;
      this.sector = { w: Math.max(dist(a, b), dist(c, d)), d: dist(mix(a, b, 0.5), mix(d, c, 0.5)) };
    } else {
      this.eye.set(...eyeOf(map, view.seat));
      this.wantLook.zoom = 1;
      this.aimAt(venue, mode);
    }
    Object.assign(this.cur, this.want);
    Object.assign(this.look, this.wantLook);
  }

  /** Общият изглед обхваща секторите, които се избират в сегашното събитие, и екрана над сцената. */
  enclose(venue: Venue, map: SeatMap, mode: Mode, open: readonly boolean[]): void {
    const seats = map.sectors.filter((s) => open[s.index] !== false);
    this.hull = (seats.length ? seats : map.sectors).flatMap((s) =>
      s.def.shape.points.map((p, i) => [p[0], i < 2 ? s.def.baseHeight : s.top, p[1]] as const));
    const screen = venue.stage.screens[mainScreen(venue)];
    if (mode === 'concert' && screen) this.hull.push(stageSpace(venue).at(screen.at[0], screen.at[1] + screen.height / 2, -screen.at[2]));
    this.hulls++;
  }

  private aimAt(venue: Venue, mode: Mode): void {
    const f = focusOf(venue, mode);
    const [dx, dy, dz] = [f[0] - this.eye.x, f[1] - this.eye.y, f[2] - this.eye.z];
    this.wantLook.yaw = Math.atan2(dz, dx);
    this.wantLook.pitch = Math.atan2(dy, Math.hypot(dx, dz));
  }

  /** Започва преход от сегашната поза към целта. */
  fly(ms: number): void {
    this.entering = false;
    if (this.still || ms <= 0) {
      this.snap();
      return;
    }
    this.tween = { t: 0, ms, p: this.pos.clone(), q: this.quat.clone(), f: this.fov, h: this.house };
  }

  /**
   * Уводът: от високо над града надолу до началния изглед. Вика се след `setView` за общия изглед.
   * С `wait` стои горе, докато някой извика `descend`, но не повече от `ENTRY.hold`.
   */
  enter(wait = false): void {
    if (this.still || this.view.kind !== 'overview') return;
    this.snap();
    this.fly(ENTRY.ms);
    if (wait && this.tween) this.tween.t = -ENTRY.hold / ENTRY.ms;
    this.entering = true;
    this.update(0, 0);
  }

  descend(): void {
    if (this.entering && this.tween) this.tween.t = Math.max(0, this.tween.t);
  }

  /** Човекът е посегнал: остатъкът от увода минава за миг. Връща дали е текъл увод. */
  settle(): boolean {
    if (!this.entering || !this.tween) return false;
    this.fly(260);
    return true;
  }

  /** Времето за полет до мястото според разстоянието. */
  get travel(): number {
    return clamp(900 + this.pos.distanceTo(this.eye) * 75, 1100, 2300);
  }

  snap(): void {
    this.tween = null;
    const f = this.free();
    this.off = { x: f.ox, y: f.oy };
    Object.assign(this.cur, this.want);
    Object.assign(this.look, this.wantLook);
  }

  drag(dx: number, dy: number): void {
    this.touched = true;
    if (this.view.kind === 'seat') {
      const k = (this.fov / this.H) * D2R;
      this.turn(-dx * k, dy * k);
    } else this.turn(dx * 0.005, dy * 0.004);
  }

  nudge(turn: number, tilt: number, zoom: number): void {
    this.touched = true;
    if (this.view.kind === 'seat') this.turn(turn * 0.16, tilt * 0.1);
    else this.turn(-turn * 0.16, tilt * 0.09);
    if (zoom) this.zoom(Math.exp(-zoom * (this.view.kind === 'overview' ? 0.22 : 0.16)));
  }

  private turn(a: number, b: number): void {
    if (this.view.kind === 'seat') {
      this.wantLook.yaw += a;
      this.wantLook.pitch = clamp(this.wantLook.pitch + b, -1.2, 1.2);
    } else {
      this.want.az += a;
      this.want.el = clamp(this.want.el + b, this.lowest, 1.45);
    }
  }

  /** Най-полегатият наклон. Отдалеч може да се гледа почти до хоризонта, отблизо стената би закрила залата. */
  private get lowest(): number {
    return this.view.kind === 'sector' ? 0.3 : 0.45 - 0.17 * clamp(this.want.z - 1, 0, 1);
  }

  zoom(k: number): void {
    this.touched = true;
    if (this.view.kind === 'seat') this.wantLook.zoom = clamp(this.wantLook.zoom * k, 0.35, 1.15);
    else {
      this.want.z = clamp(this.want.z * k, 0.4, this.view.kind === 'overview' ? FAR_OUT : 1.35);
      this.want.el = Math.max(this.want.el, this.lowest);
    }
  }

  /**
   * Кадърът на общия изглед: на телефон секторите запълват свободната част, за да са едри мишени, на
   * голям екран около залата остава място за околността.
   */
  private overview(): { c: Vector3; d: number } {
    const f = this.free();
    const city = this.venue?.exterior.surroundings !== undefined;
    const [w, h] = this.compact ? [0.95, 0.97] : city ? [0.62, 0.56] : [0.7, 0.66];
    const el = this.tilt;
    const key = [f.w, f.h, this.H, el, this.home, this.hulls].join();
    if (key !== this.framed.key)
      this.framed = { key, ...frameOn(this.hull, this.home, el, f.w * w, f.h * h, this.H / 2 / Math.tan((FOV / 2) * D2R)) };
    return this.framed;
  }

  /** Точка в посоката на погледа при целевата поза, и ъгълът на камерата. */
  private pose(out: PerspectiveCamera): number {
    if (this.view.kind === 'seat') {
      const { yaw, pitch, zoom } = this.look;
      const c = Math.cos(pitch);
      out.position.copy(this.eye);
      out.lookAt(this.tmp.set(Math.cos(yaw) * c, Math.sin(pitch), Math.sin(yaw) * c).add(this.eye));
      return this.fovFrom * zoom;
    }
    const { az, el, z } = this.cur;
    let { c } = this.cur;
    let d = 120;
    if (this.view.kind === 'sector') d = this.fit(this.sector.w + 1.5, this.sector.d + 3);
    else ({ c, d } = this.frame);
    const a = az + this.sway;
    out.position.set(Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el)).multiplyScalar(d * z).add(c);
    out.lookAt(c);
    return FOV;
  }

  /** Един кадър. Връща true, когато преходът току-що е свършил. */
  update(dt: number, time: number): boolean {
    const chase = this.still ? 1 : 1 - Math.exp(-dt * 16);
    for (const k of ['az', 'el', 'z'] as const) this.cur[k] += (this.want[k] - this.cur[k]) * chase;
    for (const k of ['yaw', 'pitch', 'zoom'] as const) this.look[k] += (this.wantLook[k] - this.look[k]) * chase;

    if (this.view.kind === 'overview' && this.venue) {
      // Панелите се измерват след първия кадър, а от тях зависи свободната част.
      if (!this.touched) this.want.el = this.tilt;
      const goal = this.overview();
      const e = this.still || !this.frame.d || this.tween ? 1 : Math.min(1, dt * 5);
      this.frame.c.lerp(goal.c, e);
      this.frame.d += (goal.d - this.frame.d) * e;
    }

    // Лекото люлеене в общия изглед спира, щом човекът хване залата.
    if (this.view.kind === 'overview' && !this.still && !this.touched) {
      const goal = Math.sin(time * 0.16) * 0.22;
      this.sway = this.tween ? 0 : this.sway + (goal - this.sway) * Math.min(1, dt * 1.2);
    }

    const { aim, tween: tw } = this;
    if (this.entering && tw) {
      // По орбитата, за да остане залата в средата на кадъра през целия полет.
      const k = 1 - ease(clamp(tw.t + (dt * 1000) / tw.ms, 0, 1));
      const { az, el, z } = this.want;
      Object.assign(this.cur, { az: az + ENTRY.turn * k, el: el + (ENTRY.el - el) * k, z: z * (ENTRY.z / z) ** k });
    }
    const fov = this.pose(aim);
    const house = this.view.kind === 'sector' ? 1 : 0;
    let arrived = false;
    if (tw) {
      tw.t += (dt * 1000) / tw.ms;
      const k = ease(clamp(tw.t, 0, 1));
      if (this.entering) {
        this.pos.copy(aim.position);
        this.quat.copy(aim.quaternion);
      } else {
        this.pos.lerpVectors(tw.p, aim.position, k);
        this.pos.y += Math.sin(k * Math.PI) * Math.min(9, tw.p.distanceTo(aim.position) * 0.1);
        this.quat.copy(tw.q).slerp(aim.quaternion, k);
      }
      this.fov = tw.f + (fov - tw.f) * k;
      this.house = tw.h + (house - tw.h) * k;
      if (tw.t >= 1) {
        this.tween = null;
        this.entering = false;
        arrived = true;
      }
    } else {
      this.pos.copy(aim.position);
      this.quat.copy(aim.quaternion);
      this.fov = fov;
      this.house = house;
    }

    const f = this.free();
    const e = this.still ? 1 : Math.min(1, dt * 6);
    this.off.x += (f.ox - this.off.x) * e;
    this.off.y += (f.oy - this.off.y) * e;

    const cam = this.camera;
    cam.position.copy(this.pos);
    cam.quaternion.copy(this.quat);
    cam.fov = this.fov;
    // По-далечна близка равнина в орбита: линиите по терена не трептят от 120 м.
    cam.near = this.view.kind === 'seat' || (this.tween && !this.entering) ? 0.12 : 1;
    cam.setViewOffset(this.W, this.H, this.off.x, this.off.y, this.W, this.H);
    cam.updateMatrixWorld();
    return arrived;
  }

  /** След смяна на събитието: от същото място погледът се насочва към новия център. */
  refocus(venue: Venue, mode: Mode, seatEye: Vector3): void {
    this.venue = venue;
    this.eye.copy(seatEye);
    this.wantLook.zoom = 1;
    this.aimAt(venue, mode);
    // Погледът се движи чрез прехода, не чрез догонването.
    Object.assign(this.look, this.wantLook);
  }
}
