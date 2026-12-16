import type { Store, PuzzleRow } from './db.js';

/**
 * Fetches the official daily solution from the NYT's (unofficial, undocumented) JSON endpoint.
 * Results are cached in SQLite, so each date is fetched at most once.
 */
export class NytClient {
  private lastFailure = new Map<string, number>();
  constructor(private store: Store, private baseUrl: string, private fetchImpl: typeof fetch = fetch) {}

  async getPuzzle(date: string): Promise<PuzzleRow | null> {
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
      console.error(`[nyt] could not fetch puzzle for ${date}:`, (e as Error).message);
      return null;
    }
  }
}
