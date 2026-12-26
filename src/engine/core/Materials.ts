import { AdditiveBlending, Color, DoubleSide, Matrix3, ShaderMaterial, Vector2, Vector3, Vector4, type IUniform } from 'three';
import type { ShaderMaterialParameters } from 'three';
import type { Mode, Venue } from '../../schema';
import { COURTS } from '../../seatmap';
import { BEAM_FRAG, BEAM_VERT, HAZE_FRAG, HAZE_VERT } from '../shaders/beam';
import { CROWD_FRAG, CROWD_VERT } from '../shaders/crowd';
import { LED_FRAG, LED_VERT } from '../shaders/led';
import { GLOW_FRAG, GLOW_VERT, GROUND_FRAG, GROUND_VERT, SOLID_FRAG, SOLID_VERT } from '../shaders/lit';
import { LABEL_FRAG, LABEL_VERT, PLATE_FRAG, PLATE_VERT } from '../shaders/plates';
import { CAR_VERT, CITY_VERT, PHONE_VERT, POINT_FRAG } from '../shaders/points';
import { SEAT_FRAG, SEAT_VERT } from '../shaders/seat';
import type { Disposer } from './disposer';
import { boundsOf, clamp, stageSpace } from './math';

const ADD: ShaderMaterialParameters = { blending: AdditiveBlending, depthWrite: false, transparent: true };

const u = <T>(value: T): IUniform<T> => ({ value });

/** Общите стойности: всички материали сочат към едни и същи обекти, затова се сменят на едно място. */
function createUniforms() {
  return {
    uT: u(0),
    uHouse: u(0),
    uSport: u(0),
    uAct: u(-1),
    uPx: u(1),
    uIn: u(0),
    uPlates: u(1),
    uArms: u(0.3),
    uBounce: u(0.06),
    uNear: u(new Vector4(0, -1000, 0, 0)),
    uWash: u(new Color()),
    uRim: u(new Color()),
    uSpotA: u(new Color()),
    uSpotB: u(new Color()),
    uSpot: u([new Vector2(), new Vector2(), new Vector2(), new Vector2()]),
    uLight: u(new Vector3()),
    uKey: u(new Vector3()),
    uCourt: u(new Vector4()),
    uGround: u(new Vector4()),
    uLed: u(new Color()),
    uLedB: u(new Color()),
    uBeam: u(1),
    uTurn: u(new Matrix3()),
    uHazeAt: u(new Vector3()),
    uHazeSize: u(new Vector2()),
    uHazeC: u(new Color()),
  };
}
export type Uniforms = ReturnType<typeof createUniforms>;

/**
 * Материалите се създават веднъж за целия живот на енджина: при смяна на събитие шейдърите
 * не се компилират наново.
 */
export class Materials {
  readonly uniforms: Uniforms = createUniforms();
  private all: ShaderMaterial[] = [];
  readonly solid = this.make(SOLID_VERT, SOLID_FRAG);
  readonly gear = this.make(SOLID_VERT, SOLID_FRAG, { defines: { GEAR: 1 } });
  readonly glow = this.make(GLOW_VERT, GLOW_FRAG, { side: DoubleSide });
  readonly seat = this.make(SEAT_VERT, SEAT_FRAG);
  readonly spot = this.make(SEAT_VERT, SEAT_FRAG, { defines: { MARK: 1 } });
  readonly crowd = this.make(CROWD_VERT, CROWD_FRAG);
  readonly crowdFar = this.make(CROWD_VERT, CROWD_FRAG, { defines: { FAR: 1 } });
  readonly crowdNear = this.make(CROWD_VERT, CROWD_FRAG, { defines: { NEAR: 1 } });
  readonly ground = this.make(GROUND_VERT, GROUND_FRAG);
  readonly phones = this.make(PHONE_VERT, POINT_FRAG, ADD);
  readonly city = this.make(CITY_VERT, POINT_FRAG, ADD);
  readonly cars = this.make(CAR_VERT, POINT_FRAG, ADD);
  readonly beam = this.make(BEAM_VERT, BEAM_FRAG, { ...ADD, side: DoubleSide });
  readonly haze = this.make(HAZE_VERT, HAZE_FRAG, ADD);
  /** Образци: екраните и надписите са с тяхната програма, но със собствени стойности. */
  readonly led = this.make(LED_VERT, LED_FRAG, { side: DoubleSide });
  readonly labels = this.make(LABEL_VERT, LABEL_FRAG, { transparent: true, depthTest: false, depthWrite: false });
  readonly plate = this.make(PLATE_VERT, PLATE_FRAG, { transparent: true, depthWrite: false, side: DoubleSide });

