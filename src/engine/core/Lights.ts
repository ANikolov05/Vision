import { Color, Vector3, Vector4 } from 'three';
import type { Mode, Venue } from '../../schema';
import { COURTS } from '../../seatmap/focus';
import { BEAMS, HUNG } from '../shaders/beam';
import { LED_POWER } from '../shaders/led';
import { SCREENS } from '../shaders/lit';
import { boundsOf, clamp, stageSpace } from './math';

/**
 * Къде са светлините. Чисти функции от залата и режима: материалите пълнят от тях шейдърите, а
 * строежът може да сложи видими тела точно там, откъдето идва светлината.
 */

/** sRGB hex → линеен цвят. ColorManagement е изключен, затова се превръща тук. */
export const linear = (hex: string, k = 1): Color => new Color(hex).convertSRGBToLinear().multiplyScalar(k);

/**
 * Каква част от яркостта на екрана остава средно за сцените в shaders/led.ts, и от кои цветове идва:
 * основен, втори и студен. Измерено от самия шейдър.
 */
const LED_MEAN = 0.3;
export const LED_MIX = [0.42, 0.3, 0.3] as const;

/** Най-големият екран показва картината на сцената, останалите близък план. -1, ако няма екрани. */
export function mainScreen(venue: Venue): number {
  let best = -1;
  venue.stage.screens.forEach((s, i, all) => {
    if (best < 0 || s.width * s.height > all[best]!.width * all[best]!.height) best = i;
  });
  return best;
}

export interface ScreenLight {
  /** Център и половин височина. */
  at: Vector4;
  /** Нормала (x, z), половин ширина, сила. */
  face: Vector4;
}

/** Най-големите екрани; липсващите са с нулева площ. */
export function screenLights(venue: Venue): ScreenLight[] {
  const { at, yaw } = stageSpace(venue);
  const list = [...venue.stage.screens]
    .sort((a, b) => b.width * b.height - a.width * a.height)
    .slice(0, SCREENS)
    .map((s) => {
      const turn = yaw + (s.turn * Math.PI) / 180;
      return {
        at: new Vector4(...at(s.at[0], s.at[1], -s.at[2]), s.height / 2),
        face: new Vector4(Math.sin(turn), Math.cos(turn), s.width / 2, LED_POWER * LED_MEAN),
      };
    });
  while (list.length < SCREENS) list.push({ at: new Vector4(0, -1e3, 0, 0.01), face: new Vector4(0, 1, 0.01, 0) });
  return list;
}

export interface LampGrid {
  /** Центърът на решетката и височината ѝ над пода. */
  center: readonly [number, number];
  height: number;
  /** Половин размер на решетката по x и z. */
  half: readonly [number, number];
  /** Стъпка между лампите и половин размер на една лампа, по x и z. */
  cell: readonly [number, number];
  lamp: readonly [number, number];
  /** Центровете на лампите (x, z). Отраженията по паркета излизат точно под тях. */
  spots: readonly (readonly [number, number])[];
  /** Яркост на една лампа, с която средата на игрището е точно с осветеност `level`. */
  power(level: number): number;
}

/** Полето в средата с аута около него: половин размер по x и z. */
export function litArea(venue: Venue, mode: Exclude<Mode, 'concert'>): [number, number] {
  const c = COURTS[mode];
  const [hx, hz] = venue.courtAxis === 'x' ? [c.length, c.width] : [c.width, c.length];
  return [hx / 2 + 1, hz / 2 + 1];
}

/** Колко по-широка от осветеното поле е решетката. */
export const GRID_SPREAD = 1.25;

/** Решетката от прожектори над игрището или ринга. Влиза под покрива на всяка зала. */
export function lampGrid(venue: Venue, mode: Exclude<Mode, 'concert'>): LampGrid {
  const [ax, az] = litArea(venue, mode);
  const ring = mode === 'ring';
  const [cx, cz] = venue.floor.center;
  const half = [ax * GRID_SPREAD, az * GRID_SPREAD] as const;
  const step = ring ? 2.1 : 4.4;
  // Лампите са на цели стъпки от центъра, както ги брои шейдърът.
  const cell = half.map((h) => (2 * h) / Math.max(1, Math.round((2 * h) / step))) as [number, number];
  const lamp = ring ? ([0.55, 0.55] as const) : ([0.75, 0.75] as const);
  const spots: [number, number][] = [];
  for (let i = -20; i <= 20; i++)
    for (let j = -20; j <= 20; j++)
      if (Math.abs(i * cell[0]) <= half[0] + 0.01 && Math.abs(j * cell[1]) <= half[1] + 0.01) spots.push([cx + i * cell[0], cz + j * cell[1]]);
  // Под фермите, а в много ниска зала точно под тавана.
  const { roof } = venue.shell;
  const height = Math.min(ring ? 9 : 18, Math.max(roof - 3.2, roof * 0.8));
  const area = 4 * half[0] * half[1];
  const cover = (4 * lamp[0] * lamp[1]) / (cell[0] * cell[1]);
  const power = (level: number) => (level * (Math.PI * height ** 2 + area)) / (area * cover);
  return { center: [cx, cz], height, half, cell, lamp, spots, power };
}
/** LED лентата около терена: половин размер по x и z и височина. Отразява се по лъскавия под. */
export function ledBand(venue: Venue): { half: [number, number]; height: number } {
  const b = boundsOf(venue.shell.front);
  const fascia = venue.sectors.filter((s) => s.ledFascia).map((s) => s.baseHeight - 0.4).sort((x, y) => x - y);
  return { half: [(b.x1 - b.x0) / 2, (b.z1 - b.z0) / 2], height: fascia[fascia.length >> 1] ?? venue.shell.frontWall - 0.2 };
}

