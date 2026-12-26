import type { FloorLayout, Venue } from '../../schema';
import { COURTS } from '../../seatmap/focus';
import { boundsOf, insideRing, shade } from '../core/math';
import { Mat, type Ao, type Geo, type MatId, type P3 } from './geo';
import { strip } from './stands';

type CourtMode = keyof typeof COURTS;
type P2 = readonly [number, number];

/**
 * Височини на пластовете над пода, м. Разстоянието помежду им държи линиите чисти и от общия
 * изглед (~120 м при near 0.12), където стъпката на дълбочината е под 1 см.
 */
const Y = { surround: 0.02, shadow: 0.03, floor: 0.04, paint: 0.06, line: 0.08 } as const;

/** Малко над официалните 5 см: по-тънки линии трептят, гледани от трибуните. */
const LINE = 0.08;
const WHITE = '#f3f1ec';
const DARK = '#1b1c21';
const METAL = '#8b8f99';

/** Рисува в местни координати: u по дългата ос, v напречно, y нагоре. */
class Pen {
  constructor(
    private readonly geo: Geo,
    private readonly center: P2,
    private readonly alongX: boolean,
  ) {}

  use(mat: MatId, ao = 1): this {
    this.geo.use(mat, ao);
    return this;
  }

  /** Сила на светене за следващото, вж. Geo.power. */
  power(k: number): this {
    this.geo.power(k);
    return this;
  }

  at(u: number, y: number, v: number): P3 {
    const [cx, cz] = this.center;
    return this.alongX ? [cx + u, y, cz + v] : [cx - v, y, cz + u];
  }

  /** Плоскост, гледаща нагоре. Върховете вървят u+, после v-. */
  flat(y: number, a: P2, b: P2, c: P2, d: P2, color: string): void {
    const p = (q: P2) => this.at(q[0], y, q[1]);
    this.geo.quad(p(a), p(b), p(c), p(d), color);
  }

  rect(y: number, u0: number, u1: number, v0: number, v1: number, color: string): void {
    this.flat(y, [u0, v1], [u1, v1], [u1, v0], [u0, v0], color);
  }

  box(u: number, y: number, v: number, du: number, h: number, dv: number, color: string, yaw = 0): void {
    const [x, , z] = this.at(u, y, v);
    this.geo.box(x, y, z, du, h, dv, color, yaw + (this.alongX ? 0 : -Math.PI / 2));
  }

  /** Двустранна плоскост за тънки неща: мрежи и ленти. */
  sheet(a: P3, b: P3, c: P3, d: P3, color: string): void {
    const p = (q: P3) => this.at(...q);
    this.geo.quad(p(a), p(b), p(c), p(d), color);
    this.geo.quad(p(a), p(b), p(c), p(d), color, true);
  }

  /** Мека кутия: подплънки и пластмаса. */
  soft(u: number, y: number, v: number, du: number, h: number, dv: number, color: string, r = 0.04, yaw = 0): void {
    const [x, , z] = this.at(u, y, v);
    this.geo.soft(x, y, z, du, h, dv, color, yaw + (this.alongX ? 0 : -Math.PI / 2), r);
  }

  /** Прът с квадратно сечение: рамки и рамена. */
  bar(a: P3, b: P3, w: number, color: string): void {
    this.geo.beam(this.at(...a), this.at(...b), w, color);
  }

  /** Кръгъл прът между две точки. */
  tube(a: P3, b: P3, r: number, sides: number, color: string, end = r): void {
    this.geo.tube(this.at(...a), this.at(...b), r, sides, color, end);
  }

  ball(u: number, y: number, v: number, r: number, color: string): void {
    this.geo.ball(this.at(u, y, v), r, color);
  }

