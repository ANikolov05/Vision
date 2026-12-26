import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { checkEventAgainstVenue, EventConfig, Venue } from '../../src/schema';
import { buildSeatMap, eyeOf, focusOf } from '../../src/seatmap';
import { eventFiles, events, ROOT, venueById, venueFiles, venues } from './fixtures';

describe('файловете в data/', () => {
  it.each(venueFiles.map((f) => [f.file, f.json, Venue] as const))('%s минава схемата', check);
  it.each(eventFiles.map((f) => [f.file, f.json, EventConfig] as const))('%s минава схемата', check);
  function check(file: string, json: unknown, schema: z.ZodType<{ id: string }>) {
    const r = schema.safeParse(json);
    if (!r.success) throw new Error(z.prettifyError(r.error));
    expect(file.endsWith(`/${r.data.id}.json`)).toBe(true);
  }

  it.each(events.map((e) => [e.id, e] as const))('%s пасва на залата си и е обозначено като демо', (_, event) => {
    expect(checkEventAgainstVenue(event, venueById(event.venueId))).toEqual([]);
    if (event.occupancy.provider === 'sample') expect(event.demo).toBe(true);
  });

  it('двете демо зали показват и четирите вида събития', () => {
    for (const id of ['arena-8888', 'primerna-zala']) {
      const modes = new Set(events.filter((e) => e.venueId === id).map((e) => e.mode));
      expect([...modes].sort(), id).toEqual(['basketball', 'concert', 'ring', 'volleyball']);
    }
  });

  it('текстът върху водещия цвят се чете (AA)', () => {
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    for (const { id, theme } of venues) {
      const [a, b] = [lum(theme.primary), lum(theme.onPrimary)].sort((x, y) => y - x);
      expect((a! + 0.05) / (b! + 0.05), id).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('Примерна зала е измислена, а Арена 8888 е с непотвърдени размери', () => {
    expect(venueById('primerna-zala')).toMatchObject({ fictional: true, approximate: false });
    expect(venueById('arena-8888')).toMatchObject({ fictional: false, approximate: true });
    const seats = buildSeatMap(venueById('primerna-zala'), 'ring').count;
    expect(seats).toBeGreaterThan(3000);
    expect(seats).toBeLessThan(4600);
  });
});

describe('гледката от трибуните', () => {
  /** Най-високата точка на седнал зрител или облегалка над пода му, м. */
  const HEAD = 1.3;

  it.each(events.map((e) => [e.id, e] as const))('%s: от първия ред се вижда над секторите отпред', (_, event) => {
    const venue = venueById(event.venueId);
    const map = buildSeatMap(venue, event.layout);
    const [fx, fy, fz] = focusOf(venue, event.mode);
    const isOpen = (id: string) => event.openSectors === 'all' || event.openSectors.includes(id);
    const heads = map.sectors.filter((s) => isOpen(s.id));
    const blocked: string[] = [];
    for (const s of heads.filter((x) => x.def.tier !== 'floor')) {
      const row = s.rows[0]!;
      const seat = row.start + Math.floor(row.count / 2);
      const [ex, ey, ez] = eyeOf(map, seat);
      const length = Math.hypot(fx - ex, fz - ez);
      const [dx, dz] = [(fx - ex) / length, (fz - ez) / length];
      for (const o of heads.filter((x) => x !== s))
        for (let i = o.start; i < o.start + o.count; i++) {
          const px = map.position[i * 3]! - ex;
          const pz = map.position[i * 3 + 2]! - ez;
          const along = px * dx + pz * dz;
          if (along <= 0 || along >= length || Math.abs(px * dz - pz * dx) > 0.25) continue;
          if (map.position[i * 3 + 1]! + HEAD > ey + ((fy - ey) * along) / length) {
            blocked.push(`${s.id} зад ${o.id}`);
            break;
          }
        }
    }
    expect(blocked).toEqual([]);
  });
});

describe('генераторите дават точно записаните файлове', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'gledka-gen-'));
  afterAll(() => rmSync(cwd, { recursive: true, force: true }));

  it.each(['arena-8888', 'primerna-zala'])('%s', (id) => {
    execFileSync(join(ROOT, 'node_modules/.bin/tsx'), [join(ROOT, `scripts/gen-${id}.ts`)], { cwd, stdio: 'pipe' });
    for (const dir of ['venues', 'events']) {
      const mine = (root: string) => readdirSync(join(root, 'data', dir)).filter((f) => f.startsWith(id)).sort();
      expect(mine(cwd)).toEqual(mine(ROOT));
      for (const f of mine(cwd))
        expect(readFileSync(join(cwd, 'data', dir, f), 'utf8'), f).toBe(readFileSync(join(ROOT, 'data', dir, f), 'utf8'));
    }
  }, 30_000);
});

