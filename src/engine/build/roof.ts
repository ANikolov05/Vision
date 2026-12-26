import type { Mode, Venue } from '../../schema';
import type { Disposer } from '../core/disposer';
import { lampGrid } from '../core/Lights';
import type { Materials } from '../core/Materials';
import { boundsOf, shade, spanAt } from '../core/math';
import { Geo, Mat, Side, type P3 } from './geo';
import { ALWAYS, within, type Range, type Reach } from './reach';

const STEEL = '#777a86';
const DARK = '#24262d';
/** Подробностите под покрива са за средно и високо ниво. */
const FINE: Range = [0, 0, Infinity, Infinity];

/** Местни оси: u по дългата страна на залата, w напречно. */
function frame(venue: Venue) {
  const { outer, roof } = venue.shell;
  const b = boundsOf(outer);
  const alongX = b.x1 - b.x0 >= b.z1 - b.z0;
  const [lo, hi, mid] = alongX ? [b.x0, b.x1, b.cx] : [b.z0, b.z1, b.cz];
  const [clo, chi, cmid] = alongX ? [b.z0, b.z1, b.cz] : [b.x0, b.x1, b.cx];
  const at = (u: number, y: number, w: number): P3 => (alongX ? [u, y, w] : [w, y, u]);
  /** Отрязъкът от стена до стена: `across` върви по w при дадено u, `down` по u при дадено w. */
  const across = (u: number) => spanAt(outer, alongX ? 0 : 1, u);
  const down = (w: number) => spanAt(outer, alongX ? 1 : 0, w);
  return { alongX, lo, hi, mid, clo, chi, cmid, at, across, down, roof };
}

/** Най-ниската кота, на която може да виси нещо: над главите на най-горния ред. */
const clearance = (venue: Venue): number =>
  Math.max(4, ...venue.sectors.map((s) => s.baseHeight + s.rise * (s.shape.kind === 'seats' ? s.shape.rows - 1 : 0))) + 3.4;

/** Плосък Warren: диагонали между горен и долен пояс, по два на поле. */
function web(g: Geo, from: number, to: number, panel: number, top: (k: number) => P3, low: (k: number) => P3, r: number): void {
  const n = Math.max(1, Math.round((to - from) / panel));
  const step = (to - from) / n;
  for (let i = 0; i < n; i++) {
    const k = from + i * step;
    const m = low(k + step / 2);
    g.tube(top(k), m, r, 3, STEEL).tube(m, top(k + step), r, 3, STEEL);
  }
}

