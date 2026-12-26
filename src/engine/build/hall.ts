import { Group, Mesh } from 'three';
import type { Pt, Venue } from '../../schema';
import { mix, dist, type SeatMap } from '../../seatmap';
import type { Disposer } from '../core/disposer';
import type { Materials } from '../core/Materials';
import { blend, boundsOf, shade, spanAt } from '../core/math';
import { Geo, Mat, type Ao, type P3 } from './geo';

const v = (p: Pt, y: number): P3 => [p[0], y, p[1]];

/** Цветът на LED лентите: основният LED цвят, малко избелен. */
const strip = (venue: Venue) => blend(venue.theme.led, '#ffffff', 0.23);

/** Пръстените с еднаква посока на обхождане, за да гледат стените навътре при всяка зала. */
function rings(venue: Venue) {
  const { front, back, outer, rim } = venue.shell;
  let area = 0;
  outer.forEach((p, i) => {
    const q = outer[(i + 1) % outer.length]!;
    area += p[0] * q[1] - q[0] * p[1];
  });
  const fix = <T>(a: readonly T[]): T[] => (area < 0 ? [...a].reverse() : [...a]);
  return { front: fix(front), back: fix(back), outer: fix(outer), rim: fix(rim) };
}

/** Корпусът на залата. Не зависи от събитието, затова се пази при смяна на режима. */
export function* buildHall(venue: Venue, mats: Materials, owner: Disposer): Generator<void, { group: Group; inside: Mesh }, void> {
  const { shell, theme, floor } = venue;
  const R = rings(venue);
  const n = R.outer.length;
  const c = boundsOf(R.outer);
  const grow = (p: Pt, k: number): Pt => [c.cx + (p[0] - c.cx) * k, c.cz + (p[1] - c.cz) * k];
  const g = new Geo();
  const glow = new Geo();
  const at = (a: readonly Pt[], i: number) => a[i % n]!;

  // Под трибуните подът е по-тъмен и малко по-ниско.
  g.use(Mat.Concrete, 0.5);
  for (let i = 1; i < n - 1; i++)
    g.quad(v(R.outer[0]!, -0.03), v(R.outer[i]!, -0.03), v(R.outer[i + 1]!, -0.03), v(R.outer[i + 1]!, -0.03), shade(theme.floor, 0.6), true);
  const [x, z] = floor.center;
  const [hw, hd] = [floor.width / 2, floor.depth / 2];
  g.use(Mat.Rubber).quad([x - hw, 0, z + hd], [x + hw, 0, z + hd], [x + hw, 0, z - hd], [x - hw, 0, z - hd], theme.floor);

  const { frontWall, concourse, roof, flare } = shell;
  // Стените потъмняват към ъгъла с пода, а под тавана и зад последния ред няма откъде да дойде светлина.
  const [foot, top]: [Ao, Ao] = [[0.45, 0.45, 1, 1], [0.75, 0.75, 0.4, 0.4]];
  for (let i = 0; i < n; i++) {
    const [f, F, b, B, o, O] = [at(R.front, i), at(R.front, i + 1), at(R.back, i), at(R.back, i + 1), at(R.outer, i), at(R.outer, i + 1)];
    const [y, Y] = [R.rim[i]!, R.rim[(i + 1) % n]!];
    g.use(Mat.Paint);
    g.quad(v(f, 0), v(F, 0), v(F, frontWall), v(f, frontWall), theme.wall, false, foot);
    g.quad(v(F, 0), v(f, 0), v(f, frontWall), v(F, frontWall), theme.wall, false, foot);
    const [s, S] = [grow(f, 0.997), grow(F, 0.997)];
    glow.power(3).quad(v(s, frontWall - 0.35), v(S, frontWall - 0.35), v(S, frontWall - 0.05), v(s, frontWall - 0.05), strip(venue));
    g.use(Mat.Concrete);
    g.quad(v(b, concourse), v(B, concourse), v(O, concourse), v(o, concourse), shade(theme.wall, 0.785), true, [0.8, 0.8, 0.4, 0.4]);
    g.quad(v(b, concourse), v(B, concourse), v(O, concourse), v(o, concourse), shade(theme.wall, 0.785));
    g.use(Mat.Paint);
    g.quad(v(o, concourse), v(O, concourse), v(O, roof), v(o, roof), shade(theme.wall, 0.743), false, top);
    g.use(Mat.Paint, 0.4).quad(v(o, 0), v(O, 0), v(O, concourse), v(o, concourse), shade(theme.wall, 0.5));

    // Фасада: редуващи се панели, светещ корниз и вертикални ленти с различна височина.
    glow.power(1).quad(v(grow(O, flare), 0), v(grow(o, flare), 0), v(o, y), v(O, Y), shade(theme.wall, i % 2 ? 0.58 : 0.73));
    // Малко пред стената, иначе светлите точки пробиват през шева ѝ навътре.
    glow.power(1.5).quad(v(grow(o, 1.004), y), v(grow(O, 1.004), Y), v(grow(O, 1.012), Y), v(grow(o, 1.012), y), '#fff3e4');
    glow.power(1.3);
    const w = dist(o, O);
    const m = Math.round(w / 3);
    const [dx, dz] = [((O[0] - o[0]) / w) * 0.12, ((O[1] - o[1]) / w) * 0.12];
    for (let k = 1; k < m; k++) {
      const t = k / m;
      const h = 0.3 + (0.6 * ((k * 7) % 5)) / 5;
      const low = mix(grow(o, flare), grow(O, flare), t);
      const p = grow(low, 1.004);
      const q = grow(mix(low, mix(o, O, t), h), 1.004);
      const top = (y + (Y - y) * t) * h;
      glow.quad([p[0] - dx, 0.2, p[1] - dz], [p[0] + dx, 0.2, p[1] + dz], [q[0] + dx, top, q[1] + dz], [q[0] - dx, top, q[1] - dz], k % 3 ? '#8f6a48' : theme.primary);
    }
  }
  // Таванът гледа надолу: отгоре не се вижда и залата остава отворена за общия изглед.
  g.use(Mat.Paint, 0.7);
  for (let i = 1; i < n - 1; i++)
    g.quad(v(R.outer[0]!, roof), v(R.outer[i]!, roof), v(R.outer[i + 1]!, roof), v(R.outer[i + 1]!, roof), shade(theme.wall, 0.38));
  yield;

  const group = new Group();
  const mesh = (geo: Geo, mat: Mesh['material'], order: number) => {
    const m = new Mesh(owner.add(geo.build()), mat);
    m.renderOrder = order;
    group.add(m);
    return m;
  };
  mesh(g, mats.solid, 2);
  mesh(glow, mats.glow, 3);
  yield;
  const inside = mesh(shell.trusses ? trusses(venue, R.outer) : new Geo(), mats.solid, 2);
  return { group, inside };
}

