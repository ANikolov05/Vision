import {
  AdditiveBlending, ClampToEdgeWrapping, Color, DataTexture, DoubleSide, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping,
  ShaderMaterial, Texture, Vector2, Vector3, Vector4, type IUniform,
} from 'three';
import type { ShaderMaterialParameters } from 'three';
import type { Mode, Venue } from '../../schema';
import {
  BEAM_FRAG, BEAM_VERT, BEAMS, FIXTURE_FRAG, FIXTURE_VERT, FLARE_FRAG, FLARE_VERT, HAZE_FRAG, HAZE_VERT,
} from '../shaders/beam';
import { FAR_FRAG, FAR_VERT, PEOPLE_FRAG, PEOPLE_VERT } from '../shaders/crowd';
import { LED_FRAG, LED_VERT } from '../shaders/led';
import { SCREENS, SPOTS } from '../shaders/lit';
import { LABEL_FRAG, LABEL_VERT, PLATE_FRAG, PLATE_VERT } from '../shaders/plates';
import { PHONE_FRAG, PHONE_VERT } from '../shaders/points';
import { SEAT_FRAG, SEAT_VERT } from '../shaders/seat';
import { GLOW_FRAG, GLOW_VERT, SOLID_FRAG, SOLID_VERT } from '../shaders/solid';
import singerUrl from '../people/people-singer.webp?url';
import detailUrl from '../textures/detail.webp?url';
import type { Disposer } from './disposer';
import { beamAim, beamLength, GRID_SPREAD, lampGrid, ledBand, LED_MIX, linear, LIT_BEAMS, litArea, rigLights, screenLights } from './Lights';
import { stageSpace } from './math';
import type { Look } from './Quality';

const ADD: ShaderMaterialParameters = { blending: AdditiveBlending, depthWrite: false, transparent: true };

const u = <T>(value: T): IUniform<T> => ({ value });
const many = <T>(n: number, make: () => T): IUniform<T[]> => u(Array.from({ length: n }, make));

/** Един пиксел, докато картинката се сваля. */
const blank = (r: number, g: number, b: number, a: number) => {
  const t = new DataTexture(new Uint8Array([r, g, b, a]), 1, 1);
  t.needsUpdate = true;
  return t;
};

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
    uBounce: u(0.06),
    // Местата (вж. shaders/seat.ts) и хората (core/Assets.ts). Сменят се със сцената и когато пристигнат.
    uSeatA: u<Texture | null>(null),
    uSeatS: u<Texture | null>(null),
    uSeatB: u<Texture | null>(null),
    uSector: u<Texture | null>(null),
    uWho: u<Texture | null>(null),
    uFar: u<Texture | null>(null),
    uFarShade: u<Texture | null>(null),
    uShade: u<Texture | null>(null),
    uMask: u<Texture | null>(null),
    uStep: u(0.001),
    /** Появяване на хората, 0 до 1. */
    uShow: u(0),
    /** Накъде гледат: център и докъде се движи играта около него. */
    uFocus: u(new Vector4()),
    // Светлина, в линейно пространство: виж shaders/lit.ts
    uSky: u(new Color()),
    uFill: u(new Color()),
    uWash: u(new Color()),
    uWashB: u(new Color()),
    uAcross: u(new Vector3()),
    uLight: u(new Vector3()),
    uFront: u(new Color()),
    uFrontAt: u(new Vector3()),
    uSpotA: u(new Color()),
    uSpotB: u(new Color()),
    uSpotO: many(SPOTS, () => new Vector3()),
    uSpotD: many(SPOTS, () => new Vector3(0, -1, 0)),
    uAim: many(BEAMS, () => new Vector3(0, -1, 0)),
    uScr: many(SCREENS, () => new Vector4()),
    uScrN: many(SCREENS, () => new Vector4()),
    uLedC: u(new Color()),
    uKey: u(new Vector3()),
    uArea: u(new Vector4()),
    uRig: u(new Vector4()),
    uRigCell: u(new Vector4(1, 1, 1, 1)),
    uRigC: u(new Color()),
    uFog: u(new Vector4()),
    uFogAt: u(new Vector3()),
    uFloor: u(new Vector4(0, 0, 1, 0)),
    uBand: u(new Vector4()),
    uBandC: u(new Color()),
    // Средно сиво: материалите са верни и без детайла.
    uDetail: u<Texture>(blank(128, 128, 128, 255)),
    uSinger: u<Texture>(blank(0, 0, 0, 0)),
    uLed: u(new Color()),
    uLedB: u(new Color()),
    uLedD: u(new Color()),
    /** Дължина на лъчите, височина на покрива и сила според броя им. */
    uBeam: u(new Vector4(44, 20, 1, 0)),
    uHazeAt: u(new Vector3()),
    uHazeSize: u(new Vector2()),
    uHazeC: u(new Color()),
  };
}
export type Uniforms = ReturnType<typeof createUniforms>;

