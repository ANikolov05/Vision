import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { Frustum, Group, Matrix4, Mesh, PerspectiveCamera, Sphere, Vector3, Vector4, type InstancedBufferGeometry } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { castCrowd, dressCrowd, holdsPhone, isEmpty, NOBODY, outfit, pack565, around } from '../../src/engine/build/cast';
import { neighbours, reachOf, tall, type Eye } from '../../src/engine/build/near';
import { placePerson, Seats } from '../../src/engine/build/seats';
import { HEAD, headOf, Models, PeopleAssets } from '../../src/engine/core/Assets';
import { Disposer } from '../../src/engine/core/disposer';
import { Materials } from '../../src/engine/core/Materials';
import { DETAIL } from '../../src/engine/core/Quality';
import { performers } from '../../src/engine/build/players';
import { decodePeople } from '../../src/engine/people/decode';
import type { FarColumn, Who } from '../../src/engine/people/format';
import type { SceneState } from '../../src/engine/types';
import type { FloorLayout, Mode, Venue } from '../../src/schema';
import { buildSeatMap, eyeOf, focusOf } from '../../src/seatmap';
import { venues } from './fixtures';

// Измислен атлас: какво има в истинския, се вижда чак от файла и може да се смени.
const WHO: Who[] = ['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6'];
const column = (who: Who, kind: FarColumn['kind'], pose: string): FarColumn =>
  ({ who, kind, pose, height: kind === 'seat' ? 1.4 : 1.8, centre: [0, kind === 'seat' ? 0.7 : 0.9, 0.1] }) as FarColumn;
const far: FarColumn[] = [
  ...['relaxed', 'lap', 'forward', 'hang', 'clap', 'cheer', 'relaxed', 'lap', 'forward', 'hang', 'clap', 'cheer'].map((p, i) => column(WHO[i]!, 'seat', p)),
  column('f5', 'seat', 'phone'),
  column('m5', 'seat', 'phone'),
  ...['relaxed', 'hang', 'clap', 'cheer', 'hang', 'cheer'].map((p, i) => column(WHO[i * 2 + 1]!, 'stand', p)),
  column('f1', 'stand', 'phone'),
];
const shapes = far.map((c, i) => ({
  kind: c.kind, who: c.who, pose: c.pose,
  eye: (c.kind === 'stand' ? 1.6 : c.pose === 'forward' ? 1.13 : 1.21) + (i % 5) * 0.015, ahead: c.pose === 'forward' ? 0.38 : 0.1,
}));

const drain = <T>(g: Generator<void, T, void>): T => {
  for (;;) {
    const r = g.next();
    if (r.done) return r.value;
  }
};

const layouts = (v: Venue): [FloorLayout, Mode][] =>
  [...new Set(v.sectors.flatMap((s) => s.layouts ?? []))].map((l): [FloorLayout, Mode] => [l, l === 'ring' ? 'ring' : 'concert']).concat([['court', 'basketball']]);
const stateOf = (venue: Venue, layout: FloorLayout, mode: Mode): SceneState => {
  const map = buildSeatMap(venue, layout);
  return { venue, map, mode, status: new Uint8Array(map.count), open: map.sectors.map(() => true), colors: map.sectors.map(() => '#888888') };
};
const cases = venues.flatMap((v) => layouts(v).map(([l, m]) => [`${v.id}, ${l}`, stateOf(v, l, m)] as const));

