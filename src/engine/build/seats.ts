import {
  CircleGeometry, Color, Frustum, Matrix4, Sphere, Vector3, type BufferGeometry, type DataTexture, type Group, type PerspectiveCamera,
} from 'three';
import { isStand, type SeatSector } from '../../seatmap';
import type { PeopleAssets } from '../core/Assets';
import type { Disposer } from '../core/disposer';
import type { Materials } from '../core/Materials';
import { noise } from '../core/math';
import type { Detailing } from '../core/Quality';
import { Look } from '../shaders/seat';
import type { SceneState } from '../types';
import { chairLevel, chairs } from './chair';
import { IdList, padded, table } from './list';
import { Crowd } from './people';
import type { Performer } from './players';

/** Ред от столове: отрязък между първото и последното място. */
interface Row {
  start: number;
  count: number;
  a: Vector3;
  b: Vector3;
  sphere: Sphere;
}
interface Block {
  s: SeatSector;
  rows: Row[];
  sphere: Sphere;
  d: number;
}

/**
 * Всички столове в зала с най-много по една заявка на ниво на детайл. Всяко място е ред в общи таблици;
 * при движение на камерата се сменят само списъците с номера: кой ред се вижда и колко подробно.
 */
export class Seats {
  readonly crowd: Crowd;
  private readonly blocks: Block[] = [];
  private lists: IdList[] = [];
  private spots!: IdList;
  private selected = new Set<number>();
  /** Къде стои човекът и накъде гледа; после състояние, сектор и жребий. Накрая са музикантите и кръгчетата. */
  private readonly at: Float32Array<ArrayBuffer>;
  private readonly look: Uint8Array<ArrayBuffer>;
  private readonly textures: { at: DataTexture; look: DataTexture; sector: DataTexture };
  /** Първият ред на кръгчето за всяко правостоящо място. */
  private readonly markOf = new Map<number, number>();
  private readonly frustum = new Frustum();
  private readonly matrix = new Matrix4();
  private readonly seen = new Float64Array(36);
  private stamp = 1;

  constructor(
    private readonly state: SceneState,
    private readonly mats: Materials,
    private readonly owner: Disposer,
    private readonly group: Group,
    performers: readonly Performer[],
  ) {
    const { map, open } = state;
    let rows = map.count + performers.length;
    for (const s of map.sectors) if (!s.numbered) for (let i = s.start; i < s.start + s.count; i++) this.markOf.set(i, rows++);
    this.at = new Float32Array(padded(rows));
    this.look = new Uint8Array(padded(rows));
    const sector = new Float32Array(Math.max(1, map.sectors.length) * 8);
    const tint = new Color();
    for (const s of map.sectors) {
      tint.set(state.colors[s.index] ?? '#8a8a8a').toArray(sector, s.index * 4);
      sector[s.index * 4 + 3] = isStand(s) ? (s.numbered ? 0 : 1) : s.numbered ? 3 : 2;
      sector[(map.sectors.length + s.index) * 4] = Math.atan2(s.facing[0], s.facing[1]);
    }
    this.textures = { at: table(this.at, owner), look: table(this.look, owner), sector: table(sector, owner, Math.max(1, map.sectors.length)) };
    performers.forEach((p, k) => {
      const id = map.count + k;
      this.at.set([...p.at, p.yaw], id * 4);
      this.look.set([p.kind === 'band' ? Look.Performer : Look.Free, 255, 255, Math.floor(p.u * 255)], id * 4);
    });
    this.crowd = new Crowd(state, mats, owner, group, this.at, performers, (i) => this.look[i * 4]! >= Look.Selected || !open[map.sectorOf[i]!]);
  }