/** Стойностите на препроцесора за ниво. HDR значи, че кривата се прилага после, в core/Post.ts. */
export const definesOf = (look: Look): Record<string, number> => ({ TIER: look.tier, ...(look.hdr ? { HDR: 1 } : {}) });

/**
 * Материалите се създават веднъж за целия живот на енджина: при смяна на събитие шейдърите
 * не се компилират наново. При смяна на нивото се сменят само #define стойностите им (`setLook`).
 */
export class Materials {
  readonly uniforms: Uniforms = createUniforms();
  private all: ShaderMaterial[] = [];
  private variants = new Set<WeakRef<ShaderMaterial>>();
  look: Look;

  readonly solid: ShaderMaterial;
  readonly gear: ShaderMaterial;
  readonly glow: ShaderMaterial;
  readonly seat: ShaderMaterial;
  readonly spot: ShaderMaterial;
  readonly people: ShaderMaterial;
  /** Без текстура: предметите в ръцете. */
  readonly peoplePlain: ShaderMaterial;
  /** Кичурите на най-близките: ленти, изрязани по космите. */
  readonly peopleLocks: ShaderMaterial;
  readonly peopleFar: ShaderMaterial;
  readonly phones: ShaderMaterial;
  readonly beam: ShaderMaterial;
  readonly haze: ShaderMaterial;
  readonly fixture: ShaderMaterial;
  readonly flare: ShaderMaterial;
  /** Образци: екраните и надписите са с тяхната програма, но със собствени стойности. */
  readonly led: ShaderMaterial;
  readonly labels: ShaderMaterial;
  readonly plate: ShaderMaterial;

  private venue: Venue | null = null;
  private washA = new Color();
  private washB = new Color();
  private washC = new Color();
  /** Околната светлина отгоре и отдолу за зрител в залата. */
  private sky = new Color();
  private fill = new Color();
  private fog = { color: new Color(), density: 0 };
  private detail: 'none' | 'loading' | 'ready' = 'none';
  private disposed = false;

