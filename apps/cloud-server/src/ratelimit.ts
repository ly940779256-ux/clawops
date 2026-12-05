export class AttemptLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly now: () => number;

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    now: () => number = () => Date.now(),
  ) {
    this.now = now;
  }

  allow(key: string): boolean {
    const ts = this.now();
    const cutoff = ts - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((entry) => entry > cutoff);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(ts);
    this.hits.set(key, recent);
    if (this.hits.size > 10_000) this.prune(cutoff);
    return true;
  }

  reset(key: string): void {
    this.hits.delete(key);
  }

  get size(): number {
    return this.hits.size;
  }

  private prune(cutoff: number): void {
    for (const [key, entries] of this.hits) {
      const remaining = entries.filter((entry) => entry > cutoff);
      if (remaining.length === 0) this.hits.delete(key);
      else this.hits.set(key, remaining);
    }
  }
}
