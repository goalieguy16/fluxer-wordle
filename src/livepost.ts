import type { Store } from './db.js';
import type { Ctx } from './fluxer.js';
import type { FinishEvent } from './service.js';
import { fetchAvatarImage } from './avatar.js';
import { evaluate, emojiGrid, scoreLabel, type Status } from './game.js';
import { renderLeaderboard } from './render.js';
import { isMember } from './leaderboard.js';
import { buildAttempts } from './mentions.js';

const PRAISE = ['Genius', 'Magnificent', 'Impressive', 'Splendid', 'Great', 'Phew'];

/**
 * Never contains letters from guesses or the answer: only the score and a mention. Deliberately no markdown (bold):
 * Fluxer keeps markdown in push previews, so it would show as literal asterisks on a lock screen.
 */
export function finishText(userId: string, puzzleNo: number, status: Status, count: number, hard = false): string {
  const label = scoreLabel(status, count) + (hard ? ' on Hard Mode' : '');
  return status === 'won'
    ? `🎉 <@${userId}> solved Wordle No. ${puzzleNo} in ${label}: ${PRAISE[Math.min(Math.max(count, 1), 6) - 1]}!`
    : `<@${userId}> finished Wordle No. ${puzzleNo} with ${label}. Better luck tomorrow!`;
}

/**
 * Posts a single-player result card (same look as the daily leaderboard) to every community that has live posts
 * switched on and that the player belongs to. Returns how many messages went out.
 */
export async function postFinish(ctx: Ctx, store: Store, ev: FinishEvent): Promise<number> {
  if (store.isOptedOut(ev.userId)) return 0; // opted-out players never get a result card
  const targets = store.listConfiguredGuilds().filter((g) => g.live_posts);
  const puzzle = store.getPuzzle(ev.date);
  if (!targets.length || !puzzle) return 0;

  let user = store.getUser(ev.userId);
  try { // refresh name/avatar from the instance when we can
    const u: any = await ctx.api.users.get(ev.userId);
    store.upsertUser({ id: u.id, username: u.username, global_name: u.global_name, avatar: u.avatar });
    user = store.getUser(u.id);
  } catch { /* keep what login gave us */ }

  const rows = ev.guesses.map((g) => evaluate(g, puzzle.solution));
  const avatar = user ? await fetchAvatarImage(ctx.disc, user) : null;
  let png: Buffer | null = null;
  try { png = await renderLeaderboard({ puzzleNo: puzzle.puzzle_no, players: [{ avatar, initial: user?.global_name ?? user?.username ?? '?', rows }] }); }
  catch (e) { console.error('[livepost] image render failed:', e); }

  const content = finishText(ev.userId, puzzle.puzzle_no, ev.status, ev.guesses.length, ev.hard === true);
  const files = png ? [{ name: `wordle-${puzzle.puzzle_no}-result.png`, data: png, contentType: 'image/png' }] : undefined;
  const text = `${content}\n${emojiGrid(rows)}`;

  let posted = 0;
  for (const g of targets) {
    if (!(await isMember(ctx, store, g.id, ev.userId))) continue;
    let ok = false;
    for (const body of buildAttempts(g.mention_mode, content, files, text)) {
      try { await ctx.api.channels.createMessage(g.channel_id!, body); ok = true; break; }
      catch (e) { console.warn(`[livepost] attempt failed in guild ${g.id}:`, (e as any)?.message ?? e); }
    }
    if (ok) posted++;
  }
  return posted;
}
