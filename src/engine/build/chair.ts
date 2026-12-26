import { BufferAttribute, BufferGeometry } from 'three';
import type { Detailing } from '../core/Quality';

/**
 * Седалката в залата: формована черупка с вълнообразна предница, облегалка със заоблени ъгли,
 * подлакътник върху обща стойка и греда. Началото е на стъпалото под центъра, гледа към +z.
 *
 * Атрибут `part` на връх: [вид, засенчване, 1 за частта, която се вдига, 1 за лист без гръб].
 * Лист без гръб се вижда и от двете страни, защото шейдърът го обръща към камерата.
 */
export const Part = { Shell: 0, Metal: 1, Plate: 2 } as const;
type PartId = (typeof Part)[keyof typeof Part];

type V3 = readonly [number, number, number];

/** Оста, около която се вдига седалката: [y, z]. Ползва я и шейдърът. */
export const HINGE = [0.435, -0.15] as const;

const PAN_Y = 0.455;
/** Половин ширина на облегалката и на седалката. */
const HALF = 0.225;

class Mesh {
  private pos: number[] = [];
  private nor: number[] = [];
  private part: number[] = [];
  private index: number[] = [];

  vertex(p: V3, n: V3, kind: PartId, ao: number, folds = false, sheet = false): number {
    const l = Math.hypot(...n) || 1;
    this.pos.push(...p);
    this.nor.push(n[0] / l, n[1] / l, n[2] / l);
    this.part.push(kind, ao, folds ? 1 : 0, sheet ? 1 : 0);
    return this.pos.length / 3 - 1;
  }

  tri(...ids: number[]): void {
    this.index.push(...ids);
  }

  /** Решетка от точки nu × nv; нормалите се смятат от съседите. `flip` я обръща. */
  grid(nu: number, nv: number, at: (u: number, v: number) => V3, flip: boolean, kind: PartId, ao: (p: V3) => number, folds: boolean): void {
    const id: number[] = [];
    for (let j = 0; j <= nv; j++)
      for (let i = 0; i <= nu; i++) {
        const [u, v] = [i / nu, j / nv];
        const e = 0.02;
        const [a, b] = [at(Math.min(1, u + e), v), at(Math.max(0, u - e), v)];
        const [c, d] = [at(u, Math.min(1, v + e)), at(u, Math.max(0, v - e))];
        const [x, y] = [[a[0] - b[0], a[1] - b[1], a[2] - b[2]], [c[0] - d[0], c[1] - d[1], c[2] - d[2]]] as const;
        const s = flip ? -1 : 1;
        const n: V3 = [(x[1]! * y[2]! - x[2]! * y[1]!) * s, (x[2]! * y[0]! - x[0]! * y[2]!) * s, (x[0]! * y[1]! - x[1]! * y[0]!) * s];
        const p = at(u, v);
        id.push(this.vertex(p, n, kind, ao(p), folds));
      }
    const w = nu + 1;
    for (let j = 0; j < nv; j++)
      for (let i = 0; i < nu; i++) {
        const [a, b, c, d] = [id[j * w + i]!, id[j * w + i + 1]!, id[(j + 1) * w + i + 1]!, id[(j + 1) * w + i]!];
        if (flip) this.tri(a, d, c, a, c, b);
        else this.tri(a, b, c, a, c, d);
      }
  }

  /** Плоскост a→b→c→d със своя нормала. */
  quad(a: V3, b: V3, c: V3, d: V3, kind: PartId, ao: (p: V3) => number, folds = false, sheet = false): void {
    const [u, w] = [[c[0] - a[0], c[1] - a[1], c[2] - a[2]], [d[0] - b[0], d[1] - b[1], d[2] - b[2]]] as const;
    const n: V3 = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
    const [i, j, k, l] = [a, b, c, d].map((p) => this.vertex(p, n, kind, ao(p), folds, sheet)) as [number, number, number, number];
    this.tri(i, j, k, i, k, l);
  }

  /** Кутия без долна стена. */
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, kind: PartId, ao: (p: V3) => number, ends = true): void {
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], kind, ao);
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], kind, ao);
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], kind, ao);
    if (!ends) return;
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], kind, ao);
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], kind, ao);
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('part', new BufferAttribute(new Float32Array(this.part), 4));
    g.setIndex(this.index);
    return g;
  }
}

const step = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Долу и назад е тъмно: там е съседният ред, гредата и бетонът. */
const shaded = (p: V3): number => 0.28 + 0.72 * step(0.36, 0.86, p[1] + Math.max(0, p[2]) * 0.7);
/** Ъгълът между седалката и облегалката. */
const seated = (p: V3): number => Math.min(shaded(p) + 0.2, 0.5 + 0.5 * step(-0.2, 0.05, p[2]) + 0.5 * step(0.5, 0.72, p[1]));

/** Облегалката: v от долу нагоре. Дебелината изчезва по контура и ръбът излиза заоблен. */
function back(front: boolean, thick: number) {
  return (u: number, v: number): V3 => {
    const s = u * 2 - 1;
    // Горните ъгли са със закръгление около 7 см.
    const half = HALF * (1 - 0.3 * Math.max(0, (v - 0.72) / 0.28) ** 2.4 - 0.05 * (1 - v));
    const lift = 0.018 * (1 - s * s) * step(0.6, 1, v);
    const y = 0.47 + 0.42 * v + lift;
    const lean = -0.185 - 0.09 * v ** 1.4 + 0.02 * Math.sin(v * Math.PI);
    const wrap = 0.035 * s * s * (0.4 + 0.6 * (1 - v));
    const edge = Math.sqrt(Math.max(0, 1 - s ** 6)) * Math.sqrt(Math.max(0, 1 - (2 * v - 1) ** 10));
    return [s * half, y, lean + wrap - (front ? 0 : thick * edge)];
  };
}

