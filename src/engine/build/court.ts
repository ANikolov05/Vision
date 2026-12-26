import { Color } from 'three';
import type { Venue } from '../../schema';
import { COURTS } from '../../seatmap/focus';
import { Mat, type Geo, type MatId, type P3 } from './geo';

type CourtMode = keyof typeof COURTS;
type P2 = readonly [number, number];

/**
 * Височини на пластовете над пода, м. Разстоянието помежду им държи линиите чисти и от общия
 * изглед (~120 м при near 0.12), където стъпката на дълбочината е под 1 см.
 */
const Y = { surround: 0.02, floor: 0.04, paint: 0.06, line: 0.08 } as const;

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

  /** Прът с квадратно сечение между две точки: въжета, рамки, стойки. */
  bar(a: P3, b: P3, w: number, color: string): void {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
    const len = Math.hypot(...d) || 1;
    const flat = Math.hypot(d[0], d[2]);
    const h = w / 2;
    // s е хоризонтален и напречен на пръта, t е перпендикулярен и на двата.
    const s: P3 = flat > 1e-6 ? [(-d[2] / flat) * h, 0, (d[0] / flat) * h] : [h, 0, 0];
    const t: P3 = [
      (d[1] * s[2] - d[2] * s[1]) / len,
      (d[2] * s[0] - d[0] * s[2]) / len,
      (d[0] * s[1] - d[1] * s[0]) / len,
    ];
    const corner = (p: P3, i: number): P3 => {
      const [m, n] = ([[1, 1], [-1, 1], [-1, -1], [1, -1]] as const)[i % 4]!;
      return this.at(p[0] + s[0] * m + t[0] * n, p[1] + s[1] * m + t[1] * n, p[2] + s[2] * m + t[2] * n);
    };
    for (let i = 0; i < 4; i++)
      this.geo.quad(corner(a, i), corner(a, i + 1), corner(b, i + 1), corner(b, i), color);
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

  /** Очертание на правоъгълник от четири линии. */
  frame(u0: number, u1: number, v0: number, v1: number, color = WHITE): void {
    this.line(u0, v0, u1, v0, color);
    this.line(u0, v1, u1, v1, color);
    // Късите страни спират при дългите, за да няма застъпване в ъглите.
    this.rect(Y.line, u0 - LINE / 2, u0 + LINE / 2, v0 + LINE / 2, v1 - LINE / 2, color);
    this.rect(Y.line, u1 - LINE / 2, u1 + LINE / 2, v0 + LINE / 2, v1 - LINE / 2, color);
  }
}

const shade = (color: string, k: number): string =>
  `#${new Color(color).multiplyScalar(k).getHexString()}`;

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
}

function basketball({ theme }: Venue, s: Pen, g: Pen): void {
  const L = COURTS.basketball.length / 2;
  const W = COURTS.basketball.width / 2;
  s.use(Mat.Lacquer).rect(Y.surround, -L - 2.4, L + 2.4, -W - 2, W + 2, theme.courtSurround);
  // Надлъжни ивици с леко различен тон: от близо подът се чете като паркет.
  const TONE = [1, 0.95, 1.03, 0.97, 1.01, 0.94];
  const strips = 15;
  s.use(Mat.Wood);
  for (let i = 0; i < strips; i++) {
    const v = -W + (i * 2 * W) / strips;
    s.rect(Y.floor, -L, L, v, v + (2 * W) / strips, shade(theme.courtFloor, TONE[(i * 5) % TONE.length]!));
  }

  s.use(Mat.Lacquer).frame(-L, L, -W, W);
  s.rect(Y.line, -LINE / 2, LINE / 2, -W + LINE / 2, W - LINE / 2, WHITE);
  s.arc(0, 0, 1.8, 0, Math.PI * 2, 32);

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
    s.rect(Y.paint, k0, k1, -KEY_HALF, KEY_HALF, theme.courtSurround);
    const inner = span(LINE / 2, KEY + LINE / 2);
    for (const v of [-KEY_HALF, KEY_HALF]) s.rect(Y.line, ...inner, v - LINE / 2, v + LINE / 2, WHITE);
    const [f0, f1] = span(KEY - LINE / 2, KEY + LINE / 2);
    s.rect(Y.line, f0, f1, -KEY_HALF + LINE / 2, KEY_HALF - LINE / 2, WHITE);

    // Към центъра на игрището: 180° при десния кош, 0° при левия.
    const inward = side > 0 ? Math.PI : 0;
    s.arc(u(KEY + LINE / 2), 0, 1.8, inward - Math.PI / 2, inward + Math.PI / 2, 16);
    s.arc(u(HOOP), 0, 1.25, inward - Math.PI / 2, inward + Math.PI / 2, 12);
    const corner = span(LINE / 2, HOOP + straight);
    for (const v of [-CORNER, CORNER]) s.rect(Y.line, ...corner, v - LINE / 2, v + LINE / 2, WHITE);
    const half = Math.acos(straight / THREE);
    s.arc(u(HOOP), 0, THREE, inward - half, inward + half, 40);
    hoop(theme.primary, s, g, u, HOOP);
  }
  sideline(s, g, theme.led, W + 1.5, 4.2);
}

