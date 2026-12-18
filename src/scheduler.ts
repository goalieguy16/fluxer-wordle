import type { Store } from './db.js';
import type { Ctx } from './fluxer.js';
import { resultsDueDate } from './dates.js';
import { postLeaderboard } from './leaderboard.js';

/** Every 30s: for each configured guild, once its local post time has passed, post yesterday's results (once). */
export function startScheduler(ctx: Ctx, store: Store) {
  let running = false;
  const retryAt = new Map<string, number>();

  async function tick() {
    if (running) return;
    running = true;
    try {
      for (const g of store.listConfiguredGuilds()) {
        // The post fires at the community's local post time; PUZZLE_TIMEZONE decides which day's results are due.
        const target = resultsDueDate(g.timezone, g.post_time, ctx.cfg.puzzleTimezone);
        if (store.hasPosted(g.id, target)) continue;
        if ((retryAt.get(g.id) ?? 0) > Date.now()) continue;
        const r = await postLeaderboard(ctx, store, g.id, target, 'yesterday', { record: true });
        console.log(`[scheduler] guild ${g.id} ${target}: ${r.status}${r.detail ? ` (${r.detail})` : ''}`);
        if (r.status === 'empty') store.recordPost(g.id, target, null); // nobody played: nothing to post, don't retry
        if (r.status === 'error') retryAt.set(g.id, Date.now() + 5 * 60_000);
      }
    } catch (e) { console.error('[scheduler] tick failed:', e); }
    finally { running = false; }
  }
  const timer = setInterval(tick, 30_000);
  void tick();
  return () => clearInterval(timer);
}
