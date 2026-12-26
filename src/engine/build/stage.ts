import {
  BufferAttribute, BufferGeometry, Color, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, Vector2, type Object3D,
} from 'three';
import type { Pt, Venue } from '../../schema';
import type { Disposer } from '../core/disposer';
import { mainScreen, rigLights } from '../core/Lights';
import type { Materials } from '../core/Materials';
import { blend, insideRing, noise, shade, stageSpace } from '../core/math';
import { Geo, Mat, type P3 } from './geo';
import { bar, box, place, STANDING, strap, truss, type Frame, type Side } from './rig';

/** Размерите в прототипа, спрямо които се мащабира всичко по сцената. */
const REF = { width: 23.7, depth: 15.4 };

/** Стоманата и черният лак по сцената. */
const ALU = '#9a9ca4';
const BLACK = '#17161b';
const DARK = '#232127';

/**
 * Частите на сцената. `solid` и `glow` влизат в общите геометрии на съдържанието. `props` стои винаги,
 * `gear` е окаченото и се скрива, докато се избира място. Трите им слоя са по важност: на ниското
 * ниво се рисува само първият, на средното първите два.
 */
export interface StageParts {
  solid: Geo;
  glow: Geo;
  props: readonly [Geo, Geo, Geo];
  gear: readonly [Geo, Geo, Geo];
  /** Светещото по конструкцията; скрива се с нея. */
  gearGlow: Geo;
}
export const stageParts = (): StageParts => ({
  solid: new Geo(), glow: new Geo(), props: [new Geo(), new Geo(), new Geo()], gear: [new Geo(), new Geo(), new Geo()], gearGlow: new Geo(),
});

interface Plan {
  venue: Venue;
  /** Сцената: x надясно, y нагоре, z към публиката от предния ръб. */
  f: Frame;
  w: number;
  d: number;
  h: number;
  top: number;
  kw: number;
  kd: number;
}

function plan(venue: Venue): Plan {
  const { width: w, depth: d, height: h, trussHeight: top } = venue.stage;
  return { venue, f: stageSpace(venue).at, w, d, h, top, kw: w / REF.width, kd: d / REF.depth };
}

/** Колко метра има от сцената до първите места на терена при концерт. */
function pit(venue: Venue): number {
  const { out, at } = stageSpace(venue);
  const [x, , z] = at(0, 0, 0);
  let near = Infinity;
  for (const s of venue.sectors) {
    if (s.tier === 'floor' && !s.layouts?.some((l) => l === 'seated' || l === 'standing')) continue;
    for (const p of s.shape.points) {
      const o = (p[0] - x) * out[0] + (p[1] - z) * out[1];
      if (o > 0) near = Math.min(near, o);
    }
  }
  return near;
}

/** Свободен ли е правоъгълникът по пода: никой сектор не бива да се застъпва с техника. */
function vacant(venue: Venue, f: Frame, [x, z]: Pt, w: number, d: number): boolean {
  return [[0, 0], [-1, -1], [1, -1], [1, 1], [-1, 1]].every(([i, j]) => {
    const p = f(x + (i! * w) / 2, 0, z + (j! * d) / 2);
    return !venue.sectors.some((s) => insideRing(s.shape.points, p[0], p[2])) && insideRing(venue.shell.front, p[0], p[2]);
  });
}

/** Сцена, конструкция, озвучаване, инструменти, преграда и пулт. `open`: отворените сектори. */
export function buildStageSet(venue: Venue, parts: StageParts, open: readonly boolean[] = []): void {
  const p = plan(venue);
  deck(p, parts);
  rigging(p, parts, open);
  speakers(p, parts);
  backline(p, parts);
  barrier(p, parts);
  desk(p, parts);
}

