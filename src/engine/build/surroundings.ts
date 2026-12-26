import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, DataTexture, FloatType, Group, InstancedBufferAttribute,
  InstancedBufferGeometry, LinearFilter, LinearMipmapLinearFilter, Mesh, NearestFilter, Points, RGBAFormat,
  ShaderMaterial, ShapeUtils, Sphere, Texture, Vector2, Vector3, Vector4,
  type IUniform, type PerspectiveCamera, type ShaderMaterialParameters, type WebGLRenderer,
} from 'three';
import type { Surroundings as Data, Venue } from '../../schema';
import { runInChunks } from '../core/chunks';
import { Disposer } from '../core/disposer';
import { definesOf, type Materials } from '../core/Materials';
import { boundsOf, clamp, noise } from '../core/math';
import {
  HOUSE_FRAG, HOUSE_VERT, LAND_FRAG, LAND_VERT, LIGHTS_FRAG, LIGHTS_VERT, PATH_POINTS, TREE_FRAG, TREE_VERT,
} from '../shaders/city';
import type { QualityTier } from '../types';
import { buildForecourt, HALF } from './forecourt';

/** Височина в дм, откъде е, вид, двускатен покрив, цвят на покрива, външен контур, дворове. */
type House = [number, 0 | 1 | 2, 0 | 1 | 2 | 3, 0 | 1, string, number[], ...number[][]];

/** Файлът от tools/surroundings/build.py. Дължините са в дециметри; контурите са начална точка и разлики. */
export interface CityModel {
  buildings: House[];
  /** Клас 0 до 3, еднопосочен ли е, после x, z, x, z... */
  roads: number[][];
  /** x, z, сила в стотни. */
  lamps: number[];
  /** x, z, радиус, височина, цвят. */
  trees: [number, number, number, number, string][];
}

/** Колко сгради, дървета, лампи и коли се рисуват. Списъците са подредени от залата навън. */
const AMOUNT: Record<QualityTier | 'least', { houses: number; trees: number; lamps: number; cars: number }> = {
  least: { houses: 500, trees: 0, lamps: 500, cars: 60 },
  low: { houses: 900, trees: 400, lamps: 900, cars: 160 },
  medium: { houses: 2400, trees: 1500, lamps: 1500, cars: 320 },
  high: { houses: 4000, trees: 3200, lamps: 3000, cars: 600 },
};

/** Радиус, до който има земя; отвъд него е небето. */
const EDGE = 2900;
const DOME = 5200;
const UP = [0, 1, 0];
const EVERYWHERE = new Sphere(new Vector3(), DOME * 1.5);

/** Фасадите не се виждат отгоре, затова цветовете им са измислени: мазилки и бетон. */
const WALLS = ['#b9ac98', '#a39a8c', '#c4b7a0', '#9b9a98', '#b59a83', '#8f8d8a', '#cbc4b6', '#a98f7a'];
const GLASS = ['#6f7a86', '#8a8f94', '#a7a39c', '#59646f'];

const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** Точките на контур от начална точка и разлики. */
export function unpack(ring: readonly number[]): Vector2[] {
  const out: Vector2[] = [];
  let [x, z] = [0, 0];
  for (let i = 0; i + 1 < ring.length; i += 2) {
    x += ring[i]!;
    z += ring[i + 1]!;
    out.push(new Vector2(x, z));
  }
  return out;
}

type Corner = (p: Vector2, y: number, n: readonly number[]) => number;
type Face = (a: number, b: number, c: number) => void;

const hasRidge = ([, , , pitched, , outer]: House): boolean => pitched === 1 && outer.length === 8;

/**
 * Всички сгради в една геометрия. `cx`, `cz` е центърът на залата в дм; `ends` е краят на всяка в индекса.
 * Броят се знае предварително, затова се пише направо в готовите масиви: телефонът няма дълга последна стъпка.
 */
