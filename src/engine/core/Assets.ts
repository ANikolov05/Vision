import {
  BufferAttribute, ClampToEdgeWrapping, DataTexture, FloatType, InstancedBufferAttribute, InstancedBufferGeometry, DynamicDrawUsage,
  LinearFilter, LinearMipmapLinearFilter, NearestFilter, RGBAFormat, Texture, type WebGLRenderer,
} from 'three';
import { decodePeople } from '../people/decode';
import { GREYING, type FarColumn, type Lod, type People, type Surface } from '../people/format';
import binUrl from '../people/people.bin?url';
import farUrl from '../people/people-far.webp?url';
import maskUrl from '../people/people-mask.webp?url';
import shadeUrl from '../people/people-shade.webp?url';
import liteBinUrl from '../people/people-lite.bin?url';
import liteFarUrl from '../people/people-far-lite.webp?url';
import liteFarShadeUrl from '../people/people-far-shade-lite.webp?url';
import liteMaskUrl from '../people/people-mask-lite.webp?url';
import liteShadeUrl from '../people/people-shade-lite.webp?url';
import { WHO } from '../shaders/crowd';
import { breathe } from './chunks';
import type { Uniforms } from './Materials';

const SETS = {
  lite: { bin: liteBinUrl, far: [liteFarUrl, liteFarShadeUrl], near: [liteShadeUrl, liteMaskUrl] },
  // Релефът отдалеч не личи: и най-високото ниво взима лекия и пести 300 KB.
  full: { bin: binUrl, far: [farUrl, liteFarShadeUrl], near: [shadeUrl, maskUrl] },
} as const;
type SetName = keyof typeof SETS;
/** Плоските фигури и мрежите се свалят поотделно. */
type Stage = 'far' | 'near';

/** Най-много толкова еднакви фигури в една заявка; останалите остават плоски. */
export const PER_DRAW = 96;

/** Код на позата за шейдъра. */
export const MOVES: Partial<Record<string, number>> = { clap: 1, cheer: 2, phone: 3, singer: 4, guitar: 5, bass: 5, keys: 6, drums: 7 };

/** Част от човек: подробността на тялото, предметът в ръцете или кичурите на най-близките. */
export type Part = Lod | 'prop' | 'locks';
const PART = { prop: 3, locks: 4 } as const;

/** Една мрежа с една подробност, повтаряна за няколко човека. */
export interface Slot {
  geometry: InstancedBufferGeometry;
  id: InstancedBufferAttribute;
  at: InstancedBufferAttribute;
}

/** Мрежите във видеокартата. Качват се чак когато някой стои наблизо. */
export class Models {
  private slots = new Map<number, Slot>();
  /** Един масив е един буфер, колкото и форми да го ползват. */
  private shared = new Map<ArrayLike<number>, BufferAttribute>();
  /** Среден брой триъгълници за всяка подробност. */
  readonly cost: readonly [number, number, number];

  constructor(readonly people: People) {
    this.cost = [0, 1, 2].map((l) => {
      const all = people.meshes.map((m) => (m.lods[l] ?? m.lods[1]).topology.index.length / 3 + (l ? 0 : m.cardCost[0]));
      return all.reduce((a, b) => a + b, 0) / Math.max(1, all.length);
    }) as [number, number, number];
  }

  /** null, ако човекът няма такава част. */
  slot(mesh: number, part: Part): Slot | null {
    const m = this.people.meshes[mesh];
    // В лекия комплект музикантите нямат най-подробната.
    const level = part === 0 && m && !m.lods[0] ? 1 : part;
    const key = mesh * 5 + (typeof level === 'string' ? PART[level] : level);
    const old = this.slots.get(key);
    if (old) return old;
    const from: Surface | null | undefined = level === 'prop' ? m?.prop : level === 'locks' ? m?.cards : m?.lods[level];
    if (!m || !from) return null;
    const t = from.topology;
    const geometry = new InstancedBufferGeometry();
    geometry.setIndex(this.share(t.index, 1, false));
    geometry.setAttribute('pos', this.share(from.position, 4, false));
    geometry.setAttribute('nor', this.share(from.normal, 4, true));
    geometry.setAttribute('tag', this.share(t.tag, 4, false));
    geometry.setAttribute('move', this.share(t.move, 4, true));
    if (t.uv) geometry.setAttribute('uv', this.share(t.uv, 2, true));
    if (level === 'locks' && m.cards) {
      geometry.setAttribute('flow', this.share(m.cards.flow, 4, true));
      geometry.setDrawRange(0, m.cards.draw[0]);
    }
    const id = new InstancedBufferAttribute(new Uint32Array(PER_DRAW), 1);
    const at = new InstancedBufferAttribute(new Float32Array(PER_DRAW * 4), 4);
    id.setUsage(DynamicDrawUsage);
    at.setUsage(DynamicDrawUsage);
    geometry.setAttribute('iId', id);
    geometry.setAttribute('iN', at);
    geometry.instanceCount = 0;
    const slot = { geometry, id, at };
    this.slots.set(key, slot);
    return slot;
  }

