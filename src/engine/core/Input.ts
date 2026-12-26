export interface InputHandlers {
  drag(dx: number, dy: number): void;
  zoom(k: number): void;
  tap(x: number, y: number): void;
  /** Мишка над canvas; null, когато излезе или влачи. */
  hover(at: { x: number; y: number } | null): void;
}

export interface InputOptions {
  wheelZoom: boolean;
  touchPan: boolean;
}

/** Под толкова пиксела движение натискането е избор, а не завъртане. */
const SLOP = 8;

/** Мишка, пръст и колелце върху canvas. Координатите са в CSS пиксели спрямо него. */
export class Input {
  private fingers = new Map<number, { x: number; y: number }>();
  private pinch = 0;
  /** Изминат път на текущото влачене; null, когато няма такова. */
  private moved: number | null = null;
  private stop = new AbortController();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly on: InputHandlers,
    options: InputOptions,
  ) {
    const { signal } = this.stop;
    canvas.style.touchAction = options.touchPan ? 'none' : 'pan-y';
    canvas.style.cursor = 'grab';
    canvas.addEventListener('pointerdown', (e) => this.down(e), { signal });
    canvas.addEventListener('pointermove', (e) => this.move(e), { signal });
    canvas.addEventListener('pointerup', (e) => this.up(e, true), { signal });
    canvas.addEventListener('pointercancel', (e) => this.up(e, false), { signal });
    canvas.addEventListener('pointerleave', () => on.hover(null), { signal });
    if (options.wheelZoom)
      canvas.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault();
          const px = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
          // ctrlKey идва при щипване на тъчпад, където стъпките са много по-малки.
          on.zoom(Math.exp(px * (e.ctrlKey ? 0.01 : 0.001)));
        },
        { passive: false, signal },
      );
  }

  private at(e: PointerEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) * this.canvas.clientWidth) / (r.width || 1),
      y: ((e.clientY - r.top) * this.canvas.clientHeight) / (r.height || 1),
    };
  }

  private spread(): number {
    const [a, b] = [...this.fingers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }

  private down(e: PointerEvent): void {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this.canvas.setPointerCapture(e.pointerId);
    this.fingers.set(e.pointerId, this.at(e));
    if (this.fingers.size === 2) {
      this.pinch = this.spread();
      this.moved = null;
    } else this.moved = this.fingers.size === 1 ? 0 : null;
    this.on.hover(null);
  }

  private move(e: PointerEvent): void {
    const p = this.at(e);
    const f = this.fingers.get(e.pointerId);
    if (!f) {
      if (e.pointerType === 'mouse') this.on.hover(p);
      return;
    }
    const [dx, dy] = [p.x - f.x, p.y - f.y];
    f.x = p.x;
    f.y = p.y;
    if (this.fingers.size === 2) {
      const s = this.spread();
      if (s > 0 && this.pinch > 0) this.on.zoom(this.pinch / s);
      this.pinch = s;
      return;
    }
    if (this.moved === null) return;
    this.moved += Math.abs(dx) + Math.abs(dy);
    if (this.moved < SLOP) return;
    this.canvas.style.cursor = 'grabbing';
    this.on.drag(dx, dy);
  }

  private up(e: PointerEvent, ok: boolean): void {
    const f = this.fingers.get(e.pointerId);
    this.fingers.delete(e.pointerId);
    if (!f) return;
    const moved = this.moved;
    this.moved = null;
    this.canvas.style.cursor = 'grab';
    if (ok && moved !== null && moved < SLOP) this.on.tap(f.x, f.y);
    if (e.pointerType === 'mouse') this.on.hover(f);
  }

  dispose(): void {
    this.stop.abort();
  }
}
