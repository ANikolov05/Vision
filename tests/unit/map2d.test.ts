import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pickerText, numberRanges } from '../../src/i18n/picker';
import { EventConfig, Venue } from '../../src/schema';
import { activeSectors, buildSeatMap } from '../../src/seatmap';
import { hallMarkup, hallProjection, sectorProjection, sightEdges, targetOutline } from '../../src/ui/Map2D';
import { isOpen } from '../../src/ui/store';

const read = (dir: string) =>
  readdirSync(`data/${dir}`)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(`data/${dir}/${f}`, 'utf8')) as unknown);
const venues = new Map(read('venues').map((v) => Venue.parse(v)).map((v) => [v.id, v]));
const events = read('events').map((e) => EventConfig.parse(e));
const t = pickerText.bg;

describe.each(events.map((e) => [e.id, e] as const))('план за %s', (_id, event) => {
  const venue = venues.get(event.venueId)!;
  const sectors = activeSectors(venue, event.layout);

  it('има по една фигура за всеки сектор и само отворените се избират', () => {
    const svg = hallMarkup({ venue, event, t, lang: 'bg', label: (id) => `Сектор ${id}` });
    const open = sectors.filter((s) => isOpen(event, s.id));
    expect(svg.match(/data-sector=/g)).toHaveLength(sectors.length);
    expect(svg.match(/role="button"/g)).toHaveLength(open.length);
    expect(svg.match(/is-closed/g) ?? []).toHaveLength(sectors.length - open.length);
    expect(svg).not.toMatch(/NaN|Infinity|undefined/);
  });

  it('без етикети е само картинка и не влиза в реда на Tab', () => {
    const svg = hallMarkup({ venue, event, t, lang: 'bg' });
    expect(svg).toContain('role="img"');
    expect(svg).not.toContain('tabindex');
  });
});

describe('проекции', () => {
  const venue = [...venues.values()][0]!;

  it('слага сцената над публиката', () => {
    const project = hallProjection(venue);
    const stage = targetOutline(venue, 'concert').map(project);
    const floor = activeSectors(venue, 'seated').filter((s) => s.tier === 'floor').flatMap((s) => s.shape.points.map(project));
    expect(Math.max(...stage.map((p) => p[1]))).toBeLessThan(Math.min(...floor.map((p) => p[1])) + 0.01);
  });

  it('слага първия ред на сектора най-горе и не обръща плана огледално', () => {
    const map = buildSeatMap(venue, 'court');
    for (const sector of map.sectors) {
      const project = sectorProjection(sector);
      const y = (seat: number) => project([map.position[seat * 3]!, map.position[seat * 3 + 2]!])[1];
      expect(y(sector.rows[0]!.start)).toBeLessThan(y(sector.rows[sector.rows.length - 1]!.start));
      const [o, a, b] = [project([0, 0]), project([1, 0]), project([0, 1])];
      expect((a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])).toBeCloseTo(1);
    }
    const p = hallProjection(venue);
    expect(p([1, 0])[0] * p([0, 1])[1] - p([1, 0])[1] * p([0, 1])[0]).toBeCloseTo(1);
  });

  it('намира видимите краища на сцената', () => {
    const square: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    const edges = sightEdges([0, 10], square).map((p) => p.join()).sort();
    expect(edges).toEqual(['-1,1', '1,1']);
  });
});

it('събира съседните номера в диапазони', () => {
  expect(numberRanges([5, 6, 7])).toBe('5–7');
  expect(numberRanges([5, 7, 8])).toBe('5, 7–8');
  expect(numberRanges([])).toBe('');
});

it('етикетите от JSON влизат в SVG като текст', () => {
  const venue = structuredClone([...venues.values()][0]!);
  venue.name.bg = '"><script>x</script>';
  const event = events.find((e) => e.venueId === venue.id)!;
  expect(hallMarkup({ venue, event, t, lang: 'bg' })).not.toContain('<script');
});