export interface Fixture {
  /** Оста, около която се накланя главата. */
  at: readonly [number, number, number];
  /** Номер на лъча: избира и посоката му във времето. -1: стои неподвижно и няма видим лъч. */
  i: number;
  /** Стои на пода вместо да виси. */
  up: boolean;
  /** Накъде гледа неподвижната глава, единичен. */
  aim?: readonly [number, number, number];
  /** Кой от трите цвята на лъчите. */
  tint: 0 | 1 | 2;
}

/** Главите висят по 6 на предната и на средната ферма. */
const PER_TRUSS = HUNG / 2;
/** Дял от половината ширина на сцената, -1 до 1. */
const spread = (i: number): number => {
  if (i < HUNG) return ((PER_TRUSS - 1 - 2 * (i >> 1)) / (PER_TRUSS - 1)) * 0.86;
  const n = (BEAMS - HUNG) / 2;
  const k = i - HUNG;
  return (k % 2 ? -1 : 1) * (0.26 + (0.6 * (k >> 1)) / Math.max(1, n - 1));
};

/**
 * Всички глави по сцената, наредени по важност: висящите с лъчи, тези на пода зад музикантите, после
 * неподвижните, които осветяват сцената. Огледални са спрямо средата ѝ, както и движението им.
 */
export function rigLights(venue: Venue): Fixture[] {
  const { stage } = venue;
  const { at, out, right } = stageSpace(venue);
  const [half, high] = [stage.width / 2, stage.trussHeight - 0.78];
  const middle = -(0.4 + stage.depth) / 2;
  const main = stage.screens[mainScreen(venue)];
  const behind = Math.min(main ? main.at[2] : stage.depth, stage.depth) - 1;
  const beams = Array.from({ length: BEAMS }, (_, i): Fixture => {
    const x = spread(i);
    if (i >= HUNG) return { at: at(x * half, stage.height + 0.52, -behind), i, up: true, tint: ((i - HUNG) >> 1) % 2 ? 0 : 2 };
    const j = i >> 1;
    return { at: at(x * half, high, i % 2 ? -0.9 : middle), i, up: false, tint: ((Math.min(j, PER_TRUSS - 1 - j) + (i % 2)) % 3) as 0 | 1 | 2 };
  });
  const still = [-0.72, 0.72, -0.24, 0.24, -0.5, 0.5, -0.93, 0.93].map((x, k): Fixture => {
    // Четири от предната ферма надолу към сцената и четири контра отзад.
    const front = k < 4;
    const [r, d, o] = [-x * 0.35, -1, front ? -0.55 : 0.5];
    const l = Math.hypot(r, d, o);
    return {
      at: at(x * half, high, front ? -0.9 : -stage.depth + 0.5), i: -1, up: false, tint: front ? 1 : 0,
      aim: [(right[0] * r + out[0] * o) / l, d / l, (right[1] * r + out[1] * o) / l],
    };
  });
  return [...beams, ...still];
}

/** Кои от лъчите осветяват и публиката; редуват се uSpotA и uSpotB, както са цветовете им в rigLights. */
export const LIT_BEAMS = [5, 3, 7, 9] as const;

/** Посоката на лъч i в момент t, единична, в света. Лявата и дясната половина се движат огледално. */
export function beamAim(venue: Venue, i: number, t: number, to: Vector3): Vector3 {
  const { out, right } = stageSpace(venue);
  const x = spread(i);
  const [side, k] = [Math.sign(x), Math.abs(x)];
  let [ahead, up, aside] = [0, 0, 0];
  if (i < HUNG) {
    const reach = 0.98 + 0.3 * Math.sin(t * 0.37 + k * 2.6 + (i % 2) * 1.7);
    const fan = side * (0.16 + 0.5 * k * Math.cos(t * 0.31 + (i % 2) * 2.1));
    [ahead, up, aside] = [Math.sin(reach) * Math.cos(fan), -Math.cos(reach), Math.sin(reach) * Math.sin(fan)];
  } else {
    const lift = 0.92 + 0.26 * Math.sin(t * 0.29 + k * 3.1);
    const fan = side * (0.1 + 0.55 * k + 0.22 * Math.sin(t * 0.41 + k * 2));
    [ahead, up, aside] = [Math.cos(lift) * Math.cos(fan), Math.sin(lift), Math.cos(lift) * Math.sin(fan)];
  }
  return to.set(out[0] * ahead + right[0] * aside, up, out[1] * ahead + right[1] * aside);
}

/** Дължината на лъча, м: свършва преди отсрещната стена и в малка зала. */
export function beamLength(venue: Venue): number {
  const b = boundsOf(venue.shell.outer);
  const { out, at } = stageSpace(venue);
  const [fx, , fz] = at(0, 0, 0);
  const reach = out[0] ? (out[0] > 0 ? b.x1 - fx : fx - b.x0) : out[1] > 0 ? b.z1 - fz : fz - b.z0;
  return clamp(reach * 0.62, 13, 53);
}
