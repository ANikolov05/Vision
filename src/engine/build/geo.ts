import { BufferAttribute, BufferGeometry } from 'three';
import { LAMP, Mat, type MatId } from '../shaders/surface';

export { Mat, type MatId };

export type P3 = readonly [number, number, number];

/** Засенчване в четирите върха на плоскост, по реда a, b, c, d: 1 открито, 0 напълно закрито. */
export type Ao = readonly [number, number, number, number];

/** Стените на кутия, за `box`: сборът им казва кои се рисуват. */
export const Side = { Top: 1, Bottom: 2, Front: 4, Back: 8, Right: 16, Left: 32, All: 63 } as const;

const rgb = new Map<string, readonly [number, number, number]>();
function bytes(hex: string): readonly [number, number, number] {
  let c = rgb.get(hex);
  if (!c) {
    const n = parseInt(hex.slice(1), 16);
    rgb.set(hex, (c = [(n >> 16) & 255, (n >> 8) & 255, n & 255]));
  }
  return c;
}

/**
 * Събира много плоскости в една геометрия с цвят по върховете, за да е една заявка за рисуване.
 * Координатите са световни, в метри. Цветовете са sRGB.
 *
 *   g.use(Mat.Concrete).quad(a, b, c, d, '#777777');
 *   g.use(Mat.Metal).box(...).tube(a, b, 0.03, 6, '#888888');
 *   g.lamp(2).quad(...);                                  // светещо тяло в същата геометрия
 *   g.quad(a, b, c, d, color, false, [1, 1, 0.5, 0.5]);   // по-тъмно при c и d
 */
export class Geo {
  /** Материалът на следващите плоскости; за светещи геометрии: силата на светене (вж. Mat). */
  mat: number = Mat.Paint;
  /** Засенчване за следващите плоскости, когато `quad` не получи свое. */
  ao = 1;
  private pos = new Float32Array(3 * 256);
  private nor = new Int8Array(4 * 256);
  private col = new Uint8Array(4 * 256);
  private mats = new Float32Array(256);
  private index: number[] = [];
  private n = 0;

  /** Задава материала и, по желание, общото засенчване за всичко след това. */
  use(mat: MatId, ao = 1): this {
    this.mat = mat;
    this.ao = ao;
    return this;
  }

  /**
   * За светещи геометрии (материал `glow`): 1 показва цвета какъвто е, 2 до 6 свети и дава ореол.
   * Отрицателна сила: LED платна, по които бавно тече отвлечен мотив.
   */
  power(k: number): this {
    this.mat = k;
    return this;
  }

  /** Светещо тяло вътре в обикновена геометрия (материал `solid`), до сила 27. */
  lamp(power: number): this {
    this.mat = LAMP + Math.round(power * 8);
    this.ao = 1;
    return this;
  }

  private vertex(p: P3, nx: number, ny: number, nz: number, c: readonly [number, number, number], ao: number): number {
    const i = this.n++;
    if (i >= this.mats.length) {
      const grow = <T extends Float32Array | Int8Array | Uint8Array>(a: T): T => {
        const b = new (a.constructor as new (n: number) => T)(a.length * 2);
        b.set(a);
        return b;
      };
      this.pos = grow(this.pos);
      this.nor = grow(this.nor);
      this.col = grow(this.col);
      this.mats = grow(this.mats);
    }
    this.pos.set(p, i * 3);
    this.nor[i * 4] = Math.round(nx * 127);
    this.nor[i * 4 + 1] = Math.round(ny * 127);
    this.nor[i * 4 + 2] = Math.round(nz * 127);
    this.col[i * 4] = c[0];
    this.col[i * 4 + 1] = c[1];
    this.col[i * 4 + 2] = c[2];
    this.col[i * 4 + 3] = Math.round(Math.min(1, Math.max(0, ao)) * 255);
    this.mats[i] = this.mat;
    return i;
  }