  *build(): Generator<void, void, void> {
    const { map } = this.state;
    const pose = [0, 0, 0, 0];
    for (const s of map.sectors) {
      if (!s.count) continue;
      const block: Block = { s, rows: [], sphere: new Sphere(), d: 0 };
      for (const row of s.rows) {
        if (!row.count) continue;
        for (let i = row.start; i < row.start + row.count; i++) {
          placePerson(this.state, s, i, pose);
          this.at.set(pose, i * 4);
          this.look.set([0, s.index & 255, s.index >> 8, Math.floor(noise(i) * 255)], i * 4);
          const mark = this.markOf.get(i);
          if (mark !== undefined) {
            this.at.set(map.position.subarray(i * 3, i * 3 + 3), mark * 4);
            this.look.set([0, s.index & 255, s.index >> 8, 0], mark * 4);
          }
        }
        const [a, b] = [row.start, row.start + row.count - 1].map((i) => new Vector3().fromArray(map.position, i * 3)) as [Vector3, Vector3];
        const sphere = new Sphere(a.clone().lerp(b, 0.5), a.distanceTo(b) / 2 + (s.numbered ? 1.2 : 2));
        sphere.center.y += 0.8;
        block.rows.push({ start: row.start, count: row.count, a, b, sphere });
        if (block.rows.length === 1) block.sphere.copy(sphere);
        else block.sphere.union(sphere);
      }
      if (block.rows.length) this.blocks.push(block);
      yield;
    }
    for (let i = 0; i < map.count; i++) this.write(i);
    const all = this.blocks.reduce((a, b) => a + (b.s.numbered ? b.s.count : 0), 0);
    const add = (l: IdList) => {
      this.group.add(l.mesh);
      return l;
    };
    this.lists = chairs().map((g) => add(new IdList(g, this.mats.seat, all, 0, this.owner)));
    const disc = new CircleGeometry(0.19, 8).rotateX(-Math.PI / 2).translate(0, 0.03, 0);
    this.spots = add(new IdList(disc, this.mats.spot, this.markOf.size, 0, this.owner));
    this.crowd.build();
    yield;
  }

  /** Форма с атрибутите на стол: с нея се пробват програмите на материалите, преди да потрябват. */
  get shape(): BufferGeometry | undefined {
    return this.lists[0]?.mesh.geometry;
  }

  /** Таблиците на тази сцена стават действащите. Вика се при смяната ѝ. */
  bind(): void {
    const U = this.mats.uniforms;
    U.uSeatA.value = this.textures.at;
    U.uSeatS.value = this.textures.look;
    U.uSector.value = this.textures.sector;
    this.crowd.bind();
    this.stamp++;
  }

  /** Поема пристигналите хора. */
  *setPeople(assets: PeopleAssets): Generator<void, void, void> {
    yield* this.crowd.setPeople(assets);
    this.stamp++;
  }

  private write(seat: number): void {
    const { map, status, open } = this.state;
    const look = !open[map.sectorOf[seat]!] ? Look.Closed : this.selected.has(seat) ? Look.Selected : (status[seat] ?? 0);
    this.look[seat * 4] = look;
    const mark = this.markOf.get(seat);
    if (mark !== undefined) this.look[mark * 4] = look;
  }

  private written(): void {
    this.textures.look.needsUpdate = true;
    this.stamp++;
  }

  select(seats: readonly number[]): void {
    const before = this.selected;
    this.selected = new Set(seats);
    for (const s of before) this.write(s);
    for (const s of seats) this.write(s);
    this.written();
  }

  isSelected(seats: readonly number[]): boolean {
    return seats.length === this.selected.size && seats.every((s) => this.selected.has(s));
  }

  setStatus(status: Uint8Array): void {
    if (status.length !== this.state.map.count) throw new RangeError('Състоянията не са за тази подредба на залата');
    this.state.status = status;
    for (let i = 0; i < this.state.map.count; i++) this.write(i);
    this.written();
  }

  /** Хората около избраното място; `wedge` е ширината на погледа в радиани. */
  setNear(eye: Vector3 | null, focus: Vector3, sill: number, q: Detailing, wedge: number): void {
    this.crowd.setNear(eye, focus, sill, q, wedge);
    this.stamp++;
  }

