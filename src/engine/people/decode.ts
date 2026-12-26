import { CARD_HALF, LOCK_GLOW, LOCKS, NEAR, PIVOTS, type BandPose, type Cards, type FarColumn, type People, type PersonMesh, type Pivots, type PoseKind, type SeatPose, type StandPose, type Surface, type Topology, type Vec3, type Who } from './format';

interface Head {
  step: number;
  /** Точност на местата по нива, в step. */
  coarse: number[];
  topos: { who: Who | ''; tris: number[]; verts: number[]; cards?: { n: number; draw: [number, number] } | null }[];
  meshes: { topo: number; who: Who; kind: PoseKind; pose: SeatPose | StandPose | BandPose; pivots: Vec3[]; first: number; prop: number }[];
  far: FarColumn[];
}

/** Сваленият файл (zlib) -> мрежи. Разгъването върви извън главната нишка; pause между мрежите позволява останалото (~0,1 s) да се накъса. */
export async function decodePeople(file: ArrayBuffer | Uint8Array<ArrayBuffer>, pause?: () => Promise<void>): Promise<People> {
  const body = new Response(new Blob([file]).stream().pipeThrough(new DecompressionStream('deflate')));
  const raw = new Uint8Array(await body.arrayBuffer());
  if (String.fromCharCode(...raw.subarray(0, 4)) !== 'PPL4') throw new Error('people: непознат формат');
  const size = new DataView(raw.buffer).getUint32(4, true);
  const head = JSON.parse(new TextDecoder().decode(raw.subarray(8, 8 + size))) as Head;
  const src: Source = { b: raw, at: 8 + size };
  const plans: Plan[][] = [];
  const locks: (Locks | null)[] = [];
  const topology = (i: number): Plan[] => {
    const h = head.topos[i]!;
    if (plans[i]) return plans[i];
    const made = (plans[i] = h.tris.map((t, l) => readTopology(src, h.who, t, h.verts[l]!, l < 2)));
    locks[i] = h.cards ? readCards(src, h.who, h.cards.n, h.cards.draw) : null;
    return made;
  };
  const meshes: PersonMesh[] = [];
  for (const m of head.meshes) {
    const p = topology(m.topo);
    const near = m.first === 0 ? readSurface(src, p[0]!, head.coarse[0]!) : null;
    const lods = [near, readSurface(src, p[1]!, head.coarse[1]!), readSurface(src, p[2]!, head.coarse[2]!)] as const;
    const prop = m.prop >= 0 ? readSurface(src, topology(m.prop)[0]!, 1) : null;
    const own = locks[m.topo];
    let cards: Cards | null | undefined;
    const spread = (): Cards | null => (cards ??= near && own ? placeCards(own, near, head.step) : null);
    const pivots = Object.fromEntries(PIVOTS.map((k, i) => [k, m.pivots[i]!])) as unknown as Pivots;
    meshes.push({ who: m.who, kind: m.kind, pose: m.pose, lods, pivots, prop, cardCost: near && own ? [own.draw[0] / 3, own.draw[1] / 3] : [0, 0], get cards() { return spread(); } });
    if (pause) await pause();
  }
  if (src.at !== raw.length) throw new Error('people: излишни данни');
  return { step: head.step, meshes, far: head.far };
}

interface Source {
  b: Uint8Array;
  at: number;
}

/** Съседите с по-малък номер (CSR). */
interface Net {
  n: number;
  start: Uint32Array;
  near: Uint16Array;
}
/** И по-ранният връх на същото място (или -1). */
interface Plan extends Net {
  topology: Topology;
  twin: Int32Array;
}

const zag = (v: number): number => (v & 1 ? -(v + 1) / 2 : v / 2);

function u8(s: Source, n: number): Uint8Array {
  if (s.at + n > s.b.length) throw new Error('people: файлът е отрязан');
  return s.b.subarray(s.at, (s.at += n));
}

function u16(s: Source, n: number): Uint16Array {
  const lo = u8(s, n);
  const hi = u8(s, n);
  const o = new Uint16Array(n);
  for (let i = 0; i < n; i++) o[i] = lo[i]! | (hi[i]! << 8);
  return o;
}

function readTopology(s: Source, who: Who | '', tris: number, n: number, strands: boolean): Plan {
  const index = u16(s, tris * 3);
  for (let i = 0, top = 0; i < index.length; i++) {
    const c = index[i]!;
    index[i] = top - c;
    if (c === 0) top++;
  }
  const twin = Int32Array.from(u16(s, n), (v) => v - 1);
  const net: Net = { n, ...neighbours(index, n) };
  const tag = new Uint8Array(n * 4);
  const reg = u8(s, n);
  for (let i = 0, r = 0; i < n; i++) tag[i * 4] = r = (r + reg[i]!) & 255;
  const w = [0, 1, 2, 3].map(() => u8(s, n));
  const move = Uint8Array.from(predict(net, 4, (k, i) => w[k]![i]!, 255));
  let uv: Uint16Array | null = null;
  if (who) {
    const r = [u16(s, n), u16(s, n)];
    uv = Uint16Array.from(predict(net, 2, (k, i) => zag(r[k]![i]!)), (v) => Math.min(65535, v * 16));
    if (strands) {
      const h = [u8(s, n), u8(s, n)];
      const strand = predict(net, 2, (k, i) => h[k]![i]!, 255);
      for (let i = 0; i < n; i++) tag.set([strand[i * 2]!, strand[i * 2 + 1]!], i * 4 + 1);
    }
  }
  return { ...net, twin, topology: { who, index, count: n, uv, tag, move } };
}

