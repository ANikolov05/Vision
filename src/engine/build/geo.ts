import { BufferAttribute, BufferGeometry, Color, Float32BufferAttribute } from 'three';
import { Mat, type MatId } from '../shaders/surface';

export { Mat, type MatId };

export type P3 = readonly [number, number, number];

/** Засенчване в четирите върха на плоскост, по реда a, b, c, d: 1 открито, 0 напълно закрито. */
export type Ao = readonly [number, number, number, number];

/**
 * Събира много плоскости в една геометрия с цвят по върховете, за да е една заявка за рисуване.
 * Координатите са световни, в метри. Цветовете са sRGB.
 *
 *   g.use(Mat.Concrete).quad(a, b, c, d, '#777777');
 *   g.use(Mat.Metal).box(...);
 *   g.quad(a, b, c, d, color, false, [1, 1, 0.5, 0.5]);   // по-тъмно при c и d
 */
export class Geo {
  /** Материалът на следващите плоскости; за светещи геометрии: силата на светене (вж. Mat). */
  mat: number = Mat.Paint;
  /** Засенчване за следващите плоскости, когато `quad` не получи свое. */
  ao = 1;
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private mats: number[] = [];

  /** Задава материала и, по желание, общото засенчване за всичко след това. */
  use(mat: MatId, ao = 1): this {
    this.mat = mat;
    this.ao = ao;
    return this;
  }

  /** За светещи геометрии (материал `glow`): 1 показва цвета какъвто е, 2 до 6 свети и дава ореол. */
  power(k: number): this {
    this.mat = k;
    return this;
  }

  /**
   * Четириъгълник a→b→c→d. Нормалата е по дясната ръка; `flip` я обръща заедно с посоката.
   * Смята се от диагоналите, за да е вярна и когато два съседни върха съвпадат.
   */
  quad(a: P3, b: P3, c: P3, d: P3, color: string, flip = false, ao?: Ao): this {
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
    const at = [a, b, c, d];
    for (const i of flip ? [0, 3, 2, 0, 2, 1] : [0, 1, 2, 0, 2, 3]) {
      this.pos.push(...at[i]!);
      this.nor.push(...n);
      this.col.push(r * 255, g * 255, bl * 255, (ao ? ao[i]! : this.ao) * 255);
      this.mats.push(this.mat);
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
    g.setAttribute('color', new BufferAttribute(Uint8Array.from(this.col, Math.round), 4, true));
    g.setAttribute('mat', new Float32BufferAttribute(this.mats, 1));
    return g;
  }
}
