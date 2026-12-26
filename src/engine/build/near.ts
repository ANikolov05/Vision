import type { SeatMap } from '../../seatmap';
import { noise } from '../core/math';
import type { FarColumn, People } from '../people/format';

/** Човек около избраното място, вече нагласен да не закрива гледката. */
export interface Neighbour {
  seat: number;
  /** Номер на мрежата в People.meshes или -1, ако мястото е по-добре да е празно. */
  mesh: number;
  /** Колко е преместен спрямо мястото си и колко е висок. */
  shift: [number, number, number];
  scale: number;
  /** Къде стои, заедно с преместването. */
  at: [number, number, number];
}

export interface Eye {
  at: readonly [number, number, number];
  /** Центърът, към който се гледа, и височина, над която пред него не бива да има глави. */
  focus: readonly [number, number, number];
  sill: number;
  /** Зрителят е прав. */
  standing: boolean;
}

/**
 * Ръст според мястото: седналите се различават по-малко, за да не хлътват в седалката.
 * Същото смята и shaders/crowd.ts за плоските фигури от жребия в таблицата, затова при смяната никой не порасва.
 */
export function tall(seat: number, numbered: boolean): number {
  const u = (Math.floor(noise(seat) * 255) / 255) * 17.3;
  return 1 + (u - Math.floor(u) - 0.5) * (numbered ? 0.06 : 0.09);
}

const CALM = new Set(['relaxed', 'lap', 'hang']);
/** От очите до темето. */
const CROWN = 0.135;
/** Буйна, дълга или вдигната коса, шапка: до самия зрител закриват двойно повече. */
const WIDE = new Set(['f1', 'f2', 'f3', 'f6', 'm5', 'm6']);
/** Очила и шапка: на половин метър от камерата личи, че са прости форми. */
const WEARS = new Set(['f4', 'm3', 'm6']);

interface Shape {
  kind: string;
  who: string;
  pose: string;
  eye: number;
  ahead: number;
}
export const shapesOf = (p: People): Shape[] =>
  p.meshes.map((m) => ({ kind: m.kind, who: m.who, pose: m.pose, eye: (m.pivots.eyeL[1] + m.pivots.eyeR[1]) / 2, ahead: m.pivots.eyeL[2] }));

/** Мрежата за колона от атласа: същият човек в същата поза, иначе най-близкото. `ok` пропуска само подходящите. */
export function meshFor(shapes: readonly Shape[], c: FarColumn, seat: number, ok: (s: Shape) => boolean, avoid = -1): number {
  let best = -1;
  let top = -Infinity;
  shapes.forEach((s, i) => {
    if (s.kind !== c.kind || !ok(s)) return;
    const calm = CALM.has(c.pose) || c.pose === 'forward';
    const score =
      (s.who === c.who ? 4 : s.who[0] === c.who[0] ? 1 : 0) +
      // При повече пози спокойните се сменят една с друга: така наблизо има повече различни хора.
      (s.pose === c.pose ? 2.2 : calm && (CALM.has(s.pose) || s.pose === 'forward') ? 1.7 : 0) +
      noise(seat, 70 + i) -
      (i === avoid ? 5 : 0);
    if (score > top) {
      top = score;
      best = i;
    }
  });
  return best;
}

/**
 * Хората около мястото. Който е точно на линията към сцената, се отпуска в стола, навежда се или се отмества,
 * колкото би го направил жив човек; ако и това не стига, столът остава празен. Никой не се смалява.
 */
