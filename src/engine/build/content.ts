import { Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, type BufferGeometry, type Object3D } from 'three';
import { Disposer } from '../core/disposer';
import type { Materials } from '../core/Materials';
import { noise } from '../core/math';
import type { SceneState } from '../types';
import { buildCourt } from './court';
import { glowPoints } from './exterior';
import { buildSteps } from './hall';
import { buildInterior, groundStage } from './interior';
import { personGeometry } from './people';
import { Plates } from './plates';
import { Seats } from './seats';
import { layered } from './rig';
import { bandSpots, buildInstruments, buildLights, buildScreens, buildStageSet, stageParts } from './stage';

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
  /** Колко от сцената се рисува: 1 само основното, 2 и 3 с повече детайл. */
  detail(level: 1 | 2 | 3): void;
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
    const parts = stageParts();
    const { solid, glow } = parts;
    yield* buildSteps(venue, map, open, solid, glow);
    if (mode === 'concert') {
      buildStageSet(venue, parts, open);
      buildInstruments(venue, parts.props);
      groundStage(state, solid);
    } else buildCourt(mode, venue, solid, glow);
    yield;
    const mesh = (g: BufferGeometry, mat: Mesh['material'], order: number) => {
      const m = new Mesh(owner.add(g), mat);
      m.renderOrder = order;
      group.add(m);
      return m;
    };
    for (const [geo, mat, order] of [[solid, mats.solid, 1], [glow, mats.glow, 3]] as const) {
      if (!geo.empty) mesh(geo.build(), mat, order);
      yield;
    }
    group.add(...(yield* buildInterior(state, mats, owner)));
    yield* seats.build();
    const detail: Content['detail'][] = [];
    if (mode === 'concert') {
      for (const [layers, mat] of [[parts.props, mats.solid], [parts.gear, mats.gear]] as const) {
        const { geometry, ends } = layered(layers);
        const m = mesh(geometry, mat, 1);
        if (mat === mats.gear) gear.push(m);
        detail.push((level) => geometry.setDrawRange(0, ends[level - 1]!));
        yield;
      }
      const lights = buildLights(venue, mats, owner);
      detail.push((level) => {
        const share = [0.46, 0.75, 1][level - 1]!;
        lights.amount(share);
        // По-малко лъчи, но залата да е еднакво осветена от тях.
        mats.uniforms.uBeam.value.z = [1.08, 1, 1][level - 1]!;
      });
      const lamps = mesh(parts.gearGlow.build(), mats.glow, 3);
      gear.push(lamps, ...buildScreens(venue, mats, owner), ...lights.objects);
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
    const levels: Content['detail'] = (level) => detail.forEach((set) => set(level));
    return { state, group, seats, plates, gear, detail: levels, phones: phones && { geometry: phones.points.geometry, total: phones.total }, release, dispose };
  } finally {
    if (!done) dispose();
  }
}

function band(state: SceneState, mats: Materials, owner: Disposer): Mesh {
  const spots = bandSpots(state.venue);
  const base = personGeometry(1);
  const g = owner.add(new InstancedBufferGeometry());
  g.setIndex(base.index);
  for (const k of ['position', 'normal', 'part']) g.setAttribute(k, base.getAttribute(k));
  g.setAttribute('iP', new InstancedBufferAttribute(new Float32Array(spots.flatMap((s) => s.at)), 3));
  g.setAttribute('iD', new InstancedBufferAttribute(new Float32Array(spots.flatMap((s) => [s.yaw, -9, s.u, 1.42])), 4));
  g.setAttribute('iC', new InstancedBufferAttribute(new Uint8Array(spots.length * 4).fill(255), 4, true));
  g.setAttribute('iS', new InstancedBufferAttribute(new Float32Array(spots.length).fill(-1), 1));
  g.instanceCount = spots.length;
  const m = new Mesh(g, mats.crowd);
  m.frustumCulled = false;
  return m;
}

function buildPhones(state: SceneState, mats: Materials, owner: Disposer) {
  const { map, open, mode } = state;
  const from = mode === 'concert' ? 0.88 : 0.985;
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
      return [x + s.facing[0] * 0.25, y + h, z + s.facing[1] * 0.25, ...s.facing, noise(i, 5), noise(i) * 99];
    }),
    mats.phones,
    owner,
  );
  return { points, total: picked.length };
}