describe.each(cases)('публиката: %s', (_, state) => {
  const { map, mode, venue } = state;
  const cast = drain(castCrowd(map, mode, state.open, far));

  it('е винаги една и съща, а затворените сектори са празни', () => {
    const open = map.sectors.map((s) => s.index !== 0);
    const again = drain(castCrowd(map, mode, open, far));
    const first = map.sectors[0]!;
    for (let i = 0; i < map.count; i++) expect(again.column[i]).toBe(i >= first.start && i < first.start + first.count ? NOBODY : cast.column[i]);
  });

  it('всеки е в поза за мястото си, с телефон са точно тези, които светят, и залата е почти пълна', () => {
    let empty = 0;
    let bad = 0;
    for (const s of map.sectors)
      s.rows.forEach((row, r) => {
        for (let i = row.start; i < row.start + row.count; i++) {
          if (cast.column[i] === NOBODY) {
            empty++;
            if (!isEmpty(i, s, r)) bad++;
            continue;
          }
          const c = far[cast.column[i]!]!;
          if ((c.kind === 'seat') !== s.numbered || (c.pose === 'phone') !== holdsPhone(i, mode)) bad++;
        }
      });
    expect(bad).toBe(0);
    expect(empty / map.count).toBeGreaterThan(0.01);
    expect(empty / map.count).toBeLessThan(0.12);
  });

  it('до никого не седи същият човек в същата поза и съседите рядко са с еднаква дреха', () => {
    const packed = new Uint32Array((map.count + 1) * 4);
    for (const _step of dressCrowd(map, cast, far, packed));
    let pairs = 0;
    let twins = 0;
    let same = 0;
    for (const s of map.sectors)
      s.rows.forEach((row, r) => {
        for (let k = 0; k < row.count; k++) {
          const i = row.start + k;
          if (cast.column[i] === NOBODY) continue;
          expect(packed[i * 4 + 3]! & 255).toBe(cast.column[i]);
          for (const j of around(row, s.rows[r - 1], k)) {
            if (cast.column[j] === NOBODY) continue;
            pairs++;
            if (cast.column[j] === cast.column[i]) twins++;
            if (packed[j * 4 + 1]! >>> 16 === packed[i * 4 + 1]! >>> 16) same++;
          }
        }
      });
    expect(twins / pairs).toBeLessThan(0.02);
    expect(same / pairs).toBeLessThan(0.01);
  });

  it('хората пред избраното място не закриват центъра и никой не е смален като дете', () => {
    const pose = [0, 0, 0, 0];
    const spot = (seat: number, out: number[]) => {
      placePerson(state, map.sectors[map.sectorOf[seat]!]!, seat, pose);
      for (let k = 0; k < 3; k++) out[k] = pose[k]!;
    };
    const target = focusOf(venue, mode);
    const sill = mode === 'concert' ? venue.stage.height : 0.2;
    let seen = 0;
    let gone = 0;
    for (const s of map.sectors) {
      if (!s.count) continue;
      const seat = s.start + ((s.count / 2) | 0);
      const eye: Eye = { at: eyeOf(map, seat), focus: [target[0], target[1], target[2]], sill, standing: !s.numbered };
      const list = neighbours(map, eye, 9, shapes, far, spot, (i) => (cast.column[i] === NOBODY || i === seat ? -1 : cast.column[i]!));
      let [dx, dz] = [eye.focus[0] - eye.at[0], eye.focus[2] - eye.at[2]];
      const long = Math.hypot(dx, dz);
      dx /= long;
      dz /= long;
      for (const n of list) {
        if (n.mesh < 0) {
          gone++;
          continue;
        }
        seen++;
        const [x, z] = [n.at[0] - eye.at[0], n.at[2] - eye.at[2]];
        const m = shapes[n.mesh]!;
        const numbered = map.sectors[map.sectorOf[n.seat]!]!.numbered;
        expect(n.scale).toBeGreaterThan(0.9);
        expect(n.scale).toBeLessThan(1.06);
        expect(-n.shift[1]).toBeLessThanOrEqual(0.1301);
        expect(m.kind).toBe(numbered ? 'seat' : 'stand');
        if (Math.abs(n.at[1] - eye.at[1] + (s.numbered ? 1.24 : 1.65)) < 0.3) expect(Math.hypot(x, z)).toBeGreaterThan(0.28);
        const on = x * dx + z * dz;
        if (!numbered || on < 0.3 || Math.abs(x * dz - z * dx) > 0.3) continue;
        // Темето спрямо лъча от окото до долния край на гледката.
        const top = n.at[1] + (m.eye + 0.135) * n.scale;
        expect(top).toBeLessThan(eye.at[1] + ((sill - eye.at[1]) / long) * (on + m.ahead) + 0.35);
      }
    }
    expect(gone / (seen + gone)).toBeLessThan(0.2);
  });

  it('столовете и плоските хора са в няколко заявки и в бюджета от всеки сектор', () => {
    const owner = new Disposer();
    const group = new Group();
    const uniforms = Object.fromEntries(['uSeatA', 'uSeatS', 'uSeatB', 'uSector', 'uHouse', 'uAct'].map((k) => [k, { value: 0 }]));
    const mats = { uniforms: { ...uniforms, uFocus: { value: new Vector4() } } } as unknown as Materials;
    const seats = new Seats(state, mats, owner, group, []);
    for (const _step of seats.build());
    seats.bind();
    for (const _step of seats.setPeople({ far, models: null } as never));
    const camera = new PerspectiveCamera(62, 0.6, 0.1, 400);
    const look = new Vector3(...focusOf(venue, mode));
    for (const tier of ['low', 'medium', 'high'] as const)
      for (const s of map.sectors) {
        if (!s.count) continue;
        camera.position.set(...eyeOf(map, s.start + ((s.count / 2) | 0)));
        camera.lookAt(look);
        camera.updateMatrixWorld();
        seats.update(camera, DETAIL[tier]);
        let [draws, triangles] = [0, 0];
        group.traverse((o) => {
          if (!(o instanceof Mesh) || !o.visible) return;
          const g = o.geometry as InstancedBufferGeometry;
          draws++;
          triangles += (g.index!.count / 3) * g.instanceCount;
        });
        expect(draws).toBeLessThanOrEqual(6);
        expect(triangles).toBeLessThan({ low: 62_000, medium: 110_000, high: 260_000 }[tier]);
      }
    seats.dispose();
    owner.dispose();
  });
});