/** Ферми под покрива: главните са през 9 м по дългата ос, изрязани по стените. */
function trusses(venue: Venue, outer: readonly Pt[]): Geo {
  const g = new Geo().use(Mat.Metal);
  const b = boundsOf(outer);
  const { roof } = venue.shell;
  const metal = '#6a6574';
  const alongX = b.x1 - b.x0 >= b.z1 - b.z0;
  const [lo, hi, mid] = alongX ? [b.x0, b.x1, b.cx] : [b.z0, b.z1, b.cz];
  const [clo, chi, cmid] = alongX ? [b.z0, b.z1, b.cz] : [b.x0, b.x1, b.cx];
  // u по дългата ос, w напречно
  const bar = (u: number, y: number, w: number, du: number, h: number, dw: number) =>
    alongX ? g.box(u, y, w, du, h, dw, metal) : g.box(w, y, u, dw, h, du, metal);
  const k = Math.floor((hi - lo) / 2 / 9 - 0.05);
  for (let i = -k; i <= k; i++) {
    const u = mid + i * 9;
    const s = spanAt(outer, alongX ? 0 : 1, u);
    if (!s) continue;
    const [c, len] = [(s[0] + s[1]) / 2, s[1] - s[0]];
    bar(u, roof - 1.4, c, 0.35, 0.35, len);
    bar(u, roof - 2.8, c, 0.25, 0.25, len);
    for (let j = Math.ceil((s[0] - cmid) / 6); cmid + j * 6 < s[1]; j++) bar(u, roof - 2.1, cmid + j * 6, 0.16, 1.3, 0.16);
  }
  const m = Math.floor((chi - clo) / 2 / 12);
  for (let i = -m; i <= m; i++) {
    const w = cmid + i * 12;
    const s = spanAt(outer, alongX ? 1 : 0, w);
    if (s) bar((s[0] + s[1]) / 2, roof - 1.4, w, s[1] - s[0], 0.3, 0.3);
  }
  return g;
}