export function* buildHouses(list: readonly House[], cx: number, cz: number): Generator<void, { geometry: BufferGeometry; ends: number[] }, void> {
  let [vertices, corners] = [0, 0];
  for (const house of list) {
    const [, , , , , ...rings] = house;
    const n = rings.reduce((sum, ring) => sum + ring.length / 2, 0);
    // Стени и покрив: 4 наклонени страни, или равен с най-много n + 2 · дворове − 2 триъгълника.
    vertices += n * 4 + (hasRidge(house) ? 14 : n);
    corners += n * 6 + (hasRidge(house) ? 18 : (n + 2 * rings.length - 4) * 3);
  }
  const at = new Int16Array(vertices * 4);
  const wall = new Int16Array(vertices * 4);
  const tint = new Uint8Array(vertices * 4);
  const face = new Int8Array(vertices * 4);
  const index = vertices > 65535 ? new Uint32Array(corners) : new Uint16Array(corners);
  const ends: number[] = [];
  let [v, end] = [0, 0];
  const push: Face = (a, b, c) => {
    index[end++] = a;
    index[end++] = b;
    index[end++] = c;
  };
  yield;

  let k = 0;
  for (const house of list) {
    const [h, , kind, , roof, ...packed] = house;
    const seed = Math.floor(noise(k, 3) * 255);
    const palette = kind === 1 ? GLASS : WALLS;
    const tone = 0.82 + 0.3 * noise(k, 5);
    const side = rgb(palette[Math.floor(noise(k, 4) * palette.length)]!.slice(1)).map((c) => Math.min(255, Math.round(c * tone)));
    const top = rgb(roof);
    const vertex = (x: number, y: number, z: number, u: number, what: number, c: readonly number[], nx: number, ny: number, nz: number) => {
      const i = v * 4;
      at[i] = Math.round(x + cx);
      at[i + 1] = Math.round(y);
      at[i + 2] = Math.round(z + cz);
      at[i + 3] = h;
      wall[i] = Math.round(u);
      wall[i + 2] = what;
      wall[i + 3] = seed;
      tint[i] = c[0]!;
      tint[i + 1] = c[1]!;
      tint[i + 2] = c[2]!;
      tint[i + 3] = 255;
      face[i] = Math.round(nx * 127);
      face[i + 1] = Math.round(ny * 127);
      face[i + 2] = Math.round(nz * 127);
      return v++;
    };
    const rings = packed.map(unpack);

    for (const ring of rings) {
      let u = seed * 7;
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length]!;
        const len = a.distanceTo(b);
        // Дворовете са описани в обратна посока на контура, затова и техните стени гледат навън.
        const [nx, nz] = [(b.y - a.y) / len, (a.x - b.x) / len];
        const i0 = vertex(a.x, 0, a.y, u, kind, side, nx, 0, nz);
        vertex(b.x, 0, b.y, u + len, kind, side, nx, 0, nz);
        vertex(b.x, h, b.y, u + len, kind, side, nx, 0, nz);
        vertex(a.x, h, a.y, u, kind, side, nx, 0, nz);
        push(i0, i0 + 2, i0 + 1);
        push(i0, i0 + 3, i0 + 2);
        u += len;
      });
    }

    const [outer, ...yards] = rings;
    const flat: Corner = (p, y, n) => vertex(p.x, y, p.y, 0, 9, top, n[0]!, n[1]!, n[2]!);
    if (hasRidge(house)) hipped(outer!, h, flat, push);
    else {
      const points = rings.flat();
      const base = v;
      for (const p of points) flat(p, h, UP);
      for (const [a, b, c] of ShapeUtils.triangulateShape(outer!, yards) as [number, number, number][]) {
        // Посоката зависи от библиотеката; лицето трябва да е нагоре.
        const [p, q, r] = [points[a]!, points[b]!, points[c]!];
        const cross = (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
        if (cross > 0) push(base + a, base + c, base + b);
        else push(base + a, base + b, base + c);
      }
    }
    ends.push(end);
    if (++k % 12 === 0) yield;
  }

  const g = new BufferGeometry();
  g.setAttribute('at', new BufferAttribute(at, 4));
  g.setAttribute('wall', new BufferAttribute(wall, 4));
  g.setAttribute('tint', new BufferAttribute(tint, 4, true));
  g.setAttribute('face', new BufferAttribute(face, 4, true));
  g.setIndex(new BufferAttribute(end < index.length ? index.subarray(0, end) : index, 1));
  g.boundingSphere = EVERYWHERE;
  return { geometry: g, ends };
}