function deck({ venue, f, w, d, h, kd }: Plan, { solid, glow, props: [, mid, fine] }: StageParts): void {
  solid.use(Mat.Stage);
  box(solid, f, [0, h / 2, -d / 2], [w, h, d], '#2a2830', ['top']);
  solid.use(Mat.Fabric, 0.7);
  box(solid, f, [0, h / 2 - 0.04, -d / 2], [w - 0.12, h - 0.08, d - 0.12], '#121116', ['front', 'left', 'right', 'back']);
  // Алуминиев ръб и плат на гънки отпред.
  solid.use(Mat.Metal);
  box(solid, f, [0, h - 0.05, 0], [w, 0.1, 0.05], '#7c7e86', ['front', 'top']);
  const folds = Math.round(w / 0.36);
  mid.use(Mat.Fabric);
  for (let i = 0; i < folds; i++) {
    const [x0, x1] = [i, i + 1].map((k) => (k / folds - 0.5) * (w - 0.1)) as [number, number];
    const [z0, z1] = i % 2 ? [0, -0.055] : [-0.055, 0];
    mid.quad(f(x0, 0, z0), f(x1, 0, z1), f(x1, h - 0.1, z1), f(x0, h - 0.1, z0), '#1b191f', false, [0.5, 0.5, 1, 1]);
  }
  const led = blend(venue.theme.led, '#ffffff', 0.15);
  glow.power(1.6);
  box(glow, f, [0, h - 0.125, 0.012], [w - 0.1, 0.035, 0.01], led, ['front']);

  // Стъпала от двете страни, ако там няма места.
  solid.use(Mat.Metal);
  for (const r of [-1, 1]) {
    const n = Math.max(2, Math.round(h / 0.2) - 1);
    const z = -d * 0.62;
    if (!vacant(venue, f, [r * (w / 2 + n * 0.14), z], n * 0.28, 1.3)) continue;
    for (let i = 0; i < n; i++) {
      const y = (h * (n - i)) / (n + 1);
      box(solid, f, [r * (w / 2 + 0.14 + i * 0.28), y / 2, z], [0.28, y, 1.2], '#33323a', ['top', 'front', 'back', r > 0 ? 'right' : 'left']);
    }
    for (const s of [-0.6, 0.6]) {
      const [a, b]: [P3, P3] = [[r * (w / 2 + 0.1), h + 1, z + s], [r * (w / 2 + n * 0.28), 1, z + s]];
      fine.use(Mat.Metal);
      bar(fine, f, a, b, { r: 0.022 }, ALU);
      bar(fine, f, b, [b[0], 0, b[2]], { r: 0.022 }, ALU);
      bar(fine, f, a, [a[0], h, a[2]], { r: 0.022 }, ALU);
    }
  }

  // Подиумите на барабаните и клавира, с лента по ръба.
  for (const [x, z, rw, rd, ry] of Object.values(risers(kd, w))) {
    solid.use(Mat.Stage);
    box(solid, f, [x, h + ry / 2, z], [rw, ry, rd], '#26242b', STANDING);
    glow.power(2.2);
    box(glow, f, [x, h + ry - 0.05, z + rd / 2 + 0.006], [rw, 0.03, 0.01], led, ['front']);
  }

  // Кабелите по пода.
  fine.use(Mat.Rubber);
  for (let i = 0; i < 9; i++) {
    const [a, b] = [(noise(i, 71) - 0.5) * w * 0.8, (noise(i, 72) - 0.5) * w * 0.8];
    const [s, e] = [-d * 0.78, -1.1 - noise(i, 73) * d * 0.25];
    let last: P3 | null = null;
    for (let k = 0; k <= 7; k++) {
      const t = k / 7;
      const q: P3 = [a + (b - a) * t * t + Math.sin(t * 9 + i) * 0.35, h + 0.006, s + (e - s) * t];
      if (last) strap(fine, f, last, q, [1, 0, 0], 0.03, '#0b0b0d');
      last = q;
    }
  }
}

/** x, z, ширина, дълбочина и височина на подиумите. */
type Riser = readonly [number, number, number, number, number];
const risers = (kd: number, w: number): { drums: Riser; keys: Riser } => ({
  drums: [0, -10.2 * kd, 3.4, 2.8, 0.42],
  keys: [w * 0.29, -8.6 * kd, 2.6, 2.2, 0.26],
});