  /**
   * Четириъгълник a→b→c→d. Нормалата е по дясната ръка; `flip` я обръща заедно с посоката.
   * Смята се от диагоналите, за да е вярна и когато два съседни върха съвпадат.
   */
  quad(a: P3, b: P3, c: P3, d: P3, color: string, flip = false, ao?: Ao): this {
    const [ux, uy, uz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const [vx, vy, vz] = [d[0] - b[0], d[1] - b[1], d[2] - b[2]];
    let [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const s = (flip ? -1 : 1) / (Math.hypot(nx, ny, nz) || 1);
    [nx, ny, nz] = [nx * s, ny * s, nz * s];
    const k = bytes(color);
    const i = this.vertex(a, nx, ny, nz, k, ao ? ao[0] : this.ao);
    this.vertex(b, nx, ny, nz, k, ao ? ao[1] : this.ao);
    this.vertex(c, nx, ny, nz, k, ao ? ao[2] : this.ao);
    this.vertex(d, nx, ny, nz, k, ao ? ao[3] : this.ao);
    if (flip) this.index.push(i, i + 3, i + 2, i, i + 2, i + 1);
    else this.index.push(i, i + 1, i + 2, i, i + 2, i + 3);
    return this;
  }

  /** Четириъгълник, обърнат към зададената посока, независимо от реда на върховете. */
  facing(to: P3, a: P3, b: P3, c: P3, d: P3, color: string, ao?: Ao): this {
    const [ux, uy, uz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const [vx, vy, vz] = [d[0] - b[0], d[1] - b[1], d[2] - b[2]];
    const dot = (uy * vz - uz * vy) * to[0] + (uz * vx - ux * vz) * to[1] + (ux * vy - uy * vx) * to[2];
    return this.quad(a, b, c, d, color, dot < 0, ao);
  }

  /** Кутия по център и размери, завъртяна около вертикалата с `yaw` радиана. */
  box(cx: number, cy: number, cz: number, w: number, h: number, d: number, color: string, yaw = 0, sides: number = Side.All): this {
    const s = Math.sin(yaw);
    const c = Math.cos(yaw);
    const p = (x: number, y: number, z: number): P3 => {
      const lx = (x * w) / 2;
      const lz = (z * d) / 2;
      return [cx + lx * c + lz * s, cy + (y * h) / 2, cz - lx * s + lz * c];
    };
    if (sides & Side.Top) this.quad(p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1), p(-1, 1, -1), color);
    if (sides & Side.Bottom) this.quad(p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1), color);
    if (sides & Side.Front) this.quad(p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1), color);
    if (sides & Side.Back) this.quad(p(1, -1, -1), p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1), color);
    if (sides & Side.Right) this.quad(p(1, -1, 1), p(1, -1, -1), p(1, 1, -1), p(1, 1, 1), color);
    if (sides & Side.Left) this.quad(p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1), color);
    return this;
  }

  /** Мека кутия: ръбовете са скосени с `r` и нормалите се преливат. За подплънки и пластмаса. */
  soft(cx: number, cy: number, cz: number, w: number, h: number, d: number, color: string, yaw = 0, r = 0.04): this {
    const [sin, cos] = [Math.sin(yaw), Math.cos(yaw)];
    const k = bytes(color);
    const half = [w / 2, h / 2, d / 2] as const;
    const e = Math.min(r, half[0] * 0.9, half[1] * 0.9, half[2] * 0.9);
    // Всеки ъгъл има по един връх за трите си стени; скосяването е между тях.
    const ids: number[] = [];
    for (let i = 0; i < 8; i++) {
      const sign = [i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1] as const;
      for (let axis = 0; axis < 3; axis++) {
        const q = [0, 1, 2].map((a) => sign[a]! * (a === axis ? half[a]! : half[a]! - e)) as [number, number, number];
        const n = [0, 1, 2].map((a) => sign[a]! * (a === axis ? 0.9 : 0.31)) as [number, number, number];
        const y = (q[1] / h + 0.5) * 0.35 + 0.65;
        ids.push(
          this.vertex([cx + q[0] * cos + q[2] * sin, cy + q[1], cz - q[0] * sin + q[2] * cos], n[0] * cos + n[2] * sin, n[1], -n[0] * sin + n[2] * cos, k, this.ao * y),
        );
      }
    }
    const at = (i: number, axis: number) => ids[i * 3 + axis]!;
    const put = (a: number, b: number, c: number, d2: number, turn: boolean) => {
      if (turn) this.index.push(a, d2, c, a, c, b);
      else this.index.push(a, b, c, a, c, d2);
    };
    for (let axis = 0; axis < 3; axis++) {
      const [u, v] = [1 << ((axis + 1) % 3), 1 << ((axis + 2) % 3)];
      for (const s of [0, 1 << axis]) put(at(s, axis), at(s | u, axis), at(s | u | v, axis), at(s | v, axis), s === 0);
      // Скосяване между стените u и v, по ръба, успореден на axis.
      const [au, av] = [(axis + 1) % 3, (axis + 2) % 3];
      for (const s of [0, u, v, u | v]) put(at(s, au), at(s | (1 << axis), au), at(s | (1 << axis), av), at(s, av), ((s & u) !== 0) === ((s & v) !== 0));
    }
    for (let i = 0; i < 8; i++) {
      const odd = ((i & 1) + ((i >> 1) & 1) + ((i >> 2) & 1)) % 2;
      this.index.push(at(i, 0), at(i, odd ? 1 : 2), at(i, odd ? 2 : 1));
    }
    return this;
  }

  /** Кръгъл прът от a до b без капаци, с гладки нормали. `end` е радиусът при b. */
  tube(a: P3, b: P3, r: number, sides: number, color: string, end = r, ao: readonly [number, number] = [this.ao, this.ao]): this {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
    const len = Math.hypot(...d) || 1;
    const flat = Math.hypot(d[0], d[2]);
    // s е хоризонтален и напречен на пръта, t е перпендикулярен и на двата.
    const s: P3 = flat > 1e-6 ? [-d[2] / flat, 0, d[0] / flat] : [1, 0, 0];
    const t: P3 = [(d[1] * s[2] - d[2] * s[1]) / len, (d[2] * s[0] - d[0] * s[2]) / len, (d[0] * s[1] - d[1] * s[0]) / len];
    const k = bytes(color);
    const first = this.n;
    for (let i = 0; i < sides; i++) {
      const w = ((i + 0.5) / sides) * Math.PI * 2;
      const [c, z] = [Math.cos(w), Math.sin(w)];
      const n = [s[0] * c + t[0] * z, s[1] * c + t[1] * z, s[2] * c + t[2] * z] as const;
      this.vertex([a[0] + n[0] * r, a[1] + n[1] * r, a[2] + n[2] * r], ...n, k, ao[0]);
      this.vertex([b[0] + n[0] * end, b[1] + n[1] * end, b[2] + n[2] * end], ...n, k, ao[1]);
    }
    for (let i = 0; i < sides; i++) {
      const [p, q] = [first + i * 2, first + ((i + 1) % sides) * 2];
      this.index.push(p, q, q + 1, p, q + 1, p + 1);
    }
    return this;
  }

  /** Прът с квадратно сечение `w` и остри ръбове, без капаци. */
  beam(a: P3, b: P3, w: number, color: string): this {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
    const len = Math.hypot(...d) || 1;
    const flat = Math.hypot(d[0], d[2]);
    const h = w / 2;
    const s: P3 = flat > 1e-6 ? [(-d[2] / flat) * h, 0, (d[0] / flat) * h] : [h, 0, 0];
    const t: P3 = [(d[1] * s[2] - d[2] * s[1]) / len, (d[2] * s[0] - d[0] * s[2]) / len, (d[0] * s[1] - d[1] * s[0]) / len];
    const corner = (p: P3, i: number): P3 => {
      const [m, n] = ([[1, 1], [-1, 1], [-1, -1], [1, -1]] as const)[i % 4]!;
      return [p[0] + s[0] * m + t[0] * n, p[1] + s[1] * m + t[1] * n, p[2] + s[2] * m + t[2] * n];
    };
    for (let i = 0; i < 4; i++) this.quad(corner(a, i), corner(a, i + 1), corner(b, i + 1), corner(b, i), color);
    return this;
  }

  /** Топка: `n` меридиана, половината паралели. */
  ball(at: P3, r: number, color: string, n = 8): this {
    const k = bytes(color);
    const rows = Math.max(2, n >> 1);
    const first = this.n;
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i < n; i++) {
        const [a, b] = [(i / n) * Math.PI * 2, (j / rows) * Math.PI];
        const p = [Math.sin(b) * Math.cos(a), Math.cos(b), -Math.sin(b) * Math.sin(a)] as const;
        this.vertex([at[0] + p[0] * r, at[1] + p[1] * r, at[2] + p[2] * r], ...p, k, this.ao * (0.7 + 0.3 * p[1]));
      }
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < n; i++) {
        const [a, b] = [first + j * n + i, first + j * n + ((i + 1) % n)];
        if (j < rows - 1) this.index.push(a, a + n, b + n);
        if (j) this.index.push(a, b + n, b);
      }
    return this;
  }

  get empty(): boolean {
    return this.n === 0;
  }

  get triangles(): number {
    return this.index.length / 3;
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    const { n } = this;
    g.setAttribute('position', new BufferAttribute(this.pos.slice(0, n * 3), 3));
    g.setAttribute('normal', new BufferAttribute(this.nor.slice(0, n * 4), 4, true));
    g.setAttribute('color', new BufferAttribute(this.col.slice(0, n * 4), 4, true));
    g.setAttribute('mat', new BufferAttribute(this.mats.slice(0, n), 1));
    g.setIndex(new BufferAttribute(n > 65535 ? Uint32Array.from(this.index) : Uint16Array.from(this.index), 1));
    return g;
  }
}
