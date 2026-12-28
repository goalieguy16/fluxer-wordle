/**
 * A small in-memory sliding-window limiter: at most `limit` hits per `windowMs` for each key.
 * `take()` returns 0 when the hit is allowed, otherwise the number of seconds to wait. State resets when the app restarts,
 * which is fine for protecting a small web app from a runaway script.
 */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  private calls = 0;
  constructor(private limit: number, private windowMs: number, private now: () => number = Date.now) {}

  take(key: string): number {
    const t = this.now();
    const recent = (this.hits.get(key) ?? []).filter((x) => t - x < this.windowMs);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return Math.max(1, Math.ceil((recent[0]! + this.windowMs - t) / 1000));
    }
    recent.push(t); this.hits.set(key, recent);
    if (++this.calls % 500 === 0) this.sweep(t);
    return 0;
  }

  private sweep(t: number) { for (const [k, v] of this.hits) if (!v.length || t - v[v.length - 1]! >= this.windowMs) this.hits.delete(k); }
}