  constructor(
    look: Look,
    /** Детайлът е пристигнал и кадърът трябва да се нарисува пак. */
    private readonly onReady: () => void,
  ) {
    this.look = look;
    this.solid = this.make(SOLID_VERT, SOLID_FRAG);
    this.gear = this.make(SOLID_VERT, SOLID_FRAG, { defines: { GEAR: 1 } });
    this.glow = this.make(GLOW_VERT, GLOW_FRAG, { side: DoubleSide });
    this.seat = this.make(SEAT_VERT, SEAT_FRAG);
    this.spot = this.make(SEAT_VERT, SEAT_FRAG, { defines: { MARK: 1 } });
    this.people = this.make(PEOPLE_VERT, PEOPLE_FRAG);
    this.peoplePlain = this.make(PEOPLE_VERT, PEOPLE_FRAG, { defines: { PLAIN: 1 } });
    this.peopleLocks = this.make(PEOPLE_VERT, PEOPLE_FRAG, { defines: { LOCKS: 1 }, side: DoubleSide, alphaToCoverage: true });
    // Покритието от MSAA заглажда ръба на фигурите, без да ги прави прозрачни.
    this.peopleFar = this.make(FAR_VERT, FAR_FRAG, { alphaToCoverage: true });
    this.phones = this.make(PHONE_VERT, PHONE_FRAG, ADD);
    this.beam = this.make(BEAM_VERT, BEAM_FRAG, { ...ADD, side: DoubleSide });
    this.haze = this.make(HAZE_VERT, HAZE_FRAG, ADD);
    this.fixture = this.make(FIXTURE_VERT, FIXTURE_FRAG);
    this.flare = this.make(FLARE_VERT, FLARE_FRAG, ADD);
    this.led = this.make(LED_VERT, LED_FRAG, { side: DoubleSide });
    this.labels = this.make(LABEL_VERT, LABEL_FRAG, { transparent: true, depthTest: false, depthWrite: false });
    this.plate = this.make(PLATE_VERT, PLATE_FRAG, { transparent: true, depthWrite: false, side: DoubleSide });
  }

  private make(vertexShader: string, fragmentShader: string, extra: ShaderMaterialParameters = {}): ShaderMaterial {
    const m = new ShaderMaterial({ uniforms: this.uniforms, vertexShader, fragmentShader, ...extra });
    m.defines = { ...m.defines, ...definesOf(this.look) };
    this.all.push(m);
    return m;
  }

  get list(): readonly ShaderMaterial[] {
    return this.all;
  }

  /** Копие на образец със собствени стойности освен общите. Освобождава се от `owner`. */
  variant(of: ShaderMaterial, own: Record<string, IUniform>, owner: Disposer): ShaderMaterial {
    const { vertexShader, fragmentShader, side, transparent, depthTest, depthWrite, blending, defines } = of;
    const m = new ShaderMaterial({
      uniforms: { ...this.uniforms, ...own }, vertexShader, fragmentShader, side, transparent, depthTest, depthWrite, blending,
      defines: { ...defines },
    });
    this.variants.add(new WeakRef(m));
    return owner.add(m);
  }

  /**
   * Същите материали за друго ниво, само за предварителна компилация: three намира готовите
   * програми, когато после `setLook` смени истинските. Викащият ги освобождава след това.
   */
  preview(look: Look): ShaderMaterial[] {
    return this.all.map((m) => {
      const { vertexShader, fragmentShader, side, transparent, depthTest, depthWrite, blending, alphaToCoverage } = m;
      return new ShaderMaterial({
        uniforms: this.uniforms, vertexShader, fragmentShader, side, transparent, depthTest, depthWrite, blending, alphaToCoverage,
        defines: retune(m.defines, look),
      });
    });
  }

  setLook(look: Look): void {
    this.look = look;
    const list = [...this.all];
    for (const ref of this.variants) {
      const m = ref.deref();
      if (m) list.push(m);
      else this.variants.delete(ref);
    }
    for (const m of list) {
      m.defines = retune(m.defines, look);
      m.needsUpdate = true;
    }
    this.fetchDetail();
  }