function hoop(pad: string, s: Pen, g: Pen, u: (fromBaseline: number) => number, center: number): void {
  const RIM = 3.05;
  const BOARD = 1.2;
  // Стойка зад крайната линия и рамо напред до таблото.
  s.use(Mat.Plastic);
  s.box(u(-2.6), 0.42, 0, 1.5, 0.8, 1.1, pad);
  s.box(u(-2.6), 0.86, 0, 1.3, 0.08, 0.9, DARK);
  s.box(u(-1.8), 1.0, 0, 0.12, 1.9, 0.7, pad);
  s.use(Mat.Metal);
  s.bar([u(-2.3), 0.9, 0], [u(-0.5), 3.1, 0], 0.22, METAL);
  s.bar([u(-0.55), 3.05, 0], [u(BOARD - 0.08), 3.2, 0], 0.18, METAL);
  s.bar([u(-2.9), 0.9, 0], [u(-0.6), 3.45, 0], 0.09, METAL);

  // Стъклено табло 1,80 × 1,05 м: рисува се само рамката, през него се вижда.
  const bottom = 2.9;
  const top = bottom + 1.05;
  const b = u(BOARD);
  const rect = (pen: Pen, v: number, y0: number, y1: number, w: number, color: string) => {
    for (const y of [y0, y1]) pen.bar([b, y, -v], [b, y, v], w, color);
    for (const e of [-v, v]) pen.bar([b, y0, e], [b, y1, e], w, color);
  };
  rect(g, 0.9, bottom, top, 0.06, '#e9edf2');
  rect(g, 0.295, RIM, RIM + 0.45, 0.045, '#e9edf2');
  s.use(Mat.Plastic);
  s.box(b, bottom - 0.05, 0, 0.09, 0.09, 1.86, pad);

  const r = 0.225;
  const n = 14;
  const c = u(center);
  const p = (i: number, k: number, y: number): P3 => {
    const a = (i / n) * Math.PI * 2;
    return [c + Math.cos(a) * k, y, Math.sin(a) * k];
  };
  s.use(Mat.Metal);
  s.bar([b, RIM - 0.02, 0], [c + (b - c) * (r / Math.abs(b - c)), RIM - 0.02, 0], 0.1, '#e2571e');
  for (let i = 0; i < n; i++) {
    g.bar(p(i, r, RIM), p(i + 1, r, RIM), 0.03, '#f0622a');
    // Мрежа: кръстосани нишки, които се стесняват надолу.
    s.use(Mat.Fabric);
    for (const turn of [-1, 1]) {
      s.bar(p(i, r, RIM), p(i + turn * 0.9, 0.17, RIM - 0.22), 0.012, WHITE);
      s.bar(p(i + turn * 0.9, 0.17, RIM - 0.22), p(i + turn * 1.6, 0.13, RIM - 0.42), 0.012, WHITE);
    }
  }
}

