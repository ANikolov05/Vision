import {
  DataTexture, DynamicDrawUsage, FloatType, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NearestFilter, RGBAFormat,
  RGBAIntegerFormat, UnsignedByteType, UnsignedIntType, type BufferGeometry,
} from 'three';
import type { Disposer } from '../core/disposer';
import { TABLE_W } from '../shaders/seat';

/** Списък от номера на места, които се рисуват с една форма. */
export class IdList {
  readonly mesh: Mesh<InstancedBufferGeometry>;
  private readonly ids: InstancedBufferAttribute;
  n = 0;

  constructor(base: BufferGeometry, material: Mesh['material'], capacity: number, order: number, owner: Disposer) {
    const g = owner.add(new InstancedBufferGeometry());
    g.setIndex(base.index);
    for (const k in base.attributes) g.setAttribute(k, base.getAttribute(k));
    this.ids = new InstancedBufferAttribute(new Uint32Array(capacity), 1);
    this.ids.setUsage(DynamicDrawUsage);
    g.setAttribute('iId', this.ids);
    g.instanceCount = 0;
    this.mesh = new Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = order;
    this.mesh.visible = false;
  }

  add(id: number): void {
    this.ids.array[this.n++] = id;
  }

  commit(): void {
    this.mesh.visible = this.n > 0;
    this.mesh.geometry.instanceCount = this.n;
    if (!this.n) return;
    this.ids.clearUpdateRanges();
    this.ids.addUpdateRange(0, this.n);
    this.ids.needsUpdate = true;
  }
}

/** Числова таблица за шейдъра: по един тексел на ред, `TABLE_W` на ширина. */
export function table(data: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer> | Uint8Array<ArrayBuffer>, owner: Disposer, w: number = TABLE_W): DataTexture {
  const float = data instanceof Float32Array;
  const t = new DataTexture(
    data, w, data.length / 4 / w,
    float ? RGBAFormat : RGBAIntegerFormat, float ? FloatType : data instanceof Uint32Array ? UnsignedIntType : UnsignedByteType,
  );
  t.minFilter = t.magFilter = NearestFilter;
  t.needsUpdate = true;
  return owner.add(t);
}
/** Дължина на масива за толкова реда, до цяла линия от таблицата. */
export const padded = (rows: number): number => Math.ceil(rows / TABLE_W) * TABLE_W * 4;