  private share(array: Int16Array | Int8Array | Uint16Array | Uint8Array, size: number, normalized: boolean): BufferAttribute {
    let a = this.shared.get(array);
    if (!a) this.shared.set(array, (a = new BufferAttribute(array, size, normalized)));
    return a;
  }

  dispose(): void {
    for (const s of this.slots.values()) s.geometry.dispose();
    this.slots.clear();
    this.shared.clear();
  }
}

/**
 * Хората: свалят се чак след първия кадър и само колкото трябва на нивото. Първо плоските фигури за далеч; мрежите
 * идват отделно, за да не ги чака никой. При загубен контекст всичко се взима пак от кеша на браузъра.
 */
export class PeopleAssets {
  /** Колоните на далечния атлас; null, докато той не е във видеокартата. */
  far: readonly FarColumn[] | null = null;
  models: Models | null = null;
  private has: Record<Stage, SetName | null> = { far: null, near: null };
  private busy = new Set<Stage>();
  private failures: Record<Stage, number> = { far: 0, near: 0 };
  private stop = new AbortController();
  private textures = new Map<keyof Uniforms, Texture>();

  constructor(
    private readonly uniforms: Uniforms,
    private readonly renderer: WebGLRenderer,
    /** Дошло е нещо ново: сцената трябва да го поеме. */
    private readonly onReady: () => void,
  ) {}

  /**
   * Иска най-малкото, което стига: `full` за най-високото ниво, `near` и мрежите за отблизо. Вика се на всеки кадър.
   * Мрежите тръгват след далечните фигури; ако се провалят, те остават.
   */
  want(full: boolean, near: boolean): void {
    if (!this.fetch('far', full) && near && this.far) this.fetch('near', full);
  }

  /** true, ако това тепърва ще дойде. */
  private fetch(stage: Stage, full: boolean): boolean {
    const have = this.has[stage];
    if (have === 'full' || (have === 'lite' && !full)) return false;
    if (this.busy.has(stage)) return true;
    if (this.failures[stage] > 2 || this.stop.signal.aborted) return false;
    this.busy.add(stage);
    const { signal } = this.stop;
    const name = full ? 'full' : 'lite';
    (stage === 'far' ? this.loadFar(name, signal) : this.loadNear(name, signal))
      .then(() => {
        this.has[stage] = name;
        this.failures[stage] = 0;
        this.busy.delete(stage);
        this.onReady();
      })
      .catch(() => {
        if (signal.aborted) return;
        // Залата остава с каквото има. Следващ кадър пробва пак, но не безкрайно.
        this.failures[stage]++;
        this.busy.delete(stage);
        setTimeout(this.onReady, 3000);
      });
    return true;
  }

  private async get(url: string, signal: AbortSignal): Promise<Response> {
    const r = await fetch(url, { signal, priority: 'low' });
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return r;
  }

  private async loadFar(name: SetName, signal: AbortSignal): Promise<void> {
    const set = SETS[name];
    const [far, shade, columns] = await Promise.all([...set.far.map((u) => this.get(u, signal).then(picture)), readColumns(set.bin, signal)] as [Promise<ImageBitmap>, Promise<ImageBitmap>, Promise<readonly FarColumn[]>]);
    await this.upload([['uFar', far], ['uFarShade', shade]], signal);
    // Мрежите от предишното ниво остават, докато дойдат новите.
    this.table(columns, this.models?.people ?? null);
    // Колоните са едни и същи в двата комплекта: същият обект значи, че никой не сменя мястото си.
    if (JSON.stringify(this.far) !== JSON.stringify(columns)) this.far = columns;
  }

  private async loadNear(name: SetName, signal: AbortSignal): Promise<void> {
    const set = SETS[name];
    const [people, shade, mask] = await Promise.all([
      this.get(set.bin, signal).then((r) => r.arrayBuffer()).then(unpack), ...set.near.map((u) => this.get(u, signal).then(picture)),
    ] as [Promise<People>, Promise<ImageBitmap>, Promise<ImageBitmap>]);
    await this.upload([['uShade', shade], ['uMask', mask]], signal);
    this.models?.dispose();
    this.models = new Models(people);
    this.uniforms.uStep.value = people.step;
    this.table(this.far ?? people.far, people);
  }

  /** По една картинка на кадър, за да не се усети качването. */
  private async upload(maps: [keyof Uniforms, ImageBitmap][], signal: AbortSignal): Promise<void> {
    for (const [i, [key, image]] of maps.entries()) {
      await new Promise((r) => setTimeout(r, 0));
      if (signal.aborted) {
        for (const [, rest] of maps.slice(i)) rest.close();
        throw new Error('спряно');
      }
      const t = new Texture(image);
      t.flipY = false;
      t.wrapS = t.wrapT = ClampToEdgeWrapping;
      t.minFilter = LinearMipmapLinearFilter;
      t.magFilter = LinearFilter;
      t.anisotropy = key === 'uShade' || key === 'uMask' ? 4 : 1;
      t.needsUpdate = true;
      this.renderer.initTexture(t);
      image.close();
      this.put(key, t);
    }
    await breathe();
    if (signal.aborted) throw new Error('спряно');
  }