function volleyball({ theme }: Venue, s: Pen, g: Pen): void {
  const L = COURTS.volleyball.length / 2;
  const W = COURTS.volleyball.width / 2;
  const ATTACK = 3;
  s.use(Mat.Rubber).rect(Y.surround, -L - 6, L + 6, -W - 4, W + 4, theme.courtSurround);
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

  s.use(Mat.Metal);
  const TOP = 2.43;
  const BOTTOM = TOP - 1;
  const HALF = 4.75;
  const POST = W + 1;
  for (const side of [-1, 1]) {
    const v = side * POST;
    s.box(0, TOP / 2 + 0.06, v, 0.2, TOP + 0.12, 0.2, theme.primary);
    s.box(0, 0.05, v, 0.7, 0.1, 0.7, DARK);
    for (const y of [TOP - 0.03, BOTTOM + 0.03]) s.bar([0, y, side * HALF], [0, y, v], 0.025, METAL);
    // Антени на червено-бели сегменти, 80 см над мрежата.
    for (let i = 0; i < 9; i++) {
      const y = BOTTOM + i * 0.2;
      g.bar([0.03, y, side * W], [0.03, y + 0.2, side * W], 0.03, i % 2 ? WHITE : '#e0202c');
    }
    s.sheet([-0.02, BOTTOM, side * W], [-0.02, BOTTOM, side * (W - 0.05)], [-0.02, TOP, side * (W - 0.05)], [-0.02, TOP, side * W], WHITE);
  }
  // Лентите са най-видимата част от мрежата отдалеч, затова светят сами.
  g.sheet([0, TOP - 0.07, -HALF], [0, TOP - 0.07, HALF], [0, TOP, HALF], [0, TOP, -HALF], '#e9e7e1');
  g.sheet([0, BOTTOM, -HALF], [0, BOTTOM, HALF], [0, BOTTOM + 0.05, HALF], [0, BOTTOM + 0.05, -HALF], '#b9b7b2');
  const thread = 0.007;
  const COLS = 62;
  for (let i = 0; i <= COLS; i++) {
    const v = -HALF + (i * 2 * HALF) / COLS;
    s.sheet([0, BOTTOM + 0.05, v - thread], [0, BOTTOM + 0.05, v + thread], [0, TOP - 0.07, v + thread], [0, TOP - 0.07, v - thread], '#a9a8ab');
  }
  for (let i = 1; i < 6; i++) {
    const y = BOTTOM + 0.05 + (i * 0.88) / 6;
    s.sheet([0, y - thread, -HALF], [0, y - thread, HALF], [0, y + thread, HALF], [0, y + thread, -HALF], '#a9a8ab');
  }

  // Първият съдия стои срещу масата, на около 50 см над горния ръб на мрежата.
  const ref = -(POST + 0.75);
  for (const [du, dv] of [[-1, -1], [-1, 1], [1, -1], [1, 1]] as const)
    s.bar([du * 0.42, 0, ref + dv * 0.42], [du * 0.3, 1.5, ref + dv * 0.3], 0.06, METAL);
  s.box(0, 1.53, ref, 0.75, 0.07, 0.75, DARK);
  s.box(0, 2.05, ref + 0.32, 0.7, 0.9, 0.08, theme.primary);
  for (const du of [-0.33, 0.33]) s.bar([du, 1.55, ref - 0.33], [du, 2.5, ref - 0.33], 0.045, METAL);
  s.bar([-0.33, 2.5, ref - 0.33], [0.33, 2.5, ref - 0.33], 0.045, METAL);
  for (let i = 1; i < 5; i++) s.box(0, i * 0.3, ref - 0.42 + i * 0.024, 0.66, 0.04, 0.06, METAL);

  sideline(s, g, theme.led, W + 3.1, 4.8);
}