export function neighbours(
  map: SeatMap, eye: Eye, radius: number, shapes: readonly Shape[], far: readonly FarColumn[],
  spot: (seat: number, out: number[]) => void, column: (seat: number) => number,
): Neighbour[] {
  const [ex, ey, ez] = eye.at;
  let [dx, dz] = [eye.focus[0] - ex, eye.focus[2] - ez];
  const reach = Math.hypot(dx, dz) || 1;
  dx /= reach;
  dz /= reach;
  const slope = (eye.sill - ey) / reach;
  const out: Neighbour[] = [];
  const p = [0, 0, 0];
  let before = -1;
  for (const s of map.sectors)
    for (const row of s.rows)
      for (let seat = row.start; seat < row.start + row.count; seat++) {
        spot(seat, p);
        const [x, y, z] = [p[0]! - ex, p[1]!, p[2]! - ez];
        if (Math.hypot(x, y + 1.24 - ey, z) >= radius) continue;
        const c = column(seat);
        if (c < 0) continue;
        const flat = Math.hypot(x, z);
        const ahead = x * dx + z * dz;
        const aside = x * dz - z * dx;
        const person = far[c]!;
        const base = tall(seat, s.numbered);
        const put = (mesh: number, scale = base, sink = 0, side = 0) => {
          const shift: [number, number, number] = [dz * side, -sink, -dx * side];
          out.push({ seat, mesh, shift, scale, at: [p[0]! + shift[0], y + shift[1], p[2]! + shift[2]] });
          before = mesh;
        };
        const level = Math.abs(y - (ey - (eye.standing ? 1.65 : 1.24))) < 1.2;
        if (level && flat < (s.numbered ? 0.42 : 0.5)) {
          put(-1);
          continue;
        }
        // Главата на съседа в самия край на кадъра е колкото екрана. Пред погледа този стол е празен, встрани не.
        if (level && flat < 0.95 && ahead > flat * 0.64 && Math.abs(aside) > 0.3) {
          put(-1);
          continue;
        }
        const beside = level && flat < 1.15;
        const lane = 0.34 + ahead * 0.09;
        const front = ahead > 0 && Math.abs(aside) < lane;
        // Точно по средата, до 8° встрани, не бива да има глава на височината на очите.
        const middle = front && ahead < 2.4 && Math.abs(aside) < 0.15 + ahead * 0.14;
        if (middle && level && s.numbered && ahead < 1.3) {
          put(-1);
          continue;
        }
        // Вдигнати ръце до самите очи или пред тях закриват екрана; наведен отзад би опрял лице в камерата.
        const ok = (m: Shape) =>
          !((middle || (ahead > 0.3 && flat < 1.25)) && WIDE.has(m.who)) && !(beside && WEARS.has(m.who)) &&
          (!beside || (CALM.has(m.pose) || (ahead > 0.4 && m.pose === 'forward'))) && (!(ahead > 0 && ahead < 8 && Math.abs(aside) < lane * 2) || !/cheer|phone/.test(m.pose)) && (!front || m.pose !== 'clap');
        const natural = meshFor(shapes, person, seat, ok, before);
        if (natural < 0) {
          put(-1);
          continue;
        }
        if (!front) {
          put(natural);
          continue;
        }
        const over = (i: number, scale: number) => {
          const m = shapes[i]!;
          const h = ahead + m.ahead * scale;
          const spare = s.numbered ? 0.02 + 0.03 * Math.max(0, h - 2) : 0.1 + 0.05 * Math.max(0, h - 1);
          return y + (m.eye + CROWN) * scale - (ey + slope * h + spare);
        };
        const low = base * 0.955;
        const lean = s.numbered ? meshFor(shapes, { ...person, pose: 'forward' }, seat, (m) => ok(m) && m.pose === 'forward') : natural;
        const short = shapes.reduce((b, m, i) => (m.kind === person.kind && ok(m) && (b < 0 || m.eye < shapes[b]!.eye) ? i : b), -1);
        const sinkMax = s.numbered ? 0.13 : 0;
        const tries: [number, number][] = [[natural, base], [natural, low], [lean, base], [lean, low], [short, low]];
        const fit = tries.find(([i, k]) => i >= 0 && over(i, k) <= sinkMax);
        if (fit) put(fit[0], fit[1], Math.max(0, over(fit[0], fit[1])));
        else if (!s.numbered) put(natural, low, 0, (aside < 0 ? -1 : 1) * Math.min(0.45, lane - Math.abs(aside) + 0.1));
        else put(-1);
      }
  return out;
}

/**
 * До какъв радиус стигат триъгълниците: в най-гъстата посока, през ъгъл `wedge`, сборът остава под `budget`.
 * Не зависи от това накъде се гледа, за да не се сменят хора при въртене.
 */
export function reachOf(at: readonly { angle: number; d: number }[], cost: (d: number) => number, wedge: number, budget: number, most: number): number {
  const sorted = at.filter((x) => x.d <= most).sort((a, b) => a.d - b.d);
  let reach = most;
  const STEPS = 16;
  for (let i = 0; i < STEPS; i++) {
    const to = (i / STEPS) * Math.PI * 2 - Math.PI;
    let sum = 0;
    for (const { angle, d } of sorted) {
      if (d >= reach) break;
      const off = Math.abs(((angle - to + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      // Най-близките стърчат и извън ъгъла на погледа.
      if (off > wedge / 2 + Math.min(1, 0.6 / Math.max(d, 0.3))) continue;
      sum += cost(d);
      if (sum > budget) {
        reach = d;
        break;
      }
    }
  }
  return reach;
}
