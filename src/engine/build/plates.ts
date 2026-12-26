import {
  BufferAttribute, BufferGeometry, CanvasTexture, Color, DynamicDrawUsage, InstancedBufferAttribute,
  InstancedBufferGeometry, Mesh, PlaneGeometry, Vector3, type Group, type PerspectiveCamera, type Ray,
} from 'three';
import type { Pt } from '../../schema';
import { dist, mix, type SeatSector } from '../../seatmap';
import type { Disposer } from '../core/disposer';
import type { Materials } from '../core/Materials';
import { labelScale, spanAt } from '../core/math';
import { OVERLAY } from '../core/Post';
import { LABEL_SIZE } from '../shaders/plates';
import type { SceneState } from '../types';

const CELL = { w: 192, h: 80 };
const FONT = 66;
/** Главните букви са 0,7 от размера на шрифта. */
const CAP = (0.7 * FONT) / CELL.h;

/** Цветните плоскости над отворените сектори и надписите им: две заявки за рисуване общо. */
export class Plates {
  private sectors: SeatSector[];
  private corners: Vector3[][] = [];
  private tint: BufferAttribute;
  private index: BufferAttribute;
  private opacity: InstancedBufferAttribute;
  /** iL: център и мащаб на надписа. */
  private at: InstancedBufferAttribute;
  /** За всеки надпис: най-малък мащаб и каква част от клетката заема текстът. */
  private base: number[];
  private textWidth: number[];
  private atlas: CanvasTexture;
  private columns: number;
  private key = '';
  private meshes: Mesh[] = [];
  private font = 'sans-serif';

  constructor(state: SceneState, mats: Materials, owner: Disposer, group: Group) {
    this.sectors = state.map.sectors.filter((s) => state.open[s.index] && s.count > 0);
    const n = this.sectors.length;
    const pos = new Float32Array(n * 12);
    this.tint = new BufferAttribute(new Float32Array(n * 16), 4).setUsage(DynamicDrawUsage);
    this.index = new BufferAttribute(new Uint16Array(n * 6), 1).setUsage(DynamicDrawUsage);

    this.columns = Math.max(1, Math.min(8, Math.ceil(Math.sqrt(n / 2))));
    const rows = Math.max(1, Math.ceil(n / this.columns));
    const canvas = document.createElement('canvas');
    canvas.width = this.columns * CELL.w;
    canvas.height = rows * CELL.h;
    this.atlas = owner.add(new CanvasTexture(canvas));

    this.at = new InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(DynamicDrawUsage);
    this.base = this.sectors.map(({ def }) => (dist(def.shape.points[0], def.shape.points[1]) < 6.5 ? 0.72 : 1));
    this.textWidth = this.sectors.map(() => 1);
    const uv = new Float32Array(n * 4);
    this.opacity = new InstancedBufferAttribute(new Float32Array(n), 1).setUsage(DynamicDrawUsage);

    this.sectors.forEach((s, i) => {
      const [a, b, c, d] = s.def.shape.points;
      const lift = s.numbered ? 0 : 0.35;
      const [y0, y1] = [s.def.baseHeight + 1.7 + lift, s.top + 1.9 + lift];
      const center: Pt = [s.center[0], s.center[2]];
      const v = (p: Pt, y: number) => {
        const m = mix(p, center, 0.05);
        return new Vector3(m[0], y, m[1]);
      };
      const quad = [v(a, y0), v(b, y0), v(c, y1), v(d, y1)];
      this.corners.push(quad);
      const color = new Color(state.colors[s.index] ?? '#8a8a8a');
      quad.forEach((q, k) => {
        q.toArray(pos, i * 12 + k * 3);
        color.toArray(this.tint.array, i * 16 + k * 4);
      });
      this.at.array.set([s.center[0], s.center[1] + 2.6 + lift, s.center[2], this.base[i]!], i * 4);
      uv.set([(i % this.columns) / this.columns, 1 - (Math.floor(i / this.columns) + 1) / rows, 1 / this.columns, 1 / rows], i * 4);
    });

    const g = owner.add(new BufferGeometry());
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('tint', this.tint);
    g.setIndex(this.index);
    const plates = new Mesh(g, mats.plate);
    plates.renderOrder = 20;

    const plane = new PlaneGeometry(1, 1);
    const l = owner.add(new InstancedBufferGeometry());
    l.setIndex(plane.index);
    l.setAttribute('position', plane.getAttribute('position'));
    l.setAttribute('iL', this.at);
    l.setAttribute('iU', new InstancedBufferAttribute(uv, 4));
    l.setAttribute('iO', this.opacity);
    l.instanceCount = n;
    const labels = new Mesh(l, mats.variant(mats.labels, { uAtlas: { value: this.atlas } }, owner));
    labels.renderOrder = 21;
    for (const m of [plates, labels]) {
      m.frustumCulled = false;
      m.layers.set(OVERLAY);
      group.add(m);
      this.meshes.push(m);
    }
    this.paint(null, null);
  }

