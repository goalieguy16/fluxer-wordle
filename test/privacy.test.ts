import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { GatewayDispatchEvents } from '@discordjs/core';
import { Store } from '../src/db.js';
import { NytClient } from '../src/nyt.js';
import { GameService } from '../src/service.js';
import { registerBot } from '../src/bot.js';
import { buildEntries } from '../src/leaderboard.js';
import { postFinish } from '../src/livepost.js';
import { groupStreak } from '../src/stats.js';

const TZ = 'America/New_York';
const stub = (async () => new Response(JSON.stringify({ solution: 'ABOUT', days_since_launch: 2014 }))) as unknown as typeof fetch;

/** A fake community: `members` decides who the API says is a member. */
function world(members: string[]) {
  const store = new Store(':memory:'); const handlers: Record<string, any> = {}; const replies: string[] = []; const sent: any[] = [];
  const ctx: any = { cfg: { prefix: '!', adminUserIds: [], puzzleTimezone: TZ, publicUrl: 'https://w.test', defaultPostTime: '08:30' }, disc: { version: 't', media: 'http://127.0.0.1:1' },
    api: { channels: { createMessage: async (c: string, b: any) => { replies.push(b.content); sent.push({ c, b }); return { id: 'm' }; } },
           guilds: { getMember: async (_g: string, u: string) => { if (members.includes(u)) return {}; throw Object.assign(new Error('Unknown Member'), { status: 404 }); } },
           users: { get: async () => { throw new Error('offline'); } } } };
  registerBot(ctx, { on: (e: string, f: any) => { handlers[e] = f; } }, store, new NytClient(store, 'http://x', stub), TZ);
  const say = async (content: string, author = '1', extra: object = {}) => { replies.length = 0; await handlers[GatewayDispatchEvents.MessageCreate]({ data: { content, author: { id: author, username: `user${author}`, ...extra }, channel_id: 'c', guild_id: 'G' } }); return replies.join('\n'); };
  return { store, ctx, say, sent };
}
const play = async (store: Store, id: string, date: string, guesses: string[]) => {
  store.upsertUser({ id, username: `user${id}` }); store.createGame(id, date); store.saveGame(id, date, guesses, guesses.includes('about') ? 'won' : 'playing');
};

test('!wordle stats @someone: only members, never opted-out players, and always your own', async () => {
  const w = world(['1', '2', '3']);
  await play(w.store, '2', '2026-12-20', ['about']); await play(w.store, '9', '2026-12-20', ['about']);
  assert.match(await w.say('!wordle stats <@2>'), /Wordle stats for <@2>/);
  assert.match(await w.say('!wordle stats <@9>'), /can't find that player in this community/, 'user 9 is not a member');
  assert.match(await w.say('!wordle stats'), /Wordle stats for <@1>/, 'your own stats always work');
  await w.say('!wordle optout', '2');
  assert.match(await w.say('!wordle stats <@2>'), /opted out/);
  assert.match(await w.say('!wordle stats <@2>', '2'), /Wordle stats for <@2>/, 'but you can still see your own');
});

test('opt out and back in; works even if the player never signed in to the web app', async () => {
  const w = world(['5']);
  assert.equal(w.store.getUser('5'), undefined);
  assert.match(await w.say('!wordle optout', '5', { global_name: 'Five' }), /opted out/);
  assert.equal(w.store.isOptedOut('5'), true); assert.equal(w.store.getUser('5')!.global_name, 'Five');
  assert.match(await w.say('!wordle optin', '5'), /opted back in/);
  assert.equal(w.store.isOptedOut('5'), false);
});

test('opted-out players are left out of the daily recap, the group streak and result cards; others are unaffected', async () => {
  const w = world(['1', '2']);
  for (const d of ['2026-12-23', '2026-12-24', '2026-12-25']) { await play(w.store, '1', d, ['about']); w.store.setMember('G', '1', true); }
  await play(w.store, '2', '2026-12-25', ['crane', 'about']); w.store.setMember('G', '2', true);
  const ids = async () => (await buildEntries(w.ctx, w.store, 'G', '2026-12-25')).map((e) => e.game.user_id);
  assert.deepEqual(await ids(), ['1', '2']);
  assert.equal(groupStreak(w.store.groupActiveDates('G'), '2026-12-25'), 3);
  w.store.setOptOut({ id: '1', username: 'user1' }, true);
  assert.deepEqual(await ids(), ['2'], 'opted-out player is not shown');
  assert.equal(groupStreak(w.store.groupActiveDates('G'), '2026-12-25'), 1, "and their days no longer count toward what the group shows");
  w.store.upsertGuild('G', { channel_id: 'chan' }, { timezone: TZ, post_time: '08:30' }); w.store.savePuzzle({ date: '2026-12-25', puzzle_no: 2014, solution: 'about' });
  assert.equal(await postFinish(w.ctx, w.store, { userId: '1', date: '2026-12-25', status: 'won', guesses: ['about'] }), 0, 'no result card for an opted-out player');
  assert.equal(w.sent.length, 0);
  assert.equal(await postFinish(w.ctx, w.store, { userId: '2', date: '2026-12-25', status: 'won', guesses: ['crane', 'about'] }), 1);
});

test('a player who left a community stops appearing once the one-day membership cache expires', async () => {
  const w = world(['1']);
  await play(w.store, '1', '2026-12-25', ['about']);
  w.store.setMember('G', '1', true);
  w.store.db.prepare('UPDATE guild_players SET checked_at=? WHERE user_id=?').run(Date.now() - 2 * 86_400_000, '1');   // checked two days ago
  w.ctx.api.guilds.getMember = async () => { throw Object.assign(new Error('Unknown Member'), { status: 404 }); }; // the API now says "not a member"
  assert.deepEqual((await buildEntries(w.ctx, w.store, 'G', '2026-12-25')).map((e) => e.game.user_id), [], 'rechecked after a day, found to have left');
});

test('delete-user script: dry run first, then --yes removes the player and nobody else', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'wordle-del-')), file = path.join(dir, 'w.db');
  const s = new Store(file); s.upsertUser({ id: '42', username: 'gone' }); s.upsertUser({ id: '43', username: 'stays' });
  s.createGame('42', '2026-12-01'); s.createGame('43', '2026-12-01'); s.createSession('tok', '42', 1e9); s.setMember('G', '42', true); s.close();
  const run = (...a: string[]) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', 'scripts/delete-user.mts', ...a], { env: { ...process.env, DB_PATH: file }, encoding: 'utf8' });
  const dry = run('42'); assert.equal(dry.status, 0, dry.stderr); assert.match(dry.stdout, /dry run/i); assert.equal(new Store(file).getUser('42')!.username, 'gone', 'a dry run changes nothing');
  assert.notEqual(run('abc').status, 0, 'rejects a bad id'); assert.notEqual(run('42', '--nope').status, 0);
  const real = run('42', '--yes'); assert.equal(real.status, 0, real.stderr); assert.match(real.stdout, /Deleted/);
  const after = new Store(file); assert.equal(after.getUser('42'), undefined); assert.equal(after.getGame('42', '2026-12-01'), undefined);
  assert.equal(after.getUser('43')!.username, 'stays'); assert.ok(after.getGame('43', '2026-12-01'));
  assert.match(run('42').stdout, /Nothing is stored/);
});