  /** Мека сянка върху настилката около нещо, което стои на нея. `color` е цветът на настилката. */
  shadow(u: number, v: number, du: number, dv: number, color: string, reach = 0.5, y: number = Y.shadow): void {
    const ring = (k: number): [P2, P2, P2, P2] => [
      [u - du / 2 - k, v + dv / 2 + k], [u + du / 2 + k, v + dv / 2 + k], [u + du / 2 + k, v - dv / 2 - k], [u - du / 2 - k, v - dv / 2 - k],
    ];
    const [a, b] = [ring(-0.06), ring(reach)];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const p = (q: P2) => this.at(q[0], y, q[1]);
      this.geo.facing([0, 1, 0], p(a[i]!), p(a[j]!), p(b[j]!), p(b[i]!), color, [0.15, 0.15, 1, 1]);
    }
  }

  /** Права линия по пода: u0..u1 или v0..v1 с еднакви краища по другата ос. */
  line(u0: number, v0: number, u1: number, v1: number, color = WHITE, w = LINE): void {
    const h = w / 2;
    this.rect(
      Y.line,
      Math.min(u0, u1) - h,
      Math.max(u0, u1) + h,
      Math.min(v0, v1) - h,
      Math.max(v0, v1) + h,
      color,
    );
  }

  /** Дъга по пода от къси прави отсечки. Ъглите са в радиани, 0 е по u. */
  arc(cu: number, cv: number, r: number, from: number, to: number, segments: number, color = WHITE): void {
    const p = (a: number, k: number): P2 => [cu + Math.cos(a) * k, cv + Math.sin(a) * k];
    const [r0, r1] = [r - LINE / 2, r + LINE / 2];
    for (let i = 0; i < segments; i++) {
      const a = from + ((to - from) * i) / segments;
      const b = from + ((to - from) * (i + 1)) / segments;
      this.flat(Y.line, p(a, r0), p(b, r0), p(b, r1), p(a, r1), color);
    }
  }

  /** Кръг по пода. */
  disc(y: number, cu: number, cv: number, r: number, segments: number, color: string): void {
    const p = (i: number): P2 => [cu + Math.cos((i / segments) * Math.PI * 2) * r, cv + Math.sin((i / segments) * Math.PI * 2) * r];
    for (let i = 0; i < segments; i += 2) {
      const [a, b, c] = [p(i), p(i + 1), p(i + 2)].map((q) => this.at(q[0], y, q[1])) as [P3, P3, P3];
      this.geo.facing([0, 1, 0], this.at(cu, y, cv), a, b, c, color);
    }
  }

  /** Четириъгълник, който гледа навън от центъра. */
  face(a: P3, b: P3, c: P3, d: P3, color: string, ao?: Ao): void {
    const [p, zero] = [this.at((a[0] + b[0]) / 2, 0, (a[2] + b[2]) / 2), this.at(0, 0, 0)];
    this.geo.facing([p[0] - zero[0], 0, p[2] - zero[2]], this.at(...a), this.at(...b), this.at(...c), this.at(...d), color, ao);
  }

  /** Очертание на правоъгълник от четири линии. */
  frame(u0: number, u1: number, v0: number, v1: number, color = WHITE): void {
    this.line(u0, v0, u1, v0, color);
    this.line(u0, v1, u1, v1, color);
    // Късите страни спират при дългите, за да няма застъпване в ъглите.
    this.rect(Y.line, u0 - LINE / 2, u0 + LINE / 2, v0 + LINE / 2, v1 - LINE / 2, color);
    this.rect(Y.line, u1 - LINE / 2, u1 + LINE / 2, v0 + LINE / 2, v1 - LINE / 2, color);
  }
}

/**
 * Игрище или ринг в центъра на терена. `solid` се осветява от залата, `glow` е за тънките
 * светли детайли, които трябва да личат и при тъмна зала.
 */
export function buildCourt(mode: CourtMode, venue: Venue, solid: Geo, glow: Geo): void {
  const { center } = venue.floor;
  const alongX = venue.courtAxis === 'x';
  const s = new Pen(solid, center, alongX);
  const g = new Pen(glow, center, alongX);
  glow.power(0.75);
  if (mode === 'basketball') basketball(venue, s, g);
  else if (mode === 'volleyball') volleyball(venue, s, g);
  else ring(venue, s);
  if (mode !== 'ring') boards(venue, s, glow, COURTS[mode].length / 2 + 3.6, COURTS[mode].width / 2 + 3.4);
}

/** Дали точка от терена е свободна: вътре в бордовата стена и на поне `gap` метра от всяко място. */
function clearing(venue: Venue, layout: FloorLayout): (x: number, z: number, gap: number) => boolean {
  const { front } = venue.shell;
  const taken = venue.sectors
    .filter((s) => !s.layouts || s.layouts.includes(layout))
    .map((s) => ({ ring: s.shape.points, box: boundsOf(s.shape.points) }));
  return (x, z, gap) => {
    const close = taken.filter(({ box: b }) => x > b.x0 - gap && x < b.x1 + gap && z > b.z0 - gap && z < b.z1 + gap);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const [px, pz] = [x + Math.cos(a) * gap, z + Math.sin(a) * gap];
      if (!insideRing(front, px, pz) || close.some((p) => insideRing(p.ring, px, pz))) return false;
    }
    return true;
  };
}

/**
 * LED платна около терена, с отвлечен мотив и без надписи. Стоят до самите трибуни, а не до линиите:
 * така не закриват на първия ред нищо от игрището. Където няма място, ги няма.
 */
