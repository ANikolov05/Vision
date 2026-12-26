import { PerspectiveCamera, Quaternion, Vector3 } from 'three';
import type { Mode, Venue } from '../../schema';
import { dist, eyeOf, focusOf, isStand, mix, stageFrame, type SeatMap } from '../../seatmap';
import type { View } from '../types';
import { boundsOf, clamp, ease } from './math';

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
const D2R = Math.PI / 180;

/**
 * Камерата: орбита около залата или сектор, или поглед от място. Преходите са плавни и с лека дъга.
 * Стойностите `want` са целта на жестовете, `cur` ги догонва.
 */
export class CameraRig {
  readonly camera = new PerspectiveCamera(FOV, 1, 1, 900);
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
  private venue: Venue | null = null;
  private tween: { t: number; ms: number; p: Vector3; q: Quaternion; f: number; h: number } | null = null;
  private aim = new PerspectiveCamera();
  private tmp = new Vector3();

  get flying(): boolean {
    return this.tween !== null;
  }
  /** Напредък на прехода, 0..1. */
  get progress(): number {
    return this.tween ? Math.min(1, this.tween.t) : 1;
  }
  get eyePoint(): Vector3 {
    return this.eye;
  }
  get size(): { w: number; h: number } {
    return { w: this.W, h: this.H };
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

  setView(view: View, venue: Venue, map: SeatMap, mode: Mode): void {
    this.view = view;
    this.venue = venue;
    this.touched = false;
    this.sway = 0;
    this.want.z = 1;
    if (view.kind === 'overview') {
      const b = boundsOf(venue.shell.outer);
      const { out } = stageFrame(venue.stage);
      this.cur.c.set(b.cx, 2, b.cz);
      this.home = Math.atan2(out[1], out[0]);
      this.want.az = this.home;
      this.want.el = this.compact ? 1.02 : 0.86;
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

  private aimAt(venue: Venue, mode: Mode): void {
    const f = focusOf(venue, mode);
    const [dx, dy, dz] = [f[0] - this.eye.x, f[1] - this.eye.y, f[2] - this.eye.z];
    this.wantLook.yaw = Math.atan2(dz, dx);
    this.wantLook.pitch = Math.atan2(dy, Math.hypot(dx, dz));
  }

  /** Започва преход от сегашната поза към целта. */
  fly(ms: number): void {
    if (this.still || ms <= 0) {
      this.snap();
      return;
    }
    this.tween = { t: 0, ms, p: this.pos.clone(), q: this.quat.clone(), f: this.fov, h: this.house };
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
    if (zoom) this.zoom(Math.exp(-zoom * 0.16));
  }

  private turn(a: number, b: number): void {
    if (this.view.kind === 'seat') {
      this.wantLook.yaw += a;
      this.wantLook.pitch = clamp(this.wantLook.pitch + b, -1.2, 1.2);
    } else {
      this.want.az += a;
      this.want.el = clamp(this.want.el + b, this.view.kind === 'sector' ? 0.3 : 0.45, 1.45);
    }
  }

  zoom(k: number): void {
    this.touched = true;
    if (this.view.kind === 'seat') this.wantLook.zoom = clamp(this.wantLook.zoom * k, 0.35, 1.15);
    else this.want.z = clamp(this.want.z * k, 0.4, 1.35);
  }

  /** Точка в посоката на погледа при целевата поза, и ъгълът на камерата. */
  private pose(out: PerspectiveCamera): number {
    const v = this.venue;
    if (this.view.kind === 'seat') {
      const { yaw, pitch, zoom } = this.look;
      const c = Math.cos(pitch);
      out.position.copy(this.eye);
      out.lookAt(this.tmp.set(Math.cos(yaw) * c, Math.sin(pitch), Math.sin(yaw) * c).add(this.eye));
      const aspect = this.free().w / this.H;
      return clamp((2 * Math.atan(Math.tan(0.46) / aspect)) / D2R, 58, 82) * zoom;
    }
    const { c, az, el, z } = this.cur;
    let d = 120;
    if (this.view.kind === 'sector') d = this.fit(this.sector.w + 1.5, this.sector.d + 3);
    else if (v) {
      const b = boundsOf(v.shell.outer);
      const alongX = stageFrame(v.stage).out[0] !== 0;
      const [along, across] = alongX ? [b.x1 - b.x0, b.z1 - b.z0] : [b.z1 - b.z0, b.x1 - b.x0];
      d = this.compact ? this.fit(across * 1.146, along * 0.945) : this.fit(across * 1.216, along * 1.137);
    }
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

    // Лекото люлеене в общия изглед спира, щом човекът хване залата.
    if (this.view.kind === 'overview' && !this.still && !this.touched) {
      const goal = Math.sin(time * 0.16) * 0.22;
      this.sway = this.tween ? 0 : this.sway + (goal - this.sway) * Math.min(1, dt * 1.2);
    }

    const { aim } = this;
    const fov = this.pose(aim);
    const house = this.view.kind === 'sector' ? 1 : 0;
    let arrived = false;
    const tw = this.tween;
    if (tw) {
      tw.t += (dt * 1000) / tw.ms;
      const k = ease(Math.min(1, tw.t));
      this.pos.lerpVectors(tw.p, aim.position, k);
      this.pos.y += Math.sin(k * Math.PI) * Math.min(9, tw.p.distanceTo(aim.position) * 0.1);
      this.quat.copy(tw.q).slerp(aim.quaternion, k);
      this.fov = tw.f + (fov - tw.f) * k;
      this.house = tw.h + (house - tw.h) * k;
      if (tw.t >= 1) {
        this.tween = null;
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
    cam.near = this.view.kind === 'seat' || this.tween ? 0.12 : 1;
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
