import { Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, type Object3D } from 'three';
import { Disposer } from '../core/disposer';
import type { Materials } from '../core/Materials';
import { noise, stageSpace } from '../core/math';
import type { SceneState } from '../types';
import { buildCourt } from './court';
import { glowPoints } from './exterior';
import { Geo } from './geo';
import { buildSteps } from './hall';
import { personGeometry } from './people';
import { Plates } from './plates';
import { Seats } from './seats';
import { bandSpots, buildBeams, buildScreens, buildStageSet } from './stage';

/** Всичко, което се сменя със събитието. */
export interface Content {
  state: SceneState;
  group: Group;
  seats: Seats;
  plates: Plates;
  /** Окаченото над сцената: ферми, тонколони, екрани и лъчи. Скрито, докато се избира място. */
  gear: Object3D[];
  /** Телефони в публиката; първите N се рисуват според качеството. */
  phones: { geometry: { setDrawRange(a: number, n: number): void }; total: number } | null;
  /** Освобождава GPU копията, без да разваля сцената (при загубен контекст). */
  release(): void;
  dispose(): void;
}

export function* buildContent(state: SceneState, mats: Materials, font: string): Generator<void, Content, void> {
  const { venue, map, mode, open } = state;
  const owner = new Disposer();
  const group = new Group();
  const gear: Object3D[] = [];
  const seats = new Seats(state, mats, owner, group);
  let done = false;
  const release = () => {
    seats.release();
    owner.release();
  };
  const dispose = () => {
    seats.dispose();
    owner.dispose();
    group.clear();
  };
  try {
    const solid = new Geo();
    const glow = new Geo();
    const rig = new Geo();
    yield* buildSteps(venue, map, open, solid, glow);
    if (mode === 'concert') buildStageSet(venue, solid, glow, rig);
    else buildCourt(mode, venue, solid, glow);
    yield;
    for (const [geo, mat, order] of [[solid, mats.solid, 1], [glow, mats.glow, 3], [rig, mats.gear, 1]] as const) {
      if (geo.empty) continue;
      const m = new Mesh(owner.add(geo.build()), mat);
      m.renderOrder = order;
      group.add(m);
      if (geo === rig) gear.push(m);
      yield;
    }
    yield* seats.build();
    if (mode === 'concert') {
      gear.push(...buildScreens(venue, mats, owner), ...buildBeams(venue, mats, owner));
      group.add(...gear, band(state, mats, owner));
      yield;
    }
    const phones = buildPhones(state, mats, owner);
    if (phones) group.add(phones.points);
    yield;
    const plates = new Plates(state, mats, owner, group);
    yield;
    plates.setFont(font);
    yield;
    done = true;
    return { state, group, seats, plates, gear, phones: phones && { geometry: phones.points.geometry, total: phones.total }, release, dispose };
  } finally {
    if (!done) dispose();
  }
}

function band(state: SceneState, mats: Materials, owner: Disposer): Mesh {
  const spots = bandSpots(state.venue);
  const { yaw } = stageSpace(state.venue);
  const base = personGeometry(1);
  const g = owner.add(new InstancedBufferGeometry());
  g.setIndex(base.index);
  for (const k of ['position', 'normal', 'part']) g.setAttribute(k, base.getAttribute(k));
  g.setAttribute('iP', new InstancedBufferAttribute(new Float32Array(spots.flatMap((s) => s.at)), 3));
  g.setAttribute('iD', new InstancedBufferAttribute(new Float32Array(spots.flatMap((s) => [yaw, -9, s.u, 1.42])), 4));
  g.setAttribute('iC', new InstancedBufferAttribute(new Uint8Array(spots.length * 4).fill(255), 4, true));
  g.setAttribute('iS', new InstancedBufferAttribute(new Float32Array(spots.length).fill(-1), 1));
  g.instanceCount = spots.length;
  const m = new Mesh(g, mats.crowd);
  m.frustumCulled = false;
  return m;
}

function buildPhones(state: SceneState, mats: Materials, owner: Disposer) {
  const { map, open, mode } = state;
  const from = mode === 'concert' ? 0.86 : 0.985;
  const picked: number[] = [];
  for (const s of map.sectors)
    if (open[s.index]) for (let i = s.start; i < s.start + s.count; i++) if (noise(i) > from) picked.push(i);
  if (!picked.length) return null;
  picked.sort((a, b) => noise(a, 3) - noise(b, 3));
  const points = glowPoints(
    picked.flatMap((i) => {
      const s = map.sectors[map.sectorOf[i]!]!;
      const h = s.numbered ? 1.42 : 1.8;
      const [x, y, z] = [map.position[i * 3]!, map.position[i * 3 + 1]!, map.position[i * 3 + 2]!];
      return [x + s.facing[0] * 0.25, y + h, z + s.facing[1] * 0.25, 0.9, 0.93, 1, noise(i) * 99];
    }),
    mats.phones,
    owner,
  );
  return { points, total: picked.length };
}