/** Четирискатен покрив върху правоъгълник: билото е по дългата ос. */
function hipped(q: Vector2[], h: number, flat: Corner, push: Face): void {
  const [a, b, c, d] = q[0]!.distanceTo(q[1]!) >= q[1]!.distanceTo(q[2]!) ? [q[0]!, q[1]!, q[2]!, q[3]!] : [q[1]!, q[2]!, q[3]!, q[0]!];
  const width = b.distanceTo(c);
  const rise = Math.min(width * 0.32, 32);
  const [m, n] = [a.clone().add(d).multiplyScalar(0.5), b.clone().add(c).multiplyScalar(0.5)];
  const along = n.clone().sub(m);
  const inset = Math.min(0.5, (width * 0.45) / (along.length() || 1));
  const [r, s] = [m.clone().addScaledVector(along, inset), n.clone().addScaledVector(along, -inset)];
  const slope = (p: Vector2, t: Vector2, ...ridge: Vector2[]) => {
    const len = p.distanceTo(t);
    const k = rise / (width / 2);
    const normal = [((t.y - p.y) / len) * k, 1, ((p.x - t.x) / len) * k].map((v) => v / Math.hypot(k, 1));
    const [i, j, ...top] = [flat(p, h, normal), flat(t, h, normal), ...ridge.map((v) => flat(v, h + rise, normal))];
    push(i!, top[0]!, j!);
    if (top[1] !== undefined) push(i!, top[1], top[0]!);
  };
  slope(a, b, s, r);
  slope(b, c, s);
  slope(c, d, r, s);
  slope(d, a, r);
}

/** Земята на пръстени и небесният купол над ръба ѝ. */
function buildLand(cx: number, cz: number): BufferGeometry {
  const pos: number[] = [];
  const index: number[] = [];
  const n = 48;
  const rings: [number, number][] = [
    [0, -0.1], [150, -0.1], [600, -0.1], [1500, -0.1], [EDGE, -0.1], [DOME, -0.1],
    [DOME, 0.5], [DOME * 0.985, DOME * 0.17], [DOME * 0.8, DOME * 0.6], [0, DOME],
  ];
  rings.forEach(([r, y], i) => {
    for (let k = 0; k <= n; k++) {
      const a = (k / n) * Math.PI * 2;
      pos.push(cx + Math.cos(a) * r, y, cz + Math.sin(a) * r);
      if (!i || !k) continue;
      const [p, q] = [i * (n + 1) + k, (i - 1) * (n + 1) + k];
      index.push(q - 1, p, p - 1, q - 1, q, p);
    }
  });
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(index);
  return g;
}

/** Купол с шест страни, отворен отдолу: 18 триъгълника. */
function buildTrees(list: CityModel['trees'], cx: number, cz: number): InstancedBufferGeometry {
  const pos = [0, 1, 0];
  const index: number[] = [];
  for (const [r, y, turn] of [[0.76, 0.78, 0.5], [1, 0.2, 0]] as const)
    for (let k = 0; k < 6; k++) {
      const a = ((k + turn) / 6) * Math.PI * 2;
      pos.push(Math.cos(a) * r, y, Math.sin(a) * r);
    }
  for (let k = 0; k < 6; k++) {
    const m = (k + 1) % 6;
    index.push(0, 1 + m, 1 + k, 1 + k, 1 + m, 7 + m, 1 + k, 7 + m, 7 + k);
  }
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(index);
  const at = new Int16Array(list.length * 4);
  const tint = new Uint8Array(list.length * 4);
  list.forEach(([x, z, r, h, c], i) => {
    at.set([x + cx, z + cz, r, h], i * 4);
    tint.set(rgb(c), i * 4);
  });
  g.setAttribute('tree', new InstancedBufferAttribute(at, 4));
  g.setAttribute('tint', new InstancedBufferAttribute(tint, 4, true));
  g.boundingSphere = EVERYWHERE;
  return g;
}