/** Покривът отвътре: ферми, столици, въздуховоди, пасарели, тръби. Отгоре не се рисува. */
export function* buildRoof(venue: Venue, mats: Materials, owner: Disposer): Generator<void, Reach[], void> {
  const F = frame(venue);
  const { roof } = F;
  // Едрото е за всяко ниво, `fine` само за средно и високо.
  const main = new Geo().use(Mat.Metal);
  const fine = new Geo().use(Mat.Metal);
  const TOP = roof - 0.5;
  const LOW = roof - 2.8;
  const HALF = 0.85;

  // Главни пространствени ферми през 9 м: два горни пояса и един долен.
  const k = Math.floor((F.hi - F.lo) / 2 / 9 - 0.05);
  for (let i = -k; i <= k; i++) {
    const u = F.mid + i * 9;
    const s = F.across(u);
    if (!s || s[1] - s[0] < 6) continue;
    const [a, b] = [s[0] + 0.3, s[1] - 0.3];
    for (const side of [-HALF, HALF]) main.tube(F.at(u + side, TOP, a), F.at(u + side, TOP, b), 0.12, 4, STEEL);
    main.tube(F.at(u, LOW, a), F.at(u, LOW, b), 0.14, 5, STEEL);
    web(main, a, b, 3, (w) => F.at(u - HALF, TOP, w), (w) => F.at(u, LOW, w), 0.055);
    web(fine, a, b, 3, (w) => F.at(u + HALF, TOP, w), (w) => F.at(u, LOW, w), 0.055);
    const n = Math.round((b - a) / 3);
    for (let j = 0; j <= n; j++) {
      const w = a + ((b - a) * j) / n;
      fine.tube(F.at(u - HALF, TOP, w), F.at(u + HALF, TOP, w), 0.04, 3, STEEL);
    }
    yield;
  }
  // Надлъжни връзки през 12 м.
  const m = Math.floor((F.chi - F.clo) / 2 / 12);
  for (let i = -m; i <= m; i++) {
    const w = F.cmid + i * 12;
    const s = F.down(w);
    if (!s) continue;
    const [a, b] = [s[0] + 0.3, s[1] - 0.3];
    main.tube(F.at(a, TOP - 0.25, w), F.at(b, TOP - 0.25, w), 0.09, 4, STEEL);
    main.tube(F.at(a, LOW + 0.2, w), F.at(b, LOW + 0.2, w), 0.09, 4, STEEL);
    web(fine, a, b, 4.5, (u) => F.at(u, TOP - 0.25, w), (u) => F.at(u, LOW + 0.2, w), 0.05);
  }
  yield;
  // Столици под ламарината: виждат се само долната им страна и двете лица.
  const box = (g: Geo, u: number, y: number, w: number, du: number, h: number, dw: number, color: string, sides: number = Side.All ^ Side.Top) =>
    F.alongX ? g.box(...F.at(u, y, w), du, h, dw, color, 0, sides) : g.box(...F.at(u, y, w), dw, h, du, color, 0, sides);
  const rib = shade(venue.theme.wall, 0.55);
  main.use(Mat.Metal, 0.7);
  for (let w = Math.ceil((F.clo + 1) / 3) * 3; w < F.chi; w += 3) {
    const s = F.down(w);
    if (s) box(main, (s[0] + s[1]) / 2, roof - 0.16, w, s[1] - s[0], 0.24, 0.12, rib);
  }

  const floor = clearance(venue);
  const half = (F.chi - F.clo) / 2;
  // Окаченото под фермите: само ако залата е достатъчно висока.
  const HANG = LOW - 0.75;
  if (HANG - 0.6 > floor) {
    for (const side of [-1, 1]) {
      // Кръгъл въздуховод с фланци и решетки, на въжета от фермите.
      const w = F.cmid + side * half * 0.58;
      const s = F.down(w);
      if (s) {
        const [a, b] = [s[0] + 5, s[1] - 5];
        const R = 0.48;
        main.use(Mat.Metal).tube(F.at(a, HANG, w), F.at(b, HANG, w), R, 12, '#9a9da6');
        fine.use(Mat.Metal);
        for (let u = a; u <= b; u += 4.5) {
          fine.tube(F.at(u - 0.05, HANG, w), F.at(u + 0.05, HANG, w), R + 0.045, 12, '#7f828c');
          fine.tube(F.at(u, HANG + R * 0.6, w - R * 0.8), F.at(u, LOW + 0.1, w - R * 0.8), 0.012, 3, DARK);
          fine.tube(F.at(u, HANG + R * 0.6, w + R * 0.8), F.at(u, LOW + 0.1, w + R * 0.8), 0.012, 3, DARK);
          box(fine, u + 2.25, HANG - R * 0.88, w - side * 0.24, 1.3, 0.16, 0.34, DARK);
        }
      }
      // Пасарела за техниците с парапет.
      const c = F.cmid + side * half * 0.3;
      const t = F.down(c);
      if (t) {
        const [a, b] = [t[0] + 2, t[1] - 2];
        const y = LOW - 0.35;
        box(main, (a + b) / 2, y, c, b - a, 0.1, 0.8, '#3a3d46');
        fine.use(Mat.Metal);
        for (const e of [-0.4, 0.4]) {
          fine.tube(F.at(a, y + 1.05, c + e), F.at(b, y + 1.05, c + e), 0.022, 4, STEEL);
          fine.tube(F.at(a, y + 0.55, c + e), F.at(b, y + 0.55, c + e), 0.014, 3, STEEL);
          for (let u = a; u <= b; u += 3) fine.tube(F.at(u, y, c + e), F.at(u, y + 1.05, c + e), 0.018, 3, STEEL);
        }
      }
      yield;
    }
  }
  // Спринклерни тръби и кабелни скари между фермите.
  for (let i = 0; F.cmid + i * 3.4 < F.chi - 2; i++)
    for (const side of i ? [-1, 1] : [1]) {
      const w = F.cmid + side * (i * 3.4 + 1.1);
      const s = F.down(w);
      if (!s) continue;
      if (i % 3 === 2) box(fine.use(Mat.Metal), (s[0] + s[1]) / 2, TOP - 0.55, w, s[1] - s[0] - 1, 0.09, 0.32, '#4d5059');
      else fine.use(Mat.Paint).tube(F.at(s[0] + 0.5, TOP - 0.42, w), F.at(s[1] - 0.5, TOP - 0.42, w), 0.035, 4, '#6b3531');
    }
  // Акустични пана, окачени между фермите.
  fine.use(Mat.Fabric, 0.8);
  for (let i = -k; i < k; i++) {
    const u = F.mid + i * 9 + 4.5;
    const s = F.across(u);
    if (!s) continue;
    for (let w = s[0] + 2.4; w < s[1] - 2; w += 3) {
      const l = F.at(u, roof - 1.35, w);
      if (F.alongX) fine.box(...l, 4.8, 1, 0.07, '#33353d', 0, Side.All ^ Side.Top);
      else fine.box(...l, 0.07, 1, 4.8, '#33353d', 0, Side.All ^ Side.Top);
    }
  }
  yield;
  // Щом камерата се изравни с най-ниското, то би застанало пред нея.
  const below = HANG - 1;
  return [...within(main, mats, owner, ALWAYS, below), ...within(fine, mats, owner, FINE, below)];
}

