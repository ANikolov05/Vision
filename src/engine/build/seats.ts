import {
  Box3, BufferGeometry, Color, CircleGeometry, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry,
  Mesh, Sphere, Vector3, type Camera, type Group,
} from 'three';
import { isStand, type SeatMap, type SeatSector } from '../../seatmap';
import type { SceneState } from '../types';
import type { Disposer } from '../core/disposer';
import type { Materials } from '../core/Materials';
import type { Detailing } from '../core/Quality';
import { noise } from '../core/math';
import { Look } from '../shaders/seat';
import { Geo } from './geo';
import { personGeometry, type Detail } from './people';

/** Толкова заявки най-много за столове и публика; при повече сектори съседните се рисуват заедно. */
const MAX_DRAWS = 132;

interface Batch {
  sectors: number[];
  floor: boolean;
  seats: Mesh;
  seatGeo: BufferGeometry[];
  crowd: Mesh | null;
  crowdGeo: Partial<Record<Detail, InstancedBufferGeometry>>;
  attrs: Record<'iP' | 'iD' | 'iC' | 'iS', InstancedBufferAttribute>;
  count: number;
  box: Box3;
  sphere: Sphere;
}

/** Обща форма, повторена за всяко място. Атрибутите на местата са споделени между нивата на детайл. */
function instanced(base: BufferGeometry, attrs: Record<string, InstancedBufferAttribute>, count: number, sphere: Sphere | null) {
  const g = new InstancedBufferGeometry();
  g.setIndex(base.index);
  for (const k of ['position', 'normal', 'part']) if (base.hasAttribute(k)) g.setAttribute(k, base.getAttribute(k));
  for (const k in attrs) g.setAttribute(k, attrs[k]!);
  g.instanceCount = count;
  g.boundingSphere = sphere;
  return g;
}

function chairs(): BufferGeometry[] {
  const full = new Geo().box(0, 0.42, 0.02, 0.46, 0.09, 0.44, '#ffffff').box(0, 0.72, -0.2, 0.46, 0.5, 0.07, '#ffffff');
  // Отдалеч остават облегалката от двете страни и седалката отгоре и отпред.
  const [w, z] = [0.23, 0.24];
  const lite = new Geo()
    .quad([-w, 0.44, -0.165], [w, 0.44, -0.165], [w, 0.97, -0.165], [-w, 0.97, -0.165], '#ffffff')
    .quad([w, 0.44, -0.235], [-w, 0.44, -0.235], [-w, 0.97, -0.235], [w, 0.97, -0.235], '#ffffff')
    .quad([-w, 0.465, z], [w, 0.465, z], [w, 0.465, -0.2], [-w, 0.465, -0.2], '#ffffff')
    .quad([-w, 0.375, z], [w, 0.375, z], [w, 0.465, z], [-w, 0.465, z], '#ffffff');
  return [full.build(), lite.build()];
}

export class Seats {
  readonly batches: Batch[] = [];
  /** Къде е всяко място: партида и позиция в нея. */
  private batchOf: Uint16Array;
  private slotOf: Uint32Array;
  private selected = new Set<number>();
  private people = new Map<Detail, BufferGeometry>();
  private near: Mesh[] = [];

  constructor(
    private readonly state: SceneState,
    private readonly mats: Materials,
    private readonly owner: Disposer,
    private readonly group: Group,
  ) {
    this.batchOf = new Uint16Array(state.map.count);
    this.slotOf = new Uint32Array(state.map.count);
  }

  *build(): Generator<void, void, void> {
    const { map, open } = this.state;
    const bases = chairs();
    const disc = new CircleGeometry(0.19, 8).rotateX(-Math.PI / 2).translate(0, 0.03, 0);
    const kinds = new Map<string, SeatSector[]>();
    for (const s of map.sectors) {
      if (!s.count) continue;
      const key = [open[s.index], s.numbered, s.def.stand, s.def.tier].join();
      kinds.set(key, [...(kinds.get(key) ?? []), s]);
    }
    const per = Math.ceil((map.sectors.length + open.filter(Boolean).length) / MAX_DRAWS);
    for (const list of kinds.values())
      for (let i = 0; i < list.length; i += per) {
        this.addBatch(list.slice(i, i + per), bases, disc);
        yield;
      }
    // Публиката ползва готовите форми; тук се правят предварително, за да не засичат кадър.
    for (const d of [3, 2, 1, 0] as const) {
      this.person(d);
      yield;
    }
  }

  private person(d: Detail): BufferGeometry {
    let g = this.people.get(d);
    if (!g) this.people.set(d, (g = personGeometry(d)));
    return g;
  }

