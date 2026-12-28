import type { Store, GameRow } from './db.js';
import type { Ctx } from './fluxer.js';
import { fetchAvatarImage } from './avatar.js';
import { evaluate, emojiGrid, scoreLabel } from './game.js';
import { groupStreak } from './stats.js';
import { buildAttempts } from './mentions.js';
import { renderLeaderboard, type PlayerCard } from './render.js';

const MEMBER_TTL_OK = 86_400_000; // a player who left a community stops appearing within a day
const MEMBER_TTL_NO = 3_600_000;
const MAX_CARDS = 15;

export interface PostResult { status: 'posted' | 'empty' | 'no_channel' | 'error'; detail?: string; count?: number }

export async function isMember(ctx: Ctx, store: Store, guildId: string, userId: string): Promise<boolean> {
  const cached = store.getMemberCache(guildId, userId);
  if (cached) {
    const age = Date.now() - cached.checked_at;
    if (cached.is_member ? age < MEMBER_TTL_OK : age < MEMBER_TTL_NO) return !!cached.is_member;
  }
  try {
    await ctx.api.guilds.getMember(guildId, userId);
    store.setMember(guildId, userId, true);
    return true;
  } catch (e: any) {
    if (e?.status === 404) { console.warn(`[leaderboard] user ${userId} is not a member of guild ${guildId} (404); excluded`); store.setMember(guildId, userId, false); return false; }
    console.warn(`[leaderboard] member check failed for ${userId}: status=${e?.status} ${e?.message ?? e}`);
    return !!cached?.is_member; // transient error: fall back to whatever we knew
  }
}

interface Entry { game: GameRow; won: boolean; label: string }

export async function buildEntries(ctx: Ctx, store: Store, guildId: string, date: string): Promise<Entry[]> {
  const entries: Entry[] = [];
  const finished = store.finishedGames(date);
  console.log(`[leaderboard] guild ${guildId} ${date}: ${finished.length} finished game(s) to check`);
  for (const game of finished) {
    if (store.isOptedOut(game.user_id)) continue; // opted-out players are never shown
    if (!(await isMember(ctx, store, guildId, game.user_id))) continue;
    entries.push({ game, won: game.status === 'won', label: scoreLabel(game.status, game.guesses.length) });
  }
  // Fewest guesses wins; ties go to whoever finished first. Failures sort last.
  console.log(`[leaderboard] guild ${guildId} ${date}: ${entries.length} finished player(s) are community members`);
  entries.sort((a, b) =>
    Number(b.won) - Number(a.won) ||
    (a.won ? a.game.guesses.length - b.game.guesses.length : 0) ||
    (a.game.finished_at ?? 0) - (b.game.finished_at ?? 0));
  return entries;
}

export function formatText(entries: Entry[], streak: number, when: string, playUrl: string): string {
  const head = streak >= 2
    ? `Your group is on a ${streak} day streak! 🔥 Here are ${when}'s results:`
    : `Here are ${when}'s results:`;
  const lines: string[] = [];
  for (let i = 0; i < entries.length;) {
    const label = entries[i]!.label;
    const group = entries.filter((e) => e.label === label);
    const crown = i === 0 && entries[0]!.won ? '👑 ' : '';
    lines.push(`${crown}${label}: ${group.map((e) => `<@${e.game.user_id}>${e.game.hard_mode ? '*' : ''}`).join(' ')}`);
    i += group.length;
  }
  const legend = entries.some((e) => e.game.hard_mode) ? '\n* played on Hard Mode' : '';
  return `${head}\n${lines.join('\n')}${legend}\n\n[Play now!](${playUrl})`;
}

export async function postLeaderboard(
  ctx: Ctx, store: Store, guildId: string, date: string, when: string,
  opts: { record?: boolean } = {},
): Promise<PostResult> {
  const guild = store.getGuild(guildId);
  if (!guild?.channel_id) return { status: 'no_channel' };
  const entries = await buildEntries(ctx, store, guildId, date);
  if (!entries.length) return { status: 'empty' };

  const streak = groupStreak(store.groupActiveDates(guildId), date);
  const puzzle = store.getPuzzle(date);
  const shown = entries.slice(0, MAX_CARDS);
  const cards: PlayerCard[] = [];
  for (const e of shown) {
    let user = store.getUser(e.game.user_id);
    try { // refresh name/avatar from the instance when we can
      const u: any = await ctx.api.users.get(e.game.user_id);
      store.upsertUser({ id: u.id, username: u.username, global_name: u.global_name, avatar: u.avatar });
      user = store.getUser(u.id);
    } catch { /* keep what login gave us */ }
    const avatar = user ? await fetchAvatarImage(ctx.disc, user) : null;
    const rows = e.game.guesses.map((g) => evaluate(g, puzzle!.solution));
    cards.push({ avatar, initial: user?.global_name ?? user?.username ?? '?', rows });
  }

  let content = formatText(entries, streak, when, ctx.cfg.publicUrl);
  if (entries.length > shown.length) content += `\n…and ${entries.length - shown.length} more players`;

  let png: Buffer | null = null;
  try { png = await renderLeaderboard({ puzzleNo: puzzle!.puzzle_no, players: cards }); }
  catch (e) { console.error('[leaderboard] image render failed:', e); }

  const files = png ? [{ name: `wordle-${puzzle!.puzzle_no}.png`, data: png, contentType: 'image/png' }] : undefined;
  const fallbackText = content + '\n\n' + shown.map((e) => `<@${e.game.user_id}> ${e.label}\n${emojiGrid(e.game.guesses.map((g) => evaluate(g, puzzle!.solution)))}`).join('\n\n');
  // Try richest first; degrade gracefully if this Fluxer version rejects something.
  const attempts = buildAttempts(guild.mention_mode, content, files, fallbackText.slice(0, 3900));
  let lastErr: unknown;
  for (const body of attempts) {
    try {
      const msg: any = await ctx.api.channels.createMessage(guild.channel_id, body);
      // Only the scheduled daily post is recorded. A manual !wordle post must not mark the day as "done".
      if (opts.record) store.recordPost(guildId, date, msg?.id ?? null);
      return { status: 'posted', count: entries.length };
    } catch (e) { lastErr = e; console.warn('[leaderboard] post attempt failed:', (e as any)?.message ?? e); }
  }
  return { status: 'error', detail: String((lastErr as any)?.message ?? lastErr) };
}