  /** Сваля и декодира детайла и картината за екраните извън главната нишка. Без видеокарта не се ползват. */
  fetchDetail(): void {
    if (this.look.tier < 1 || this.detail !== 'none') return;
    this.detail = 'loading';
    const load = async (url: string, key: 'uDetail' | 'uSinger') => {
      const answer = await fetch(url, { priority: 'low' });
      if (!answer.ok) throw new Error(`${answer.status}`);
      const image = await createImageBitmap(await answer.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      if (this.disposed) return image.close();
      const t = new Texture(image);
      t.flipY = false;
      t.wrapS = t.wrapT = key === 'uDetail' ? RepeatWrapping : ClampToEdgeWrapping;
      t.minFilter = LinearMipmapLinearFilter;
      t.magFilter = LinearFilter;
      t.anisotropy = 4;
      t.needsUpdate = true;
      this.uniforms[key].value.dispose();
      this.uniforms[key].value = t;
      this.onReady();
    };
    // Без тях залата е пълна, само по-гладка. Следваща смяна на нивото пробва пак.
    void Promise.all([load(detailUrl, 'uDetail'), load(singerUrl, 'uSinger')]).then(() => (this.detail = 'ready'), () => (this.detail = 'none'));
  }

  /** Поставя светлините според залата и режима. */
  configure(venue: Venue, mode: Mode): void {
    const U = this.uniforms;
    const { stage, theme, floor } = venue;
    const { out, right, at } = stageSpace(venue);
    const sport = mode !== 'concert';
    this.venue = venue;
    U.uSport.value = sport ? 1 : 0;
    U.uBounce.value = sport ? 0.004 : 0.045;

    U.uLed.value.copy(linear(theme.led));
    U.uLedB.value.copy(linear(theme.washB));
    U.uLedD.value.copy(linear(theme.spotB));
    U.uHazeC.value.set(theme.washA);
    U.uKey.value.set(-0.5 * out[0] - 0.3 * right[0], 0.62, -0.5 * out[1] - 0.3 * right[1]).normalize();
    const alongX = venue.courtAxis === 'x';
    U.uFloor.value.set(floor.center[0], floor.center[1], alongX ? 1 : 0, alongX ? 0 : 1);

    const band = ledBand(venue);
    U.uBand.value.set(...band.half, band.height, 0);
    U.uBandC.value.copy(linear(theme.led, 4));
    if (sport) this.lightGame(venue, mode);
    else {
      // Истинските прожектори не са чист цвят: с малко бяло кожата и дрехите още се различават.
      this.washA.copy(linear(theme.washA)).lerp(WHITE, 0.07);
      this.washB.copy(linear(theme.washB)).lerp(WHITE, 0.07);
      this.washC.copy(linear(theme.spotB)).lerp(WHITE, 0.07);
      U.uSpotA.value.copy(linear(theme.spotA)).lerp(WHITE, 0.12).multiplyScalar(5);
      U.uSpotB.value.copy(linear(theme.spotB)).lerp(WHITE, 0.12).multiplyScalar(5);
      U.uFront.value.setRGB(1, 0.86, 0.7).multiplyScalar(1.5);
      U.uFrontAt.value.set(...at(0, stage.trussHeight + 1, 9));
      U.uLight.value.set(...at(0, stage.trussHeight * 0.72, -stage.depth * 0.45));
      U.uAcross.value.set(right[0], 0, right[1]).divideScalar(stage.width * 0.75);
      U.uLedC.value.copy(U.uLed.value).multiplyScalar(LED_MIX[0]).add(linear(theme.washB, LED_MIX[1])).add(linear(theme.spotB, LED_MIX[2]));
      const [cx, , cz] = at(0, 0, -stage.depth / 2);
      const [hx, hz] = out[0] ? [stage.depth, stage.width] : [stage.width, stage.depth];
      U.uArea.value.set(cx, cz, hx / 2, hz / 2);
      screenLights(venue).forEach((s, i) => {
        U.uScr.value[i]!.copy(s.at);
        U.uScrN.value[i]!.copy(s.face);
      });
      const sources = rigLights(venue);
      LIT_BEAMS.forEach((b, k) => U.uSpotO.value[k]!.set(...sources[b]!.at));
      this.fog.density = 0.0075;
      U.uFogAt.value.set(...at(0, stage.focusHeight, 0));
    }

    U.uHazeAt.value.set(...at(0, 8, -stage.depth * 0.286));
    U.uHazeSize.value.set((58 * stage.width) / 23.7, 40);
    U.uBeam.value.x = beamLength(venue);
    U.uBeam.value.y = venue.shell.roof;
    this.tick(0);
  }

  private lightGame(venue: Venue, mode: Exclude<Mode, 'concert'>): void {
    const U = this.uniforms;
    const { theme, floor } = venue;
    const ring = mode === 'ring';
    const grid = lampGrid(venue, mode);
    U.uArea.value.set(floor.center[0], floor.center[1], ...litArea(venue, mode));
    U.uRig.value.set(grid.center[0], grid.center[1], grid.height, GRID_SPREAD);
    U.uRigCell.value.set(...grid.cell, ...grid.lamp);
    U.uRigC.value.setRGB(1, 0.97, 0.92).multiplyScalar(grid.power(ring ? 1.5 : 1.15));
    // Около ринга залата е по-тъмна, за да изпъква.
    this.sky.setRGB(0.92, 0.96, 1.06).multiplyScalar(ring ? 0.085 : 0.19);
    this.fill.copy(linear(ring ? '#b9bbbc' : theme.courtFloor)).multiplyScalar(ring ? 0.08 : 0.2);
    this.fog.density = ring ? 0.004 : 0.0022;
    this.fog.color.setRGB(0.03, 0.032, 0.037);
    U.uFogAt.value.set(floor.center[0], grid.height * 0.6, floor.center[1]);
  }

  /**
   * Въздухът и околната светлина според камерата. Димът важи само вътре и по време на събитието;
   * над покрива (`above` 1) тъмното е по-светло, за да се вижда залата отвисоко.
   */
  view(inside: boolean, house: number, above: number): void {
    const { color, density } = this.fog;
    const U = this.uniforms;
    U.uFog.value.set(color.r, color.g, color.b, inside ? density * (1 - house) : 0);
    U.uSky.value.copy(this.sky).multiplyScalar(1 + above * 2.2);
    U.uFill.value.copy(this.fill).multiplyScalar(1 + above * 1.5);
  }

  /** Бавните движения на светлините за дадения момент. */
  tick(dt: number): void {
    const U = this.uniforms;
    U.uT.value += dt;
    const t = U.uT.value;
    if (U.uSport.value || !this.venue) return;
    // Двете половини на сцената светят в различен цвят и бавно го сменят.
    const k = 0.5 + 0.5 * Math.sin(t * 0.35 - 1);
    U.uWash.value.copy(this.washA).lerp(this.washB, k * 0.7).multiplyScalar(2.4);
    U.uWashB.value.copy(this.washC).lerp(this.washB, k).multiplyScalar(2.4);
    const mean = this.fog.color.copy(U.uWash.value).add(U.uWashB.value).multiplyScalar(0.5);
    // Сенките са в студения цвят, насрещната светлина в топлия: така хората се отделят от фона.
    this.sky.setRGB(0.02, 0.022, 0.032).add(TMP.copy(this.washC).multiplyScalar(0.06));
    this.fill.setRGB(0.02, 0.019, 0.024).add(TMP.copy(mean).multiplyScalar(0.035)).add(TMP.copy(U.uLedC.value).multiplyScalar(0.03));
    mean.lerp(TMP.copy(this.washC).multiplyScalar(1.6), 0.4).multiplyScalar(0.05).add(TMP.setRGB(0.004, 0.004, 0.008));
    for (let i = 0; i < BEAMS; i++) beamAim(this.venue, i, t, U.uAim.value[i]!);
    LIT_BEAMS.forEach((b, i) => U.uSpotD.value[i]!.copy(U.uAim.value[b]!));
  }

  /** Маха копията в GPU; при следващия кадър three ги прави наново. */
  release(): void {
    for (const m of this.all) m.dispose();
    this.uniforms.uDetail.value.dispose();
    this.uniforms.uSinger.value.dispose();
  }

  dispose(): void {
    this.disposed = true;
    this.release();
  }
}

const WHITE = new Color(1, 1, 1);
const TMP = new Color();

function retune(defines: Record<string, unknown> | undefined, look: Look): Record<string, unknown> {
  const { TIER: _tier, HDR: _hdr, ...own } = defines ?? {};
  return { ...own, ...definesOf(look) };
}