/** Седалката: v от облегалката към коленете, накрая се извива надолу. */
function pan(top: boolean, thick: number) {
  return (u: number, v: number): V3 => {
    const s = u * 2 - 1;
    const half = HALF * (1 - 0.1 * Math.max(0, (v - 0.75) / 0.25) ** 2);
    const z = -0.17 + 0.41 * Math.min(1, v * 1.04);
    const fall = 0.055 * step(0.74, 1, v);
    const dish = 0.022 * (1 - s * s) * Math.sin(Math.min(1, v * 1.15) * Math.PI);
    const edge = Math.sqrt(Math.max(0, 1 - s ** 6)) * Math.sqrt(Math.max(0, 1 - (2 * v - 1) ** 10));
    return [s * half, PAN_Y + 0.012 * s * s - dish - fall - (top ? 0 : thick * edge), z];
  };
}

function near(): BufferGeometry {
  const m = new Mesh();
  m.grid(6, 4, back(true, 0.03), false, Part.Shell, seated, false);
  m.grid(4, 3, back(false, 0.03), true, Part.Shell, shaded, false);
  m.grid(6, 5, pan(true, 0.03), true, Part.Shell, seated, true);
  m.grid(4, 2, pan(false, 0.035), false, Part.Shell, () => 0.4, true);
  // Общата стойка и подлакътникът са само отляво: дясната е на съседа.
  const x = -0.262;
  m.box(x - 0.022, x + 0.022, 0.625, 0.655, -0.2, 0.09, Part.Metal, () => 0.95);
  m.box(x - 0.014, x + 0.014, 0.02, 0.625, -0.17, -0.1, Part.Metal, (p) => 0.2 + p[1]);
  m.box(x - 0.03, x + 0.03, 0, 0.02, -0.24, 0.02, Part.Metal, () => 0.3);
  m.box(-0.27, 0.27, 0.33, 0.375, -0.17, -0.12, Part.Metal, () => 0.3, false);
  // Табелка за номер, без номер.
  m.quad([0.03, 0.835, -0.306], [-0.03, 0.835, -0.306], [-0.03, 0.865, -0.309], [0.03, 0.865, -0.309], Part.Plate, () => 1);
  return m.build();
}

function mid(): BufferGeometry {
  const m = new Mesh();
  m.grid(2, 3, back(true, 0.03), false, Part.Shell, seated, false);
  m.grid(2, 2, back(false, 0.03), true, Part.Shell, shaded, false);
  m.grid(2, 2, pan(true, 0.03), true, Part.Shell, seated, true);
  // Отдолу и подлакътникът са по един лист.
  m.quad([-HALF, 0.42, -0.17], [HALF, 0.42, -0.17], [HALF * 0.9, 0.39, 0.23], [-HALF * 0.9, 0.39, 0.23], Part.Shell, () => 0.4, true);
  m.quad([-0.262, 0, -0.1], [-0.262, 0, -0.16], [-0.262, 0.64, -0.16], [-0.262, 0.64, -0.1], Part.Metal, (p) => 0.2 + p[1], false, true);
  m.quad([-0.285, 0.65, 0.09], [-0.24, 0.65, 0.09], [-0.24, 0.65, -0.2], [-0.285, 0.65, -0.2], Part.Metal, () => 0.95, false, true);
  return m.build();
}

/** Два листа: облегалка и седалка. */
function far(): BufferGeometry {
  const m = new Mesh();
  m.quad([-HALF, 0.46, -0.18], [HALF, 0.46, -0.18], [HALF * 0.94, 0.9, -0.27], [-HALF * 0.94, 0.9, -0.27], Part.Shell, shaded, false, true);
  m.quad([-HALF, 0.42, 0.24], [HALF, 0.42, 0.24], [HALF, 0.46, -0.18], [-HALF, 0.46, -0.18], Part.Shell, seated, true, true);
  return m.build();
}

/** От другия край на залата седалката е под 5 пиксела: един лист от коленете до върха на облегалката. */
function speck(): BufferGeometry {
  const m = new Mesh();
  m.quad([-HALF, 0.42, 0.17], [HALF, 0.42, 0.17], [HALF, 0.88, -0.27], [-HALF, 0.88, -0.27], Part.Shell, shaded, false, true);
  return m.build();
}

/** Седалката от най-подробна към най-проста, в реда на `chairLevel`. */
export const chairs = (): BufferGeometry[] => [near(), mid(), far(), speck()];

/**
 * Кое ниво да се рисува за сектор на `d` метра от камерата. `active` е секторът, в който се избира или седи.
 * На слабо устройство най-подробното не се ползва: един сектор би изял половината кадър.
 */
export function chairLevel(d: number, active: boolean, q: Detailing): 0 | 1 | 2 | 3 {
  const light = q.seat < 10;
  if (!light && (active || d < q.seat / 4)) return 0;
  if (active || d < q.seat) return 1;
  return light && d > 35 ? 3 : 2;
}
