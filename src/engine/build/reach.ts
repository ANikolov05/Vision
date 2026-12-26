import { Box3, LOD, Mesh, type Camera } from 'three';
import type { Disposer } from '../core/disposer';
import type { Materials } from '../core/Materials';
import type { Geo } from './geo';

/** До колко метра от камерата се рисува на всяко от нивата TIER 0 до 3. */
export type Range = readonly [number, number, number, number];
export const ALWAYS: Range = [Infinity, Infinity, Infinity, Infinity];

/**
 * Дребни неща, които си струва да се рисуват само отблизо или само на по-добро устройство.
 * Наследява LOD, защото three го пита за всеки кадър и камера, преди да обходи децата му.
 */
export class Reach extends LOD {
  constructor(
    private readonly mats: Materials,
    private readonly box: Box3,
    private readonly range: Range,
    /** Кота, над която окаченото би застанало между камерата и залата. */
    private readonly below = Infinity,
  ) {
    super();
  }

  override update(camera: Camera): void {
    const { position } = camera;
    const on = position.y < this.below && this.box.distanceToPoint(position) < this.range[this.mats.look.tier];
    for (const o of this.children) o.visible = on;
  }
}

/** Мрежа в `Reach`; празна геометрия не дава нищо. */
export function within(geo: Geo, mats: Materials, owner: Disposer, range: Range, below = Infinity): Reach[] {
  if (geo.empty) return [];
  const g = owner.add(geo.build());
  g.computeBoundingBox();
  const m = new Mesh(g, mats.solid);
  m.renderOrder = 2;
  m.matrixAutoUpdate = false;
  const r = new Reach(mats, g.boundingBox!, range, below);
  r.add(m);
  return [r];
}
