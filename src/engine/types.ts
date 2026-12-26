import type { Mode, Venue } from '../schema';
import type { SeatMap } from '../seatmap';

/** Всичко, което енджинът трябва да знае за показаното събитие. Без текстове и без цени. */
export interface SceneState {
  venue: Venue;
  map: SeatMap;
  mode: Mode;
  /** По реда на местата в `map`: 0 свободно, 1 заето, 2 задържано. */
  status: Uint8Array;
  /** По индекс на сектор: отворен ли е. Затворените се рисуват тъмни, без публика и не се избират. */
  open: readonly boolean[];
  /** По индекс на сектор: цвят на ценовата категория (#rrggbb). */
  colors: readonly string[];
}

export type View =
  | { kind: 'overview' }
  | { kind: 'sector'; sector: number }
  | { kind: 'seat'; seat: number };

export type QualityTier = 'low' | 'medium' | 'high';

export interface ViewerOptions {
  canvas: HTMLCanvasElement;
  /** 'auto' избира начално ниво по устройството и го променя според измерените кадри. */
  quality?: QualityTier | 'auto';
  reducedMotion?: boolean;
  /** Шрифт за етикетите на секторите (CSS font-family). */
  labelFont?: string;
  /** Колелцето приближава и не превърта страницата. false: страницата се превърта. По подразбиране true. */
  wheelZoom?: boolean;
  /** Пръстът върти във всички посоки. false: вертикалното плъзгане превърта страницата. По подразбиране true. */
  touchPan?: boolean;
}

export interface ViewerEvents {
  /** Мишка над сектор (само в общия изглед). Координатите са в CSS пиксели спрямо canvas. */
  sectorhover: { sector: number | null; x: number; y: number };
  sectorpick: { sector: number };
  /** Мишка над свободно място (само в изглед „сектор“). */
  seathover: { seat: number | null; x: number; y: number };
  seatpick: { seat: number };
  /** Камерата стигна до зададения изглед. */
  arrive: { view: View };
  qualitychange: { tier: QualityTier; pixelRatio: number };
  /** Истинската околност (снимка и сгради) се появи или скри; тогава източниците ѝ трябва да се виждат. */
  surroundings: { shown: boolean };
  /** WebGL контекстът е загубен и не се възстанови. Интерфейсът минава на 2D. */
  contextlost: Record<string, never>;
}

export interface ViewerStats {
  tier: QualityTier;
  pixelRatio: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  /** Среден интервал между кадрите, ms. */
  frameMs: number;
}

export interface Viewer {
  /**
   * Показва зала и събитие. Строи на части, за да не блокира страницата, и приключва, когато
   * първият пълен кадър е нарисуван. При същата зала пази обвивката и сменя само останалото;
   * при друга зала освобождава старата от GPU. Текущият изглед се запазва, когато е възможно:
   * от избрано място камерата плавно се насочва към новия център.
   * Ново извикване отменя незавършилото предишно.
   */
  load(state: SceneState): Promise<void>;
  setView(view: View, opts?: { instant?: boolean }): void;
  /** Избраните места: светят, а зрителите върху тях изчезват. */
  setSelection(seats: readonly number[]): void;
  /** Откроява само тези сектори в общия изглед; null показва всички еднакво. */
  highlightSectors(sectors: readonly number[] | null): void;
  /** Нови състояния на местата, без смяна на събитието. */
  setStatus(status: Uint8Array): void;
  /** Колко пиксела от canvas са закрити от панели. Залата се центрира в свободната част. */
  setInsets(insets: { top?: number; right?: number; bottom?: number; left?: number }): void;
  /** Завъртане и приближаване от клавиатура или бутони. Стъпка 1 е едно натискане. */
  nudge(d: { turn?: number; tilt?: number; zoom?: number }): void;
  setQuality(q: QualityTier | 'auto'): void;
  on<K extends keyof ViewerEvents>(type: K, fn: (e: ViewerEvents[K]) => void): () => void;
  stats(): ViewerStats;
  /** Спира рисуването, освобождава всичко от GPU и маха слушателите. */
  dispose(): void;
}

/** `createViewer` хвърля WebGLUnavailable, когато браузърът няма WebGL 2. */
export type CreateViewer = (options: ViewerOptions) => Viewer;

export class WebGLUnavailable extends Error {
  override name = 'WebGLUnavailable';
}