/** Стъпалата под седалките. Зависят от това кои сектори са затворени. */
export function* buildSteps(venue: Venue, map: SeatMap, open: readonly boolean[], g: Geo, glow: Geo): Generator<void, void, void> {
  const { steps } = venue.theme;
  const { frontWall } = venue.shell;
  for (const s of map.sectors) {
    const { baseHeight: h0, rise, ledFascia } = s.def;
    const [a, b, c, d] = s.def.shape.points;
    const k = open[s.index] ? 1 : 0.395;
    const [tread, riser, lip, side] = [shade(steps, k), shade(steps, 0.71 * k), shade(steps, 0.835 * k), shade(steps, 0.5 * k)];
    const f: P3 = [s.facing[0], 0, s.facing[1]];
    const rows = s.rows.length;
    if (h0 > 0 || s.top > h0) {
      // Страните на трибуната: наляво и надясно, гледано от нея към терена.
      // Ако трибуната стъпва върху бордовата стена, челото ѝ не бива да скрива LED лентата там.
      const chin = Math.abs(h0 - frontWall) < 0.3 ? 0.04 : h0 < 1.6 ? h0 : 0.6;
      const ab: P3 = [a[0] - b[0] + d[0] - c[0], 0, a[1] - b[1] + d[1] - c[1]];
      const ba: P3 = [-ab[0], 0, -ab[2]];
      // Когато първият ред е на самия под, стъпало под него няма.
      for (let r = h0 > 0 ? 0 : 1; r < rows; r++) {
        const y = h0 + rise * r;
        const [l, e, L, E] = [mix(a, d, r / rows), mix(b, c, r / rows), mix(a, d, (r + 1) / rows), mix(b, c, (r + 1) / rows)];
        const y0 = r ? y - rise : h0 - chin;
        g.use(Mat.Concrete);
        // Сянка в ъгъла под следващото стъпало и под столовете.
        facing(g, [0, 1, 0], v(l, y), v(e, y), v(E, y), v(L, y), tread, [0.9, 0.9, 0.4, 0.4]);
        facing(g, f, v(l, y0), v(e, y0), v(e, y), v(l, y), r ? riser : lip, [0.4, 0.4, 0.85, 0.85]);
        facing(g, ab, v(l, y - 0.6), v(L, y - 0.6 + rise), v(L, y), v(l, y), side);
        facing(g, ba, v(e, y - 0.6), v(E, y - 0.6 + rise), v(E, y), v(e, y), side);
      }
      const y1 = s.top;
      g.ao = 0.5;
      facing(g, [0, -1, 0], v(a, h0 - 0.6), v(b, h0 - 0.6), v(c, y1 - 0.6 + rise), v(d, y1 - 0.6 + rise), side);
    }
    if (ledFascia) {
      const p = (q: Pt, y: number): P3 => [q[0] + f[0] * 0.05, y, q[1] + f[2] * 0.05];
      glow.power(open[s.index] ? 3 : 1).quad(p(a, h0 - 0.5), p(b, h0 - 0.5), p(b, h0 - 0.3), p(a, h0 - 0.3), shade(strip(venue), open[s.index] ? 1 : 0.23));
    }
    yield;
  }
}

/** Четириъгълник, обърнат към зададената посока, независимо от реда на върховете. */
function facing(g: Geo, to: P3, a: P3, b: P3, c: P3, d: P3, color: string, ao?: Ao): void {
  const u = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
  const w = [d[0] - b[0], d[1] - b[1], d[2] - b[2]] as const;
  const dot =
    (u[1] * w[2] - u[2] * w[1]) * to[0] + (u[2] * w[0] - u[0] * w[2]) * to[1] + (u[0] * w[1] - u[1] * w[0]) * to[2];
  g.quad(a, b, c, d, color, dot < 0, ao);
}
