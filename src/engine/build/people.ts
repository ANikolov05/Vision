import { BufferAttribute, BufferGeometry, Mesh, Sphere, Vector3, type DataTexture, type Frustum, type Group, type PerspectiveCamera } from 'three';
import { PER_DRAW, type Models, type PeopleAssets, type Slot } from '../core/Assets';
import type { Disposer } from '../core/disposer';
import type { Materials } from '../core/Materials';
import { noise } from '../core/math';
import type { Detailing } from '../core/Quality';
import type { FarColumn, Lod } from '../people/format';
import type { SceneState } from '../types';
import { castCrowd, dressCrowd, NOBODY, outfit, packPerson, type Cast } from './cast';
import { IdList, table } from './list';
import { neighbours, reachOf, shapesOf, type Neighbour } from './near';
import type { Performer } from './players';

interface Place {
  eye: Vector3;
  focus: Vector3;
  sill: number;
  q: Detailing;
  wedge: number;
}

/** Близък човек или участник, готов за рисуване. `mesh` е -1, ако има само плоска фигура. */
interface Figure {
  id: number;
  mesh: number;
  /** Преместване и ръст, както ги чака шейдърът. */
  own: readonly [number, number, number, number];
  body: Sphere;
  /** Поет е от мрежите в този кадър: нарисуван е или е извън него. */
  taken: boolean;
}

/** Отделни кичури имат само най-близките: всеки човек с тях е още една заявка. */
const LOCKS = { reach: 3, most: 8 } as const;
/** По-близо от това плоската фигура е размазана. */
const FLAT = 5;
/** Докъде участниците са с най-подробната и със средната мрежа. */
const CAST = { band: { fine: 14, mid: 45 }, court: { fine: 8, mid: 18 } } as const;

/**
 * Публиката и който е пред нея: музиканти или играчи. Около избраното място са истински мрежи (`near.ts`), всички други са плоски фигури
 * в една заявка. И едните, и другите четат от една и съща таблица кой е човекът, затова преходът не се забелязва.
 */
export class Crowd {
  private readonly people: Uint32Array<ArrayBuffer>;
  private readonly texture: DataTexture;
  private far!: IdList;
  private columns: readonly FarColumn[] | null = null;
  private cast: Cast | null = null;
  private models: Models | null = null;
  private readonly meshes = new Map<Slot, Mesh>();
  private readonly used = new Map<Slot, number>();
  private place: Place | null = null;
  private near = new Map<number, Figure | null>();
  /** Музиканти или играчи, в реда на `performers`. Докато няма мрежи, са плоски фигури. */
  private troupe: Figure[] = [];
  /** Мрежите около мястото важат, докато не се избира сектор; тогава и празните столове остават празни. */
  private close = false;
  private reach = 0;
  private camera = new Vector3();
  private lens = 1;
  private q: Detailing | null = null;

  constructor(
    private readonly state: SceneState,
    private readonly mats: Materials,
    private readonly owner: Disposer,
    private readonly group: Group,
    private readonly at: Float32Array,
    private readonly performers: readonly Performer[],
    /** Мястото е избрано или секторът му е затворен. */
    private readonly hidden: (seat: number) => boolean,
  ) {
    this.people = new Uint32Array(at.length).fill(NOBODY);
    this.texture = table(this.people, owner);
  }

  build(): void {
    const quad = new BufferGeometry();
    quad.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    quad.setIndex([0, 1, 2, 0, 2, 3]);
    this.far = new IdList(quad, this.mats.peopleFar, this.state.map.count + this.performers.length, -1, this.owner);
    this.troupe = this.performers.map((p, k) => this.performer(null, p, k));
    this.group.add(this.far.mesh);
  }

  /** Има ли кого да се рисува. */
  get shown(): boolean {
    return this.cast !== null;
  }

  bind(): void {
    const U = this.mats.uniforms;
    const { venue, mode } = this.state;
    U.uSeatB.value = this.texture;
    if (mode === 'concert') U.uFocus.value.set(venue.stage.center[0], venue.stage.center[1], 0, 0);
    else {
      // Играта върви от кош до кош и главите я следят.
      const run = mode === 'ring' ? 1.5 : mode === 'volleyball' ? 6 : 10;
      const [cx, cz] = venue.floor.center;
      U.uFocus.value.set(cx, cz, venue.courtAxis === 'x' ? run : 0, venue.courtAxis === 'x' ? 0 : run);
    }
  }

