import { BufferAttribute, BufferGeometry, Group, Mesh, Points, type Object3D, type ShaderMaterial } from 'three';
import { Disposer } from '../core/disposer';
import type { Materials } from '../core/Materials';
import { noise } from '../core/math';
import type { SceneState } from '../types';
import { holdsPhone, isEmpty } from './cast';
import { buildCourt } from './court';
import { buildSteps } from './hall';
import { buildInterior, groundStage } from './interior';
import { Plates } from './plates';
import { performers } from './players';
import { placePerson, Seats } from './seats';
import { layered } from './rig';
import { buildLights, buildScreens, buildStageSet, stageParts } from './stage';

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
  const seats = new Seats(state, mats, owner, group, performers(venue, mode));
  let done = false;
  const release = () => owner.release();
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
      group.add(...gear);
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

/** Облак от светещи точки: по 7 числа на точка (x, y, z, r, g, b, параметър). */
function glowPoints(data: number[], mat: ShaderMaterial, owner: Disposer): Points {
  const n = data.length / 7;
  const pos = new Float32Array(n * 3);
  const d = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) pos[i * 3 + k] = data[i * 7 + k]!;
    for (let k = 0; k < 4; k++) d[i * 4 + k] = data[i * 7 + 3 + k]!;
  }
  const g = owner.add(new BufferGeometry());
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('d', new BufferAttribute(d, 4));
  const m = new Points(g, mat);
  m.frustumCulled = false;
  m.renderOrder = 9;
  return m;
}

/** Къде е телефонът спрямо човека, седнал и прав: височина и напред. Съвпада с ръката на мрежите. */
const HELD = { seat: [1.25, 0.4], stand: [1.68, 0.44] } as const;

function buildPhones(state: SceneState, mats: Materials, owner: Disposer) {
  const { map, open, mode } = state;
  const picked: number[] = [];
  for (const s of map.sectors)
    if (open[s.index]) for (let i = s.start; i < s.start + s.count; i++) if (holdsPhone(i, mode) && !isEmpty(i, s, map.rowOf[i]!)) picked.push(i);
  if (!picked.length) return null;
  picked.sort((a, b) => noise(a, 3) - noise(b, 3));
  const at: number[] = [];
  const points = glowPoints(
    picked.flatMap((i) => {
      const s = map.sectors[map.sectorOf[i]!]!;
      placePerson(state, s, i, at);
      const [x, y, z, yaw] = at as [number, number, number, number];
      const [up, on] = HELD[s.numbered ? 'seat' : 'stand'];
      const [dx, dz] = [Math.sin(yaw), Math.cos(yaw)];
      return [x + dx * on, y + up, z + dz * on, dx, dz, noise(i, 5), noise(i) * 99];
    }),
    mats.phones,
    owner,
  );
  return { points, total: picked.length };
}