/** Маса на съдиите и две редици столове за отборите до едната дълга страна. */
function sideline(s: Pen, g: Pen, accent: string, v: number, benchFrom: number): void {
  s.use(Mat.Plastic);
  s.box(0, 0.4, v, 5.4, 0.76, 0.5, DARK);
  s.box(0, 0.8, v + 0.05, 5.6, 0.05, 0.75, '#3a3c45');
  g.sheet([-2.6, 0.12, v - 0.27], [2.6, 0.12, v - 0.27], [2.6, 0.17, v - 0.27], [-2.6, 0.17, v - 0.27], accent);
  for (const u of [-1.6, -0.4, 0.4, 1.6]) s.box(u, 0.97, v + 0.1, 0.42, 0.28, 0.04, '#0f1014');
  for (const u of [-2, -1, 0, 1, 2]) chair(s, u, v + 0.75);
  for (const side of [-1, 1]) for (let i = 0; i < 10; i++) chair(s, side * (benchFrom + i * 0.62), v + 0.3);
}

function chair(s: Pen, u: number, v: number): void {
  s.box(u, 0.24, v, 0.46, 0.44, 0.44, '#2a2c34');
  s.box(u, 0.68, v + 0.2, 0.46, 0.46, 0.06, '#363944');
}

function ring({ theme }: Venue, s: Pen): void {
  const H = 1;
  const R = COURTS.ring.length / 2;
  const EDGE = R + 0.85;
  s.use(Mat.Rubber).rect(Y.surround, -6, 6, -6, 6, theme.courtSurround);

  s.use(Mat.Fabric);
  // Подиум: тъмна пола, лента в основния цвят по ръба, светло платно.
  s.box(0, H / 2, 0, 2 * EDGE, H - 0.04, 2 * EDGE, '#202229');
  for (const side of [-1, 1]) {
    s.box(side * (EDGE + 0.02), H - 0.15, 0, 0.04, 0.26, 2 * EDGE + 0.08, theme.primary);
    s.box(0, H - 0.15, side * (EDGE + 0.02), 2 * EDGE, 0.26, 0.04, theme.primary);
  }
  s.rect(H, -EDGE, EDGE, -EDGE, EDGE, '#7b808b');
  s.rect(H + 0.02, -R - 0.12, R + 0.12, -R - 0.12, R + 0.12, '#b9bbbc');
  s.rect(H + 0.04, -0.9, 0.9, -0.9, 0.9, '#a9acaf');

  s.use(Mat.Plastic);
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
    s.box(cu * POST, H + 0.74, cv * POST, 0.13, 1.48, 0.13, '#5b5f6a', Math.PI / 4);
    s.use(Mat.Plastic);
    // Възглавница в цвета на ъгъла, обърната към средата на ринга.
    s.box(cu * (R - 0.02), H + 0.85, cv * (R - 0.02), 0.3, 1.12, 0.12, color, cu * cv > 0 ? Math.PI / 4 : -Math.PI / 4);
    for (const [y] of ROPES) s.bar([cu * R, H + y, cv * R], [cu * POST, H + y, cv * POST], 0.04, METAL);
  }
  for (const [y, color] of ROPES)
    for (const side of [-1, 1]) {
      s.bar([-R, H + y, side * R], [R, H + y, side * R], 0.045, color);
      s.bar([side * R, H + y, -R], [side * R, H + y, R], 0.045, color);
    }
  // Вертикални връзки между въжетата, по две на страна.
  for (const side of [-1, 1])
    for (const k of [-R / 3, R / 3]) {
      s.bar([k, H + 0.4, side * R], [k, H + 1.3, side * R], 0.025, '#d5d3cd');
      s.bar([side * R, H + 0.4, k], [side * R, H + 1.3, k], 0.025, '#d5d3cd');
    }

  for (const side of [-1, 1])
    for (let i = 0; i < 4; i++) {
      const h = H - 0.2 * (i + 1);
      s.box(side * (R - 0.1), h / 2, side * (EDGE + 0.2 + i * 0.28), 1.3, h, 0.28, i % 2 ? '#4a4e59' : '#3b3e48');
    }

  // Маси за съдиите: по една от три страни.
  const table = EDGE + 1;
  for (const [u, v, turned] of [[0, table, false], [table, 0, true], [-table, 0, true]] as const) {
    const [du, dv] = turned ? [0.6, 2.4] : [2.4, 0.6];
    s.box(u, 0.38, v, du, 0.72, dv, DARK);
    s.box(u, 0.76, v, du + 0.1, 0.05, dv + 0.1, '#3a3c45');
  }
}