/** Пътищата, разделени на равни отсечки: ред за път, колона за точка. */
function* pathTable(roads: CityModel['roads'], cx: number, cz: number): Generator<void, { table: DataTexture; length: number[] }, void> {
  const data = new Float32Array(PATH_POINTS * roads.length * 4);
  const length: number[] = [];
  for (const [row, [, , ...flat]] of roads.entries()) {
    const pts: Vector2[] = [];
    for (let i = 0; i + 1 < flat.length; i += 2) pts.push(new Vector2(flat[i]! / 10 + cx, flat[i + 1]! / 10 + cz));
    const run = [0];
    for (let i = 1; i < pts.length; i++) run.push(run[i - 1]! + pts[i]!.distanceTo(pts[i - 1]!));
    const total = run.at(-1)!;
    length.push(total);
    let j = 1;
    for (let k = 0; k < PATH_POINTS; k++) {
      const s = (k / (PATH_POINTS - 1)) * total;
      while (j < pts.length - 1 && run[j]! < s) j++;
      const t = (s - run[j - 1]!) / (run[j]! - run[j - 1]! || 1);
      const [a, b] = [pts[j - 1]!, pts[j]!];
      const i = (row * PATH_POINTS + k) * 4;
      data[i] = a.x + (b.x - a.x) * t;
      data[i + 2] = a.y + (b.y - a.y) * t;
    }
    if (row % 8 === 7) yield;
  }
  const table = new DataTexture(data, PATH_POINTS, roads.length, RGBAFormat, FloatType);
  table.minFilter = table.magFilter = NearestFilter;
  table.needsUpdate = true;
  return { table, length };
}

