import { Group, Mesh, type Object3D } from 'three';
import type { Pt, Sector, Venue } from '../../schema';
import { mix, dist } from '../../seatmap';
import type { Disposer } from '../core/disposer';
import type { Materials } from '../core/Materials';
import { boundsOf, insideRing, shade } from '../core/math';
import { Geo, Mat, type Ao, type P3 } from './geo';
import { buildRoof } from './roof';
import { strip } from './stands';

export { buildSteps } from './stands';

const v = (p: Pt, y: number): P3 => [p[0], y, p[1]];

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
export function* buildHall(venue: Venue, mats: Materials, owner: Disposer): Generator<void, { group: Group; inside: Object3D }, void> {
  const { shell, theme } = venue;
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
  yield* floorPlan(venue, g);

  const { frontWall, concourse, roof, flare } = shell;
  // Стените потъмняват към ъгъла с пода, а под тавана и зад последния ред няма откъде да дойде светлина.
  const [foot, top]: [Ao, Ao] = [[0.3, 0.3, 1, 1], [0.8, 0.8, 0.6, 0.6]];
  for (let i = 0; i < n; i++) {
    const [f, F, b, B, o, O] = [at(R.front, i), at(R.front, i + 1), at(R.back, i), at(R.back, i + 1), at(R.outer, i), at(R.outer, i + 1)];
    const [y, Y] = [R.rim[i]!, R.rim[(i + 1) % n]!];
    g.use(Mat.Panel);
    g.quad(v(f, 0), v(F, 0), v(F, frontWall), v(f, frontWall), theme.wall, false, foot);
    g.quad(v(F, 0), v(f, 0), v(f, frontWall), v(F, frontWall), theme.wall, false, foot);
    // Горният край на бордовата стена: бетонна шапка до първия ред зад нея.
    const [t, T] = [mix(f, b, 0.6 / (dist(f, b) || 1)), mix(F, B, 0.6 / (dist(F, B) || 1))];
    g.use(Mat.Concrete).facing([0, 1, 0], v(f, frontWall - 0.015), v(F, frontWall - 0.015), v(T, frontWall - 0.015), v(t, frontWall - 0.015), shade(theme.steps, 0.8), [1, 1, 0.5, 0.5]);
    const [s, S] = [grow(f, 0.997), grow(F, 0.997)];
    glow.power(-3.4).quad(v(s, frontWall - 0.35), v(S, frontWall - 0.35), v(S, frontWall - 0.05), v(s, frontWall - 0.05), strip(venue));
    // Стената между последния среден ред и обхода, и самият обход.
    g.use(Mat.Panel).quad(v(b, Math.max(0, concourse - 4)), v(B, Math.max(0, concourse - 4)), v(B, concourse), v(b, concourse), shade(theme.wall, 0.8), false, [0.2, 0.2, 0.8, 0.8]);
    g.use(Mat.Floor).quad(v(b, concourse), v(B, concourse), v(O, concourse), v(o, concourse), shade(theme.wall, 1.15), true, [1, 1, 0.5, 0.5]);
    g.use(Mat.Paint).quad(v(o, concourse), v(O, concourse), v(O, roof), v(o, roof), shade(theme.wall, 0.743), false, top);
    g.use(Mat.Paint, 0.4).quad(v(o, 0), v(O, 0), v(O, concourse), v(o, concourse), shade(theme.wall, 0.5));
    cladding(venue, g, o, O);
    yield;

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
  g.use(Mat.Deck, 0.75);
  for (let i = 1; i < n - 1; i++)
    g.quad(v(R.outer[0]!, roof), v(R.outer[i]!, roof), v(R.outer[i + 1]!, roof), v(R.outer[i + 1]!, roof), shade(theme.wall, 0.46));
  yield;

  const group = new Group();
  const mesh = (geo: Geo, mat: Mesh['material'], order: number) => {
    const m = new Mesh(owner.add(geo.build()), mat);
    m.renderOrder = order;
    group.add(m);
  };
  mesh(g, mats.solid, 2);
  mesh(glow, mats.glow, 3);
  yield;
  const inside = new Group();
  if (shell.trusses) inside.add(...(yield* buildRoof(venue, mats, owner)));
  group.add(inside);
  return { group, inside };
}

const onFloor = (s: Sector): boolean => !s.layouts && s.baseHeight < 1.6;
const toSegment = (x: number, z: number, a: Pt, b: Pt): number => {
  const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
};
const toRing = (x: number, z: number, ring: readonly Pt[]): number => Math.min(...ring.map((p, i) => toSegment(x, z, p, ring[(i + 1) % ring.length]!)));

/** Излятият под е малко по-светъл от настилките в темата: полираният бетон хваща светлината. */
export const floorTone = (venue: Venue): string => shade(venue.theme.floor, 1.3);

/** Теренът: по-едра решетка, сгъстена до стените и трибуните, където засенчването се сменя бързо. */
function* floorPlan(venue: Venue, g: Geo): Generator<void, void, void> {
  const { floor, shell } = venue;
  const tone = floorTone(venue);
  const low = venue.sectors.filter(onFloor).map((s) => s.shape.points);
  /** Разстояние до най-близката стена; отрицателно под трибуна или извън терена. */
  const open = (x: number, z: number): number => {
    const d = toRing(x, z, shell.front);
    let near = insideRing(shell.front, x, z) ? d : -d;
    for (const p of low) {
      const e = toRing(x, z, p);
      near = Math.min(near, insideRing(p, x, z) ? -e : e);
    }
    return near;
  };
  const cache = new Map<string, number>();
  const ao = (x: number, z: number): number => {
    const key = `${x.toFixed(3)},${z.toFixed(3)}`;
    let a = cache.get(key);
    if (a === undefined) {
      const t = Math.min(1, Math.max(0, (open(x, z) + 0.15) / 2.2));
      cache.set(key, (a = 0.22 + 0.78 * Math.sqrt(t)));
    }
    return a;
  };
  const [x0, z0] = [floor.center[0] - floor.width / 2, floor.center[1] - floor.depth / 2];
  const [nx, nz] = [Math.ceil(floor.width / 4), Math.ceil(floor.depth / 4)];
  const [w, d] = [floor.width / nx, floor.depth / nz];
  g.use(Mat.Floor);
  const cell = (x: number, z: number, cw: number, cd: number) =>
    g.quad([x, 0, z + cd], [x + cw, 0, z + cd], [x + cw, 0, z], [x, 0, z], tone, false, [ao(x, z + cd), ao(x + cw, z + cd), ao(x + cw, z), ao(x, z)]);
  for (let i = 0; i < nx; i++) {
    yield;
    for (let j = 0; j < nz; j++) {
      const [x, z] = [x0 + i * w, z0 + j * d];
      const far = open(x + w / 2, z + d / 2);
      const reach = Math.hypot(w, d) / 2;
      if (far < -reach - 0.3) continue;
      if (far > reach + 2.1) cell(x, z, w, d);
      else for (let k = 0; k < 9; k++) {
        const [cx, cz] = [x + ((k % 3) * w) / 3, z + (Math.floor(k / 3) * d) / 3];
        if (open(cx + w / 6, cz + d / 6) > -reach / 3 - 0.2) cell(cx, cz, w / 3, d / 3);
      }
    }
  }
}

/**
 * Облицовката на външната стена отвътре: пиластри, акустични пана, пояс и тъмни отвори към коридорите,
 * без номера и надписи. Всичко е обърнато само навътре: отвън залата остава отворена.
 */
function cladding(venue: Venue, g: Geo, o: Pt, O: Pt): void {
  const { concourse, roof } = venue.shell;
  const { wall } = venue.theme;
  const w = dist(o, O);
  const to: P3 = [(o[1] - O[1]) / w, 0, (O[0] - o[0]) / w];
  const into: P3 = insideRing(venue.shell.outer, (o[0] + O[0]) / 2 + to[0] * 0.2, (o[1] + O[1]) / 2 + to[2] * 0.2) ? to : [-to[0], 0, -to[2]];
  const plate = (m: number, half: number, y0: number, y1: number, off: number, color: string, ao?: Ao) => {
    const p = (x: number, y: number): P3 => {
      const q = mix(o, O, x / w);
      return [q[0] + into[0] * off, y, q[1] + into[2] * off];
    };
    g.facing(into, p(Math.max(0, m - half), y0), p(Math.min(w, m + half), y0), p(Math.min(w, m + half), y1), p(Math.max(0, m - half), y1), color, ao);
  };
  // Подът пред стената: обходът или площадката зад най-горния ред, ако стига до нея.
  const level = (m: number): number => {
    const q = mix(o, O, m / w);
    const [x, z] = [q[0] + into[0] * 1.6, q[1] + into[2] * 1.6];
    return Math.max(concourse, ...venue.sectors.filter((s) => !s.layouts && insideRing(s.shape.points, x, z)).map((s) => s.baseHeight + s.rise * (s.shape.kind === 'seats' ? s.shape.rows - 1 : 0)));
  };
  const bays = Math.max(1, Math.round(w / 7.2));
  const bay = w / bays;
  const high = roof - 3.1;
  for (let i = 0; i < bays; i++) {
    const [m, y] = [(i + 0.5) * bay, level((i + 0.5) * bay)];
    g.use(Mat.Panel);
    if (high - y > 1) plate(m, bay / 2 - 0.35, y, Math.min(high, y + 3.1), 0.03, shade(wall, 1.15), [0.5, 0.5, 1, 1]);
    // Пана от плат през две, с ивица сянка под тях.
    const [p0, p1] = [y + 3.4, high - 0.3];
    if (p1 - p0 > 0.9) {
      const count = Math.max(1, Math.floor((bay - 0.8) / 1.5));
      for (let k = 0; k < count; k++) {
        const x = m + (k - (count - 1) / 2) * 1.5;
        g.use(Mat.Plain);
        plate(x + 0.04, 0.68, p0 - 0.07, p1, 0.04, '#08080a');
        g.use(Mat.Fabric);
        plate(x, 0.66, p0, p1, 0.09, shade(wall, (i + k) % 3 ? 0.9 : 1.4), [1, 1, 0.7, 0.7]);
      }
    }
    if (bay > 4.5 && high - y > 2.6 && i % 2 === 0) {
      g.use(Mat.Metal);
      plate(m, 1.12, y, y + 2.4, 0.05, '#5a5e68', [0.5, 0.5, 1, 1]);
      g.use(Mat.Plain);
      plate(m, 1.02, y, y + 2.3, 0.07, '#0a0a0d', [1, 1, 0.2, 0.2]);
      g.lamp(1.1);
      plate(m, 0.3, y + 2.52, y + 2.58, 0.07, '#ffdcae');
    }
  }
  g.use(Mat.Metal);
  plate(w / 2, w / 2, high, high + 0.35, 0.06, shade(wall, 1.3), [0.9, 0.9, 0.7, 0.7]);
  g.use(Mat.Paint);
  for (let i = 0; i <= bays; i++) {
    plate(i * bay + (i ? 0.03 : 0), 0.3, concourse, high, 0.06, shade(wall, 0.35), [0.4, 0.4, 0.6, 0.6]);
    plate(i * bay, 0.24, concourse, high, 0.16, shade(wall, 1.3), [0.5, 0.5, 0.8, 0.8]);
  }
}
