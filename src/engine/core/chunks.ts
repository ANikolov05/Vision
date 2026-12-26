/** Отстъпва на браузъра, без забавянето на setTimeout и без да зависи от rAF, който спира в скрит таб. */
export function breathe(): Promise<void> {
  const s = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (s?.yield) return s.yield();
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => {
      ch.port1.close();
      resolve();
    };
    ch.port2.postMessage(0);
  });
}

/**
 * Изпълнява генератор на парчета под `budget` ms. Когато `stale()` стане true, спира го с return(),
 * за да мине през неговия finally. Връща null, ако е прекъснат.
 */
export async function runInChunks<T>(
  steps: Generator<void, T, void>,
  stale: () => boolean,
  budget = 12,
): Promise<T | null> {
  let t = performance.now();
  for (;;) {
    if (stale()) {
      steps.return(undefined as never);
      return null;
    }
    const r = steps.next();
    if (r.done) return r.value;
    if (performance.now() - t > budget) {
      await breathe();
      t = performance.now();
    }
  }
}
