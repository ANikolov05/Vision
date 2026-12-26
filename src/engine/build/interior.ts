import type { Pt } from '../../schema';
import { dist, mix } from '../../seatmap';
import type { Disposer } from '../core/disposer';
import type { Materials } from '../core/Materials';
import { stageSpace } from '../core/math';
import type { SceneState } from '../types';
import { Geo, Mat, type P3 } from './geo';
import { floorTone } from './hall';
import { within, type Range, type Reach } from './reach';
import { buildLamps } from './roof';
import { banksOf, dressStands, type Bank } from './stands';

/** Перила, стълби и ръбове само наблизо, а при софтуерно рисуване ги няма. */
const CLOSE: Range = [0, 26, 34, 75];
const CHUNKS = 12;

/** Обзавеждането на залата за събитието: дребното по трибуните, перилата на обхода и лампите. */
export function* buildInterior(state: SceneState, mats: Materials, owner: Disposer): Generator<void, Reach[], void> {
  const { venue, map, mode, open } = state;
  const { back, concourse } = venue.shell;
  const banks = banksOf(venue, map);
  // Парчета по посока от центъра: рисуват се само близките и попадащите в кадър.
  const parts = Array.from({ length: CHUNKS }, () => new Geo());
  const [cx, cz] = venue.floor.center;
  const part = (x: number, z: number): Geo => parts[Math.floor(((Math.atan2(z - cz, x - cx) / Math.PI + 1) / 2) * CHUNKS) % CHUNKS]!;
  yield* dressStands(venue, banks, open, (b: Bank) => part(b.s.center[0], b.s.center[2]));

  // Парапет на обхода зад трибуните.
  const steel = '#8e929b';
  back.forEach((p, i) => {
    const q = back[(i + 1) % back.length]!;
    const n = Math.max(1, Math.round(dist(p, q) / 6));
    for (let k = 0; k < n; k++) {
      const [a, b] = [mix(p, q, k / n), mix(p, q, (k + 1) / n)] as [Pt, Pt];
      const g = part((a[0] + b[0]) / 2, (a[1] + b[1]) / 2).use(Mat.Metal);
      const at = (x: Pt, y: number): P3 => [x[0], concourse + y, x[1]];
      g.tube(at(a, 1), at(b, 1), 0.026, 5, steel).tube(at(a, 0.55), at(b, 0.55), 0.014, 3, steel).tube(at(a, 0.15), at(b, 0.15), 0.014, 3, steel);
      const posts = Math.max(1, Math.round(dist(a, b) / 1.8));
      for (let j = 0; j < posts; j++) {
        const m = mix(a, b, j / posts);
        g.tube(at(m, 0), at(m, 1), 0.021, 4, steel);
      }
    }
  });
  yield;
  const out: Reach[] = [];
  for (const g of parts) {
    out.push(...within(g, mats, owner, CLOSE));
    yield;
  }
  if (mode !== 'concert') out.push(...buildLamps(venue, mode, mats, owner));
  return out;
}

/** Меката сянка на терена около сцената и пулта. Цветът е този на пода, затова краят ѝ не се вижда. */
export function groundStage(state: SceneState, g: Geo): void {
  const { venue } = state;
  const { stage } = venue;
  const { at } = stageSpace(venue);
  const skirt = (r: number, o0: number, o1: number, half: number, reach: number) => {
    const y = 0.014;
    const ring = (k: number) => [at(r - half - k, y, o1 + k), at(r + half + k, y, o1 + k), at(r + half + k, y, o0 - k), at(r - half - k, y, o0 - k)] as const;
    const [a, b] = [ring(0), ring(reach)];
    g.use(Mat.Floor);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      g.facing([0, 1, 0], a[i]!, a[j]!, b[j]!, b[i]!, floorTone(venue), [0.22, 0.22, 1, 1]);
    }
  };
  skirt(0, -stage.depth, 0.15, stage.width / 2, 1.8);
  if (stage.fohDistance !== undefined) skirt(0, stage.fohDistance - 2, stage.fohDistance + 2, 3.1, 0.9);
}