/** Първо колите, разбъркани по пътищата, после лампите от залата навън. */
function* buildLights(model: CityModel, length: readonly number[], cx: number, cz: number): Generator<void, { geometry: BufferGeometry; cars: number; lamps: number }, void> {
  // Главните улици имат повече ленти и повече коли.
  const lanes = [3, 2, 2, 1];
  const weight = model.roads.map(([cls], i) => length[i]! * lanes[cls!]!);
  const sum = weight.reduce((a, b) => a + b, 0);
  const cars = Math.min(AMOUNT.high.cars, Math.round(length.reduce((a, b) => a + b, 0) / 22));
  const lamps = model.lamps.length / 3;
  const pos = new Float32Array((cars + lamps) * 3);
  const run = new Float32Array((cars + lamps) * 4);
  for (let i = 0; i < cars; i++) {
    let r = noise(i, 21) * sum;
    let row = 0;
    while (row < weight.length - 1 && r > weight[row]!) r -= weight[row++]!;
    const [cls, one] = model.roads[row]!;
    const lane = Math.floor(noise(i, 22) * lanes[cls!]!);
    // Еднопосочното платно е около оста на пътя; при двупосочното се кара отдясно.
    const offset = one ? (lane - (lanes[cls!]! - 1) / 2) * 3.2 : 1.8 + lane * 3;
    const speed = [15, 12, 11, 9][cls!]! * (0.8 + 0.4 * noise(i, 23));
    run.set([row, noise(i, 24), speed / length[row]!, offset], i * 4);
  }
  yield;
  for (let i = 0; i < lamps; i++) {
    const [x, z, power] = model.lamps.slice(i * 3, i * 3 + 3) as [number, number, number];
    pos.set([x / 10 + cx, power > 80 ? 9 : 6, z / 10 + cz], (cars + i) * 3);
    run.set([-1, noise(i, 25), (power / 100) * 0.75, 0], (cars + i) * 4);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('run', new BufferAttribute(run, 4));
  g.boundingSphere = EVERYWHERE;
  return { geometry: g, cars, lamps };
}

async function get(url: string, signal: AbortSignal): Promise<Response> {
  const answer = await fetch(url, { signal });
  if (!answer.ok) throw new Error(`${url}: ${answer.status}`);
  return answer;
}

/** Картинката се декодира извън главната нишка. */
async function picture(url: string, signal: AbortSignal, sharp: boolean): Promise<Texture<ImageBitmap>> {
  const blob = await (await get(url, signal)).blob();
  const image = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const t = new Texture(image);
  t.flipY = false;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.anisotropy = sharp ? 8 : 4;
  t.needsUpdate = true;
  return t;
}

/** Кадърът, в който се показва околността: повикващият не знае какво има в нея. */
export interface OutsideFrame {
  visible: boolean;
  /** Камерата само прелита навън към място в залата: за това не си струва да се сваля нищо. */
  passing: boolean;
  camera: PerspectiveCamera;
  renderer: WebGLRenderer;
  tier: QualityTier;
  still: boolean;
}

type Maps = [near: Texture, far: Texture, light: Texture];

/** Всичко, което се рисува отвън, построено на парчета. */
function* buildParts(model: CityModel, cx: number, cz: number) {
  const houses = model.buildings.length ? yield* buildHouses(model.buildings, cx * 10, cz * 10) : null;
  yield;
  const { table, length } = yield* pathTable(model.roads, cx, cz);
  yield;
  const lights = yield* buildLights(model, length, cx, cz);
  yield;
  return { houses, table, lights, trees: buildTrees(model.trees, cx * 10, cz * 10) };
}

/**
 * Околността на залата: истинската по `data`, иначе неутрален площад, нарисуван на място. Идва на три
 * стъпки: гола земя по здрач в първия кадър, груба снимка, после пълната със сградите. Файловете се
 * свалят след първия показан изглед отвън, а качването във видеокартата е по една текстура на кадър.
 */
export class Surroundings {
  readonly group = new Group();
  /** Вижда ли се снимката в последния кадър, дори само в ъгъла му. */
  shown = false;
  private stop = new AbortController();
  private owner = new Disposer();
  private state: 'idle' | 'loading' | 'warming' | 'ready' | 'failed' = 'idle';
  private jobs: ((f: OutsideFrame) => void)[] = [];
  /** Кога са дошли снимката и сградите: от тогава се проявяват. */
  private since = { photo: Infinity, city: Infinity };
  private wanted = false;
  /** Пипнал ли е човекът страницата. */
  private met = false;
  private own: Record<string, IUniform>;
  private land: Mesh | null = null;
  private houses: { mesh: Mesh; ends: number[] } | null = null;
  private trees: Mesh<InstancedBufferGeometry> | null = null;
  private lights: { points: Points; cars: number; lamps: number } | null = null;
  private far = 0;

  constructor(
    private readonly data: Data | undefined,
    private readonly venue: Venue,
    private readonly mats: Materials,
    owner: Disposer,
    private readonly wake: () => void,
  ) {
    const b = boundsOf(venue.shell.outer);
    const a = ((data?.turn ?? 0) * Math.PI) / 180;
    const { flare } = venue.shell;
    const painted = { west: -HALF, north: HALF, size: HALF * 2 };
    const square = ({ west, north, size }: Pick<Data['near'], keyof typeof painted>) => ({ value: new Vector4(west, north, size, 0) });
    this.own = {
      uNearMap: { value: null },
      uFarMap: { value: null },
      uLightMap: { value: null },
      uPaths: { value: null },
      uNearAt: square(data?.near ?? painted),
      uFarAt: square(data?.far ?? painted),
      uTurn: { value: new Vector3(Math.cos(a), Math.sin(a), data?.light.half ?? HALF) },
      uCityAt: { value: new Vector2(b.cx, b.cz) },
      // Посока запад в осите на залата.
      uSunset: { value: new Vector2(-Math.cos(a), -Math.sin(a)) },
      uHall: { value: new Vector4(b.cx, b.cz, ((b.x1 - b.x0) / 2) * flare, ((b.z1 - b.z0) / 2) * flare) },
      // Откъде докъде земята се губи в мъглата.
      uReach: { value: data ? new Vector2(1700, EDGE - 50) : new Vector2(HALF * 0.55, HALF * 1.25) },
      uPhoto: { value: 0 },
      uShown: { value: 0 },
    };
    this.group.matrixAutoUpdate = false;
    owner.add(this);
    this.lay();
  }

  /** Земята и небето: има ги от първия кадър. */
  private lay(): void {
    const { x, y } = (this.own.uCityAt as IUniform<Vector2>).value;
    this.land = this.add(new Mesh(buildLand(x, y), this.material(LAND_VERT, LAND_FRAG)), 5);
  }

  private add<T extends Mesh | Points>(o: T, order: number): T {
    o.frustumCulled = false;
    o.matrixAutoUpdate = false;
    o.renderOrder = order;
    this.owner.add(o.geometry);
    this.group.add(o);
    return o;
  }

  private material(vertexShader: string, fragmentShader: string, extra: ShaderMaterialParameters = {}): ShaderMaterial {
    // Образецът не се рисува; копието следи сменяното ниво на качество като останалите материали.
    const pattern = new ShaderMaterial({ vertexShader, fragmentShader, ...extra });
    pattern.defines = definesOf(this.mats.look);
    return this.mats.variant(pattern, this.own, this.owner);
  }

  /** Вика се всеки кадър преди рисуването. */
  frame(f: OutsideFrame): void {
    const { camera } = f;
    if (f.visible && !this.land) this.lay();
    this.wanted = f.visible && !f.passing;
    if (this.wanted && this.state === 'idle') this.begin(f.tier);
    if (f.visible && this.state === 'warming') {
      // По една стъпка на кадър, за да не се усети качването.
      this.jobs.shift()?.(f);
      if (this.jobs.length) this.wake();
      else this.state = 'ready';
    }
    this.group.visible = f.visible;
    const photo = this.appear('uPhoto', this.since.photo, 400, f);
    const city = this.appear('uShown', this.since.city, 500, f);
    this.shown = f.visible && photo > 0 && this.framed(camera);
    // Хоризонтът е много по-далече от всичко в залата.
    this.far ||= camera.far;
    const far = f.visible ? DOME * 1.6 : this.far;
    if (camera.far !== far) {
      camera.far = far;
      camera.updateProjectionMatrix();
    }
    const n = AMOUNT[this.mats.look.tier ? f.tier : 'least'];
    for (const o of this.group.children) o.visible = o === this.land || city > 0;
    if (this.houses) {
      const { mesh, ends } = this.houses;
      (mesh.material as ShaderMaterial).transparent = city < 1;
      mesh.geometry.setDrawRange(0, ends[Math.min(n.houses, ends.length) - 1] ?? 0);
    }
    if (this.trees) {
      (this.trees.material as ShaderMaterial).transparent = city < 1;
      this.trees.geometry.instanceCount = Math.min(n.trees, this.trees.geometry.getAttribute('tree').count);
    }
    if (this.lights) {
      const { points, cars, lamps } = this.lights;
      // Точките са подредени: коли, после лампи. Колите се режат отпред, лампите отзад.
      const c = Math.min(n.cars, cars);
      points.geometry.setDrawRange(cars - c, c + Math.min(n.lamps, lamps));
    }
  }

  /** Има ли в кадъра земя извън залата: отблизо над сектор се вижда само вътрешността. */
  private framed(camera: PerspectiveCamera): boolean {
    const { x, y, z, w } = (this.own.uHall as IUniform<Vector4>).value;
    const { roof } = this.venue.shell;
    const eye = camera.position;
    const p = new Vector3();
    for (let i = 0; i < 25; i++) {
      p.set((i % 5) / 2 - 1, Math.floor(i / 5) / 2 - 1, 0.5).unproject(camera).sub(eye);
      if (p.y >= 0) return true;
      const open = [roof, 0].every((h) => {
        const t = (h - eye.y) / p.y;
        return Math.abs(eye.x + p.x * t - x) > z || Math.abs(eye.z + p.z * t - y) > w;
      });
      if (open) return true;
    }
    return false;
  }

  /** Докъде е проявяването на нещо, дошло в момента `since`. */
  private appear(key: 'uPhoto' | 'uShown', since: number, ms: number, f: OutsideFrame): number {
    const u = this.own[key] as IUniform<number>;
    if (since === Infinity || u.value === 1 || !f.visible) return u.value;
    u.value = f.still ? 1 : clamp((performance.now() - since) / ms, 0.01, 1);
    if (u.value < 1) this.wake();
    return u.value;
  }

  private begin(tier: QualityTier): void {
    this.state = 'loading';
    const { signal } = this.stop;
    const start = () => {
      if (signal.aborted) return;
      // Докато чака, човекът може вече да е на мястото си; следващият изглед отвън ще поиска пак.
      if (this.wanted) void this.load(tier);
      else this.state = 'idle';
    };
    if (this.data && this.since.photo === Infinity) void this.sketch(this.data);
    // Без видеокарта всяка картинка се качва от процесора: само ако човекът пипне страницата.
    if (this.mats.look.tier || this.met || !this.data) later(start);
    else
      touched(() => {
        this.met = true;
        start();
      }, signal);
  }

  private hang([near, far, light]: readonly [Texture, Texture, Texture?]): void {
    const own = this.own as Record<string, IUniform<unknown>>;
    own.uNearMap!.value = near;
    own.uFarMap!.value = far;
    if (light) own.uLightMap!.value = light;
    this.since.photo = Math.min(this.since.photo, performance.now());
    // Без видеокарта кадърът е скъп: снимката влиза със следващия, който и без това ще се рисува.
    if (this.mats.look.tier || this.met) this.wake();
  }

  /** Грубата снимка, 30 KB: стои, докато дойде пълната. */
  private async sketch({ near, far }: Data): Promise<void> {
    const { signal } = this.stop;
    try {
      const maps = await Promise.all([picture(near.tiny, signal, false), picture(far.tiny, signal, false)]);
      if (signal.aborted || this.since.photo < Infinity) return maps.forEach((m) => m.image.close());
      for (const m of maps) this.owner.add(m);
      this.hang(maps);
    } catch {
      // Пълната снимка се сваля отделно.
    }
  }

  private async sources(tier: QualityTier, signal: AbortSignal): Promise<{ model: CityModel; maps: Maps } | null> {
    if (!this.data) {
      const made = await runInChunks(buildForecourt(this.venue, tier === 'high' ? 2048 : 1024), () => signal.aborted, 8);
      if (!made) return null;
      const texture = (canvas: HTMLCanvasElement) => {
        const t = new CanvasTexture(canvas);
        t.flipY = false;
        t.anisotropy = 8;
        return t;
      };
      const photo = texture(made.photo);
      return { model: made.model, maps: [photo, photo, texture(made.light)] };
    }
    const { near, far, light, model } = this.data;
    const size = tier === 'high' ? 'high' : 'low';
    const [json, ...maps] = await Promise.all([
      get(model, signal).then((r) => r.json() as Promise<CityModel>),
      picture(near[size], signal, true),
      picture(far[size], signal, true),
      picture(light.src, signal, false),
    ]);
    return { model: json, maps };
  }

  private async load(tier: QualityTier): Promise<void> {
    const { signal } = this.stop;
    const { x: cx, y: cz } = (this.own.uCityAt as IUniform<Vector2>).value;
    try {
      const got = await this.sources(tier, signal);
      if (!got) return;
      const maps = new Set(got.maps);
      const close = () => {
        for (const { image } of maps) if (image instanceof ImageBitmap) image.close();
      };
      if (signal.aborted) return close();
      for (const m of maps) this.owner.add(m);
      const parts = await runInChunks(buildParts(got.model, cx, cz), () => signal.aborted, 8);
      if (!parts) return close();
      this.own.uPaths!.value = this.owner.add(parts.table);
      const { houses, trees, lights } = parts;
      if (houses) this.houses = { mesh: this.add(new Mesh(houses.geometry, this.material(HOUSE_VERT, HOUSE_FRAG)), 4), ends: houses.ends };
      this.trees = this.add(new Mesh(trees, this.material(TREE_VERT, TREE_FRAG)), 4);
      const glow = this.material(LIGHTS_VERT, LIGHTS_FRAG, { blending: AdditiveBlending, depthWrite: false, transparent: true });
      this.lights = { points: this.add(new Points(lights.geometry, glow), 9), cars: lights.cars, lamps: lights.lamps };

      this.jobs = [
        ...[...maps].map((t) => (o: OutsideFrame) => o.renderer.initTexture(t)),
        ...this.group.children.map((o) => (q: OutsideFrame) => {
          q.renderer.compile(o, q.camera);
        }),
        () => {
          close();
          this.hang(got.maps);
          this.since.city = performance.now();
        },
      ];
      this.state = 'warming';
      this.wake();
    } catch {
      // Остава земята по здрач. Без съобщение: залата е цяла и без околността.
      if (!signal.aborted) this.state = 'failed';
    }
  }

  /**
   * При смяна на залата или загубен контекст. Картинките вече са само във видеокартата, затова след
   * връщането на контекста всичко се зарежда наново от кеша на браузъра.
   */
  dispose(): void {
    this.stop.abort();
    this.stop = new AbortController();
    this.owner.dispose();
    this.group.clear();
    this.land = this.houses = this.trees = this.lights = null;
    this.jobs = [];
    for (const key of ['uNearMap', 'uFarMap', 'uLightMap', 'uPaths'] as const) this.own[key]!.value = null;
    this.own.uPhoto!.value = this.own.uShown!.value = 0;
    this.since = { photo: Infinity, city: Infinity };
    this.state = 'idle';
  }
}

/** При първото докосване, клавиш или колелце. */
function touched(fn: () => void, signal: AbortSignal): void {
  const once = new AbortController();
  signal.addEventListener('abort', () => once.abort(), { once: true });
  for (const type of ['pointerdown', 'keydown', 'wheel'] as const)
    window.addEventListener(type, () => {
      once.abort();
      later(fn);
    }, { signal: once.signal, passive: true, capture: true });
}

/** След текущия кадър, когато браузърът няма друга работа. */
function later(fn: () => void): void {
  setTimeout(() => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(fn, { timeout: 500 });
    else fn();
  }, 60);
}