  private put(key: keyof Uniforms, t: Texture): void {
    this.textures.get(key)?.dispose();
    this.textures.set(key, t);
    (this.uniforms[key] as { value: unknown }).value = t;
  }

  private table(far: readonly FarColumn[], people: People | null): void {
    const w = Math.max(far.length, people?.meshes.length ?? 0);
    const data = new Float32Array(w * WHO.rows * 4);
    far.forEach((c, i) => data.set([c.height, c.centre[1], c.centre[2], c.kind === 'stand' ? 1 : 0], i * 4));
    people?.meshes.forEach((m, i) => {
      const put = (row: number, at: readonly number[], extra: number) => data.set([...at, extra], (row * w + i) * 4);
      put(WHO.neck, m.pivots.neck, MOVES[m.pose] ?? 0);
      put(WHO.hip, m.pivots.hip, m.kind === 'seat' ? 0 : 1);
      put(WHO.left, m.pivots.shoulderL, GREYING[m.who] ?? 0);
      put(WHO.right, m.pivots.shoulderR, 0);
    });
    const t = new DataTexture(data, w, WHO.rows, RGBAFormat, FloatType);
    t.minFilter = t.magFilter = NearestFilter;
    t.needsUpdate = true;
    this.put('uWho', t);
  }

  /** При загубен контекст: картинките вече са само във видеокартата и трябва да се вземат наново. */
  release(): void {
    this.stop.abort();
    this.stop = new AbortController();
    this.busy = new Set();
    this.failures = { far: 0, near: 0 };
    for (const t of this.textures.values()) t.dispose();
    this.textures.clear();
    this.models?.dispose();
    this.models = null;
    this.far = null;
    this.has = { far: null, near: null };
  }

  dispose(): void {
    this.release();
    this.stop.abort();
  }
}

async function picture(answer: Response): Promise<ImageBitmap> {
  return createImageBitmap(await answer.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}

async function unpack(file: ArrayBuffer): Promise<People> {
  await polyfill();
  let t = performance.now();
  const rest = async () => {
    if (performance.now() - t < 5) return;
    await breathe();
    t = performance.now();
  };
  const people = await decodePeople(file, rest);
  // Кичурите се смятат при първото поискване; тук, за да не е в кадъра, когато някой седне.
  for (const m of people.meshes) {
    void m.cards;
    await rest();
  }
  return people;
}

/** В толкова байта се побира компресираното описание. */
export const HEAD = 16384;

/**
 * Само описанието на далечния атлас: то е в началото на файла и останалото не се сваля. За устройства без
 * видеокарта, където мрежите трябват чак когато някой седне.
 */
export async function readColumns(url: string, signal: AbortSignal): Promise<readonly FarColumn[]> {
  await polyfill();
  const stop = new AbortController();
  const end = () => stop.abort();
  signal.addEventListener('abort', end, { once: true });
  try {
    // Сървър, който не дава части, праща целия файл и четенето спира, щом описанието дойде.
    const r = await fetch(url, { signal: stop.signal, priority: 'low', headers: { Range: `bytes=0-${HEAD - 1}` } });
    if (!r.ok || !r.body) throw new Error(`${r.status} ${url}`);
    return (JSON.parse(await headOf(r.body)) as { far: FarColumn[] }).far;
  } finally {
    signal.removeEventListener('abort', end);
    end();
  }
}

/** Заглавието на файла с хора: 4 знака, дължина, JSON (вж. people/decode.ts). Чете само колкото трябва. */
export async function headOf(body: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<string> {
  const reader = body.pipeThrough(new DecompressionStream('deflate')).getReader();
  let got = new Uint8Array(0);
  let size = Infinity;
  try {
    while (got.length < size) {
      const { value, done } = await reader.read();
      if (done) throw new Error('people: файлът е отрязан');
      const next = new Uint8Array(got.length + value.length);
      next.set(got);
      next.set(value, got.length);
      got = next;
      if (got.length >= 8) size = 8 + new DataView(got.buffer).getUint32(4, true);
    }
  } finally {
    reader.cancel().catch(() => undefined);
  }
  return new TextDecoder().decode(got.subarray(8, size));
}

/** Safari преди 16.4 няма DecompressionStream; само той сваля заместителя, който е част от three. */
async function polyfill(): Promise<void> {
  if (typeof DecompressionStream !== 'undefined') return;
  const { unzlibSync } = await import('three/addons/libs/fflate.module.js');
  class Inflate {
    readonly readable: ReadableStream<Uint8Array>;
    readonly writable: WritableStream<Uint8Array>;
    constructor() {
      const parts: Uint8Array[] = [];
      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>({
        transform: (chunk) => void parts.push(chunk),
        async flush(out) {
          out.enqueue(unzlibSync(new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer())));
        },
      });
      this.readable = readable;
      this.writable = writable;
    }
  }
  Object.assign(globalThis, { DecompressionStream: Inflate });
}