describe('граници между частите', () => {
  const walk = (dir: string): string[] =>
    existsSync(dir)
      ? readdirSync(dir).flatMap((f) => {
          const p = join(dir, f);
          return statSync(p).isDirectory() ? walk(p) : [p];
        })
      : [];
  const src = join(ROOT, 'src');
  const code = (dir: string) => walk(join(src, dir)).filter((f) => /\.(ts|glsl|astro)$/.test(f));
  const name = (f: string) => relative(ROOT, f);

  it('енджинът и seatmap не знаят за конкретна зала или сектор', () => {
    const files = [...code('engine'), ...code('seatmap')];
    expect(files.length).toBeGreaterThan(3);
    // Кратки id като „101“ се срещат и като числа, затова търсим текст в кавички.
    const sectorIds = venues.flatMap((v) => v.sectors.map((s) => s.id));
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      for (const v of venues) {
        expect(text.includes(v.id), `${name(f)} споменава ${v.id}`).toBe(false);
        expect(text.includes(v.name.bg), `${name(f)} споменава ${v.name.bg}`).toBe(false);
      }
      const strings = new Set([...text.matchAll(/(['"`])((?:(?!\1).)*)\1/g)].map((m) => m[2]!));
      expect(sectorIds.filter((id) => strings.has(id)), name(f)).toEqual([]);
    }
  });

  /** Модулите, които остават след компилация: без `import type` и без изцяло типови списъци. */
  function valueImports(text: string): string[] {
    const out: string[] = [];
    const clean = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const m of clean.matchAll(/^\s*(?:import|export)\s+([^'"();]*?)\s*from\s*['"]([^'"]+)['"]/gm)) {
      const what = m[1]!;
      if (/^type\b/.test(what)) continue;
      const named = /^\{([^}]*)\}$/s.exec(what.trim());
      if (named && named[1]!.split(',').every((x) => !x.trim() || /^type\s/.test(x.trim()))) continue;
      out.push(m[2]!);
    }
    for (const m of clean.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gm)) out.push(m[1]!);
    for (const m of clean.matchAll(/\bimport\(\s*['"]([^'"]+)['"]/g)) out.push(m[1]!);
    return out;
  }
  const resolve = (from: string, spec: string): string | null => {
    const base = spec.startsWith('@/') ? join(src, spec.slice(2)) : spec.startsWith('.') ? join(dirname(from), spec) : null;
    if (!base) return null;
    return [base, `${base}.ts`, join(base, 'index.ts')].find((p) => existsSync(p) && statSync(p).isFile()) ?? null;
  };

  it('src/seatmap работи без three', () => {
    for (const f of code('seatmap'))
      expect(readFileSync(f, 'utf8'), name(f)).not.toMatch(/from\s+['"]three(\/|['"])|import\(['"]three/);
  });

  it('нищо, което стига до браузъра, не внася Zod', () => {
    // Проверка на самото търсене: load.ts внася Zod, а типовият внос не се брои.
    expect(valueImports(readFileSync(join(src, 'schema/load.ts'), 'utf8'))).toContain('zod');
    expect(valueImports("import type { z } from 'zod';\nimport { type z } from 'zod';")).toEqual([]);
    const queue: { file: string; spec: string[]; path: string }[] = [];
    for (const dir of ['engine', 'seatmap', 'seats', 'ui'])
      for (const f of code(dir).filter((x) => x.endsWith('.ts')))
        queue.push({ file: f, spec: valueImports(readFileSync(f, 'utf8')), path: name(f) });
    // Скриптовете в .astro файловете също отиват в браузъра, горната част на файла не.
    for (const f of walk(src).filter((x) => x.endsWith('.astro')))
      for (const m of readFileSync(f, 'utf8').replace(/^---[\s\S]*?^---/m, '').matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g))
        queue.push({
          file: f,
          spec: [...valueImports(m[2]!), ...[...m[1]!.matchAll(/\bsrc="([^"]+\.ts)"/g)].map((x) => x[1]!)],
          path: name(f),
        });
    const seen = new Set(queue.filter((q) => q.file.endsWith('.ts')).map((q) => q.file));
    for (let q = queue.shift(); q; q = queue.shift()) {
      for (const spec of q.spec) {
        expect(/^zod(\/|$)/.test(spec), `${q.path} внася ${spec}`).toBe(false);
        const file = resolve(q.file, spec);
        if (!file || seen.has(file) || !file.endsWith('.ts')) continue;
        seen.add(file);
        queue.push({ file, spec: valueImports(readFileSync(file, 'utf8')), path: `${q.path} > ${name(file)}` });
      }
    }
    expect(seen.size).toBeGreaterThan(5);
  });
});
