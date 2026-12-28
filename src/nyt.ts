import type { Store, PuzzleRow } from './db.js';

/**
 * Fetches the official daily solution from the NYT's (unofficial, undocumented) JSON endpoint.
 * Results are cached in SQLite, so each date is fetched at most once.
 */
export class NytClient {
  private lastFailure = new Map<string, number>();
  constructor(private store: Store, private baseUrl: string, private fetchImpl: typeof fetch = fetch) {}

  /** `quiet` is for looking ahead at days that may not be published yet: a miss is normal there and is not logged. */
  async getPuzzle(date: string, opts: { quiet?: boolean } = {}): Promise<PuzzleRow | null> {
    const cached = this.store.getPuzzle(date);
    if (cached) return cached;
    const failedAt = this.lastFailure.get(date);
    if (failedAt && Date.now() - failedAt < 30_000) return null; // don't hammer NYT while it's failing
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/${date}.json`, {
        headers: { 'User-Agent': 'fluxer-wordle/1.0 (self-hosted community bot)', Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = (await res.json()) as { solution?: string; days_since_launch?: number; id?: number };
      const solution = String(j.solution ?? '').toLowerCase();
      if (!/^[a-z]{5}$/.test(solution)) throw new Error('unexpected payload');
      const puzzle_no = Number(j.days_since_launch ?? j.id ?? 0);
      this.store.savePuzzle({ date, puzzle_no, solution });
      this.lastFailure.delete(date);
      return this.store.getPuzzle(date)!;
    } catch (e) {
      this.lastFailure.set(date, Date.now());
      if (!opts.quiet) console.error(`[nyt] could not fetch puzzle for ${date}:`, (e as Error).message);
      return null;
    }
  }

  /** Fetches today's puzzle (loudly) and the next `days` puzzles (quietly, best effort). Returns how many were newly stored. */
  async prefetch(today: string, days: number, addDays: (d: string, n: number) => string): Promise<number> {
    let stored = 0;
    if (!this.store.getPuzzle(today) && await this.getPuzzle(today)) stored++;
    for (let i = 1; i <= days; i++) {
      const d = addDays(today, i);
      if (this.store.getPuzzle(d)) continue;
      if (await this.getPuzzle(d, { quiet: true })) stored++;
    }
    return stored;
  }
}
