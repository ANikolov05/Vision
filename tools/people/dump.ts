/** Проверка: декодира готовия файл с кода на сайта и го изсипва сурово за sheet.py. node --experimental-transform-types dump.ts файл папка */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

registerHooks({ resolve: (s, c, next) => next(s === './format' ? './format.ts' : s, c) });
const { decodePeople } = await import('../../src/engine/people/decode.ts');
const [file, out] = process.argv.slice(2) as [string, string];
mkdirSync(out, { recursive: true });
const t0 = performance.now();
const p = await decodePeople(new Uint8Array(readFileSync(file)));
console.log('декодиране', Math.round(performance.now() - t0), 'ms');
const put = (name: string, a: ArrayBufferView): void => writeFileSync(`${out}/${name}`, new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
const topos = [...new Set(p.meshes.flatMap((m) => [...m.lods, m.prop].flatMap((l) => (l ? [l.topology] : []))))];
topos.forEach((t, i) => {
  put(`t${i}i`, t.index);
  if (t.uv) put(`t${i}uv`, t.uv);
  put(`t${i}tag`, t.tag);
  put(`t${i}move`, t.move);
});
p.meshes.forEach((m, i) =>
  [...m.lods, m.prop].forEach((l, k) => {
    if (!l) return;
    put(`m${i}p${k}`, l.position);
    put(`m${i}n${k}`, l.normal);
  }),
);
const id = (l: (typeof p.meshes)[number]['prop']): number => (l ? topos.indexOf(l.topology) : -1);
writeFileSync(`${out}/index.json`, JSON.stringify({ step: p.step, far: p.far, topos: topos.map((t) => ({ tris: t.index.length / 3, verts: t.count })), meshes: p.meshes.map((m) => ({ who: m.who, kind: m.kind, pose: m.pose, pivots: m.pivots, lods: m.lods.map(id), prop: id(m.prop) })) }));