  private addBatch(sectors: SeatSector[], chair: BufferGeometry[], disc: BufferGeometry): void {
    const { map, open, colors } = this.state;
    const n = sectors.reduce((a, s) => a + s.count, 0);
    const attrs = {
      iP: new InstancedBufferAttribute(new Float32Array(n * 3), 3),
      iD: new InstancedBufferAttribute(new Float32Array(n * 4), 4),
      iC: new InstancedBufferAttribute(new Uint8Array(n * 4), 4, true),
      iS: new InstancedBufferAttribute(new Float32Array(n), 1),
    };
    attrs.iS.setUsage(DynamicDrawUsage);
    // Разбъркан ред: на слаби устройства се рисуват само първите от списъка и дупките са равномерни.
    const order: number[] = [];
    for (const s of sectors) for (let i = s.start; i < s.start + s.count; i++) order.push(i);
    const key = new Map(order.map((i) => [i, noise(i, 7)]));
    order.sort((a, b) => key.get(a)! - key.get(b)!);

    const first = sectors[0]!;
    const batch = this.batches.length;
    const box = new Box3();
    const p = new Vector3();
    const tint = new Map(sectors.map((s) => [s.index, new Color(colors[s.index] ?? '#8a8a8a')]));
    order.forEach((seat, slot) => {
      const s = map.sectors[map.sectorOf[seat]!]!;
      seatPosition(map, s, seat, p);
      box.expandByPoint(p);
      p.toArray(attrs.iP.array, slot * 3);
      const u = noise(seat);
      attrs.iD.array.set([Math.atan2(s.facing[0], s.facing[1]), s.index, u, s.numbered ? 1 : 1.27 + 0.12 * (noise(seat, 5) - 0.5)], slot * 4);
      const c = tint.get(s.index)!;
      attrs.iC.array.set([c.r * 255, c.g * 255, c.b * 255, isStand(s) ? (s.numbered ? 0 : 85) : s.numbered ? 255 : 170], slot * 4);
      this.batchOf[seat] = batch;
      this.slotOf[seat] = slot;
    });
    box.min.x -= 0.4;
    box.min.z -= 0.4;
    box.max.x += 0.4;
    box.max.z += 0.4;
    box.max.y += 2;
    const sphere = box.getBoundingSphere(new Sphere());

    const seatGeo = (first.numbered ? chair : [disc]).map((g) => this.owner.add(instanced(g, attrs, n, sphere)));
    const seats = this.mesh(seatGeo[seatGeo.length - 1]!, first.numbered ? this.mats.seat : this.mats.spot, 0);
    const b: Batch = {
      sectors: sectors.map((s) => s.index), floor: !isStand(first), seats, seatGeo, crowd: null, crowdGeo: {}, attrs, count: n, box, sphere,
    };
    if (open[first.index]) {
      b.crowd = this.mesh(this.crowdGeo(b, 3), this.mats.crowdFar, -1);
    }
    this.batches.push(b);
    for (const seat of order) this.write(seat);
  }

  private mesh(g: BufferGeometry, m: Mesh['material'], order: number): Mesh {
    const mesh = new Mesh(g, m);
    mesh.renderOrder = order;
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
    return mesh;
  }

  private crowdGeo(b: Batch, d: Detail): InstancedBufferGeometry {
    return (b.crowdGeo[d] ??= this.owner.add(instanced(this.person(d), b.attrs, b.count, b.sphere)));
  }

  private write(seat: number): void {
    const { map, status, open } = this.state;
    const look = !open[map.sectorOf[seat]!] ? Look.Closed : this.selected.has(seat) ? Look.Selected : (status[seat] ?? 0);
    const { iS } = this.batches[this.batchOf[seat]!]!.attrs;
    iS.array[this.slotOf[seat]!] = look;
    iS.needsUpdate = true;
  }

  select(seats: readonly number[]): void {
    const before = this.selected;
    this.selected = new Set(seats);
    for (const s of before) this.write(s);
    for (const s of seats) this.write(s);
  }

  isSelected(seats: readonly number[]): boolean {
    return seats.length === this.selected.size && seats.every((s) => this.selected.has(s));
  }

  setStatus(status: Uint8Array): void {
    if (status.length !== this.state.map.count) throw new RangeError('Състоянията не са за тази подредба на залата');
    this.state.status = status;
    for (let i = 0; i < this.state.map.count; i++) this.write(i);
  }

  /** Избира ниво на детайл за всеки сектор според разстоянието до камерата. */
  update(camera: Camera, q: Detailing): void {
    const house = this.mats.uniforms.uHouse.value;
    const act = this.mats.uniforms.uAct.value;
    for (const b of this.batches) {
      const d = b.box.distanceToPoint(camera.position);
      const active = b.sectors.includes(act);
      const full = active || d < q.seat;
      if (b.seatGeo.length > 1) b.seats.geometry = b.seatGeo[full ? 0 : 1]!;
      if (!b.crowd) continue;
      // При работна светлина публиката по трибуните е свита до нула: няма смисъл да се рисува.
      b.crowd.visible = !(house > 0.995 && (!b.floor || (active && b.sectors.length === 1)));
      const mid = d < q.mid * (b.crowd.material === this.mats.crowd ? 1.1 : 1);
      const g = this.crowdGeo(b, mid ? 2 : 3);
      g.instanceCount = !mid && d > q.thinFrom ? Math.ceil(b.count * q.thin) : b.count;
      b.crowd.geometry = g;
      b.crowd.material = mid ? this.mats.crowd : this.mats.crowdFar;
    }
  }

