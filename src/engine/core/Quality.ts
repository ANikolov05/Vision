import type { QualityTier } from '../types';
import { clamp } from './math';

/** Какво се рисува на всяко ниво. Разстоянията са в метри. */
export interface Detailing {
  /** Радиус около избраното място, в който хората са истински мрежи; по-нататък са плоски фигури. */
  near: number;
  /** До къде са с най-подробната и със средната мрежа. */
  fine: number;
  mid: number;
  /** Триъгълници за тези мрежи в един кадър; при гъста публика радиусът се свива дотам. */
  people: number;
  /** До това разстояние от камерата столовете имат дебелина. */
  seat: number;
  /** Отвъд `thinFrom` се рисува само `thin` от публиката. */
  thin: number;
  thinFrom: number;
  /** Дял от светещите телефони. */
  phones: number;
  /** Колко от частите на сцената се рисуват: 1 само основните, 3 всички. */
  stage: 1 | 2 | 3;
}

export const DETAIL: Record<QualityTier, Detailing> = {
  low: { near: 9, fine: 2.2, mid: 4.5, people: 36_000, seat: 9, thin: 0.75, thinFrom: 30, phones: 0.5, stage: 1 },
  medium: { near: 16, fine: 3.6, mid: 9, people: 100_000, seat: 16, thin: 1, thinFrom: Infinity, phones: 0.8, stage: 2 },
  high: { near: 28, fine: 5.5, mid: 16, people: 300_000, seat: 40, thin: 1, thinFrom: Infinity, phones: 1, stage: 3 },
};

/**
 * Колко струва един пиксел. `tier` е #define TIER в шейдърите (вж. shaders/lit.ts): 0 без видеокарта,
 * 1 low, 2 medium, 3 high. `hdr` включва буфера с плаваща запетая и ореолите от core/Post.ts.
 */
export interface Look {
  tier: 0 | 1 | 2 | 3;
  hdr: boolean;
}
export const lookOf = (tier: QualityTier, least: boolean, canHdr: boolean): Look =>
  least ? { tier: 0, hdr: false } : { tier: tier === 'low' ? 1 : tier === 'medium' ? 2 : 3, hdr: tier === 'high' && canHdr };

interface Level {
  tier: QualityTier;
  ratio: number;
}

/** От най-доброто към най-лекото: първо пада резолюцията, после нивото. */
const LADDER: Level[] = [
  { tier: 'high', ratio: 2 },
  { tier: 'high', ratio: 1.5 },
  { tier: 'medium', ratio: 1.5 },
  { tier: 'medium', ratio: 1.2 },
  { tier: 'low', ratio: 1.2 },
  { tier: 'low', ratio: 1 },
  { tier: 'low', ratio: 0.75 },
];

/** Начално ниво по това, което браузърът издава за устройството. Safari не дава памет. */
export function guessTier(): QualityTier {
  const memory = (navigator as { deviceMemory?: number }).deviceMemory;
  const cores = navigator.hardwareConcurrency || 4;
  const handheld = matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 700;
  if (handheld) return (memory !== undefined && memory <= 3) || cores <= 2 ? 'low' : 'medium';
  return cores <= 2 || (memory !== undefined && memory <= 2) ? 'medium' : 'high';
}

const SLOW_MS = 27;
const FAST_MS = 18.5;

/**
 * Следи интервала между кадрите и сменя нивото. Слиза бързо, качва се предпазливо: ако след
 * качване пак стане бавно, това ниво не се опитва повече и няма люлеене.
 */
export class Quality {
  private levels: Level[] = [];
  private i = 0;
  /** Най-доброто ниво, което още има смисъл да се пробва. */
  private best = 0;
  private auto = false;
  private sum = 0;
  private n = 0;
  private skipUntil = 0;
  private calm = 0;
  private climbedAt = -Infinity;
  private before = 0;
  private slowLimit = SLOW_MS;
  private hopeless = 0;
  frameMs = 0;

  constructor(
    q: QualityTier | 'auto' | 'least',
    private readonly onChange: () => void,
    /** И най-лекото ниво е под около 14 кадъра в секунда. */
    private readonly onHopeless: () => void,
  ) {
    this.set(q);
  }

  get tier(): QualityTier {
    return this.levels[this.i]!.tier;
  }
  get ratio(): number {
    return this.levels[this.i]!.ratio;
  }
  get detail(): Detailing {
    return DETAIL[this.tier];
  }

  /** 'least': най-ниската стъпка от стълбата, за рисуване без видеокарта. */
  set(q: QualityTier | 'auto' | 'least'): void {
    const dpr = window.devicePixelRatio || 1;
    this.levels = [];
    for (const l of LADDER) {
      const ratio = Math.min(l.ratio, dpr);
      const last = this.levels.at(-1);
      if (last?.tier !== l.tier || last.ratio !== ratio) this.levels.push({ tier: l.tier, ratio });
    }
    this.auto = q === 'auto';
    const tier = q === 'auto' ? guessTier() : q;
    this.i = this.best = q === 'least' ? this.levels.length - 1 : this.levels.findIndex((l) => l.tier === tier);
    this.slowLimit = SLOW_MS;
    this.before = 0;
    this.hold();
  }

  /** Пренебрегва кадрите за малко: след зареждане, смяна на таб, нов размер. */
  hold(ms = 1200): void {
    this.skipUntil = performance.now() + ms;
    this.sum = this.n = this.calm = 0;
  }

  /** Вика се на всеки последователен кадър с изминалото време. */
  frame(now: number, ms: number): void {
    this.frameMs = this.frameMs ? this.frameMs + (ms - this.frameMs) * 0.08 : ms;
    if (!this.auto || now < this.skipUntil) return;
    this.sum += Math.min(ms, 400);
    this.n++;
    if (this.n < 6 || (this.n < 48 && this.sum < 1600)) return;
    const mean = this.sum / this.n;
    this.sum = this.n = 0;

    if (this.before && mean > this.before * 0.93 && Math.abs(mean - 33.3) < 1.7) {
      // Устройството само е ограничило кадрите до 30 (пестене на батерия): слизането не помага.
      this.slowLimit = 40;
      this.before = 0;
      this.go(this.i - 1);
      return;
    }
    this.before = 0;
    if (mean > this.slowLimit) {
      this.calm = 0;
      if (now - this.climbedAt < 15000) this.best = Math.min(this.levels.length - 1, this.i + 1);
      if (this.i < this.levels.length - 1) {
        this.before = mean;
        this.go(this.i + (mean > 70 ? 2 : 1));
      } else if (mean > 70 && ++this.hopeless >= 2) this.onHopeless();
    } else if (mean < FAST_MS && this.i > this.best) {
      this.calm += mean * 48;
      if (this.calm > 9000) {
        this.climbedAt = now;
        this.go(this.i - 1);
      }
    } else this.calm = 0;
  }

  private go(i: number): void {
    const next = clamp(i, this.best, this.levels.length - 1);
    if (next === this.i) return;
    this.i = next;
    this.hold(700);
    this.onChange();
  }
}
