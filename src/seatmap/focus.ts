import type { Mode, Pt, Stage, Venue } from '../schema';
import { eyeOf, type SeatMap } from './seatmap';

export type Vec3 = [number, number, number];

/** Официални размери на игрищата и ринга, м (FIBA 28×15, FIVB 18×9, боксов ринг 6,1 м между въжетата). */
export const COURTS = {
  basketball: { length: 28, width: 15 },
  volleyball: { length: 18, width: 9 },
  ring: { length: 6.1, width: 6.1 },
} as const;

/** Локална рамка на сцената: `out` сочи към публиката, `right` е надясно, гледано от публиката. */
export function stageFrame(stage: Stage): { out: Pt; right: Pt; front: Pt } {
  const out: Pt = { '+x': [1, 0], '-x': [-1, 0], '+z': [0, 1], '-z': [0, -1] }[stage.facing] as Pt;
  const right: Pt = [out[1] + 0, -out[0] + 0];
  return {
    out,
    right,
    front: [stage.center[0] + (out[0] * stage.depth) / 2, stage.center[1] + (out[1] * stage.depth) / 2],
  };
}

/** Точката, към която гледа зрителят. При смяна на режима се сменя само тя. */
export function focusOf(venue: Venue, mode: Mode): Vec3 {
  if (mode === 'concert') return [venue.stage.center[0], venue.stage.focusHeight, venue.stage.center[1]];
  const [x, z] = venue.floor.center;
  return [x, mode === 'ring' ? 1.9 : 1, z];
}

export interface ViewFacts {
  /** Метри до предния ръб на сцената или до центъра на игрището. */
  distance: number;
  /**
   * Градуси встрани от оста. При концерт 0 е точно срещу сцената.
   * При игрище 0 е по средната линия (от дългата страна), 90 е зад коша или зад линията.
   * При ринг няма предна страна и ъгълът е 0.
   */
  angle: number;
  place: 'front' | 'slight' | 'side' | 'midcourt' | 'corner' | 'baseline' | 'ringside';
  /** Височина на очите над терена, м. */
  eyeHeight: number;
}

export function viewFacts(venue: Venue, map: SeatMap, seat: number, mode: Mode): ViewFacts {
  const [x, y, z] = eyeOf(map, seat);
  if (mode === 'concert') {
    const { out, right, front } = stageFrame(venue.stage);
    const dx = x - venue.stage.center[0];
    const dz = z - venue.stage.center[1];
    const angle = Math.abs(
      (Math.atan2(dx * right[0] + dz * right[1], dx * out[0] + dz * out[1]) * 180) / Math.PI,
    );
    return {
      distance: Math.hypot(x - front[0], z - front[1], y - venue.stage.height - 1.2),
      angle,
      place: angle < 12 ? 'front' : angle < 40 ? 'slight' : 'side',
      eyeHeight: y,
    };
  }
  const dx = x - venue.floor.center[0];
  const dz = z - venue.floor.center[1];
  const distance = Math.hypot(dx, dz, y - 1);
  if (mode === 'ring') return { distance, angle: 0, place: 'ringside', eyeHeight: y };
  const [along, across] = venue.courtAxis === 'x' ? [dx, dz] : [dz, dx];
  const angle = (Math.atan2(Math.abs(along), Math.abs(across)) * 180) / Math.PI;
  return {
    distance,
    angle,
    place: angle < 30 ? 'midcourt' : angle < 65 ? 'corner' : 'baseline',
    eyeHeight: y,
  };
}
