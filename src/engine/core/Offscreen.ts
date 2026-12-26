import { Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, Vector2, WebGLRenderTarget, type WebGLRenderer } from 'three';

/** Чака видеокартата да свърши зададеното, без да блокира страницата. */
export async function gpuIdle(gl: WebGL2RenderingContext, limit: number): Promise<void> {
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!sync) return;
  gl.flush();
  const end = performance.now() + limit;
  while (performance.now() < end && gl.clientWaitSync(sync, 0, 0) === gl.TIMEOUT_EXPIRED)
    await new Promise((r) => setTimeout(r, 8));
  gl.deleteSync(sync);
}

/**
 * За устройства без видеокарта. Там браузърът спира страницата, докато процесорът дорисува кадъра
 * в canvas. Затова сцената се рисува в отделен буфер, изчаква се асинхронно и на екрана отива
 * само готовото копие. Най-много един кадър е в работа.
 */
export class Offscreen {
  private target = new WebGLRenderTarget(1, 1, { samples: 4 });
  private material = new ShaderMaterial({
    uniforms: { uFrame: { value: this.target.texture } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: 'uniform sampler2D uFrame; varying vec2 vUv; void main() { gl_FragColor = vec4(texture2D(uFrame, vUv).rgb, 1.); }',
    depthTest: false,
    depthWrite: false,
  });
  private quad = new Mesh(new PlaneGeometry(2, 2), this.material);
  private scene = new Scene();
  private camera = new OrthographicCamera();
  private size = new Vector2();
  /** Сменя се при всеки кадър, загубен контекст и освобождаване: започнатото преди това вече не важи. */
  private epoch = 0;
  private filled = false;
  private work: Promise<void> | null = null;

  constructor(private readonly renderer: WebGLRenderer) {
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  get busy(): boolean {
    return this.work !== null;
  }

  /** Рисува с `paint` извън екрана. Обещанието се изпълнява, когато кадърът е на екрана. */
  draw(paint: () => void): Promise<void> {
    const { renderer, target } = this;
    renderer.getDrawingBufferSize(this.size);
    if (target.width !== this.size.x || target.height !== this.size.y) target.setSize(this.size.x, this.size.y);
    renderer.setRenderTarget(target);
    try {
      paint();
    } finally {
      renderer.setRenderTarget(null);
    }
    const epoch = ++this.epoch;
    const work = gpuIdle(renderer.getContext() as WebGL2RenderingContext, 4000).then(() => {
      if (this.epoch !== epoch) return;
      this.work = null;
      this.filled = true;
      this.present();
    });
    return (this.work = work);
  }

  /** Показва пак последния готов кадър, например след смяна на размера. */
  present(): void {
    if (this.filled) this.renderer.render(this.scene, this.camera);
  }

  /** Освобождава GPU копията; следващият кадър ги прави наново. */
  release(): void {
    this.epoch++;
    this.work = null;
    this.filled = false;
    this.target.dispose();
    this.material.dispose();
    this.quad.geometry.dispose();
  }
}