function boards(venue: Venue, s: Pen, glow: Geo, u0: number, v0: number): void {
  const free = clearing(venue, 'court');
  const color = strip(venue);
  const LEN = 2;
  const HIGH = 0.8;
  const run = (point: (k: number, m: number) => P2, from: number, half: number, gap: number) => {
    // Най-далече от игрището, но най-много на 6 м от него и на метър от трибуната.
    const steps = Math.floor(half / LEN);
    let at = -1;
    for (let k = from; k <= from + 6; k += 0.25) if ([-0.4, 0, 0.4].every((m) => free(...plan(point(k, m * half)), gap))) at = k;
    if (at < 0) return;
    for (let i = -steps; i < steps; i++) {
      const m = (i + 0.5) * LEN;
      if (![m - LEN / 2, m + LEN / 2].every((x) => free(...plan(point(at, x)), gap * 0.75))) continue;
      const [u, v] = point(at, m);
      const side = point(1, 0)[0] !== 0;
      const inward = -Math.sign(point(1, 0)[side ? 0 : 1]);
      s.use(Mat.Plastic);
      if (side) s.box(u, HIGH / 2 + 0.03, v, 0.1, HIGH, LEN - 0.02, '#17181d');
      else s.box(u, HIGH / 2 + 0.03, v, LEN - 0.02, HIGH, 0.1, '#17181d');
      const p = (x: number, y: number): P3 => (side ? s.at(u + inward * 0.056, y, v + x) : s.at(u + x, y, v + inward * 0.056));
      const h = LEN / 2 - 0.03;
      const face = side ? s.at(inward, 0, 0) : s.at(0, 0, inward);
      const zero = s.at(0, 0, 0);
      glow.power(-1.9).facing([face[0] - zero[0], 0, face[2] - zero[2]], p(-h, 0.07), p(h, 0.07), p(h, HIGH), p(-h, HIGH), color);
    }
  };
  const plan = (p: P2): P2 => {
    const q = s.at(p[0], 0, p[1]);
    return [q[0], q[2]];
  };
  for (const side of [-1, 1]) {
    run((k, m) => [m, side * k], v0, u0 - 1, 1);
    run((k, m) => [side * k, m], u0, v0 - 1, 1);
  }
  glow.power(0.75);
}

function basketball({ theme }: Venue, s: Pen, g: Pen): void {
  const L = COURTS.basketball.length / 2;
  const W = COURTS.basketball.width / 2;
  const around = theme.courtSurround;
  s.use(Mat.Vinyl).rect(Y.surround, -L - 3.6, L + 3.6, -W - 3.4, W + 3.4, around);
  // Паркетът е сглобен от ивици с леко различен тон; дъските рисува материалът.
  const TONE = [1, 0.97, 1.02, 0.98, 1.01, 0.96];
  const strips = 10;
  s.use(Mat.Wood);
  for (let i = 0; i < strips; i++) {
    const v = -W + (i * 2 * W) / strips;
    s.rect(Y.floor, -L, L, v, v + (2 * W) / strips, shade(theme.courtFloor, TONE[(i * 5) % TONE.length]!));
  }

  s.use(Mat.Lacquer).frame(-L, L, -W, W);
  s.rect(Y.line, -LINE / 2, LINE / 2, -W + LINE / 2, W - LINE / 2, WHITE);
  s.disc(Y.paint, 0, 0, 1.8 - LINE / 2, 32, around);
  s.arc(0, 0, 1.8, 0, Math.PI * 2, 40);

  const KEY = 5.8;
  const KEY_HALF = 2.45;
  const HOOP = 1.575;
  const THREE = 6.75;
  const CORNER = 6.6;
  const straight = Math.sqrt(THREE ** 2 - CORNER ** 2);
  for (const side of [-1, 1]) {
    const u = (fromBaseline: number) => side * (L - fromBaseline);
    s.use(Mat.Lacquer);
    const span = (a: number, b: number) => [Math.min(u(a), u(b)), Math.max(u(a), u(b))] as const;
    const [k0, k1] = span(LINE / 2, KEY);
    s.rect(Y.paint, k0, k1, -KEY_HALF, KEY_HALF, around);
    const inner = span(LINE / 2, KEY + LINE / 2);
    for (const v of [-KEY_HALF, KEY_HALF]) {
      s.rect(Y.line, ...inner, v - LINE / 2, v + LINE / 2, WHITE);
      // Белезите за борбата под коша.
      for (const [a, b] of [[1.75, 1.8], [2.65, 3.05], [3.9, 3.95], [4.8, 4.85]] as const) {
        const out = v + Math.sign(v) * 0.09;
        s.rect(Y.line, ...span(a, b), Math.min(v, out), Math.max(v, out), WHITE);
      }
    }
    const [f0, f1] = span(KEY - LINE / 2, KEY + LINE / 2);
    s.rect(Y.line, f0, f1, -KEY_HALF + LINE / 2, KEY_HALF - LINE / 2, WHITE);
    // Зоната на пейките: къси черти извън страничната линия.
    const bench = u(8.325);
    s.rect(Y.line, bench - LINE / 2, bench + LINE / 2, W + LINE / 2, W + 2, WHITE);

    // Към центъра на игрището: 180° при десния кош, 0° при левия.
    const inward = side > 0 ? Math.PI : 0;
    s.arc(u(KEY + LINE / 2), 0, 1.8, inward - Math.PI / 2, inward + Math.PI / 2, 20);
    s.arc(u(HOOP), 0, 1.25, inward - Math.PI / 2, inward + Math.PI / 2, 14);
    const corner = span(LINE / 2, HOOP + straight);
    for (const v of [-CORNER, CORNER]) s.rect(Y.line, ...corner, v - LINE / 2, v + LINE / 2, WHITE);
    const half = Math.acos(straight / THREE);
    s.arc(u(HOOP), 0, THREE, inward - half, inward + half, 48);
    s.use(Mat.Vinyl).shadow(u(-2.6), 0, 1.6, 1.2, around);
    hoop(theme.primary, s, g, u, HOOP);
  }
  sideline(s, g, around, theme.led, W + 1.5, 4.2, { r: 0.119, colors: ['#a9572b'] });
}