  private washA = new Color();
  private washB = new Color();
  private sweep = { x: 0, z: 0, along: 0, across: 0, out: [1, 0], right: [0, -1] };

  private make(vertexShader: string, fragmentShader: string, extra: ShaderMaterialParameters = {}): ShaderMaterial {
    const m = new ShaderMaterial({ uniforms: this.uniforms, vertexShader, fragmentShader, ...extra });
    this.all.push(m);
    return m;
  }

  get list(): readonly ShaderMaterial[] {
    return this.all;
  }

  /** Копие на образец със собствени стойности освен общите. Освобождава се от `owner`. */
  variant(of: ShaderMaterial, own: Record<string, IUniform>, owner: Disposer): ShaderMaterial {
    const { vertexShader, fragmentShader, side, transparent, depthTest, depthWrite } = of;
    return owner.add(
      new ShaderMaterial({
        uniforms: { ...this.uniforms, ...own }, vertexShader, fragmentShader, side, transparent, depthTest, depthWrite,
      }),
    );
  }

  /** Поставя светлините според залата и режима. */
  configure(venue: Venue, mode: Mode): void {
    const U = this.uniforms;
    const { stage, theme, floor } = venue;
    const { out, right, at } = stageSpace(venue);
    const sport = mode !== 'concert';
    U.uSport.value = sport ? 1 : 0;
    U.uArms.value = sport ? 0.05 : 0.3;
    U.uBounce.value = sport ? 0.012 : 0.06;

    this.washA.set(theme.washA);
    this.washB.set(theme.washB);
    U.uSpotA.value.set(theme.spotA);
    U.uSpotB.value.set(theme.spotB);
    U.uLed.value.set(theme.led);
    U.uLedB.value.set(theme.washB);
    U.uHazeC.value.set(theme.washA);
    if (sport) U.uRim.value.setRGB(0.13, 0.135, 0.15);
    else U.uRim.value.copy(this.washA).lerp(this.washB, 0.25).multiplyScalar(0.62);

    if (sport) U.uLight.value.set(floor.center[0], 9, floor.center[1]);
    else U.uLight.value.set(...at(0, stage.focusHeight + 1, -stage.depth / 2 - 1.7));
    U.uKey.value.set(-0.5 * out[0] - 0.3 * right[0], 0.4, -0.5 * out[1] - 0.3 * right[1]).normalize();
    if (sport) {
      const c = COURTS[mode];
      const [hx, hz] = venue.courtAxis === 'x' ? [c.length, c.width] : [c.width, c.length];
      U.uCourt.value.set(floor.center[0], floor.center[1], hx / 2 + 1, hz / 2 + 1);
    }

    const alongX = out[0] !== 0;
    const along = alongX ? floor.width : floor.depth;
    const across = alongX ? floor.depth : floor.width;
    this.sweep = {
      x: floor.center[0] + out[0] * along * 0.154,
      z: floor.center[1] + out[1] * along * 0.154,
      along: along * 0.256,
      across: across * 0.5,
      out: [...out],
      right: [...right],
    };

    U.uTurn.value.set(out[0], 0, -out[1], 0, 1, 0, out[1], 0, out[0]);
    U.uHazeAt.value.set(...at(0, 8, -stage.depth * 0.286));
    U.uHazeSize.value.set((58 * stage.width) / 23.7, 40);

    const b = boundsOf(venue.shell.outer);
    // Лъчите свършват преди отсрещната стена и в малка зала.
    const [fx, , fz] = at(0, 0, 0);
    const reach = out[0] ? (out[0] > 0 ? b.x1 - fx : fx - b.x0) : out[1] > 0 ? b.z1 - fz : fz - b.z0;
    U.uBeam.value = clamp(reach / 71.5, 0.3, 1.2);
    const r = Math.hypot(b.x1 - b.x0, b.z1 - b.z0) / 2;
    U.uGround.value.set(b.cx, b.cz, r * 0.92, venue.exterior.roadX ?? 1e6);
    this.tick(0);
  }

  /** Бавните движения на светлините за дадения момент. */
  tick(dt: number): void {
    const U = this.uniforms;
    U.uT.value += dt;
    const t = U.uT.value;
    if (U.uSport.value) return;
    U.uWash.value.copy(this.washA).lerp(this.washB, 0.5 + 0.5 * Math.sin(t * 0.35));
    const s = this.sweep;
    U.uSpot.value.forEach((v, k) => {
      const a = s.along * Math.sin(t * 0.31 + k * 2.1);
      const b = -s.across * Math.sin(t * 0.23 + k * 1.7);
      v.set(s.x + s.out[0]! * a + s.right[0]! * b, s.z + s.out[1]! * a + s.right[1]! * b);
    });
  }
  dispose(): void {
    for (const m of this.all) m.dispose();
  }
}