  /** Поема свалените фигури, на стъпки. Може да се извика пак, преди да е свършило: важи последното. */
  *setPeople(assets: PeopleAssets): Generator<void, void, void> {
    const { map, mode, open } = this.state;
    const { far } = assets;
    if (!far) this.columns = this.cast = null;
    else if (far !== this.columns) {
      this.columns = far;
      const cast = yield* castCrowd(map, mode, open, far);
      if (this.columns !== far) return;
      for (const _ of dressCrowd(map, cast, far, this.people)) {
        yield;
        if (this.columns !== far) return;
      }
      this.cast = cast;
      this.performers.forEach((p, k) => this.dress(p, k, far));
      this.texture.needsUpdate = true;
      this.settle();
    }
    // Междувременно може да са дошли и мрежите.
    const { models } = assets;
    if (models === this.models) return;
    this.clearMeshes();
    this.models = models;
    this.troupe = this.performers.map((p, k) => this.performer(models, p, k));
    this.settle();
  }

  private performer(models: Models | null, p: Performer, k: number): Figure {
    const mesh = models?.people.meshes.findIndex((m) => m.kind === p.kind && m.pose === p.pose && m.who === p.who) ?? -1;
    return { id: this.state.map.count + k, mesh, own: [0, 0, 0, 1], body: new Sphere(new Vector3(p.at[0], p.at[1] + 0.9, p.at[2]), 1.5), taken: false };
  }

  /** Колоната е за плоската фигура: същият човек, а ако атласът няма точно него, най-близкият. */
  private dress(p: Performer, k: number, far: readonly FarColumn[]): void {
    const kind = p.kind === 'seat' ? 'seat' : 'stand';
    const score = (c: FarColumn) => (c.kind === kind ? 8 : 0) + (c.pose === p.pose ? 2 : 0) + (c.who === p.who ? 3 : 0) - (c.pose === 'phone' ? 4 : 0);
    const column = far.reduce((best, c, i) => (score(c) > score(far[best]!) ? i : best), 0);
    packPerson(this.people, this.state.map.count + k, { ...outfit(p.who, 9000 + k * 7).colors, ...p.wear }, column, k % 2 === 1, k);
  }

  setNear(eye: Vector3 | null, focus: Vector3, sill: number, q: Detailing, wedge: number): void {
    // Когато зрителят става, хората остават, докато камерата се отдалечи: тогава ги сменят плоските.
    if (!eye) return;
    this.place = { eye: eye.clone(), focus: focus.clone(), sill, q, wedge };
    this.settle();
  }

  /** Подрежда хората около мястото според наличните мрежи. */
  private settle(): void {
    this.near.clear();
    const { place, models, cast, columns } = this;
    if (!place || !models || !cast || !columns) return;
    const { map } = this.state;
    const { eye, focus, sill, q, wedge } = place;
    const floor = (seat: number, out: number[]) => {
      out[0] = this.at[seat * 4]!;
      out[1] = this.at[seat * 4 + 1]!;
      out[2] = this.at[seat * 4 + 2]!;
    };
    const list = neighbours(
      map, { at: eye.toArray(), focus: focus.toArray(), sill, standing: this.standsAt(eye) }, q.near, shapesOf(models.people), columns, floor,
      (seat) => (cast.column[seat] === NOBODY || this.hidden(seat) ? -1 : cast.column[seat]!),
    );
    const seen = list.filter((n) => n.mesh >= 0).map((n) => ({
      angle: Math.atan2(n.at[2] - eye.z, n.at[0] - eye.x),
      d: Math.hypot(n.at[0] - eye.x, n.at[1] + 0.8 - eye.y, n.at[2] - eye.z),
    }));
    this.reach = reachOf(seen, (d) => models.cost[this.lod(d, q)], wedge, q.people, q.near);
    // От най-близкия нататък: begin дава кичури на първите.
    const away = (n: Neighbour) => Math.hypot(n.at[0] - eye.x, n.at[1] + 0.85 - eye.y, n.at[2] - eye.z);
    for (const n of list.sort((a, b) => away(a) - away(b))) this.near.set(n.seat, n.mesh < 0 ? null : this.figure(n));
  }

  private figure(n: Neighbour): Figure {
    return { id: n.seat, mesh: n.mesh, own: [...n.shift, n.scale], body: new Sphere(new Vector3(n.at[0], n.at[1] + 0.85, n.at[2]), 1), taken: false };
  }

  private standsAt(eye: Vector3): boolean {
    const { map } = this.state;
    let best = Infinity;
    let stands = false;
    for (const s of map.sectors)
      for (let i = s.start; i < s.start + s.count; i++) {
        const d = Math.abs(map.position[i * 3]! - eye.x) + Math.abs(map.position[i * 3 + 2]! - eye.z);
        if (d < best) {
          best = d;
          stands = !s.numbered;
        }
      }
    return stands;
  }