function rigging({ venue, f, w, d, h, top }: Plan, { gear: [g, mid, fine], gearGlow }: StageParts, open: readonly boolean[]): void {
  const [near, far] = [-0.9, -d + 0.5];
  const x = w / 2 + 0.75;
  g.use(Mat.Metal);
  mid.use(Mat.Metal);
  fine.use(Mat.Metal);
  const y = top + 0.05;
  for (const r of [-x, x]) {
    for (const z of [near, far]) {
      truss(g, mid, f, [r, 0.12, z], [r, top - 0.3, z], 0.45, ALU);
      box(g, f, [r, 0.06, z], [1.1, 0.12, 1.1], '#3a3a40', STANDING);
      box(mid, f, [r, y, z], [0.62, 0.62, 0.62], '#5b5d65');
    }
    truss(g, mid, f, [r, y, near - 0.3], [r, y, far + 0.3], 0.55, ALU);
  }
  for (const z of [near, (near + far) / 2, far]) truss(g, mid, f, [-x + 0.3, y, z], [x - 0.3, y, z], 0.55, ALU);
  for (const r of [-w * 0.26, w * 0.26]) truss(mid, fine, f, [r, y, near - 0.3], [r, y, far + 0.3], 0.4, ALU);

  // Вериги до покрива.
  const { roof } = venue.shell;
  if (roof - top > 1)
    for (const r of [-x, 0, x]) for (const z of [near, far]) bar(g, f, [r, y + 0.3, z], [r, roof - 1.4, z], { r: 0.02, n: 3 }, '#3c3c42');

  // Черна завеса зад сцената, само ако никой не гледа оттам.
  const { out, at } = stageSpace(venue);
  const back = at(0, 0, -d);
  const watched = venue.sectors.some((s, i) => {
    const [a, b, c, e] = s.shape.points;
    const m: Pt = [(a[0] + b[0] + c[0] + e[0]) / 4, (a[1] + b[1] + c[1] + e[1]) / 4];
    return open[i] === true && (m[0] - back[0]) * out[0] + (m[1] - back[2]) * out[1] < 3;
  });
  if (!watched) {
    const folds = Math.round(w / 0.9);
    for (let i = 0; i < folds; i++) {
      const [x0, x1] = [i, i + 1].map((k) => (k / folds - 0.5) * (w + 1)) as [number, number];
      const [z0, z1] = i % 2 ? [0.14, 0] : [0, 0.14];
      g.use(Mat.Fabric).quad(f(x0, h, -d + z0), f(x1, h, -d + z1), f(x1, top - 0.3, -d + z1), f(x0, top - 0.3, -d + z0), '#34313b', false, [0.75, 0.75, 1, 1]);
    }
  }

  screens(venue, f, top, g, fine);

  // Светлинни ленти по фермите и ослепителите към публиката.
  const led = blend(venue.theme.washB, '#ffffff', 0.3);
  gearGlow.power(2.4);
  for (const z of [near, (near + far) / 2])
    for (let i = 0; i < 6; i++) {
      const r = (i / 5 - 0.5) * (w - 3);
      box(gearGlow, f, [r, y - 0.42, z + 0.18], [w / 9, 0.05, 0.06], led, ['front', 'bottom']);
    }
  for (const r of [-0.36, -0.12, 0.12, 0.36]) {
    const b = place(f, [r * w, y - 0.75, near + 0.35], 0, 0.32);
    g.use(Mat.Plastic);
    box(g, b, [0, 0, 0], [1.02, 0.52, 0.16], BLACK);
    gearGlow.power(1.5);
    for (let i = 0; i < 8; i++)
      bar(gearGlow, b, [(i % 4) * 0.24 - 0.36, i < 4 ? 0.12 : -0.12, 0.083], [(i % 4) * 0.24 - 0.36, i < 4 ? 0.12 : -0.12, 0.085], { r: 0.095, n: 6, caps: 1 }, '#ffb066');
  }
}

/** Рамките на екраните: черен корпус отзад и отстрани, окачване отгоре. */
function screens(venue: Venue, f: Frame, top: number, g: Geo, fine: Geo): void {
  for (const s of venue.stage.screens) {
    const b = place(f, [s.at[0], s.at[1], -s.at[2]], (s.turn * Math.PI) / 180);
    const [hw, hh] = [s.width / 2, s.height / 2];
    g.use(Mat.Gloss);
    box(g, b, [0, 0, -0.09], [s.width + 0.12, s.height + 0.12, 0.14], '#0c0c0f');
    g.use(Mat.Metal);
    box(g, b, [0, hh + 0.2, -0.1], [s.width, 0.14, 0.14], '#4a4b52');
    const up = Math.max(top, s.at[1] + hh + 1);
    for (const x of [-hw * 0.7, hw * 0.7]) bar(g, b, [x, hh + 0.2, -0.1], [x, up - s.at[1], -0.1], { r: 0.02, n: 3 }, '#3c3c42');
    fine.use(Mat.Metal);
    for (let x = -hw + 0.5; x < hw; x += 1) box(fine, b, [x, 0, -0.2], [0.05, s.height, 0.08], '#2b2b30', ['back', 'left', 'right']);
  }
}

