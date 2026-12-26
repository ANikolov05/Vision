/** Събира всичко, което държи памет в GPU, за да се освободи наведнъж. */
export class Disposer {
  private items = new Set<{ dispose(): void }>();

  add<T extends { dispose(): void }>(item: T): T {
    this.items.add(item);
    return item;
  }

  /** Маха само копията в GPU: при следващия кадър three ги качва отново. */
  release(): void {
    for (const item of this.items) item.dispose();
  }

  dispose(): void {
    this.release();
    this.items.clear();
  }
}