describe('облекло', () => {
  it('повечето са в тъмно, но има и светло, и ярко; кожата и косата са в естествени граници', () => {
    const light = (hex: number) => (((hex >> 16) & 255) * 0.3 + ((hex >> 8) & 255) * 0.59 + (hex & 255) * 0.11) / 255;
    const all = Array.from({ length: 4000 }, (_, i) => outfit(WHO[i % 12]!, i).colors);
    const tops = all.map((c) => light(c.top));
    expect(tops.filter((l) => l < 0.35).length / 4000).toBeGreaterThan(0.45);
    expect(tops.filter((l) => l > 0.7).length / 4000).toBeGreaterThan(0.06);
    for (const c of all) {
      const [r, g, b] = [c.skin >> 16, (c.skin >> 8) & 255, c.skin & 255] as const;
      expect(r > g && g > b).toBe(true);
    }
    expect(new Set(all.map((c) => `${c.skin} ${c.hair} ${c.top} ${c.bottom}`)).size).toBeGreaterThan(3990);
  });

  it('5-6-5 пази цвета до една стъпка', () => {
    const v = pack565(0xa8282c);
    expect([(v >> 11) * 8, ((v >> 5) & 63) * 4, (v & 31) * 8]).toEqual([0xa8, 0x28, 0x28]);
  });

  it('ръстът е с до 5% разлика', () => {
    const at = Array.from({ length: 2000 }, (_, i) => tall(i, i % 2 === 0));
    expect(Math.min(...at)).toBeGreaterThan(0.95);
    expect(Math.max(...at)).toBeLessThan(1.05);
    expect(Math.max(...at) - Math.min(...at)).toBeGreaterThan(0.07);
  });
});