function hoop(pad: string, s: Pen, g: Pen, u: (fromBaseline: number) => number, center: number): void {
  const RIM = 3.05;
  const BOARD = 1.2;
  // Количка с тежести зад крайната линия, подплатена отпред, и рамо напред до таблото.
  s.use(Mat.Metal).box(u(-2.7), 0.16, 0, 1.7, 0.2, 1.05, DARK);
  s.use(Mat.Plastic);
  s.soft(u(-2.75), 0.5, 0, 1.45, 0.62, 1.1, pad, 0.07);
  s.soft(u(-1.88), 0.72, 0, 0.2, 1.28, 1.14, pad, 0.08);
  s.soft(u(-1.94), 1.62, 0, 0.3, 0.7, 0.42, pad, 0.08);
  for (const v of [-0.45, 0.45]) for (const d of [-3.4, -2.05]) s.tube([u(d), 0.07, v - 0.04], [u(d), 0.07, v + 0.04], 0.07, 8, DARK);
  s.use(Mat.Metal);
  // Две успоредни рамена като паралелограм, опъвач и противотежест.
  for (const v of [-0.13, 0.13]) {
    s.bar([u(-2.3), 1.1, v], [u(0.1), 3.1, v], 0.09, METAL);
    s.bar([u(-2.75), 1.35, v], [u(-0.2), 3.52, v], 0.07, METAL);
    s.bar([u(0.1), 3.06, v], [u(BOARD - 0.1), 3.16, v], 0.08, METAL);
    s.bar([u(-0.2), 3.5, v], [u(BOARD - 0.1), 3.72, v], 0.06, METAL);
  }
  s.bar([u(0.1), 3.05, 0], [u(-0.2), 3.55, 0], 0.2, METAL);
  s.bar([u(-2.35), 0.85, 0], [u(-2.35), 1.5, 0], 0.26, METAL);
  s.tube([u(-2.9), 0.8, 0], [u(-1.25), 2.1, 0], 0.045, 6, '#c9ccd2');
  // Гърбът на таблото: носеща рамка.
  const back = u(BOARD - 0.07);
  for (const v of [-0.42, 0.42]) s.bar([back, 3, v], [back, 3.85, v], 0.05, METAL);
  for (const y of [3.1, 3.72]) s.bar([back, y, -0.42], [back, y, 0.42], 0.05, METAL);

  // Стъклено табло 1,80 × 1,05 м: рисува се само рамката, през него се вижда.
  const bottom = 2.9;
  const top = bottom + 1.05;
  const b = u(BOARD);
  const rect = (pen: Pen, v: number, y0: number, y1: number, w: number, color: string) => {
    for (const y of [y0, y1]) pen.bar([b, y, -v], [b, y, v], w, color);
    for (const e of [-v, v]) pen.bar([b, y0, e], [b, y1, e], w, color);
  };
  rect(g, 0.9, bottom, top, 0.055, '#e9edf2');
  rect(g, 0.295, RIM, RIM + 0.45, 0.045, '#e9edf2');
  s.use(Mat.Plastic);
  s.soft(b, bottom - 0.03, 0, 0.1, 0.1, 1.9, pad, 0.03);
  for (const v of [-0.92, 0.92]) s.soft(b, bottom + 0.16, v, 0.09, 0.34, 0.07, pad, 0.025);
  // Часовникът над таблото, изгасен: без цифри.
  s.use(Mat.Gloss).box(u(BOARD - 0.35), top + 0.42, 0, 0.12, 0.42, 0.62, '#101116');
  s.use(Mat.Metal).bar([back, 3.85, 0], [u(BOARD - 0.35), top + 0.22, 0], 0.04, METAL);

  const r = 0.225;
  const n = 16;
  const c = u(center);
  const p = (i: number, k: number, y: number): P3 => {
    const a = (i / n) * Math.PI * 2;
    return [c + Math.cos(a) * k, y, Math.sin(a) * k];
  };
  s.use(Mat.Metal);
  s.bar([b, RIM - 0.03, 0], [c + (b - c) * (r / Math.abs(b - c)), RIM - 0.02, 0], 0.1, '#e2571e');
  for (let i = 0; i < n; i++) {
    g.tube(p(i, r, RIM), p(i + 1, r, RIM), 0.014, 5, '#f0622a');
    // Мрежа: кръстосани нишки, които се стесняват надолу.
    s.use(Mat.Fabric);
    if (i % 2) continue;
    for (const turn of [-1, 1]) {
      s.tube(p(i, r, RIM - 0.01), p(i + turn, 0.185, RIM - 0.14), 0.007, 3, WHITE);
      s.tube(p(i + turn, 0.185, RIM - 0.14), p(i + turn * 2, 0.15, RIM - 0.28), 0.007, 3, WHITE);
      s.tube(p(i + turn * 2, 0.15, RIM - 0.28), p(i + turn * 3, 0.14, RIM - 0.43), 0.007, 3, WHITE);
    }
  }
}