function neighbours(index: Uint16Array, n: number): { start: Uint32Array; near: Uint16Array } {
  const list: number[][] = Array.from({ length: n }, () => []);
  for (let f = 0; f < index.length; f += 3)
    for (let a = f; a < f + 3; a++) {
      const i = index[a]!;
      const o = list[i]!;
      for (let b = f; b < f + 3; b++) if (index[b]! < i && !o.includes(index[b]!)) o.push(index[b]!);
    }
  const start = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) start[i + 1] = start[i]! + list[i]!.length;
  const near = new Uint16Array(start[n]!);
  for (let i = 0; i < n; i++) near.set(list[i]!, start[i]!);
  return { start, near };
}

/** Стойност = закръглено средно на известните съседи + остатък. Цели числа, за да излезе точно каквото е записано. */
function predict(p: Net, width: number, rest: (k: number, i: number) => number, mask = 0): Int32Array {
  const out = new Int32Array(p.n * width);
  for (let i = 0; i < p.n; i++) {
    const a = p.start[i]!;
    const m = p.start[i + 1]! - a;
    for (let k = 0; k < width; k++) {
      let v = 0;
      if (m > 0) {
        for (let j = a; j < a + m; j++) v += out[p.near[j]! * width + k]!;
        v = Math.floor((2 * v + m) / (2 * m));
      } else if (i > 0) v = out[(i - 1) * width + k]!;
      v += rest(k, i);
      out[i * width + k] = mask ? v & mask : v;
    }
  }
  return out;
}

function readSurface(s: Source, p: Plan, coarse: number): Surface {
  let own = 0;
  for (let i = 0; i < p.n; i++) if (p.twin[i]! < 0) own++;
  const pos = [u16(s, own), u16(s, own), u16(s, own)];
  const oct = [u8(s, own), u8(s, own)];
  const sky = u8(s, own);
  const v = new Int32Array(6);
  const all = new Int32Array(p.n * 6);
  const position = new Int16Array(p.n * 4);
  const normal = new Int8Array(p.n * 4);
  for (let i = 0, r = 0; i < p.n; i++) {
    const t = p.twin[i]!;
    if (t >= 0) all.copyWithin(i * 6, t * 6, t * 6 + 6);
    else {
      const a = p.start[i]!;
      const m = p.start[i + 1]! - a;
      v.fill(0);
      if (m > 0) {
        for (let j = a; j < a + m; j++) for (let k = 0; k < 6; k++) v[k]! += all[p.near[j]! * 6 + k]!;
        for (let k = 0; k < 6; k++) v[k] = Math.floor((2 * v[k]! + m) / (2 * m));
      } else if (i > 0) for (let k = 0; k < 6; k++) v[k] = all[(i - 1) * 6 + k]!;
      for (let k = 0; k < 3; k++) all[i * 6 + k] = v[k]! + zag(pos[k]![r]!);
      for (let k = 0; k < 2; k++) all[i * 6 + 3 + k] = ((v[3 + k]! + oct[k]![r]!) << 24) >> 24;
      all[i * 6 + 5] = (v[5]! + sky[r]!) & 255;
      r++;
    }
    for (let k = 0; k < 3; k++) position[i * 4 + k] = all[i * 6 + k]! * coarse;
    position[i * 4 + 3] = Math.round((all[i * 6 + 5]! / 63) * 255);
    const x = all[i * 6 + 3]! / 63;
    const y = all[i * 6 + 4]! / 63;
    const z = 1 - Math.abs(x) - Math.abs(y);
    const f = Math.max(-z, 0);
    const nx = x - Math.sign(x) * f;
    const ny = y - Math.sign(y) * f;
    const l = 127 / Math.hypot(nx, ny, z);
    normal[i * 4] = Math.round(nx * l);
    normal[i * 4 + 1] = Math.round(ny * l);
    normal[i * 4 + 2] = Math.round(z * l);
  }
  return { topology: p.topology, position, normal };
}

/** Кичурите на човек: за кой триъгълник от близката мрежа е вързана всяка точка и къде е спрямо него. */
interface Locks {
  topology: Topology;
  draw: readonly [number, number];
  /** Първа точка на всеки кичур и една накрая. */
  start: Uint32Array;
  half: Uint8Array;
  face: Uint16Array;
  offset: Uint8Array[];
}
/** Точност на отместването, в метри. */
const FINE = 0.0007;