/** Линейните масиви отстрани, събуферите по пода и мониторите на ръба. */
function speakers({ venue, f, w, h, top }: Plan, { props: [solid, , more], gear: [g, mid] }: StageParts): void {
  const n = Math.min(14, Math.max(6, Math.floor((top - h - 4.5) / 0.4)));
  for (const r of [-1, 1]) {
    const x = r * (w / 2 + 2.2);
    g.use(Mat.Metal);
    box(g, f, [x, top - 1.05, -1.05], [1.2, 0.12, 0.9], '#55565e');
    for (const s of [-0.45, 0.45]) bar(g, f, [x + s, top - 1, -1.05], [x + s, Math.max(top + 1, venue.shell.roof - 1.5), -1.05], { r: 0.018, n: 3 }, '#3c3c42');
    // Всеки следващ модул се наклонява повече: масивът се извива като буквата J.
    let [y, z] = [top - 1.15, -0.8];
    for (let i = 0; i < n; i++) {
      const tilt = 0.03 + 0.62 * (i / (n - 1)) ** 2.2;
      const b = place(f, [x, y, z], r * -0.12, tilt);
      const k = 0.37;
      g.use(Mat.Fabric, 0.9);
      box(g, b, [0, -k / 2, 0], [1.3, k - 0.025, 0.01], '#1d1c22', ['front']);
      g.use(Mat.Plastic);
      box(g, b, [0, -k / 2, -0.27], [1.34, k - 0.012, 0.52], BLACK, i ? ['left', 'right', 'back', 'bottom'] : ['left', 'right', 'back', 'bottom', 'top']);
      mid.use(Mat.Metal);
      for (const s of [-0.655, 0.655]) box(mid, b, [s, -k / 2, 0.012], [0.03, k - 0.03, 0.02], '#4e4e56', ['front', s < 0 ? 'right' : 'left']);
      box(mid, b, [0, -k / 2, 0.012], [0.02, k - 0.03, 0.014], '#4e4e56', ['front']);
      z -= Math.sin(tilt) * k;
      y -= Math.cos(tilt) * k;
    }
    // Събуфери на пода под масива.
    if (vacant(venue, f, [r * (w / 2 + 2.3), 0.1], 2.4, 1.1))
      for (const [sx, sy] of [[0, 0], [1.16, 0], [0, 1], [1.16, 1]] as const) sub(r * (w / 2 + 1.75 + sx), sy * 0.62, 0.1);
  }
  function sub(x: number, y: number, z: number): void {
    solid.use(Mat.Plastic);
    box(solid, f, [x, y + 0.3, z], [1.12, 0.6, 0.9], '#1b1a20', STANDING);
    more.use(Mat.Fabric);
    for (const s of [-0.27, 0.27]) bar(more, f, [x + s, y + 0.3, z + 0.451], [x + s, y + 0.3, z + 0.455], { r: 0.23, n: 10, caps: 1 }, '#0d0d10');
  }
  if (h > 1 && pit(venue) > 1.6) {
    const count = Math.max(2, Math.floor((w * 0.8) / 2.6));
    for (let i = 0; i < count; i++) sub(((i + 0.5) / count - 0.5) * w * 0.86, 0, 0.6);
  }
  // Клиновидни монитори по предния ръб.
  for (const x of [-0.31, -0.05, 0.05, 0.31]) {
    const b = place(f, [x * w, h, -0.95], Math.PI - x * 0.6);
    const [a, c] = [0.3, 0.25];
    solid.use(Mat.Fabric);
    const q = (px: number, py: number, pz: number) => b(px * a, py, pz * c);
    solid.quad(q(-1, 0.05, 1), q(1, 0.05, 1), q(1, 0.3, -0.55), q(-1, 0.3, -0.55), '#17161b');
    solid.quad(q(1, 0, -1), q(-1, 0, -1), q(-1, 0.3, -0.55), q(1, 0.3, -0.55), BLACK);
    solid.quad(q(-1, 0, -1), q(-1, 0, 1), q(-1, 0.05, 1), q(-1, 0.3, -0.55), BLACK);
    solid.quad(q(1, 0, 1), q(1, 0, -1), q(1, 0.3, -0.55), q(1, 0.05, 1), BLACK);
  }
}