describe('подробност', () => {
  it('разстоянията растат с нивото, а близките хора оставят място в бюджета за залата', () => {
    const { low, medium, high } = DETAIL;
    for (const k of ['near', 'fine', 'mid', 'people', 'seat', 'phones'] as const) expect(low[k] < medium[k] && medium[k] < high[k], k).toBe(true);
    for (const q of [low, medium, high]) expect(q.fine < q.mid && q.mid < q.near).toBe(true);
    expect(low.people).toBeLessThan(130_000 / 3);
    expect(medium.people).toBeLessThan(260_000 / 2.5);
    expect(high.people).toBeLessThan(900_000 / 2);
  });

  it('радиусът се свива, докато най-гъстата посока влезе в бюджета', () => {
    const cost = (d: number) => (d < 2 ? 3000 : d < 6 ? 900 : 300);
    const crowd = Array.from({ length: 1200 }, (_, i) => ({ angle: ((i * 2.399) % (Math.PI * 2)) - Math.PI, d: 0.6 + Math.sqrt(i) * 0.4 }));
    const sum = (reach: number, from: number, wedge: number) =>
      crowd.filter((c) => c.d < reach && Math.abs(((c.angle - from + Math.PI * 3) % (Math.PI * 2)) - Math.PI) < wedge / 2).reduce((a, c) => a + cost(c.d), 0);
    const reach = reachOf(crowd, cost, 1, 60_000, 14);
    expect(reach).toBeGreaterThan(3);
    expect(reach).toBeLessThan(14);
    for (let a = 0; a < 6; a += 0.4) expect(sum(reach, a - Math.PI, 1)).toBeLessThanOrEqual(60_000);
    expect(reachOf(crowd, cost, 1, 1e9, 14)).toBe(14);
    expect(reachOf(crowd, cost, 1, 30_000, 14)).toBeLessThanOrEqual(reach);
  });
});

it.each(['people.bin', 'people-lite.bin'])('описанието на %s е в първите байтове, които се искат', async (name) => {
  const file = new Uint8Array(readFileSync(new URL(`../../src/engine/people/${name}`, import.meta.url)));
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(c) {
      c.enqueue(file.slice(0, HEAD));
      c.close();
    },
  });
  const { far: columns } = JSON.parse(await headOf(body)) as { far: FarColumn[] };
  for (const kind of ['seat', 'stand']) expect(columns.filter((c) => c.kind === kind).length).toBeGreaterThan(4);
});

it('колоните се четат от началото на файла, без да се чака останалото', async () => {
  const head = new TextEncoder().encode(JSON.stringify({ far }));
  const raw = new Uint8Array(8 + head.length + 400_000);
  raw.set(new TextEncoder().encode('PPL9'));
  new DataView(raw.buffer).setUint32(4, head.length, true);
  raw.set(head, 8);
  // Шум, който не се компресира.
  let x = 1;
  for (let i = 8 + head.length; i < raw.length; i++) raw[i] = (x = (Math.imul(x, 1103515245) + 12345) >>> 0) >>> 16;
  const file = new Uint8Array(deflateSync(raw));
  let sent = 0;
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(c) {
      // Като по мрежа: парче по парче.
      await new Promise((r) => setTimeout(r, 1));
      if (sent >= file.length) return c.close();
      c.enqueue(file.slice(sent, (sent += 4096)));
    },
  });
  expect(JSON.parse(await headOf(body))).toEqual({ far });
  expect(sent).toBeLessThan(file.length / 2);
});

const asset = (name: string) => readFileSync(new URL(`../../src/engine/people/${name}`, import.meta.url));

