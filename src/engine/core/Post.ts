import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DepthTexture, HalfFloatType, LinearFilter, Mesh, NoBlending,
  OrthographicCamera, Scene, ShaderMaterial, UnsignedIntType, Vector2, WebGLRenderTarget,
  type IUniform, type PerspectiveCamera, type WebGLRenderer,
} from 'three';
import { TONE } from '../shaders/tone';

/** Слоят на плоскостите и надписите: рисуват се след кривата, с точните си sRGB цветове и без ореол. */
export const OVERLAY = 1;

/** Нива на ореола: всяко е наполовина от предишното, първото е 1/4 от кадъра. */
const LEVELS = 4;

const QUAD = 'varying vec2 v;void main(){v=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}';

/** Първата стъпка пропуска само светлото; среднопретеглено, за да не искрят отделни ярки пиксели. */
const DOWN = /* glsl */ `
uniform sampler2D uMap;uniform vec2 uStep;varying vec2 v;
vec3 tap(vec2 o){
  vec3 c=texture2D(uMap,v+o*uStep).rgb;
#ifdef FIRST
  float a=max(c.r,max(c.g,c.b));c*=smoothstep(.8,2.4,a)*min(1.,6./max(a,1e-3));
#endif
  return c;
}
void main(){
#ifdef FIRST
  vec4 s=vec4(0.);
  for(int i=0;i<4;i++){vec3 c=tap(vec2(i%2==0?-1.:1.,i<2?-1.:1.));float w=1./(1.+max(c.r,max(c.g,c.b)));s+=vec4(c,1.)*w;}
  gl_FragColor=vec4(s.rgb/s.w,1.);
#else
  gl_FragColor=vec4(tap(vec2(0.))*.25+.1875*(tap(vec2(-1.5,-1.5))+tap(vec2(1.5,-1.5))+tap(vec2(-1.5,1.5))+tap(vec2(1.5,1.5))),1.);
#endif
}`;
const UP = /* glsl */ `
uniform sampler2D uMap;uniform vec2 uStep;uniform float uGain;varying vec2 v;
void main(){
  vec3 c=texture2D(uMap,v).rgb*.25;
  for(int i=0;i<4;i++){float a=float(i)*1.5708;c+=texture2D(uMap,v+vec2(cos(a),sin(a))*uStep*1.4).rgb*.125;c+=texture2D(uMap,v+vec2(cos(a+.785),sin(a+.785))*uStep*1.8).rgb*.0625;}
  gl_FragColor=vec4(c*uGain,1.);
}`;
const LAST =
  TONE +
  /* glsl */ `
uniform sampler2D uMap,uGlow,uDepth;uniform float uT,uAspect;varying vec2 v;
void main(){
  vec3 c=texture2D(uMap,v).rgb+texture2D(uGlow,v).rgb*.4;
  vec2 q=(v-.5)*vec2(min(uAspect,1.6),1.);c*=1.-.32*smoothstep(.25,1.05,length(q));
  c=encode(film(c));
  // Зърното е най-видимо в средните тонове, както на снимка.
  float g=fract(sin(dot(gl_FragCoord.xy+fract(uT)*61.,vec2(12.9898,78.233)))*43758.547)-.5;
  c+=g*.022*(.35+c.g*(1.-c.g)*2.)+dither();
  gl_FragColor=vec4(c,1.);
#ifdef DEPTH
  gl_FragDepth=texture2D(uDepth,v).r;
#endif
}`;

/** Може ли видеокартата да рисува в буфер с плаваща запетая. */
export const canHdr = (gl: WebGL2RenderingContext): boolean =>
  gl.getExtension('EXT_color_buffer_float') !== null || gl.getExtension('EXT_color_buffer_half_float') !== null;

/** Размерите на нивата на ореола за даден кадър. */
export const chain = (w: number, h: number): [number, number][] =>
  Array.from({ length: LEVELS }, (_, i) => [Math.max(1, Math.round(w / (4 << i))), Math.max(1, Math.round(h / (4 << i)))]);

/**
 * Най-високото ниво: сцената се рисува с истинските си яркости, светлото получава ореол и накрая
 * всичко минава през същата крива, която по-ниските нива ползват направо в материалите.
 */
