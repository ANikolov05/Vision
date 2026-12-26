import { Color, CylinderGeometry, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, Vector2, type Object3D } from 'three';
import type { Venue } from '../../schema';
import type { Disposer } from '../core/disposer';
import { beamSources } from '../core/Lights';
import type { Materials } from '../core/Materials';
import { shade, stageSpace } from '../core/math';
import { BEAMS } from '../shaders/beam';
import { Mat, type Geo, type P3 } from './geo';

/** Размерите в прототипа, спрямо които се мащабира всичко по сцената. */
const REF = { width: 23.7, depth: 15.4 };

/**
 * Сцена, конструкция, тонколони и пулт. Координатите са [надясно, височина, към публиката] от предния ръб.
 * Конструкцията е отделно в `gear`, защото се скрива, докато се избира място.
 */
export function buildStageSet(venue: Venue, g: Geo, glow: Geo, gear: Geo): void {
  const { stage, theme } = venue;
  const { at, yaw } = stageSpace(venue);
  const { width: w, depth: d, height: h, trussHeight: top } = stage;
  const [kw, kd] = [w / REF.width, d / REF.depth];
  const metal = '#6a6574';
  const box = (r: number, y: number, o: number, bw: number, bh: number, bd: number, color: string, into = g) => {
    const p = at(r, y, o);
    into.box(p[0], p[1], p[2], bw, bh, bd, color, yaw);
  };
  g.use(Mat.Stage);
  box(0, h / 2, -d / 2, w, h, d, '#2a2630');
  g.use(Mat.Fabric);
  box(0, h / 2, 0.1, w - 0.1, h - 0.1, 0.1, '#111111');
  const half = w / 2 - 0.05;
  glow.power(2.5).quad(at(half, h - 0.1, 0.2), at(-half, h - 0.1, 0.2), at(-half, h + 0.02, 0.2), at(half, h + 0.02, 0.2), '#ffffff');

  const [near, far] = [-0.9, -d + 0.5];
  for (const r of [-1, 1]) {
    const x = r * (w / 2 + 0.75);
    gear.use(Mat.Metal);
    g.use(Mat.Plastic);
    for (const o of [near, far]) box(x, top / 2, o, 0.42, top, 0.42, metal, gear);
    box(x, top, (near + far) / 2, 0.6, 0.7, near - far + 0.6, metal, gear);
    gear.use(Mat.Plastic);
    const hang = Math.min(8, Math.max(3, Math.floor((top - h - 5) / 0.78)));
    for (let i = 0; i < hang; i++) box(r * (w / 2 + 2.35), top - 1.4 - i * 0.78, -1 + i * i * 0.03, 1.5, 0.72, 1.1, '#17151a', gear);
    box(r * 6.5 * kw, h + 0.8, -10.4 * kd, 2.6, 1.6, 1.1, '#101014');
  }
  gear.use(Mat.Metal);
  for (const o of [near, (near + far) / 2 + 0.4, far]) box(0, top, o, w + 2.3, 0.7, 0.6, metal, gear);
  box(0, h + 0.4, -9.9 * kd, 4, 0.8, 3, '#3a3541');
  for (const r of [-0.9, 0, 0.9]) box(r, h + 1.2, -9.4 * kd, 0.7, 0.7, 0.7, '#c9c2d2');

  g.use(Mat.Paint);
  const foh = stage.fohDistance;
  if (foh !== undefined) {
    box(0, 0.3, foh, 6.2, 0.6, 4, shade(theme.wall, 0.785));
    box(0, 1.05, foh - 0.8, 5.4, 0.3, 1, '#15131a');
    glow.power(1.2).quad(at(2.4, 1.25, foh - 0.25), at(-2.4, 1.25, foh - 0.25), at(-2.4, 1.7, foh - 0.25), at(2.4, 1.7, foh - 0.25), '#39a7ff');
  }
}

/** Къде стоят музикантите: място и число за вариация. */
export function bandSpots(venue: Venue): { at: P3; u: number }[] {
  const { stage } = venue;
  const { at } = stageSpace(venue);
  const [kw, kd] = [stage.width / REF.width, stage.depth / REF.depth];
  return [
    { at: at(0, stage.height, -2.9 * kd), u: 0.9 },
    { at: at(5.5 * kw, stage.height, -5.4 * kd), u: 0.05 },
    { at: at(-5.5 * kw, stage.height, -5.4 * kd), u: 0.05 },
    { at: at(0, stage.height + 0.4, -10.7 * kd), u: 0.05 },
  ];
}

export function buildScreens(venue: Venue, mats: Materials, owner: Disposer): Object3D[] {
  const { at, yaw } = stageSpace(venue);
  /** Нечетен брой клетки, за да има мотивът център. */
  const cells = (m: number) => 2 * Math.floor((m * 4.08) / 2) + 1;
  return venue.stage.screens.map((s) => {
    const m = new Mesh(owner.add(new PlaneGeometry(s.width, s.height)), mats.variant(mats.led, { uG: { value: new Vector2(cells(s.width), cells(s.height)) } }, owner));
    m.position.set(...at(s.at[0], s.at[1], -s.at[2]));
    m.rotation.y = yaw + (s.turn * Math.PI) / 180;
    m.updateMatrix();
    m.matrixAutoUpdate = false;
    return m;
  });
}

export function buildBeams(venue: Venue, mats: Materials, owner: Disposer): Object3D[] {
  const { theme } = venue;
  const cone = new CylinderGeometry(0.12, 2.3, 44, 14, 1, true).translate(0, -22, 0);
  const g = owner.add(new InstancedBufferGeometry());
  g.setIndex(cone.index);
  g.setAttribute('position', cone.getAttribute('position'));
  g.setAttribute('normal', cone.getAttribute('normal'));
  const place = new Float32Array(BEAMS * 4);
  const color = new Float32Array(BEAMS * 3);
  const tints = [theme.spotA, theme.washB, theme.spotB].map((x) => new Color(x));
  for (const { at, i } of beamSources(venue)) {
    place.set([...at, i], i * 4);
    tints[i % 3]!.toArray(color, i * 3);
  }
  g.setAttribute('iB', new InstancedBufferAttribute(place, 4));
  g.setAttribute('iBC', new InstancedBufferAttribute(color, 3));
  g.instanceCount = BEAMS;
  const beams = new Mesh(g, mats.beam);
  beams.frustumCulled = false;
  beams.renderOrder = 11;

  const quad = owner.add(new PlaneGeometry(1, 1));
  quad.deleteAttribute('normal');
  const haze = new Mesh(quad, mats.haze);
  haze.frustumCulled = false;
  haze.renderOrder = 10;
  return [haze, beams];
}