  setFont(font: string): void {
    this.font = font;
    this.draw();
  }

  /** Надписите. Вика се пак, когато шрифтът се зареди. */
  draw(): void {
    const canvas = this.atlas.image as HTMLCanvasElement;
    const x = canvas.getContext('2d');
    if (!x) return;
    x.clearRect(0, 0, canvas.width, canvas.height);
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.lineJoin = 'round';
    x.lineWidth = 12;
    x.strokeStyle = 'rgba(10,8,14,.85)';
    x.fillStyle = '#fff';
    this.sectors.forEach((s, i) => {
      const [cx, cy] = [((i % this.columns) + 0.5) * CELL.w, (Math.floor(i / this.columns) + 0.5) * CELL.h];
      x.font = `800 ${FONT}px ${this.font}`;
      const w = x.measureText(s.id).width;
      const max = CELL.w - 18;
      if (w > max) x.font = `800 ${Math.floor((FONT * max) / w)}px ${this.font}`;
      this.textWidth[i] = Math.min(w, max) / CELL.w;
      x.strokeText(s.id, cx, cy + 2);
      x.fillText(s.id, cx, cy + 2);
    });
    this.atlas.needsUpdate = true;
  }

  set visible(on: boolean) {
    for (const m of this.meshes) m.visible = on;
  }
  get visible(): boolean {
    return this.meshes[0]!.visible;
  }

  paint(hover: number | null, only: ReadonlySet<number> | null): void {
    const key = `${hover}|${only ? [...only].join() : ''}|${only !== null}`;
    if (key === this.key) return;
    this.key = key;
    this.sectors.forEach((s, i) => {
      const dim = only !== null && !only.has(s.index);
      const a = hover === s.index ? 0.85 : dim ? 0.03 : only ? 0.62 : 0.3;
      for (let k = 0; k < 4; k++) this.tint.array[i * 16 + k * 4 + 3] = a;
      this.opacity.array[i] = dim ? 0.15 : 1;
    });
    this.tint.needsUpdate = true;
    this.opacity.needsUpdate = true;
  }

  /**
   * Подрежда за сегашната камера: прозрачните плоскости се рисуват от най-далечната към
   * най-близката, а надписите на малък екран порастват. `height` е височината на изгледа в пиксели.
   */
  arrange(camera: PerspectiveCamera, height: number): void {
    const eye = camera.position;
    const p = new Vector3();
    const k = (height / 2) * camera.projectionMatrix.elements[5]!;
    this.sectors.forEach((_, i) => {
      const depth = -p.fromArray(this.at.array, i * 4).applyMatrix4(camera.matrixWorldInverse).z;
      const ring = this.corners[i]!.map((c): Pt => [p.copy(c).project(camera).x, p.y]);
      // Ширината на плоскостта през средата ѝ: клиновете и косите сектори са по-тесни от рамката си.
      const [x0, x1] = spanAt(ring, 1, ring.reduce((a, q) => a + q[1] / 4, 0)) ?? [0, 0];
      const plate = ((x1 - x0) / 2) * height * camera.aspect;
      const px = (k / depth) * this.base[i]!;
      this.at.array[i * 4 + 3] = labelScale(
        this.base[i]!, px * LABEL_SIZE[1] * CAP, px * LABEL_SIZE[0] * this.textWidth[i]!, plate,
      );
    });
    this.at.needsUpdate = true;
    const order = this.sectors
      .map((s, i) => [i, (s.center[0] - eye.x) ** 2 + (s.center[1] - eye.y) ** 2 + (s.center[2] - eye.z) ** 2] as const)
      .sort((a, b) => b[1] - a[1]);
    order.forEach(([i], k) => this.index.array.set([0, 1, 2, 0, 2, 3].map((q) => i * 4 + q), k * 6));
    this.index.needsUpdate = true;
  }

  pick(ray: Ray): number | null {
    const hit = new Vector3();
    let best = Infinity;
    let found: number | null = null;
    this.corners.forEach(([a, b, c, d], i) => {
      const p = ray.intersectTriangle(a!, b!, c!, false, hit) ?? ray.intersectTriangle(a!, c!, d!, false, hit);
      const far = p ? p.distanceTo(ray.origin) : Infinity;
      if (far < best) {
        best = far;
        found = this.sectors[i]!.index;
      }
    });
    return found;
  }
}
