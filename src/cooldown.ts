/** Allows an action once per `ms` for each key (for example one key per community and command variant). */
export class Cooldown {
  private last = new Map<string, number>();
  constructor(private ms: number, private now: () => number = Date.now) {}

  /** Returns true and starts the cooldown if the key is free; false if it is still cooling down. */
  tryAcquire(key: string): boolean {
    const t = this.now();
    const prev = this.last.get(key);
    if (prev !== undefined && t - prev < this.ms) return false;
    this.last.set(key, t);
    if (this.last.size > 500) for (const [k, v] of this.last) if (t - v >= this.ms) this.last.delete(k);
    return true;
  }
}