  private lod(d: number, q: { fine: number; mid: number }): Lod {
    return d < q.fine ? 0 : d < q.mid ? 1 : 2;
  }

  // Кадърът: begin, после addRow за всеки видим ред, накрая end.

  begin(camera: PerspectiveCamera, frustum: Frustum, q: Detailing): void {
    this.camera.copy(camera.position);
    // При приближаване човекът е по-едър на екрана, като че ли е по-близо.
    this.lens = Math.min(1, Math.tan((camera.fov * Math.PI) / 360) / 0.5);
    this.q = q;
    this.far.n = 0;
    this.used.clear();
    this.close = false;
    if (!this.cast) return;
    const court = this.state.mode !== 'concert';
    for (const f of this.troupe) {
      if (!frustum.intersectsSphere(f.body)) continue;
      const d = this.distance(f) * this.lens;
      const mesh = this.models && f.mesh >= 0 && (!court || d < q.near);
      if (!mesh || !this.put(this.models!, f, this.lod(d, court ? CAST.court : CAST.band), false)) this.far.add(f.id);
    }
    if (!this.models) return;
    this.close = this.near.size > 0 && this.mats.uniforms.uHouse.value < 1;
    if (!this.close) return;
    let locks = LOCKS.most;
    for (const f of this.near.values()) {
      if (!f) continue;
      const d = this.distance(f);
      f.taken = d < this.reach;
      if (f.taken && (d < 1.2 || frustum.intersectsSphere(f.body))) f.taken = this.put(this.models, f, this.lod(d * this.lens, q), d * this.lens < LOCKS.reach && locks-- > 0);
    }
  }

  private distance(f: Figure): number {
    return this.camera.distanceTo(f.body.center);
  }

  private put(models: Models, f: Figure, lod: Lod, locks: boolean): boolean {
    // Отпред назад: закритите пиксели на по-далечните не се смятат.
    if (!this.push(models.slot(f.mesh, lod), f, this.mats.people, lod * 0.1)) return false;
    this.push(models.slot(f.mesh, 'prop'), f, this.mats.peoplePlain, 0.05);
    if (locks && lod === 0) this.push(models.slot(f.mesh, 'locks'), f, this.mats.peopleLocks, 0.05);
    return true;
  }

  private push(slot: Slot | null, f: Figure, material: Mesh['material'], later: number): boolean {
    if (!slot) return false;
    const n = this.used.get(slot) ?? 0;
    if (n >= PER_DRAW) return false;
    let mesh = this.meshes.get(slot);
    if (!mesh) {
      mesh = new Mesh(slot.geometry, material);
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.renderOrder = -2 + later;
      this.meshes.set(slot, mesh);
      this.group.add(mesh);
    }
    slot.id.array[n] = (f.id | (f.mesh << 24)) >>> 0;
    slot.at.array.set(f.own, n * 4);
    this.used.set(slot, n + 1);
    return true;
  }

  /** Видим ред с места от `from` до `to` на `d` метра от камерата. */
  addRow(from: number, to: number, d: number): void {
    const { cast, q, far, near } = this;
    if (!cast || !q) return;
    const thin = d > q.thinFrom ? q.thin : 1;
    const close = this.close && d < this.reach + 1;
    // Докато мрежите се свалят, до самия зрител има празни столове: снимка в цял ръст отблизо е само петна.
    const bare = !this.models && this.place !== null && this.mats.uniforms.uHouse.value < 1 && d < FLAT;
    for (let seat = from; seat < to; seat++) {
      if (cast.column[seat] === NOBODY || this.hidden(seat)) continue;
      if (thin < 1 && noise(seat, 7) > thin) continue;
      if (bare && Math.hypot(this.at[seat * 4]! - this.camera.x, this.at[seat * 4 + 1]! + 0.8 - this.camera.y, this.at[seat * 4 + 2]! - this.camera.z) < FLAT) continue;
      if (close) {
        const f = near.get(seat);
        // Празното място остава празно, докато камерата е наблизо; мрежите вече са сложени в begin.
        if (f === null || f?.taken) continue;
      }
      far.add(seat);
    }
  }

  end(): void {
    this.far.commit();
    for (const [slot, mesh] of this.meshes) {
      const n = this.used.get(slot) ?? 0;
      mesh.visible = n > 0;
      slot.geometry.instanceCount = n;
      if (!n) continue;
      for (const [a, size] of [[slot.id, 1], [slot.at, 4]] as const) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, n * size);
        a.needsUpdate = true;
      }
    }
  }

  private clearMeshes(): void {
    for (const m of this.meshes.values()) this.group.remove(m);
    this.meshes.clear();
  }

  dispose(): void {
    this.clearMeshes();
  }
}
