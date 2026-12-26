/** План на зала за SVG при build. Сцената е винаги горе, публиката под нея. */
import type { EventConfig, Pt, Venue } from '@/schema';
import { buildSeatMap, COURTS, eyeOf, stageFrame, viewFacts, type SeatMap, type SeatSector, type ViewFacts } from '@/seatmap';

/** Единици на метър: цели координати с точност 5 см. */
export const U = 20;

export interface PlanSector {
  id: string;
  sector: SeatSector;
  open: boolean;
  /** Цветът и цената на категорията; null за затворен сектор. */
  category: EventConfig['categories'][number] | null;
  polygon: string;
  /** Редовете като отсечки. Пунктирът със стъпка `pitch` ги превръща в седалки. */
  rows: string;
  pitch: number;
  center: Pt;
}

export interface Plan {
  venue: Venue;
  event: EventConfig;
  map: SeatMap;
  sectors: PlanSector[];
  outer: string;
  front: string;
  stage: string | null;
  court: string | null;
  bounds: { x: number; y: number; w: number; h: number };
  project: (p: Pt) => Pt;
}

const poly = (pts: readonly Pt[]) => pts.map((p) => p.join(' ')).join(' ');

export function buildPlan(venue: Venue, event: EventConfig): Plan {
  const { out, right } = stageFrame(venue.stage);
  const project = ([x, z]: Pt): Pt => [
    Math.round((x * right[0] + z * right[1]) * U) + 0,
    Math.round((x * out[0] + z * out[1]) * U) + 0,
  ];
  const map = buildSeatMap(venue, event.layout);
  const at = (i: number): Pt => project([map.position[i * 3]!, map.position[i * 3 + 2]!]);

  const sectors = map.sectors.map((sector): PlanSector => {
    const open = event.openSectors === 'all' || event.openSectors.includes(sector.id);
    const { shape } = sector.def;
    const pitch = (shape.kind === 'seats' ? shape.seatPitch : shape.spacing) * U;
    const rows = sector.rows
      .filter((r) => r.count > 1)
      .map((r) => {
        const a = at(r.start);
        const b = at(r.start + r.count - 1);
        // По половин седалка в двата края, за да се падне всяка черта върху място.
        const ex = (b[0] - a[0]) / (r.count - 1) / 2;
        const ey = (b[1] - a[1]) / (r.count - 1) / 2;
        const x = Math.round(a[0] - ex);
        const y = Math.round(a[1] - ey);
        return `M${x} ${y}l${Math.round(b[0] + ex - x)} ${Math.round(b[1] + ey - y)}`;
      })
      .join('');
    return {
      id: sector.id,
      sector,
      open,
      category: open ? (event.categories.find((c) => c.id === event.pricing[sector.def.priceGroup]) ?? null) : null,
      polygon: poly(shape.points.map(project)),
      rows,
      pitch,
      center: project([sector.center[0], sector.center[2]]),
    };
  });

  const outer = venue.shell.outer.map(project);
  const xs = outer.map((p) => p[0]);
  const ys = outer.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);

  return {
    venue,
    event,
    map,
    sectors,
    outer: poly(outer),
    front: poly(venue.shell.front.map(project)),
    stage: event.mode === 'concert' ? stagePolygon(venue, project) : null,
    court: event.mode === 'concert' ? null : courtPolygon(venue, event.mode, project),
    bounds: { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y },
    project,
  };
}

function rect(center: Pt, half: Pt, project: (p: Pt) => Pt): string {
  const [cx, cz] = center;
  const [hx, hz] = half;
  return poly(([[cx - hx, cz - hz], [cx + hx, cz - hz], [cx + hx, cz + hz], [cx - hx, cz + hz]] as Pt[]).map(project));
}

function stagePolygon({ stage }: Venue, project: (p: Pt) => Pt): string {
  const alongX = stage.facing.endsWith('x');
  return rect(stage.center, alongX ? [stage.depth / 2, stage.width / 2] : [stage.width / 2, stage.depth / 2], project);
}

function courtPolygon(venue: Venue, mode: keyof typeof COURTS, project: (p: Pt) => Pt): string {
  const { length, width } = COURTS[mode];
  return rect(venue.floor.center, venue.courtAxis === 'x' ? [length / 2, width / 2] : [width / 2, length / 2], project);
}

export interface SampleSeat {
  kind: 'near' | 'side' | 'far';
  sector: string;
  row: number;
  seat: number;
  at: Pt;
  facts: ViewFacts;
  color: string;
}

/** Три места за сравнение, избрани само по гледката: най-близо, най-встрани и най-далеч срещу сцената. */
export function sampleSeats(plan: Plan): { seats: SampleSeat[]; focus: Pt } {
  const { map, venue, event, project } = plan;
  const { front } = stageFrame(venue.stage);
  const all = plan.sectors
    .filter((s) => s.open && s.sector.numbered)
    .map((s) => {
      const row = s.sector.rows[Math.floor(s.sector.rows.length / 2)]!;
      const seat = row.start + Math.floor(row.count / 2);
      const [x, , z] = eyeOf(map, seat);
      return {
        sector: s.id,
        row: row.label,
        seat: map.numberOf[seat]!,
        at: project([x, z]),
        facts: viewFacts(venue, map, seat, event.mode),
        color: s.category?.color ?? '#8a8391',
      };
    });
  const best = (score: (f: ViewFacts) => number) => all.reduce((a, b) => (score(b.facts) > score(a.facts) ? b : a));
  const picks: SampleSeat[] = [
    { kind: 'near', ...best((f) => -f.distance) },
    { kind: 'side', ...best((f) => f.angle) },
    { kind: 'far', ...best((f) => f.distance - f.angle * 4) },
  ];
  return {
    seats: picks.filter((s, i) => picks.findIndex((x) => x.sector === s.sector) === i),
    focus: project(event.mode === 'concert' ? front : venue.floor.center),
  };
}

/** При приблизителен модел точният брой би звучал като истински капацитет, затова се закръгля. */
export function aboutSeats(venue: Venue, n: number, step = 100): number {
  return venue.approximate ? Math.round(n / step) * step : n;
}

/** Местата за правостоящи са оценка от плътността, затова се броят отделно. */
export function countSeats(plan: Plan): number {
  return plan.sectors.reduce((n, s) => n + (s.sector.numbered ? s.sector.count : 0), 0);
}