/** Прожекторите над игрището: точно където ги смята core/Lights.ts, за да съвпадат с отраженията по пода. */
export function buildLamps(venue: Venue, mode: Exclude<Mode, 'concert'>, mats: Materials, owner: Disposer): Reach[] {
  const { spots, height, lamp } = lampGrid(venue, mode);
  const { roof } = venue.shell;
  const g = new Geo();
  const [w, d] = [lamp[0] * 2, lamp[1] * 2];
  const top = Math.max(height + 0.6, roof - 3);
  for (const [x, z] of spots) {
    // Корпус с ребра отгоре и светещо лице, разделено на модули.
    g.use(Mat.Metal, 0.8).box(x, height + 0.17, z, w + 0.1, 0.26, d + 0.1, '#2b2d34', 0, Side.All ^ Side.Bottom);
    const face = (x0: number, x1: number, z0: number, z1: number, y: number, color: string) =>
      g.quad([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], color);
    g.use(Mat.Gloss);
    face(x - w / 2 - 0.05, x + w / 2 + 0.05, z - d / 2 - 0.05, z + d / 2 + 0.05, height + 0.04, '#1b1c21');
    g.lamp(9);
    for (const i of [-1, 1])
      for (const j of [-1, 1]) {
        const [cx, cz] = [x + (i * w) / 4, z + (j * d) / 4];
        const [hx, hz] = [w / 4 - 0.035, d / 4 - 0.035];
        face(cx - hx, cx + hx, cz - hz, cz + hz, height, '#fff6e6');
      }
    g.use(Mat.Metal);
    for (const i of [-1, 1]) g.tube([x + (i * w) / 2.6, height + 0.28, z], [x + (i * w) / 2.6, top, z], 0.014, 3, STEEL);
  }
  // Носещите тръби, по една на ред лампи.
  const rows = new Map<number, number[]>();
  for (const [x, z] of spots) rows.set(z, [...(rows.get(z) ?? []), x]);
  for (const [z, xs] of rows) g.tube([Math.min(...xs) - 0.9, height + 0.36, z], [Math.max(...xs) + 0.9, height + 0.36, z], 0.04, 4, STEEL);
  return within(g, mats, owner, ALWAYS, height - 0.6);
}
