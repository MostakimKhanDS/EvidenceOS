// A size-bounded map with O(1) worst-case operations ("two-generation" LRU).
// Writes go to the current generation. When it reaches `generationSize`, it
// becomes the previous generation and the older one is dropped whole. Reads
// promote entries from the previous generation. There is no iteration, so no
// request ever pays for a sweep. Total size <= 2 * generationSize.
//
// Trade-off: under a flood of unique keys, entries older than ~two
// generations are forgotten. That matters only for attackers who already
// control that many distinct client identities; global budgets still apply.

export class BoundedMap<V> {
  private cur = new Map<string, V>();
  private prev = new Map<string, V>();
  private generationSize: number;

  constructor(maxEntries: number) {
    this.generationSize = Math.max(1, Math.floor(maxEntries / 2));
  }

  get(key: string): V | undefined {
    const v = this.cur.get(key);
    if (v !== undefined) return v;
    const p = this.prev.get(key);
    if (p !== undefined) {
      this.prev.delete(key);
      this.put(key, p);
    }
    return p;
  }

  set(key: string, value: V): void {
    this.prev.delete(key);
    this.put(key, value);
  }

  delete(key: string): void {
    this.cur.delete(key);
    this.prev.delete(key);
  }

  clear(): void {
    this.cur = new Map();
    this.prev = new Map();
  }

  get size(): number {
    return this.cur.size + this.prev.size;
  }

  private put(key: string, value: V): void {
    this.cur.set(key, value);
    if (this.cur.size >= this.generationSize) {
      this.prev = this.cur;
      this.cur = new Map();
    }
  }
}
