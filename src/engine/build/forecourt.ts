import type { Pt, Venue } from '../../schema';
import { boundsOf, noise } from '../core/math';
import type { CityModel } from './surroundings';

/** Половината страна на нарисувания квадрат, м. */
export const HALF = 240;
/** Колко навън от стената на залата е всяко нещо, м. */
const AT = { trees: 27, plaza: 33, road: 44, lamps: 36.5, walk: 58, avenue: 64 };
const RAYS = 8;
const GREENS = ['46583a', '3f5236', '52623f', '5c6a44'];

export interface Forecourt {
  model: CityModel;
  /** Земята отгоре и картата на светлината: R лампи, G сянка, B платно. */
  photo: HTMLCanvasElement;
  light: HTMLCanvasElement;
}

/**
 * Неутрално място за зала без истинска околност: площад, алея, улица около него и парк. Нарочно не
 * прилича на определен град. `n` е страната на рисунката в пиксели.
 */
export function* buildForecourt(venue: Venue, n: number): Generator<void, Forecourt, void> {
  const b = boundsOf(venue.shell.outer);
  const { flare } = venue.shell;
  const [hx, hz] = [((b.x1 - b.x0) / 2) * flare, ((b.z1 - b.z0) / 2) * flare];
  /** Заоблен правоъгълник на `m` метра от стената. */
  const around = (m: number): Pt[] => {
    const r = Math.min(hx, hz) * 0.7 + m;
    const [ax, az] = [hx + m - r, hz + m - r];
    return Array.from({ length: 64 }, (_, k): Pt => {
      const a = ((k + 0.5) / 64) * Math.PI * 2;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      return [Math.sign(c) * ax + c * r, Math.sign(s) * az + s * r];
    });
  };
  const rays = Array.from({ length: RAYS }, (_, k): Pt => [Math.cos((k / RAYS) * Math.PI * 2), Math.sin((k / RAYS) * Math.PI * 2)]);
  /** Разстояние до най-близката алея от залата навън. */
  const off = ([x, z]: Pt) => Math.min(...rays.map(([c, s]) => (x * c + z * s > 0 ? Math.abs(x * s - z * c) : Infinity)));
  const road = around(AT.road);

  const trees: CityModel['trees'] = [];
  const plant = ([x, z]: Pt, k: number, size: number) => {
    const r = size * (0.75 + 0.6 * noise(k, 41));
    trees.push([Math.round(x * 10), Math.round(z * 10), Math.round(r * 10), Math.round(r * (18 + 8 * noise(k, 42))), GREENS[Math.floor(noise(k, 43) * GREENS.length)]!]);
  };
  for (const [m, step, size] of [[AT.trees, 9, 2.1], [AT.avenue, 10, 3.1]] as const)
    walk(around(m), step).forEach((p, k) => off(p) > 5 && plant(p, k + m * 100, size));
  const park = around(AT.avenue + 6);
  const inside = ([x, z]: Pt) => Math.abs(x) < Math.max(...park.map((p) => p[0])) && Math.abs(z) < Math.max(...park.map((p) => p[1]));
  for (let k = 0; k < 900; k++) {
    // Дърветата в парка са на групи.
    const g = Math.floor(noise(k, 44) * 46);
    const p: Pt = [(noise(g, 45) - 0.5) * 2 * HALF + (noise(k, 46) - 0.5) * 46, (noise(g, 47) - 0.5) * 2 * HALF + (noise(k, 48) - 0.5) * 46];
    if (!inside(p) && off(p) > 6 && Math.hypot(...p) < HALF * 0.94) plant(p, k, 3.4);
  }
  yield;

  const lamps = [
    ...walk(around(AT.lamps), 21).map((p) => [...p, 90]),
    ...rays.flatMap(([c, s]) => [0, 1, 2, 3, 4].map((k) => {
      const d = Math.max(hx, hz) + AT.walk + k * 24;
      return [c * d - s * 4, s * d + c * 4, 70];
    })),
  ].flatMap(([x, z, p]) => [Math.round(x! * 10), Math.round(z! * 10), p!]);
  const lane = [...road, road[0]!].map(([x, z]): Pt => [Math.round(x * 10), Math.round(z * 10)]);
  const model: CityModel = {
    buildings: [],
    roads: [[2, 0, ...lane.flat()], [2, 0, ...[...lane].reverse().flat()]],
    lamps,
    trees: trees.sort((p, q) => Math.hypot(p[0], p[1]) - Math.hypot(q[0], q[1])),
  };
  yield;

  const { canvas: photo, x } = sheet(n);
  x.fillStyle = '#59633f';
  x.fillRect(-HALF, -HALF, HALF * 2, HALF * 2);
  for (let k = 0; k < 420; k++) {
    x.fillStyle = noise(k, 51) < 0.5 ? 'rgba(38,46,26,.10)' : 'rgba(142,146,98,.09)';
    x.beginPath();
    x.ellipse((noise(k, 52) - 0.5) * 2 * HALF, (noise(k, 53) - 0.5) * 2 * HALF, 6 + 22 * noise(k, 54), 4 + 12 * noise(k, 55), noise(k, 56) * 3, 0, 7);
    x.fill();
  }
  yield;
  x.strokeStyle = '#97907f';
  x.lineWidth = 5;
  for (const [c, s] of rays) line(x, [[0, 0], [c * HALF * 1.5, s * HALF * 1.5]]);
  x.lineWidth = 4;
  line(x, around(AT.walk), true);
  x.strokeStyle = '#a29c8f';
  x.lineWidth = 12.6;
  line(x, road, true);
  x.strokeStyle = '#6a6a6c';
  x.lineWidth = 11.6;
  line(x, road, true);
  x.strokeStyle = 'rgba(232,230,220,.75)';
  x.lineWidth = 0.35;
  x.setLineDash([3, 4]);
  line(x, road, true);
  x.setLineDash([]);
  // Пешеходните пътеки са там, където алеите пресичат улицата.
  x.fillStyle = 'rgba(232,230,220,.85)';
  for (const [c, s] of rays) {
    const at = road.reduce((p, q) => (q[0] * c + q[1] * s - 9 * Math.abs(q[0] * s - q[1] * c) > p[0] * c + p[1] * s - 9 * Math.abs(p[0] * s - p[1] * c) ? q : p));
    const d = at[0] * c + at[1] * s;
    x.save();
    x.rotate(Math.atan2(s, c));
    for (let k = -2; k <= 2; k++) x.fillRect(d - 5.4, k * 1.1 - 0.28, 10.8, 0.56);
    x.restore();
  }
  x.save();
  trace(x, around(AT.plaza), true);
  x.fillStyle = '#968f83';
  x.fill();
  x.clip();
  x.strokeStyle = 'rgba(70,64,58,.30)';
  x.lineWidth = 0.6;
  for (let k = -HALF; k < HALF; k += 9) {
    line(x, [[k, -HALF], [k, HALF]]);
    line(x, [[-HALF, k], [HALF, k]]);
  }
  x.restore();
  // Всяко дърво стои в зеленина: короните взимат цвета на земята под себе си.
  for (const [tx, tz, r, , c] of trees) {
    x.fillStyle = `#${c}`;
    x.beginPath();
    x.arc(tx / 10, tz / 10, r / 9, 0, 7);
    x.fill();
  }
  yield;

  const { canvas: light, x: l } = sheet(256);
  l.fillStyle = '#0f0';
  l.fillRect(-HALF, -HALF, HALF * 2, HALF * 2);
  l.globalCompositeOperation = 'multiply';
  l.fillStyle = 'rgb(255,150,255)';
  for (const [tx, tz, r] of trees) {
    l.beginPath();
    l.arc(tx / 10, tz / 10, r / 8.5, 0, 7);
    l.fill();
  }
  l.globalCompositeOperation = 'lighter';
  l.strokeStyle = '#00f';
  l.lineWidth = 11;
  line(l, road, true);
  for (let i = 0; i < lamps.length; i += 3) {
    const [lx, lz] = [lamps[i]! / 10, lamps[i + 1]! / 10];
    const g = l.createRadialGradient(lx, lz, 0, lx, lz, 15);
    g.addColorStop(0, 'rgb(150,0,0)');
    g.addColorStop(0.4, 'rgb(70,0,0)');
    g.addColorStop(1, 'rgb(0,0,0)');
    l.fillStyle = g;
    l.fillRect(lx - 15, lz - 15, 30, 30);
  }
  return { model, photo, light };
}

/** Точки през `step` метра по затворен контур. */
function walk(ring: readonly Pt[], step: number): Pt[] {
  const out: Pt[] = [];
  let left = 0;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (; left < len; left += step) out.push([a[0] + ((b[0] - a[0]) * left) / len, a[1] + ((b[1] - a[1]) * left) / len]);
    left -= len;
  });
  return out;
}

function sheet(n: number): { canvas: HTMLCanvasElement; x: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = n;
  const x = canvas.getContext('2d')!;
  // Рисува се в метри от центъра на залата.
  x.setTransform(n / HALF / 2, 0, 0, n / HALF / 2, n / 2, n / 2);
  return { canvas, x };
}

function trace(x: CanvasRenderingContext2D, points: readonly Pt[], closed = false): void {
  x.beginPath();
  for (const p of points) x.lineTo(...p);
  if (closed) x.closePath();
}

function line(x: CanvasRenderingContext2D, points: readonly Pt[], closed = false): void {
  trace(x, points, closed);
  x.stroke();
}
