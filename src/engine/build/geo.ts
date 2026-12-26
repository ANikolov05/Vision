import { BufferGeometry, Color, Float32BufferAttribute } from 'three';

export type P3 = readonly [number, number, number];

/**
 * Събира много плоскости в една геометрия с цвят по върховете, за да е една заявка за рисуване.
 * Координатите са световни, в метри.
 */
export class Geo {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];

  /**
   * Четириъгълник a→b→c→d. Нормалата е по дясната ръка; `flip` я обръща заедно с посоката.
   * Смята се от диагоналите, за да е вярна и когато два съседни върха съвпадат.
   */
  quad(a: P3, b: P3, c: P3, d: P3, color: string, flip = false): this {
    const u = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
    const v = [d[0] - b[0], d[1] - b[1], d[2] - b[2]] as const;
    let n: [number, number, number] = [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ];
    const s = (flip ? -1 : 1) / (Math.hypot(...n) || 1);
    n = [n[0] * s, n[1] * s, n[2] * s];
    const { r, g, b: bl } = new Color(color);
    for (const p of flip ? [a, d, c, a, c, b] : [a, b, c, a, c, d]) {
      this.pos.push(...p);
      this.nor.push(...n);
      this.col.push(r, g, bl);
    }
    return this;
  }

  /** Кутия по център и размери, завъртяна около вертикалата с `yaw` радиана. */
  box(cx: number, cy: number, cz: number, w: number, h: number, d: number, color: string, yaw = 0): this {
    const s = Math.sin(yaw);
    const c = Math.cos(yaw);
    const p = (x: number, y: number, z: number): P3 => {
      const lx = (x * w) / 2;
      const lz = (z * d) / 2;
      return [cx + lx * c + lz * s, cy + (y * h) / 2, cz - lx * s + lz * c];
    };
    this.quad(p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1), p(-1, 1, -1), color);
    this.quad(p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1), color);
    this.quad(p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1), color);
    this.quad(p(1, -1, -1), p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1), color);
    this.quad(p(1, -1, 1), p(1, -1, -1), p(1, 1, -1), p(1, 1, 1), color);
    this.quad(p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1), color);
    return this;
  }

  get empty(): boolean {
    return this.pos.length === 0;
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new Float32BufferAttribute(this.col, 3));
    return g;
  }
}