describe('хората идват на части', () => {
  afterEach(() => void vi.unstubAllGlobals());

  /** Мрежа, в която `broken` не се сваля. */
  function assets(broken: RegExp) {
    const asked: string[] = [];
    vi.stubGlobal('fetch', (url: string) => {
      asked.push(url);
      if (broken.test(url)) return Promise.reject(new TypeError('мрежата я няма'));
      return Promise.resolve(new Response(new Uint8Array(asset(url.split('/').at(-1)!.split('?')[0]!))));
    });
    vi.stubGlobal('createImageBitmap', () => Promise.resolve({ width: 1, height: 1, close: () => undefined }));
    const mats = new Materials({ tier: 2, hdr: false }, () => undefined);
    let ready = 0;
    const people = new PeopleAssets(mats.uniforms, { initTexture: () => undefined } as never, () => void ready++);
    return { people, asked, mats, count: () => ready };
  }

  it('далечните са готови, без да чакат мрежите, а началната страница не иска мрежите', async () => {
    const { people, asked, count } = assets(/$^/);
    people.want(false, false);
    await vi.waitFor(() => expect(count()).toBe(1));
    people.want(false, false);
    expect(people.far).not.toBeNull();
    expect(people.models).toBeNull();
    expect(asked.some((u) => /people-(mask|shade)-lite/.test(u))).toBe(false);
    people.want(false, true);
    const { far: before } = people;
    await vi.waitFor(() => expect(people.models).not.toBeNull());
    expect(people.far).toBe(before);
    people.dispose();
  });

  it('провалени мрежи не оставят залата празна', async () => {
    const { people, mats, count } = assets(/people-mask/);
    people.want(false, true);
    await vi.waitFor(() => expect(count()).toBe(1));
    people.want(false, true);
    await new Promise((r) => setTimeout(r, 300));
    expect(people.models).toBeNull();
    expect(people.far).not.toBeNull();
    expect(mats.uniforms.uWho.value).not.toBeNull();
    people.dispose();
  });
});

it('всеки зрител се рисува точно веднъж, и докато залата светва и гасне', async () => {
  const people = await decodePeople(new Uint8Array(asset('people-lite.bin')) as Uint8Array<ArrayBuffer>);
  const [, state] = cases[0]!;
  const { map, venue, mode } = state;
  const owner = new Disposer();
  const group = new Group();
  const mats = new Materials({ tier: 2, hdr: false }, () => undefined);
  const seats = new Seats(state, mats, owner, group, performers(venue, mode));
  for (const _step of seats.build());
  seats.bind();
  for (const _step of seats.setPeople({ far: people.far, models: new Models(people) } as never));
  const s = map.sectors[0]!;
  const seat = s.start + ((s.count / 2) | 0);
  const eye = new Vector3(...eyeOf(map, seat));
  const look = new Vector3(...focusOf(venue, mode));
  const camera = new PerspectiveCamera(62, 1.4, 0.1, 400);
  camera.position.copy(eye);
  camera.lookAt(look);
  camera.updateMatrixWorld();
  const drawn = () => {
    const ids: number[] = [];
    group.traverse((o) => {
      if (!(o instanceof Mesh) || !o.visible || ![mats.people, mats.peopleFar].includes(o.material)) return;
      const g = o.geometry as InstancedBufferGeometry;
      const id = g.getAttribute('iId');
      for (let i = 0; i < g.instanceCount; i++) ids.push(id.getX(i) & 0xffffff);
    });
    expect(new Set(ids).size).toBe(ids.length);
    return new Set(ids);
  };
  mats.uniforms.uHouse.value = 0.5;
  seats.update(camera, DETAIL.medium);
  const all = drawn();
  seats.setNear(eye, look, venue.stage.height, DETAIL.medium, 1);
  mats.uniforms.uHouse.value = 0;
  seats.update(camera, DETAIL.medium);
  const near = drawn();
  // Мрежите изпразват само столовете, които биха закрили гледката; извън кадъра не се рисуват.
  const lens = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const gone = [...all].filter((id) => !near.has(id) && id < map.count && lens.intersectsSphere(new Sphere(new Vector3().fromArray(map.position, id * 3).setY(map.position[id * 3 + 1]! + 0.85), 0.6)));
  expect(gone.length).toBeLessThan(20);
  for (const id of near) expect(all.has(id)).toBe(true);
  // При работна светлина публиката я няма никъде, а музикантите остават.
  mats.uniforms.uHouse.value = 1;
  seats.update(camera, DETAIL.medium);
  expect([...drawn()].every((id) => id >= map.count)).toBe(true);
  seats.dispose();
  owner.dispose();
});