/** Усилватели, стойки за микрофони и кутии зад сцената. */
function backline({ f, w, d, h, kw, kd }: Plan, { props: [g, mid, fine] }: StageParts): void {
  /** Китарна кутия с глава отгоре или басов кабинет. */
  const amp = (x: number, z: number, turn: number, stack: number) => {
    const b = place(f, [x, h, z], turn);
    for (let i = 0; i < stack; i++) {
      g.use(Mat.Plastic);
      box(g, b, [0, 0.38 + i * 0.77, 0], [0.76, 0.75, 0.36], BLACK, STANDING);
      mid.use(Mat.Fabric);
      box(mid, b, [0, 0.38 + i * 0.77, 0.184], [0.68, 0.66, 0.01], '#2c2a30', ['front']);
    }
    g.use(Mat.Plastic);
    box(g, b, [0, stack * 0.77 + 0.13, -0.02], [0.72, 0.25, 0.26], '#201e24', STANDING);
    mid.use(Mat.Metal);
    box(mid, b, [0, stack * 0.77 + 0.09, 0.113], [0.64, 0.08, 0.01], '#a5a29a', ['front']);
  };
  amp(-6.6 * kw, -8.6 * kd, 0.12, 2);
  amp(-5.6 * kw, -8.75 * kd, 0.08, 2);
  amp(4.3 * kw, -8.7 * kd, -0.05, 1);
  amp(3.4 * kw, -8.75 * kd, -0.03, 1);

  mid.use(Mat.Metal);
  fine.use(Mat.Metal);
  const mic = (x: number, z: number) => {
    bar(mid, f, [x, h, z], [x, h + 0.03, z], { r: 0.15, n: 8, caps: 1 }, '#1a1a1e');
    bar(mid, f, [x, h, z], [x, h + 1.12, z], { r: 0.014, n: 3 }, '#55555c');
    bar(mid, f, [x, h + 1.1, z + 0.12], [x, h + 1.5, z - 0.4], { r: 0.012, n: 3 }, '#55555c');
    bar(mid, f, [x, h + 1.5, z - 0.4], [x, h + 1.56, z - 0.52], { r: 0.026, n: 6, caps: 2 }, '#3a3a40');
  };
  mic(-5.1 * kw, -4.5 * kd);
  mic(5.1 * kw, -4.5 * kd);

  // Транспортни кутии по краищата на сцената.
  for (const [x, z, s] of [[-0.46, -0.8, 1.2], [0.46, -0.84, 1], [0.455, -0.7, 0.8]] as const) {
    mid.use(Mat.Paint);
    box(mid, f, [x * w, h + 0.1 + s * 0.35, z * d], [1.1, s * 0.7, 0.62], '#26252b', STANDING);
    fine.use(Mat.Metal);
    for (const e of [-1, 1]) box(fine, f, [x * w + e * 0.55, h + 0.1 + s * 0.35, z * d + 0.312], [0.05, s * 0.7, 0.012], '#8d8e95', ['front']);
    box(fine, f, [x * w, h + 0.1 + s * 0.7, z * d + 0.312], [1.1, 0.045, 0.012], '#8d8e95', ['front', 'top']);
  }
}

/** Барабани и клавир: на същите места, на които ги държат музикантите от src/engine/people. */
export function buildInstruments(venue: Venue, [g, mid, fine]: StageParts['props']): void {
  for (const s of bandSpots(venue)) {
    if (s.pose !== 'drums' && s.pose !== 'keys') continue;
    const f = place((x, y, z) => [x, y, z], s.at, s.yaw);
    if (s.pose === 'keys') {
      g.use(Mat.Plastic);
      box(g, f, [0, 0.935, 0.47], [1.24, 0.09, 0.3], BLACK);
      mid.use(Mat.Plain);
      box(mid, f, [0, 0.986, 0.4], [1.12, 0.012, 0.13], '#cfcdc8', ['top']);
      mid.use(Mat.Metal);
      for (const [i, x] of [[-1, -0.42], [-1, 0.42], [1, -0.42], [1, 0.42]] as const)
        bar(mid, f, [x, 0.89, 0.47 + i * 0.14], [x, 0.01, 0.47 - i * 0.2], { r: 0.016, n: 4 }, '#77787f');
      continue;
    }
    const drum = (c: P3, axis: P3, r: number, h: number, n = 12) => {
      const [a, b] = [-0.5, 0.5].map((k): P3 => [c[0] + axis[0] * h * k, c[1] + axis[1] * h * k, c[2] + axis[2] * h * k]) as [P3, P3];
      g.use(Mat.Lacquer);
      bar(g, f, a, b, { r, n }, shade(venue.theme.primary, 0.8));
      g.use(Mat.Plain);
      bar(g, f, b, [b[0] + axis[0] * 0.005, b[1] + axis[1] * 0.005, b[2] + axis[2] * 0.005], { r: r * 0.99, n, caps: 1 }, '#c9c4bb');
      mid.use(Mat.Metal);
      bar(mid, f, [b[0] - axis[0] * 0.02, b[1] - axis[1] * 0.02, b[2] - axis[2] * 0.02], [b[0] + axis[0] * 0.012, b[1] + axis[1] * 0.012, b[2] + axis[2] * 0.012], { r: r * 1.035, n }, '#a9aab0');
    };
    drum([0, 0.29, 0.92], [0, 0, 1], 0.28, 0.42, 16);
    drum([0.24, 0.6, 0.5], [0, 1, -0.08], 0.18, 0.15);
    drum([0.17, 0.8, 0.84], [0, 0.94, -0.33], 0.15, 0.2);
    drum([-0.17, 0.8, 0.84], [0, 0.94, -0.33], 0.165, 0.22);
    drum([-0.47, 0.46, 0.52], [0, 1, 0], 0.2, 0.38);
    for (const [x, y, z, r] of [[0.55, 0.92, 0.52, 0.18], [0.5, 1.22, 0.98, 0.22], [-0.64, 1.14, 0.9, 0.25]] as const) {
      g.use(Mat.Metal);
      bar(g, f, [x, y, z], [x, y + 0.014, z - 0.004], { r, n: 12, caps: 2 }, '#c79a4c');
      fine.use(Mat.Metal);
      bar(fine, f, [x, y, z], [x, 0.01, z], { r: 0.012, n: 3 }, '#77787f');
    }
    g.use(Mat.Plastic);
    bar(g, f, [0, 0.38, 0], [0, 0.45, 0], { r: 0.17, n: 8, caps: 1 }, BLACK);
    bar(g, f, [0, 0, 0], [0, 0.38, 0], { r: 0.022, n: 4 }, BLACK);
  }
}