function volleyball({ theme }: Venue, s: Pen, g: Pen): void {
  const L = COURTS.volleyball.length / 2;
  const W = COURTS.volleyball.width / 2;
  const ATTACK = 3;
  const around = theme.courtSurround;
  s.use(Mat.Vinyl).rect(Y.surround, -L - 6, L + 6, -W - 4, W + 4, around);
  s.rect(Y.floor, -L, L, -W, W, theme.courtFloor);
  s.rect(Y.paint, -ATTACK, ATTACK, -W, W, shade(theme.courtFloor, 0.84));

  s.frame(-L, L, -W, W);
  for (const u of [-ATTACK, 0, ATTACK])
    s.rect(Y.line, u - LINE / 2, u + LINE / 2, -W + LINE / 2, W - LINE / 2, WHITE);
  // Пунктирано продължение на линията за атака извън игрището.
  for (const u of [-ATTACK, ATTACK])
    for (const side of [-1, 1])
      for (let i = 0; i < 5; i++) {
        const v = side * (W + 0.2 + i * 0.35 + 0.075);
        s.rect(Y.line, u - LINE / 2, u + LINE / 2, v - 0.075, v + 0.075, WHITE);
      }

  const TOP = 2.43;
  const BOTTOM = TOP - 1;
  const HALF = 4.75;
  const POST = W + 1;
  for (const side of [-1, 1]) {
    const v = side * POST;
    s.use(Mat.Vinyl).shadow(0, v, 0.5, 0.5, around, 0.45);
    // Стълб с подплънка до 2 м, над нея се вижда стоманата и макарата.
    s.use(Mat.Plastic).tube([0, 0.03, v], [0, 1.95, v], 0.15, 12, theme.primary);
    s.tube([0, 1.95, v], [0, 1.98, v], 0.15, 12, theme.primary, 0.05);
    s.use(Mat.Metal).tube([0, 1.95, v], [0, TOP + 0.12, v], 0.05, 8, '#c4c7cd');
    s.box(0, TOP + 0.06, v, 0.09, 0.14, 0.12, DARK);
    s.box(0.09, 1.3, v + side * 0.13, 0.1, 0.2, 0.1, DARK);
    for (const y of [TOP - 0.03, BOTTOM + 0.03]) s.tube([0, y, side * HALF], [0, y, v], 0.009, 4, METAL);
    // Антени на червено-бели сегменти, 80 см над мрежата.
    for (let i = 0; i < 9; i++) {
      const y = BOTTOM + i * 0.2;
      g.tube([0.03, y, side * W], [0.03, y + 0.2, side * W], 0.011, 4, i % 2 ? WHITE : '#e0202c');
    }
    s.use(Mat.Fabric).sheet([-0.02, BOTTOM, side * W], [-0.02, BOTTOM, side * (W - 0.05)], [-0.02, TOP, side * (W - 0.05)], [-0.02, TOP, side * W], WHITE);
  }
  s.use(Mat.Fabric);
  // Лентите са най-видимата част от мрежата отдалеч, затова светят сами.
  g.sheet([0, TOP - 0.07, -HALF], [0, TOP - 0.07, HALF], [0, TOP, HALF], [0, TOP, -HALF], '#e9e7e1');
  g.sheet([0, BOTTOM, -HALF], [0, BOTTOM, HALF], [0, BOTTOM + 0.05, HALF], [0, BOTTOM + 0.05, -HALF], '#b9b7b2');
  const thread = 0.007;
  const COLS = 62;
  for (let i = 0; i <= COLS; i++) {
    const v = -HALF + (i * 2 * HALF) / COLS;
    s.sheet([0, BOTTOM + 0.05, v - thread], [0, BOTTOM + 0.05, v + thread], [0, TOP - 0.07, v + thread], [0, TOP - 0.07, v - thread], '#a9a8ab');
  }
  for (let i = 1; i < 8; i++) {
    const y = BOTTOM + 0.05 + (i * 0.88) / 8;
    s.sheet([0, y - thread, -HALF], [0, y - thread, HALF], [0, y + thread, HALF], [0, y + thread, -HALF], '#a9a8ab');
  }

  // Първият съдия стои срещу масата, на около 50 см над горния ръб на мрежата.
  const ref = -(POST + 0.75);
  s.use(Mat.Vinyl).shadow(0, ref, 0.9, 0.9, around, 0.4);
  s.use(Mat.Metal);
  for (const [du, dv] of [[-1, -1], [-1, 1], [1, -1], [1, 1]] as const) {
    s.tube([du * 0.42, 0.03, ref + dv * 0.42], [du * 0.3, 1.5, ref + dv * 0.3], 0.026, 6, METAL);
    s.tube([du * 0.3, 1.5, ref + dv * 0.3], [du * 0.33, 2.42, ref + dv * 0.33], 0.022, 5, METAL);
  }
  for (const y of [0.5, 1])
    for (const d of [-1, 1]) {
      const k = 0.42 - (y / 1.5) * 0.12;
      s.tube([-k, y, ref + d * k], [k, y, ref + d * k], 0.016, 4, METAL);
      s.tube([d * k, y, ref - k], [d * k, y, ref + k], 0.016, 4, METAL);
    }
  s.box(0, 1.53, ref, 0.75, 0.05, 0.75, DARK);
  for (const d of [-0.33, 0.33]) s.tube([d, 2.42, ref - 0.33], [d, 2.42, ref + 0.33], 0.022, 5, METAL);
  s.use(Mat.Plastic).soft(0, 2.05, ref + 0.36, 0.72, 0.86, 0.09, theme.primary, 0.04);
  s.use(Mat.Metal);
  for (let i = 1; i < 5; i++) s.box(0, i * 0.3, ref - 0.42 + i * 0.024, 0.66, 0.035, 0.08, METAL);

  sideline(s, g, around, theme.led, W + 3.1, 4.8, { r: 0.105, colors: ['#e8e2d2', '#d9b23c', '#3f63a8'] });
}