export class Post {
  private frame: WebGLRenderTarget;
  private glow: WebGLRenderTarget[];
  private triangle = new BufferGeometry();
  private quad: Mesh<BufferGeometry, ShaderMaterial>;
  private scene = new Scene();
  private camera = new OrthographicCamera();
  private size = new Vector2();
  private clear = new Color();
  private first = this.pass(DOWN, { uStep: { value: new Vector2() } }, { FIRST: 1 });
  private down = this.pass(DOWN, { uStep: { value: new Vector2() } });
  private up = this.pass(UP, { uStep: { value: new Vector2() }, uGain: { value: 1 } });
  private last: ShaderMaterial;
  /** За кадрите с плоскости отгоре: пренася и дълбочината, за да ги закриват стените. */
  private lastDepth: ShaderMaterial;

  constructor(
    private readonly renderer: WebGLRenderer,
    time: IUniform<number>,
  ) {
    this.triangle.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.frame = new WebGLRenderTarget(1, 1, { samples: 4, type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter });
    this.frame.depthTexture = new DepthTexture(1, 1, UnsignedIntType);
    this.glow = Array.from(
      { length: LEVELS },
      () => new WebGLRenderTarget(1, 1, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false }),
    );
    const own = { uT: time, uAspect: { value: 1 }, uGlow: { value: this.glow[0]!.texture }, uDepth: { value: this.frame.depthTexture } };
    this.last = this.pass(LAST, own);
    this.lastDepth = this.pass(LAST, own, { DEPTH: 1 });
    // Дълбочината се пише само с включена проверка.
    this.lastDepth.depthTest = this.lastDepth.depthWrite = true;
    this.lastDepth.depthFunc = 1;
    this.quad = new Mesh(this.triangle, this.last);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    this.up.blending = AdditiveBlending;
    this.up.transparent = true;
  }

  private pass(fragmentShader: string, uniforms: Record<string, IUniform>, defines: Record<string, number> = {}): ShaderMaterial {
    return new ShaderMaterial({
      uniforms: { uMap: { value: null }, ...uniforms }, defines, vertexShader: QUAD, fragmentShader,
      depthTest: false, depthWrite: false, blending: NoBlending,
    });
  }

  private resize(): void {
    this.renderer.getDrawingBufferSize(this.size);
    const { x, y } = this.size;
    if (this.frame.width === x && this.frame.height === y) return;
    this.frame.setSize(x, y);
    chain(x, y).forEach(([w, h], i) => this.glow[i]!.setSize(w, h));
  }

  private blit(m: ShaderMaterial, from: WebGLRenderTarget, to: WebGLRenderTarget | null): void {
    m.uniforms.uMap!.value = from.texture;
    (m.uniforms.uStep?.value as Vector2 | undefined)?.set(1 / from.width, 1 / from.height);
    this.quad.material = m;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.scene, this.camera);
  }

  /** Един кадър към сегашната цел на рисувача. `overlay`: има плоскости за рисуване отгоре. */
  draw(scene: Scene, camera: PerspectiveCamera, overlay: boolean): void {
    const { renderer, frame, glow } = this;
    const out = renderer.getRenderTarget();
    const { autoClear } = renderer;
    this.resize();
    frame.resolveDepthBuffer = overlay;

    // Фонът е зададен за екрана; тук трябва в линейни стойности.
    renderer.getClearColor(this.clear);
    const { r, g, b } = this.clear;
    renderer.setClearColor(this.clear.convertSRGBToLinear());
    camera.layers.set(0);
    try {
      renderer.setRenderTarget(frame);
      renderer.render(scene, camera);
      renderer.setClearColor(this.clear.setRGB(r, g, b));

      renderer.autoClear = false;
      this.blit(this.first, frame, glow[0]!);
      for (let i = 1; i < LEVELS; i++) this.blit(this.down, glow[i - 1]!, glow[i]!);
      for (let i = LEVELS - 1; i > 0; i--) {
        this.up.uniforms.uGain!.value = i === 1 ? 0.55 : 0.85;
        this.blit(this.up, glow[i]!, glow[i - 1]!);
      }
      const last = overlay ? this.lastDepth : this.last;
      last.uniforms.uAspect!.value = this.size.x / this.size.y;
      this.blit(last, frame, out);
      if (overlay) {
        camera.layers.set(OVERLAY);
        renderer.render(scene, camera);
      }
    } finally {
      renderer.setRenderTarget(out);
      renderer.setClearColor(this.clear.setRGB(r, g, b));
      renderer.autoClear = autoClear;
      camera.layers.enable(0);
      camera.layers.enable(OVERLAY);
    }
  }

  /** Освобождава GPU копията. Следващият кадър ги прави наново: така се минава и загубен контекст. */
  release(): void {
    this.frame.depthTexture?.dispose();
    for (const t of [this.frame, ...this.glow]) t.dispose();
    for (const m of [this.first, this.down, this.up, this.last, this.lastDepth]) m.dispose();
    this.triangle.dispose();
  }
}