/** Алуминиевата преграда между сцената и публиката. */
function barrier({ venue, f, w }: Plan, { props: [g, mid, fine] }: StageParts): void {
  const gap = pit(venue);
  if (gap < 1.4) return;
  const z = Math.min(2, gap - 0.75);
  const n = Math.round((w + 2) / 1.2);
  const half = n * 0.6;
  g.use(Mat.Metal);
  // Ламарина към публиката, отворена конструкция към сцената.
  box(g, f, [0, 0.52, z], [half * 2, 0.98, 0.03], '#6d6f77', ['front', 'back']);
  box(g, f, [0, 1.09, z], [half * 2, 0.06, 0.09], ALU);
  for (let i = 0; i <= n; i++) {
    const x = (i - n / 2) * 1.2;
    mid.use(Mat.Metal);
    box(mid, f, [x, 0.55, z + 0.02], [0.05, 1.06, 0.03], ALU, ['front', 'left', 'right']);
    strap(mid, f, [x, 1.05, z - 0.03], [x, 0.03, z - 0.95], [1, 0, 0], 0.05, ALU);
    if (i === n) break;
    box(mid, f, [x + 0.6, 0.015, z + 0.45], [1.16, 0.03, 0.9], '#55575f', ['top', 'front']);
    fine.use(Mat.Metal);
    box(fine, f, [x + 0.6, 0.3, z + 0.018], [1.1, 0.03, 0.01], '#4d4f56', ['front']);
    box(fine, f, [x + 0.6, 0.78, z + 0.018], [1.1, 0.03, 0.01], '#4d4f56', ['front']);
  }
}