/** Маса на съдиите, два реда столове за отборите и количка с топки до едната дълга страна. */
function sideline(s: Pen, g: Pen, floor: string, accent: string, v: number, benchFrom: number, ball: { r: number; colors: readonly string[] }): void {
  s.use(Mat.Vinyl).shadow(0, v + 0.05, 5.6, 0.75, floor);
  s.use(Mat.Fabric);
  s.box(0, 0.4, v, 5.4, 0.76, 0.5, DARK);
  s.use(Mat.Plastic).soft(0, 0.8, v + 0.05, 5.6, 0.05, 0.78, '#3a3c45', 0.02);
  g.power(-1.5).sheet([-2.62, 0.12, v - 0.27], [2.62, 0.12, v - 0.27], [2.62, 0.7, v - 0.27], [-2.62, 0.7, v - 0.27], accent);
  g.power(0.75);
  s.use(Mat.Gloss);
  for (const u of [-1.6, -0.4, 0.4, 1.6]) {
    s.box(u, 0.98, v + 0.02, 0.44, 0.27, 0.03, '#0f1014');
    s.box(u, 0.84, v + 0.06, 0.16, 0.03, 0.14, '#0f1014');
    g.power(0.5).sheet([u - 0.2, 0.86, v + 0.037], [u + 0.2, 0.86, v + 0.037], [u + 0.2, 1.1, v + 0.037], [u - 0.2, 1.1, v + 0.037], '#8fb6d8');
  }
  g.power(0.75);
  s.use(Mat.Plastic);
  for (const u of [-2.2, -1, 0.1, 1.05, 2.25]) s.tube([u, 0.82, v + 0.2], [u, 1.03, v + 0.2], 0.032, 6, '#c9d9e4', 0.02);
  for (const u of [-2, -1, 0, 1, 2]) chair(s, u, v + 0.75, '#2a2c34');
  for (const side of [-1, 1]) {
    s.use(Mat.Vinyl).shadow(side * (benchFrom + 2.8), v + 0.3, 6, 0.4, floor, 0.4);
    for (let i = 0; i < 10; i++) chair(s, side * (benchFrom + i * 0.62), v + 0.3, '#30333c');
  }
  const rack = -(benchFrom + 7.1);
  s.use(Mat.Vinyl).shadow(rack, v + 0.3, 1.2, 0.4, floor, 0.35);
  s.use(Mat.Metal);
  for (const d of [-0.62, 0.62]) for (const e of [0.12, 0.48]) s.tube([rack + d, 0.05, v + e], [rack + d, 1, v + e], 0.016, 4, METAL);
  for (const y of [0.32, 0.72]) {
    for (const e of [0.2, 0.4]) s.use(Mat.Metal).tube([rack - 0.62, y, v + e], [rack + 0.62, y, v + e], 0.012, 4, METAL);
    s.use(Mat.Rubber);
    for (let i = 0; i < 5; i++) s.ball(rack - 0.5 + i * 0.25, y + 0.12, v + 0.3, ball.r, ball.colors[i % ball.colors.length]!);
  }
}

