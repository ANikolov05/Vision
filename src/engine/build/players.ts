import type { Mode, Venue } from '../../schema';
import { COURTS } from '../../seatmap/focus';
import { noise } from '../core/math';
import type { BandPose, PoseKind, SeatPose, StandPose, Who } from '../people/format';
import type { Outfit } from './cast';
import type { P3 } from './geo';
import { bandSpots } from './stage';

/** Човек извън публиката: музикант, играч, съдия, резерва. Рисува се като нея, но не седи на място. */
export interface Performer {
  /** Къде стъпва: началото на координатите на човека от src/engine/people. */
  at: P3;
  /** Накъде гледа, радиани около вертикалата (0 е +z). */
  yaw: number;
  /** Число за вариация. */
  u: number;
  who: Who;
  kind: PoseKind;
  pose: SeatPose | StandPose | BandPose;
  wear: Partial<Outfit>;
}

/** Кой свири какво, вж. tools/people/cast.py. */
const PLAYS: Record<BandPose, Who> = { singer: 'f5', guitar: 'm6', bass: 'm4', keys: 'f3', drums: 'm5' };

const hex = (c: string): number => parseInt(c.slice(1), 16);
const BLACK = 0x1a1a1e;
const LIGHT = 0xe9e6df;
/** Коса без сиво: по игрището няма побелели състезатели. */
const YOUNG = [0x16110e, 0x2a1d14, 0x3d2918, 0x5c4028];

/** Които фигури стават за игра: без шапки, очила, рокли и отворени якета. */
const PLAYERS = [['m1', 'cheer'], ['m5', 'clap'], ['m2', 'relaxed']] as const satisfies readonly (readonly [Who, StandPose])[];
const RESERVES = [['m1', 'forward'], ['m5', 'forward'], ['f6', 'clap'], ['m2', 'relaxed']] as const satisfies readonly (readonly [Who, SeatPose])[];
const TABLE = [['m2', 'relaxed'], ['m3', 'lap'], ['f3', 'lap'], ['f4', 'relaxed']] as const satisfies readonly (readonly [Who, SeatPose])[];

/** Който е на сцената или на игрището. Екипите са едноцветни: без номера, имена и клубове. */
export function performers(venue: Venue, mode: Mode): Performer[] {
  const accent = hex(venue.theme.primary);
  if (mode === 'concert')
    return bandSpots(venue).map(({ at, pose, yaw, u }) => ({
      at, yaw, u, who: PLAYS[pose], kind: 'band', pose,
      // В черно, с инструмент в цвета на събитието; певицата е в светло, за да личи отдалеч.
      wear: { top: pose === 'singer' ? 0xb9b4a8 : BLACK, bottom: 0x16171b, inner: 0x2a2a2e, trim: pose === 'singer' ? 0xaaa598 : accent },
    }));

  const { center } = venue.floor;
  const out: Performer[] = [];
  /** u по дългата ос, v напречно; гледа към (tu, tv). Същите оси като в court.ts. */
  const put = (u: number, y: number, v: number, tu: number, tv: number, kind: PoseKind, [who, pose]: readonly [Who, SeatPose | StandPose], wear: Partial<Outfit>) => {
    const plan = (a: number, b: number) => (venue.courtAxis === 'x' ? [center[0] + a, center[1] + b] : [center[0] - b, center[1] + a]) as [number, number];
    const [[x, z], [tx, tz]] = [plan(u, v), plan(tu, tv)];
    out.push({ at: [x, y, z], yaw: Math.atan2(tx - x, tz - z), u: noise(out.length, 91), who, kind, pose, wear: { hair: YOUNG[Math.floor(noise(out.length, 93) * YOUNG.length)], ...wear } });
  };
  const kit = (c: number): Partial<Outfit> => ({ top: c, trim: c, bottom: c, inner: c, shoe: LIGHT });
  const staff: Partial<Outfit> = { top: 0x8d9197, trim: 0x8d9197, bottom: BLACK, inner: 0x8d9197, shoe: BLACK };
  const teams = [kit(accent), kit(LIGHT)] as const;
  const player = (k: number) => PLAYERS[k % PLAYERS.length]!;

  if (mode === 'ring') {
    const deck = 1.02;
    const bare = (skin: number, trunks: number): Partial<Outfit> => ({ skin, top: skin, trim: skin, inner: skin, bottom: trunks, shoe: BLACK });
    put(-0.55, deck, 0.25, 0.6, -0.2, 'stand', ['m5', 'clap'], bare(0xc48d67, 0x2f6fd8));
    put(0.6, deck, -0.2, -0.55, 0.25, 'stand', ['m5', 'clap'], bare(0xa9714d, 0xd8262f));
    put(0.5, deck, 1.7, 0, 0, 'stand', ['m2', 'relaxed'], { ...staff, top: LIGHT, trim: LIGHT });
    return out;
  }

  const [L, W] = [COURTS[mode].length / 2, COURTS[mode].width / 2];
  if (mode === 'basketball') {
    // Нападение към десния кош: петима срещу петима, всеки пазач е между своя човек и коша.
    const hoop = L - 1.575;
    const attack = [[5.4, 0.6], [6.9, -5.2], [7.4, 5.6], [11.2, -2.7], [11.6, 6.4]] as const;
    attack.forEach(([u, v], k) => {
      put(u, 0.04, v, k ? 5.4 : hoop, k ? 0.6 : 0, 'stand', player(k + 1), teams[0]);
      const near = 1.3 / Math.hypot(hoop - u, v);
      put(u + (hoop - u) * near, 0.04, v - v * near, u, v, 'stand', player(k), teams[1]);
    });
    put(3.2, 0.04, -W - 0.7, 8, 0, 'stand', ['m2', 'relaxed'], staff);
    put(L + 0.6, 0.04, 4.2, 9, 0, 'stand', ['m2', 'relaxed'], staff);
  } else {
    for (const side of [-1, 1]) {
      const team = teams[side < 0 ? 0 : 1];
      for (const [k, [u, v]] of ([[0.9, -2.6], [0.8, 0.1], [1, 2.8], [6.6, -2.4], [7.4, 0.3], [6.4, 2.9]] as const).entries())
        put(side * u, 0.04, side * v, 0, side * v * 0.3, 'stand', player(k < 3 ? (k === 1 ? 0 : 1) : k), team);
    }
    // Първият съдия е на стойката, вторият срещу него.
    put(0, 1.56, -(W + 1.75), 0, 0, 'stand', ['m2', 'relaxed'], staff);
    put(0.5, 0.04, W + 1.9, 0, 0, 'stand', ['m2', 'relaxed'], staff);
  }
  // Пейките и масата: столовете са от sideline() в court.ts.
  const [v, from, seats] = mode === 'basketball' ? [W + 1.5, 4.2, 9] : [W + 3.1, 4.8, 7];
  for (const side of [-1, 1])
    for (let i = 0; i < seats; i++) {
      if (noise(i, side + 95) < 0.12) continue;
      const u = side * (from + i * 0.62);
      put(u, 0, v + 0.3, u + side * -1.5, 0, 'seat', RESERVES[Math.floor(noise(i, side + 96) * RESERVES.length)]!, i ? teams[side < 0 ? 0 : 1] : { top: BLACK, trim: BLACK, bottom: BLACK });
    }
  TABLE.forEach((who, k) => put(k - 2, 0, v + 0.75, k - 2, 0, 'seat', who, staff));
  return out;
}