  /**
   * Хората около избраното място, с повече детайл. Тези непосредствено пред очите и тези, които
   * закриват центъра, се смаляват: зрителят усеща ред пред себе си, но вижда сцената.
   */
  setNear(eye: Vector3 | null, focus: Vector3, sill: number, q: Detailing): void {
    for (const m of this.near) {
      this.group.remove(m);
      m.geometry.dispose();
    }
    this.near = [];
    const U = this.mats.uniforms.uNear.value;
    if (!eye) {
      U.set(0, -1000, 0, 0);
      return;
    }
    const { map, open } = this.state;
    U.set(eye.x, eye.y - 1.24, eye.z, q.near);
    const at = new Vector3(U.x, U.y, U.z);
    const p = new Vector3();
    const lists: { seat: number; scale: number }[][] = [[], []];
    const dir = new Vector3(focus.x - eye.x, 0, focus.z - eye.z);
    const reach = dir.length() || 1;
    dir.divideScalar(reach);
    for (const b of this.batches) {
      if (!b.crowd || b.box.distanceToPoint(at) > q.near) continue;
      for (const si of b.sectors) {
        const s = map.sectors[si]!;
        if (!open[si]) continue;
        for (let i = s.start; i < s.start + s.count; i++) {
          seatPosition(map, s, i, p);
          const d = p.distanceTo(at);
          if (d >= q.near || this.selected.has(i)) continue;
          const base = s.numbered ? 1 : 1.27;
          const scale = manage(p, eye, dir, reach, sill, base);
          if (scale > 0) lists[d < q.fine ? 0 : 1]!.push({ seat: i, scale });
        }
      }
    }
    lists.forEach((list, detail) => {
      const n = list.length;
      if (!n) return;
      const attrs = {
        iP: new InstancedBufferAttribute(new Float32Array(n * 3), 3),
        iD: new InstancedBufferAttribute(new Float32Array(n * 4), 4),
        iC: new InstancedBufferAttribute(new Uint8Array(n * 4), 4, true),
        iS: new InstancedBufferAttribute(new Float32Array(n), 1),
      };
      list.forEach(({ seat, scale }, k) => {
        const from = this.batches[this.batchOf[seat]!]!.attrs;
        const slot = this.slotOf[seat]!;
        for (const key of ['iP', 'iD', 'iC'] as const) {
          const size = attrs[key].itemSize;
          for (let j = 0; j < size; j++) attrs[key].array[k * size + j] = from[key].array[slot * size + j]!;
        }
        attrs.iD.array[k * 4 + 3] = scale;
      });
      const m = this.mesh(instanced(this.person(detail as Detail), attrs, n, new Sphere(at, q.near + 2)), this.mats.crowdNear, -2);
      this.near.push(m);
    });
  }

  release(): void {
    for (const m of this.near) m.geometry.dispose();
  }

  dispose(): void {
    this.release();
    this.near = [];
  }
}

/** Мястото на пода. Правостоящите са леко разместени, за да не стоят в решетка. */
function seatPosition(map: SeatMap, s: SeatSector, seat: number, out: Vector3): Vector3 {
  out.fromArray(map.position, seat * 3);
  if (s.def.shape.kind === 'standing') {
    const r = s.def.shape.spacing * 0.55;
    out.x += (noise(seat, 1) - 0.5) * r;
    out.z += (noise(seat, 2) - 0.5) * r;
  }
  return out;
}

/** Мащаб на човек близо до камерата; 0 го скрива. */
function manage(p: Vector3, eye: Vector3, dir: Vector3, reach: number, sill: number, base: number): number {
  const TOP = 1.44;
  const [dx, dz] = [p.x - eye.x, p.z - eye.z];
  const flat = Math.hypot(dx, dz);
  // Съседните места са на половин метър: главите там запълват екрана при оглеждане.
  if (flat < 0.72) return 0;
  const head = Math.hypot(flat, p.y + 1.2 * base - eye.y);
  let scale = base * (0.68 + 0.32 * Math.min(1, Math.max(0, (head - 0.9) / 1.5)));
  const ahead = dx * dir.x + dz * dir.z;
  const aside = Math.abs(dx * dir.z - dz * dir.x);
  if (ahead > 0 && aside < 0.42 + ahead * 0.1) {
    // Линията от очите до пода на сцената при предния ѝ край минава над главата.
    const line = eye.y + ((sill - eye.y) * ahead) / reach;
    scale = Math.min(scale, Math.max(0.64 * base, (line - p.y) / TOP));
  }
  // По стръмна трибуна смаленият човек отпред потъва зад облегалката си: по-добре празен стол.
  return p.y + 1.2 * scale < eye.y - 0.5 && scale < 0.76 * base ? 0 : scale;
}
