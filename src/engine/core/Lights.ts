import { Color, Vector3, Vector4 } from 'three';
import type { Mode, Venue } from '../../schema';
import { COURTS } from '../../seatmap/focus';
import { BEAMS } from '../shaders/beam';
import { LED_POWER } from '../shaders/led';
import { SCREENS } from '../shaders/lit';
import { boundsOf, clamp, stageSpace } from './math';

/**
 * Къде са светлините. Чисти функции от залата и режима: материалите пълнят от тях шейдърите, а
 * строежът може да сложи видими тела точно там, откъдето идва светлината.
 */

/** sRGB hex → линеен цвят. ColorManagement е изключен, затова се превръща тук. */
export const linear = (hex: string, k = 1): Color => new Color(hex).convertSRGBToLinear().multiplyScalar(k);

/** Каква част от яркостта на екрана остава средно за мотива в shaders/led.ts. */
const LED_MEAN = 0.42;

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

export interface BeamSource {
  at: readonly [number, number, number];
  /** Номерът избира и посоката във времето. */
  i: number;
}

/** Откъде тръгват подвижните лъчи: редуват се предната и средната ферма. */
export function beamSources(venue: Venue): BeamSource[] {
  const { stage } = venue;
  const { at } = stageSpace(venue);
  const step = (stage.width - 1.7) / (BEAMS - 1);
  return Array.from({ length: BEAMS }, (_, i) => ({
    at: at((BEAMS - 1 - i * 2) * (step / 2), stage.trussHeight - 0.4, i % 2 ? -0.8 : -stage.depth * 0.48),
    i,
  }));
}

/** Кои от лъчите осветяват и публиката; редуват се uSpotA и uSpotB. */
export const LIT_BEAMS = [0, 2, 9, 5] as const;

/** Посоката на лъч i в момент t, единична, в света. */
export function beamAim(venue: Venue, i: number, t: number, to: Vector3): Vector3 {
  const { out } = stageSpace(venue);
  const tilt = Math.sin(t * 0.5 + i * 0.9) * 0.55;
  const reach = 0.95 + 0.38 * Math.sin(t * 0.37 + i * 1.3);
  const [ahead, down, aside] = [Math.sin(reach), -Math.cos(reach) * Math.cos(tilt), -Math.cos(reach) * Math.sin(tilt)];
  return to.set(out[0] * ahead - out[1] * aside, down, out[1] * ahead + out[0] * aside);
}

/** Дължината на лъча спрямо 44 м: свършва преди отсрещната стена и в малка зала. */
export function beamLength(venue: Venue): number {
  const b = boundsOf(venue.shell.outer);
  const { out, at } = stageSpace(venue);
  const [fx, , fz] = at(0, 0, 0);
  const reach = out[0] ? (out[0] > 0 ? b.x1 - fx : fx - b.x0) : out[1] > 0 ? b.z1 - fz : fz - b.z0;
  return clamp(reach / 71.5, 0.3, 1.2);
}
