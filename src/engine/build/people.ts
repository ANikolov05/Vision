import { BufferAttribute, BufferGeometry, CylinderGeometry, IcosahedronGeometry, LatheGeometry, Vector2 } from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

/** 0 отблизо, 1 около избраното място, 2 средно далеч, 3 далеч (плоска фигура с 12 триъгълника). */
export type Detail = 0 | 1 | 2 | 3;

/** Силует на седнал човек от кръста до врата: [радиус, височина]. */
const TORSO: [number, number][] = [
  [0.17, 0.43], [0.2, 0.68], [0.225, 0.9], [0.2, 0.99], [0.13, 1.055], [0.062, 1.09], [0.055, 1.17],
];

export function personGeometry(detail: Detail): BufferGeometry {
  if (detail === 3) return flatPerson();
  const parts: BufferGeometry[] = [];
  const put = (g: BufferGeometry, part: number) => {
    g.deleteAttribute('uv');
    const m = mergeVertices(g);
    m.setAttribute('part', new BufferAttribute(new Float32Array(m.getAttribute('position').count).fill(part), 1));
    parts.push(m);
  };
  if (detail === 2) {
    put(new CylinderGeometry(0.13, 0.225, 0.16, 6, 1, true).scale(1, 1, 0.72).translate(0, 1.01, 0), 0);
    put(new CylinderGeometry(0.225, 0.18, 0.5, 6, 1, true).scale(1, 1, 0.72).translate(0, 0.68, 0), 0);
  } else {
    const profile = detail === 0 ? TORSO : TORSO.filter((_, i) => i !== 1 && i !== 5);
    put(new LatheGeometry(profile.map(([r, y]) => new Vector2(r, y)), detail === 0 ? 16 : 8).scale(1, 1, 0.72), 0);
  }
  put(new IcosahedronGeometry(0.115, [3, 1, 0][detail]!).scale(0.92, 1.18, 1.05).translate(0, detail === 2 ? 1.21 : 1.235, 0.02), 1);
  for (const s of [-1, 1])
    put(new CylinderGeometry(0.034, 0.05, 0.56, detail === 0 ? 7 : 3, 1, true).rotateZ(-s * 0.22).translate(s * 0.27, 1.24, 0.03), 2);
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
}

/** x, y в равнината към камерата; нормалите са като на цилиндър и сфера, за да изглежда обемно. */
function flatPerson(): BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const part: number[] = [];
  const index: number[] = [];
  const vertex = (x: number, y: number, n: [number, number, number], p: number) => {
    pos.push(x, y, 0);
    const l = Math.hypot(...n);
    nor.push(n[0] / l, n[1] / l, n[2] / l);
    part.push(p);
    return pos.length / 3 - 1;
  };
  const fan = (ids: number[]) => {
    for (let i = 1; i < ids.length - 1; i++) index.push(ids[0]!, ids[i]!, ids[i + 1]!);
  };
  fan([
    vertex(-0.18, 0.43, [-1, 0, 0.35], 0), vertex(0.18, 0.43, [1, 0, 0.35], 0), vertex(0.225, 0.93, [1, 0.1, 0.35], 0),
    vertex(0.12, 1.1, [0.5, 1, 0.35], 0), vertex(-0.12, 1.1, [-0.5, 1, 0.35], 0), vertex(-0.225, 0.93, [-1, 0.1, 0.35], 0),
  ]);
  fan(
    Array.from({ length: 6 }, (_, i) => {
      const a = (i / 6) * Math.PI * 2;
      return vertex(Math.cos(a) * 0.115, 1.21 + Math.sin(a) * 0.145, [Math.cos(a), Math.sin(a), 0.35], 1);
    }),
  );
  for (const s of [-1, 1]) {
    const at = (x: number, y: number, side: number) => vertex(s * x, y, [side, 0, 0.35], 2);
    const ids = [at(0.17, 0.96, -1), at(0.25, 0.96, 1), at(0.37, 1.5, 1), at(0.31, 1.5, -1)];
    fan(s > 0 ? ids : ids.reverse());
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
  g.setAttribute('part', new BufferAttribute(new Float32Array(part), 1));
  g.setIndex(index);
  return g;
}