  /** Кои места се виждат и с какъв детайл. Без промяна от миналия кадър не прави нищо. */
  update(camera: PerspectiveCamera, q: Detailing): void {
    const house = this.mats.uniforms.uHouse.value;
    const act = this.mats.uniforms.uAct.value;
    if (!this.moved(camera, [house, act, q.near, this.stamp])) return;
    this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.matrix);
    const eye = camera.position;
    const { lists, spots, crowd, frustum } = this;
    for (const l of lists) l.n = 0;
    spots.n = 0;
    crowd.begin(camera, frustum, q);
    // Отпред назад: закритото отпада още преди да се оцвети.
    for (const b of this.blocks) b.d = eye.distanceTo(b.sphere.center) - b.sphere.radius;
    this.blocks.sort((a, b) => a.d - b.d);
    const dot = new Vector3();
    for (const b of this.blocks) {
      if (!frustum.intersectsSphere(b.sphere)) continue;
      const active = house > 0 && b.s.index === act;
      const people = crowd.shown && house < 0.995 && this.state.open[b.s.index]!;
      for (const row of b.rows) {
        if (!frustum.intersectsSphere(row.sphere)) continue;
        const d = Math.sqrt(toRow(eye, row));
        const end = row.start + row.count;
        if (b.s.numbered) {
          const level = chairLevel(d, active, q);
          if (level > 1 || active) for (let i = row.start; i < end; i++) lists[level]!.add(i);
          else
            // Дългите редове отблизо: подробни са само столовете, до които сме, и не се пращат тези встрани.
            for (let i = row.start; i < end; i++) {
              dot.fromArray(this.state.map.position, i * 3);
              dot.y += 0.45;
              if (!frustum.intersectsSphere(NEAR_CHAIR.set(dot, 0.6))) continue;
              lists[chairLevel(eye.distanceTo(dot) - 0.4, false, q)]!.add(i);
            }
        } else if (house > 0 && active) for (let i = row.start; i < end; i++) spots.add(this.markOf.get(i)!);
        else if (this.selected.size) for (let i = row.start; i < end; i++) if (this.selected.has(i)) spots.add(this.markOf.get(i)!);
        if (people) crowd.addRow(row.start, end, d);
      }
    }
    for (const l of lists) l.commit();
    spots.commit();
    crowd.end();
  }

  private moved(camera: PerspectiveCamera, rest: readonly number[]): boolean {
    const now = [...camera.matrixWorldInverse.elements, ...camera.projectionMatrix.elements, ...rest];
    let same = true;
    for (let i = 0; i < now.length; i++)
      if (this.seen[i] !== now[i]) {
        same = false;
        this.seen[i] = now[i]!;
      }
    return !same;
  }

  dispose(): void {
    this.crowd.dispose();
  }
}

const NEAR_CHAIR = new Sphere();
const TMP = new Vector3();
const DIR = new Vector3();

/** Квадрат на разстоянието до реда. */
function toRow(p: Vector3, row: Row): number {
  const dir = DIR.subVectors(row.b, row.a);
  const t = Math.min(1, Math.max(0, TMP.subVectors(p, row.a).dot(dir) / (dir.lengthSq() || 1)));
  return TMP.copy(row.a).addScaledVector(dir, t).distanceToSquared(p);
}

/**
 * Къде стои човекът и накъде гледа: x, y, z и завъртане. Седналите са на стола си и леко са обърнати към центъра.
 * Правостоящите не са в решетка: отпред са по-нагъсто, разместени са и гледат към сцената.
 */
export function placePerson({ map, venue, mode }: Pick<SceneState, 'map' | 'venue' | 'mode'>, s: SeatSector, seat: number, out: number[]): void {
  let [x, z] = [map.position[seat * 3]!, map.position[seat * 3 + 2]!];
  const [fx, fz] = s.facing;
  if (s.def.shape.kind === 'standing') {
    const { spacing } = s.def.shape;
    const n = s.rows.length;
    const t = (map.rowOf[seat]! + 0.55) / n;
    const pull = 0.26 * t * (1 - t) * n * spacing;
    const r = spacing * 0.62;
    const side = (map.rowOf[seat]! % 2 ? 0.25 : -0.25) * spacing + (noise(seat, 1) - 0.5) * r;
    const on = pull + (noise(seat, 2) - 0.5) * r;
    x += fx * on + fz * side;
    z += fz * on - fx * side;
  }
  const [cx, cz] = mode === 'concert' ? venue.stage.center : venue.floor.center;
  const base = Math.atan2(fx, fz);
  let turn = Math.atan2(cx - x, cz - z) - base;
  turn = ((turn + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  const wobble = noise(seat, 3) - 0.5;
  const yaw = s.numbered ? base + Math.max(-0.2, Math.min(0.2, turn * 0.5)) + wobble * 0.14 : base + turn + wobble * 0.75;
  out[0] = x;
  out[1] = map.position[seat * 3 + 1]!;
  out[2] = z;
  out[3] = yaw;
}