/** Пултът за звук и светлина. По-нисък е от очите на седналите зад него. */
function desk({ venue, f }: Plan, { solid, glow, props: [g, mid, fine] }: StageParts): void {
  const z = venue.stage.fohDistance;
  if (z === undefined) return;
  solid.use(Mat.Rubber);
  box(solid, f, [0, 0.12, z], [6.2, 0.24, 4], '#1d1c21', STANDING);
  // Преграда с черен плат от три страни; отзад се влиза.
  g.use(Mat.Fabric);
  box(g, f, [0, 0.6, z - 1.98], [6.2, 0.95, 0.05], '#1c1b21');
  for (const r of [-3.08, 3.08]) box(g, f, [r, 0.6, z - 0.4], [0.05, 0.95, 3.1], '#1c1b21');
  g.use(Mat.Metal);
  box(g, f, [0, 1.09, z - 1.98], [6.24, 0.04, 0.07], '#5a5b62');
  for (const r of [-3.08, 3.08]) box(g, f, [r, 1.09, z - 0.4], [0.07, 0.04, 3.1], '#5a5b62');

  g.use(Mat.Wood);
  g.use(Mat.Paint);
  box(g, f, [0, 0.92, z - 0.9], [5.4, 0.06, 1.1], '#2a282e');
  box(g, f, [0, 0.58, z - 1.35], [5.3, 0.62, 0.05], DARK, ['front', 'back']);
  // Два наклонени пулта: редове копчета и малки екрани към оператора.
  for (const [x, w, hue] of [[-1.45, 2.1, '#4c86c9'], [1.5, 1.8, '#c98a3a']] as const) {
    const b = place(f, [x, 1.04, z - 0.9], 0, -0.2);
    g.use(Mat.Plastic);
    box(g, b, [0, 0, 0], [w, 0.16, 0.8], '#26262c', ['top', 'left', 'right', 'front', 'back']);
    glow.power(0.5);
    const n = Math.floor(w / 0.3);
    for (let i = 0; i < n; i++) {
      const u = ((i + 0.5) / n - 0.5) * w;
      box(glow, b, [u, 0.083, -0.24], [0.2, 0.004, 0.16], shade(hue, 0.35 + 0.4 * noise(i, 41)), ['top']);
    }
    for (let i = 0; i < n * 3; i++) {
      const u = ((i + 0.5) / (n * 3) - 0.5) * w * 0.94;
      fine.use(Mat.Plain);
      box(fine, b, [u, 0.09, 0.02 + 0.3 * noise(i, 42)], [0.045, 0.02, 0.05], '#a7a7ad', ['top', 'front']);
      for (let k = 0; k < 2; k++) if (noise(i * 2 + k, 43) > 0.45) box(glow, b, [u, 0.083, -0.1 + k * 0.05], [0.035, 0.004, 0.018], noise(i, 44 + k) > 0.6 ? '#57d17c' : hue, ['top']);
    }
  }
  // Монитори: тъмни с няколко реда данни, за да не са плоски светещи петна.
  for (const [i, x, w] of [[0, -2.35, 0.55], [1, -0.18, 0.62], [2, 0.42, 0.5], [3, 2.45, 0.55]] as const) {
    const b = place(f, [x, 1.36, z - 1.18], x * -0.06, -0.12);
    const v = w * 0.6;
    mid.use(Mat.Plastic);
    box(mid, b, [0, 0, -0.02], [w + 0.04, v + 0.04, 0.03], '#101013');
    bar(mid, b, [0, -v / 2, -0.03], [0, -0.42, -0.03], { r: 0.02, n: 4 }, '#101013');
    glow.power(0.55);
    box(glow, b, [0, 0, 0], [w, v, 0.002], '#16222e', ['front']);
    for (let k = 0; k < 7; k++) {
      const len = w * (0.25 + 0.6 * noise(k + i * 9, 51));
      box(glow, b, [-w * 0.46 + len / 2, v * (0.4 - k * 0.125), 0.004], [len, v * 0.06, 0.002], k % 3 ? '#4f7f9f' : '#b08a4a', ['front']);
    }
  }
  mid.use(Mat.Paint);
  for (const [x, s] of [[-2.4, 0.75], [2.3, 0.9], [1.1, 0.6]] as const) box(mid, f, [x, 0.24 + s / 2, z + 1.2], [1, s, 0.6], '#29282e', STANDING);
}

export type BandRole = 'singer' | 'guitar' | 'bass' | 'keys' | 'drums';
export interface BandSpot {
  /** Къде стъпва: началото на координатите на човека от src/engine/people. */
  at: P3;
  /** Коя поза върви тук; `drums` е седналият, стойката и столът са в неговите координати. */
  pose: BandRole;
  /** Накъде гледа, радиани около вертикалата (0 е +z). */
  yaw: number;
  /** Число за вариация. */
  u: number;
}

/** Къде стоят музикантите: певецът отпред, китара и бас от двете му страни, барабаните и клавирът на подиумите. */
export function bandSpots(venue: Venue): BandSpot[] {
  const { stage } = venue;
  const { at, yaw } = stageSpace(venue);
  const [kw, kd] = [stage.width / REF.width, stage.depth / REF.depth];
  const { drums, keys } = risers(kd, stage.width);
  const y = stage.height;
  return [
    { at: at(0, y, -2.1 * kd), pose: 'singer', yaw, u: 0.9 },
    { at: at(-5.2 * kw, y, -5.1 * kd), pose: 'guitar', yaw: yaw + 0.22, u: 0.05 },
    { at: at(5.2 * kw, y, -5.1 * kd), pose: 'bass', yaw: yaw - 0.24, u: 0.31 },
    { at: at(keys[0] + 0.1, y + keys[4], keys[1] - 0.45), pose: 'keys', yaw: yaw - 0.35, u: 0.62 },
    { at: at(drums[0], y + drums[4], drums[1] - 0.75), pose: 'drums', yaw, u: 0.17 },
  ];
}

export function buildScreens(venue: Venue, mats: Materials, owner: Disposer): Object3D[] {
  const { at, yaw } = stageSpace(venue);
  const main = mainScreen(venue);
  return venue.stage.screens.map((s, i) => {
    const m = new Mesh(
      owner.add(new PlaneGeometry(s.width, s.height)),
      mats.variant(mats.led, { uG: { value: new Vector2(s.width, s.height) }, uSide: { value: i === main ? 0 : s.at[0] < 0 ? -1 : 1 } }, owner),
    );
    m.position.set(...at(s.at[0], s.at[1], -s.at[2]));
    m.rotation.y = yaw + (s.turn * Math.PI) / 180;
    m.updateMatrix();
    m.matrixAutoUpdate = false;
    return m;
  });
}