function readCards(s: Source, who: Who | '', n: number, draw: readonly [number, number]): Locks {
  const [kind, half] = [u8(s, n), u8(s, n)];
  const start = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) start[i + 1] = start[i]! + (kind[i]! & 3) + 1;
  const points = start[n]!;
  const face = u16(s, points);
  const glow = u8(s, points);
  const offset = [0, 1, 2].map(() => u8(s, points));
  const index = new Uint16Array((points - n) * 6);
  const uv = new Uint16Array(points * 4);
  const tag = new Uint8Array(points * 8);
  const px = 65535 / NEAR.size;
  for (let i = 0, k = 0; i < n; i++) {
    const a = start[i]!;
    const seg = start[i + 1]! - a - 1;
    const col = (kind[i]! >> 2) & 3;
    const flip = kind[i]! >> 4;
    let light = 24;
    for (let j = 0; j <= seg; j++) {
      light = (light + glow[a + j]!) & 255;
      for (let e = 0; e < 2; e++) {
        const v = (a + j) * 2 + e;
        // Половината кичури са огледални: четирите колони стигат за осем.
        uv[v * 2] = (LOCKS.x + ((col + ((e ^ flip) ? 0.97 : 0.03)) * LOCKS.size) / LOCKS.cols) * px;
        uv[v * 2 + 1] = (LOCKS.y + (0.01 + 0.98 * (j / seg)) * LOCKS.size) * px;
        tag.set([1, (light / 24 / LOCK_GLOW) * 255, (j / seg) * 255], v * 4);
      }
    }
    for (let j = 0; j < seg; j++) for (const v of [0, 1, 3, 0, 3, 2]) index[k++] = (a + j) * 2 + v;
  }
  return { topology: { who, index, count: points * 2, uv, tag, move: new Uint8Array(points * 8) }, draw, start, half, face, offset };
}

function placeCards(c: Locks, near: Surface, step: number): Cards {
  const { index, move } = near.topology;
  const points = c.face.length;
  const at = new Float32Array(points * 3);
  const position = new Int16Array(points * 8);
  const normal = new Int8Array(points * 8);
  const flow = new Int8Array(points * 8);
  const P = near.position;
  const N = near.normal;
  for (let i = 0; i < points; i++) {
    const [a, b, d] = [0, 1, 2].map((k) => index[c.face[i]! * 3 + k]! * 4) as [number, number, number];
    const x = unit(P[b]! - P[a]!, P[b + 1]! - P[a + 1]!, P[b + 2]! - P[a + 2]!);
    const z = unit(...cross(x, [P[d]! - P[a]!, P[d + 1]! - P[a + 1]!, P[d + 2]! - P[a + 2]!]));
    const y = cross(z, x);
    const o = c.offset.map((v) => zag(v[i]!) * FINE);
    // Нормалата е на мястото под точката, за да се слее кичурът с косата.
    const e = [P[d]! - P[a]!, P[d + 1]! - P[a + 1]!, P[d + 2]! - P[a + 2]!] as const;
    const w2 = clamp(o[1]! / step / (dot(e, y) || 1));
    const w1 = clamp((o[0]! / step - w2 * dot(e, x)) / (dot([P[b]! - P[a]!, P[b + 1]! - P[a + 1]!, P[b + 2]! - P[a + 2]!], x) || 1));
    const w0 = Math.max(0, 1 - w1 - w2);
    const n = unit(...([0, 1, 2].map((k) => N[a + k]! * w0 + N[b + k]! * w1 + N[d + k]! * w2) as [number, number, number]));
    for (let k = 0; k < 3; k++) {
      const v = P[a + k]! * step + x[k]! * o[0]! + y[k]! * o[1]! + z[k]! * o[2]!;
      at[i * 3 + k] = v;
      for (const e of [0, 4]) {
        position[i * 8 + e + k] = Math.round(v / step);
        normal[i * 8 + e + k] = Math.round(n[k]! * 127);
      }
    }
    for (const e of [0, 4]) {
      position[i * 8 + e + 3] = P[a + 3]!;
      for (let k = 0; k < 4; k++) c.topology.move[i * 8 + e + k] = move[a + k]!;
    }
  }
  for (let i = 0; i < c.half.length; i++) {
    const w = Math.min(127, Math.round(((c.half[i]! * 1e-4) / CARD_HALF) * 127));
    for (let j = c.start[i]!; j < c.start[i + 1]!; j++) {
      const a = Math.max(c.start[i]!, j - 1) * 3;
      const b = Math.min(c.start[i + 1]! - 1, j + 1) * 3;
      const t = unit(at[b]! - at[a]!, at[b + 1]! - at[a + 1]!, at[b + 2]! - at[a + 2]!);
      for (let k = 0; k < 3; k++) flow[j * 8 + k] = flow[j * 8 + 4 + k] = Math.round(t[k]! * 127);
      normal[j * 8 + 3] = -w;
      normal[j * 8 + 7] = w;
    }
  }
  return { topology: c.topology, position, normal, flow, draw: c.draw };
}

function unit(x: number, y: number, z: number): [number, number, number] {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}
const clamp = (v: number): number => Math.min(1, Math.max(0, v));
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): [number, number, number] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
