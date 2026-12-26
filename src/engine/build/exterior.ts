import { BufferAttribute, BufferGeometry, Mesh, PlaneGeometry, Points, type Object3D, type ShaderMaterial } from 'three';
import type { Venue } from '../../schema';
import type { Disposer } from '../core/disposer';
import type { Materials } from '../core/Materials';
import { boundsOf, noise } from '../core/math';
import { Surroundings, type OutsideFrame } from './surroundings';

/** Облак от светещи точки: по 7 числа на точка (x, y, z, r, g, b, параметър). */
export function glowPoints(data: number[], mat: ShaderMaterial, owner: Disposer): Points {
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

/** Всичко извън залата. `show` се вика всеки кадър и казва дали се вижда истинската околност. */
export interface Exterior {
  objects: Object3D[];
  show(frame: OutsideFrame): boolean;
}

/** Истинската околност, ако залата я описва, иначе условен нощен град. `wake` иска нов кадър. */
export function buildExterior(venue: Venue, mats: Materials, owner: Disposer, wake: () => void): Exterior {
  const city = buildCity(venue, mats, owner);
  const data = venue.exterior.surroundings;
  if (!data) {
    return {
      objects: city,
      show({ visible }) {
        for (const o of city) o.visible = visible;
        return false;
      },
    };
  }
  const real = new Surroundings(data, venue, mats, owner, city, wake);
  return {
    objects: [...city, real.group],
    show(frame) {
      real.frame(frame);
      return real.shown;
    },
  };
}

/** Нощният град около залата: улични светлини, булевард с коли и земята. */
function buildCity(venue: Venue, mats: Materials, owner: Disposer): Object3D[] {
  const { cityLights, roadX } = venue.exterior;
  const b = boundsOf(venue.shell.outer);
  const radius = Math.hypot(b.x1 - b.x0, b.z1 - b.z0) / 2;
  const out: Object3D[] = [];
  let k = 0;
  const rnd = () => noise(k++, 11);

  const ground = new Mesh(owner.add(new PlaneGeometry(1400, 1400).rotateX(-Math.PI / 2).translate(b.cx, -0.1, b.cz)), mats.ground);
  ground.renderOrder = 4;
  out.push(ground);

  const city: number[] = [];
  for (let i = 0; i < cityLights; i++) {
    const a = rnd() * Math.PI * 2;
    const r = radius * 1.16 + rnd() * rnd() * 420;
    const [x, z] = [b.cx + Math.cos(a) * r, b.cz + Math.sin(a) * r];
    // Повечето светлини са наредени по улици, през 14 и 18 м.
    const street = rnd() < 0.6;
    const px = street ? Math.round(x / 14) * 14 + (rnd() - 0.5) * 2 : x;
    const pz = street ? z : Math.round(z / 18) * 18;
    if (roadX !== undefined && Math.abs(px - roadX) < 13) continue;
    city.push(px, 0.5 + rnd() * 4, pz, 1, 0.62 + rnd() * 0.25, 0.3 + rnd() * 0.3, rnd());
  }
  if (city.length) out.push(glowPoints(city, mats.city, owner));

  if (roadX !== undefined) {
    const cars: number[] = [];
    for (let i = 0; i < 360; i++) {
      const back = i % 2;
      const side = back ? -1 : 1;
      cars.push(roadX + side * (3 + Math.floor(rnd() * 3) * 2.6), 0.8, rnd() * 700 - 350, 1, back ? 0.12 : 0.92, back ? 0.1 : 0.8, side * (9 + rnd() * 7));
    }
    out.push(glowPoints(cars, mats.cars, owner));
  }
  return out;
}