/** Сгъваем стол с мека седалка, с гръб към публиката. */
function chair(s: Pen, u: number, v: number, color: string): void {
  s.use(Mat.Plastic);
  s.soft(u, 0.45, v, 0.46, 0.07, 0.42, color, 0.03);
  s.soft(u, 0.74, v + 0.21, 0.44, 0.34, 0.05, color, 0.025);
  s.use(Mat.Metal);
  for (const d of [-0.2, 0.2]) {
    s.tube([u + d, 0.03, v - 0.2], [u + d, 0.86, v + 0.23], 0.012, 4, '#6d7078');
    s.tube([u + d, 0.03, v + 0.24], [u + d, 0.44, v - 0.16], 0.012, 4, '#6d7078');
  }
}

function ring(venue: Venue, s: Pen): void {
  const { theme } = venue;
  const H = 1;
  const R = COURTS.ring.length / 2;
  const EDGE = R + 0.85;
  const around = theme.courtSurround;
  s.use(Mat.Rubber).rect(Y.surround, -6, 6, -6, 6, around);
  s.shadow(0, 0, 2 * EDGE, 2 * EDGE, around, 0.9);

  // Подиум: набрана пола, кант в основния цвят, платно върху подплатен плот.
  s.use(Mat.Fabric);
  s.box(0, H / 2 - 0.05, 0, 2 * EDGE - 0.06, H - 0.1, 2 * EDGE - 0.06, '#15161b');
  const FOLDS = 34;
  for (let i = 0; i < 4; i++) {
    const at = (m: number, y: number, k: number): P3 => {
      const [a, b] = [m, EDGE - 0.02 + k];
      return ([[a, y, b], [b, y, -a], [-a, y, -b], [-b, y, a]] as const)[i]!;
    };
    const wave = (j: number) => (j % 2 ? 0.045 : 0);
    for (let j = 0; j < FOLDS; j++) {
      const [m, n] = [-EDGE + (j * 2 * EDGE) / FOLDS, -EDGE + ((j + 1) * 2 * EDGE) / FOLDS];
      s.face(at(m, 0.03, wave(j) * 1.6), at(n, 0.03, wave(j + 1) * 1.6), at(n, H - 0.2, wave(j)), at(m, H - 0.2, wave(j)), '#23252d', [0.45, 0.45, 0.95, 0.95]);
    }
  }
  s.use(Mat.Plastic);
  for (const side of [-1, 1]) {
    s.soft(side * (EDGE + 0.02), H - 0.12, 0, 0.14, 0.24, 2 * EDGE + 0.18, theme.primary, 0.05);
    s.soft(0, H - 0.12, side * (EDGE + 0.02), 2 * EDGE + 0.18, 0.24, 0.14, theme.primary, 0.05);
  }
  s.use(Mat.Fabric);
  s.rect(H + 0.002, -EDGE, EDGE, -EDGE, EDGE, '#8b9099');
  s.rect(H + 0.02, -R - 0.12, R + 0.12, -R - 0.12, R + 0.12, '#bcbebd');
  s.disc(H + 0.04, 0, 0, 1.05, 28, '#a9acaf');
  s.disc(H + 0.055, 0, 0, 0.93, 28, '#b6b8b8');

  const ROPES = [
    [0.4, '#2f6fd8'],
    [0.7, '#eceae4'],
    [1.0, '#eceae4'],
    [1.3, '#d8262f'],
  ] as const;
  const CORNERS = [
    [1, 1, '#d8262f'],
    [-1, -1, '#2f6fd8'],
    [1, -1, '#eceae4'],
    [-1, 1, '#eceae4'],
  ] as const;
  const POST = R + 0.38;
  for (const [cu, cv, color] of CORNERS) {
    s.use(Mat.Metal);
    s.tube([cu * POST, H, cv * POST], [cu * POST, H + 1.46, cv * POST], 0.062, 10, '#767a85');
    s.tube([cu * POST, H + 1.46, cv * POST], [cu * POST, H + 1.5, cv * POST], 0.07, 10, '#c4c7cd', 0.02);
    s.use(Mat.Plastic);
    const turn = cu * cv > 0 ? Math.PI / 4 : -Math.PI / 4;
    // Възглавница в цвета на ъгъла, обърната към средата на ринга, и по една на всяко въже.
    s.soft(cu * (R - 0.02), H + 0.86, cv * (R - 0.02), 0.3, 1.14, 0.13, color, 0.055, turn);
    for (const [y] of ROPES) {
      s.use(Mat.Metal).tube([cu * R, H + y, cv * R], [cu * POST, H + y, cv * POST], 0.016, 5, '#c4c7cd');
      s.use(Mat.Plastic).soft(cu * (R + 0.1), H + y, cv * (R + 0.1), 0.13, 0.13, 0.14, color, 0.04, turn);
    }
  }
  const SPANS = 4;
  for (const [y, color] of ROPES)
    for (let i = 0; i < SPANS; i++) {
      // Въжето леко провисва към средата.
      const sag = (k: number) => H + y - 0.018 * Math.sin((k / SPANS) * Math.PI);
      const x = (k: number) => -R + (k * 2 * R) / SPANS;
      for (const side of [-1, 1]) {
        s.tube([x(i), sag(i), side * R], [x(i + 1), sag(i + 1), side * R], 0.021, 6, color);
        s.tube([side * R, sag(i), x(i)], [side * R, sag(i + 1), x(i + 1)], 0.021, 6, color);
      }
    }
  // Вертикални връзки между въжетата, по две на страна.
  s.use(Mat.Fabric);
  for (const side of [-1, 1])
    for (const k of [-R / 3, R / 3]) {
      s.bar([k, H + 0.38, side * R], [k, H + 1.3, side * R], 0.022, '#d5d3cd');
      s.bar([side * R, H + 0.38, k], [side * R, H + 1.3, k], 0.022, '#d5d3cd');
    }

  // Стълбите в двата ъгъла и столчетата до тях.
  for (const side of [-1, 1]) {
    s.use(Mat.Metal);
    for (let i = 0; i < 4; i++) {
      const h = H - 0.2 * (i + 1);
      s.box(side * (R - 0.1), h / 2, side * (EDGE + 0.2 + i * 0.28), 1.3, h, 0.28, i % 2 ? '#6b6f7a' : '#5d616b');
      s.use(Mat.Rubber).box(side * (R - 0.1), h + 0.006, side * (EDGE + 0.2 + i * 0.28), 1.2, 0.012, 0.22, DARK);
      s.use(Mat.Metal);
    }
    // Парапет от двете страни: стойките стъпват на подиума и на долното стъпало.
    for (const e of [-0.6, 0.6]) {
      const u = side * (R - 0.1) + e;
      const [top, low] = [side * (EDGE + 0.12), side * (EDGE + 1.05)];
      s.tube([u, H + 0.88, top], [u, 0.2 + 0.88, low], 0.02, 6, '#9a9da6');
      s.tube([u, H - 0.2, top], [u, H + 0.88, top], 0.02, 6, '#9a9da6');
      s.tube([u, 0.02, low], [u, 0.2 + 0.88, low], 0.02, 6, '#9a9da6');
      s.tube([u, H + 0.42, top], [u, 0.2 + 0.42, low], 0.014, 5, '#9a9da6');
    }
    const color = side > 0 ? '#d8262f' : '#2f6fd8';
    s.use(Mat.Plastic).tube([side * (R + 0.35), 0.45, side * (EDGE + 0.45)], [side * (R + 0.35), 0.5, side * (EDGE + 0.45)], 0.17, 10, color, 0.16);
    s.disc(0.5, side * (R + 0.35), side * (EDGE + 0.45), 0.16, 10, color);
    s.use(Mat.Metal).tube([side * (R + 0.35), 0.02, side * (EDGE + 0.45)], [side * (R + 0.35), 0.45, side * (EDGE + 0.45)], 0.13, 4, METAL, 0.06);
  }

  // Маси за съдиите: по една от три страни.
  const table = EDGE + 1;
  for (const [u, v, turned] of [[0, table, false], [table, 0, true], [-table, 0, true]] as const) {
    const [du, dv] = turned ? [0.6, 2.4] : [2.4, 0.6];
    s.use(Mat.Rubber).shadow(u, v, du, dv, around, 0.4);
    s.use(Mat.Fabric).box(u, 0.38, v, du, 0.72, dv, DARK);
    s.use(Mat.Plastic).soft(u, 0.76, v, du + 0.1, 0.05, dv + 0.1, '#3a3c45', 0.02);
    for (const k of [-0.7, 0.1, 0.8]) {
      const [x, z] = turned ? [u, k] : [k, v];
      s.use(Mat.Gloss).box(x, 0.8, z, turned ? 0.22 : 0.32, 0.02, turned ? 0.32 : 0.22, '#0f1014');
    }
  }
  barrier(venue, s, 5.95);
}

/** Ниска ограда между ринга и публиката, под погледа на първия ред и само където няма места. */
function barrier(venue: Venue, s: Pen, at: number): void {
  const free = clearing(venue, 'ring');
  s.use(Mat.Metal);
  for (let i = 0; i < 4; i++)
    for (const [a, b] of [[-5.6, -3.4], [-3.3, -1.1], [1.1, 3.3], [3.4, 5.6]] as const) {
      const p = (m: number, y: number): P3 => ([[m, y, at], [at, y, m], [m, y, -at], [-at, y, m]] as const)[i]!;
      const ok = [a, b].every((m) => {
        const [x, , z] = s.at(...p(m, 0));
        return free(x, z, 0.3);
      });
      if (!ok) continue;
      for (const y of [0.14, 0.86]) s.tube(p(a, y), p(b, y), 0.019, 5, '#8a8d95');
      const n = 9;
      for (let k = 0; k <= n; k++) {
        const m = a + ((b - a) * k) / n;
        const end = k === 0 || k === n;
        s.tube(p(m, end ? 0.02 : 0.14), p(m, 0.86), end ? 0.019 : 0.009, end ? 5 : 3, '#8a8d95');
      }
    }
}