/** Въртящите се глави, лъчите и блясъкът на лещите им. */
export interface LightRig {
  objects: Object3D[];
  /** Дял от лъчите и телата според нивото; първите са най-важни. */
  amount(share: number): void;
}

const white = new Color('#ffffff');

export function buildLights(venue: Venue, mats: Materials, owner: Disposer): LightRig {
  const { theme } = venue;
  const tints = [theme.spotA, theme.washB, theme.spotB].map((x) => new Color(x));
  const list = rigLights(venue);
  const n = list.length;
  const at = new Float32Array(n * 4);
  const aim = new Float32Array(n * 4);
  const tint = new Float32Array(n * 3);
  list.forEach((l, i) => {
    at.set([...l.at, l.i], i * 4);
    aim.set([...(l.aim ?? [0, -1, 0]), l.up ? 1 : -1], i * 4);
    tints[(l.i < 0 ? i : l.i) % 3]!.clone().lerp(white, l.i < 0 ? 0.35 : 0).toArray(tint, i * 3);
  });
  const own = {
    iF: new InstancedBufferAttribute(at, 4),
    iA: new InstancedBufferAttribute(aim, 4),
    iFC: new InstancedBufferAttribute(tint, 3),
  };
  const mesh = (base: BufferGeometry, mat: Mesh['material'], order: number, count: number) => {
    const g = owner.add(new InstancedBufferGeometry());
    g.setIndex(base.index);
    for (const [k, a] of Object.entries(base.attributes)) g.setAttribute(k, a);
    for (const [k, a] of Object.entries(own)) g.setAttribute(k, a);
    g.instanceCount = count;
    const m = new Mesh(g, mat);
    m.frustumCulled = false;
    m.renderOrder = order;
    return m;
  };
  const beams = list.filter((l) => l.i >= 0).length;
  const quad = new PlaneGeometry(1, 1);
  const heads = mesh(headGeometry(), mats.fixture, 1, n);
  // Дълги са и минават над камерата, затова плоскостта им се усуква на части.
  const cones = mesh(new PlaneGeometry(1, 1, 1, 14), mats.beam, 11, beams);
  const flares = mesh(quad, mats.flare, 12, n);
  const haze = new Mesh(owner.add(new PlaneGeometry(1, 1)), mats.haze);
  haze.frustumCulled = false;
  haze.renderOrder = 10;
  return {
    objects: [heads, haze, cones, flares],
    amount(share) {
      heads.geometry.instanceCount = flares.geometry.instanceCount = Math.ceil(n * share);
      cones.geometry.instanceCount = Math.min(beams, Math.ceil(n * share));
    },
  };
}

/** Тялото на една глава. `piece`: 0 основа, 1 вилка, 2 глава, 3 леща; главата гледа към -y. */
function headGeometry(): BufferGeometry {
  const at: Frame = (x, y, z) => [x, y, z];
  const pieces = [new Geo(), new Geo(), new Geo(), new Geo()] as const;
  const [base, yoke, head, lens] = pieces;
  box(base, at, [0, 0.44, 0], [0.4, 0.16, 0.34], BLACK);
  box(yoke, at, [0, 0.33, 0], [0.5, 0.07, 0.16], DARK, ['front', 'back', 'bottom']);
  for (const s of [-1, 1] as const) {
    const sides: Side[] = ['front', 'back', 'left', 'right', 'bottom'];
    box(yoke, at, [s * 0.225, 0.14, 0], [0.06, 0.34, 0.16], DARK, sides);
  }
  bar(head, at, [0, 0.2, 0], [0, 0.02, 0], { r: 0.12, r2: 0.185, n: 8 }, DARK);
  bar(head, at, [0, 0.22, 0], [0, 0.2, 0], { r: 0.04, r2: 0.12, n: 8 }, DARK);
  bar(head, at, [0, 0.02, 0], [0, -0.24, 0], { r: 0.185, r2: 0.17, n: 8 }, BLACK);
  bar(lens, at, [0, -0.215, 0], [0, -0.225, 0], { r: 0.155, n: 8, caps: 1 }, '#ffffff');
  const built = pieces.map((p) => p.build());
  const join = (name: 'position' | 'normal') => built.flatMap((b) => [...b.getAttribute(name).array]);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(join('position')), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(join('normal')), 3));
  g.setAttribute('piece', new BufferAttribute(new Float32Array(built.flatMap((b, i) => Array<number>(b.getAttribute('position').count).fill(i))), 1));
  return g;
}
