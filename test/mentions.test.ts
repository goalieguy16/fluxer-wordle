import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/db.js';
import { NytClient } from '../src/nyt.js';
import { GameService } from '../src/service.js';
import { postFinish } from '../src/livepost.js';
import { buildAttempts, mentionControl } from '../src/mentions.js';
import { Cooldown } from '../src/cooldown.js';
import { registerBot } from '../src/bot.js';
import { GatewayDispatchEvents } from '@discordjs/core';

const TZ = 'America/New_York';
const stub = (async () => new Response(JSON.stringify({ solution: 'ABOUT', days_since_launch: 1999 }))) as unknown as typeof fetch;

test('mention rules: quiet suppresses all pings, ping allows user mentions only (never @everyone or roles)', () => {
  assert.deepEqual(mentionControl('quiet'), { allowed_mentions: { parse: [] } });
  assert.deepEqual(mentionControl('ping'), { allowed_mentions: { parse: ['users'] } });
  const a = buildAttempts('ping', 'hi', [{ name: 'x.png' }], 'text');
  assert.equal(a.length, 4);
  assert.deepEqual(a.map((b) => ['files' in b, 'allowed_mentions' in b]), [[true, true], [true, false], [false, true], [false, false]]);
  assert.equal(buildAttempts('quiet', 'hi', undefined, 'text').length, 2); // no image: only the two text attempts
});

test('result cards honour each community\'s mention mode', async () => {
  const store = new Store(':memory:');
  const svc = new GameService(store, new NytClient(store, 'http://x', stub), new Set(['about']), TZ);
  store.upsertUser({ id: '42', username: 'tester' });
  const user = store.getUser('42')!; const d = (await svc.getState(user)).date;
  const defaults = { timezone: TZ, post_time: '08:30' };
  store.upsertGuild('Q', { channel_id: 'chanQ' }, defaults);                         // quiet is the default
  store.upsertGuild('P', { channel_id: 'chanP', mention_mode: 'ping' }, defaults);
  await svc.guess(user, 'about');
  const sent: { channel: string; body: any }[] = [];
  const ctx: any = { cfg: {}, disc: { media: 'http://127.0.0.1:1' }, api: {
    users: { get: async () => { throw new Error('offline'); } }, guilds: { getMember: async () => ({}) },
    channels: { createMessage: async (channel: string, body: any) => { sent.push({ channel, body }); return { id: 'm' }; } } } };
  assert.equal(await postFinish(ctx, store, { userId: '42', date: d, status: 'won', guesses: ['about'] }), 2);
  assert.deepEqual(sent.find((s) => s.channel === 'chanQ')!.body.allowed_mentions, { parse: [] });
  assert.deepEqual(sent.find((s) => s.channel === 'chanP')!.body.allowed_mentions, { parse: ['users'] });
});

test('cooldown is per key and expires', () => {
  let now = 1000; const c = new Cooldown(60_000, () => now);
  assert.equal(c.tryAcquire('g:yesterday'), true);
  assert.equal(c.tryAcquire('g:yesterday'), false);
  assert.equal(c.tryAcquire('g:today'), true, 'a different day has its own cooldown');
  assert.equal(c.tryAcquire('other:yesterday'), true, 'a different community too');
  now += 59_999; assert.equal(c.tryAcquire('g:yesterday'), false);
  now += 2; assert.equal(c.tryAcquire('g:yesterday'), true);
});

test('database upgrades from schema v2 to v3 (mention_mode, default quiet) keeping data', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'wordle-')), 'v2.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE users(id TEXT PRIMARY KEY, username TEXT NOT NULL, global_name TEXT, avatar TEXT, updated_at INTEGER NOT NULL);
    CREATE TABLE games(user_id TEXT NOT NULL, puzzle_date TEXT NOT NULL, guesses TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'playing', started_at INTEGER NOT NULL, finished_at INTEGER, PRIMARY KEY(user_id, puzzle_date));
    CREATE TABLE guilds(id TEXT PRIMARY KEY, channel_id TEXT, timezone TEXT NOT NULL, post_time TEXT NOT NULL, updated_at INTEGER NOT NULL, live_posts INTEGER NOT NULL DEFAULT 1);
    INSERT INTO guilds(id,channel_id,timezone,post_time,updated_at,live_posts) VALUES('G1','c1','America/Chicago','07:00',1,0); PRAGMA user_version = 2;`);
  old.close();
  const s = new Store(file);
  assert.deepEqual({ ...s.getGuild('G1') }, { id: 'G1', channel_id: 'c1', timezone: 'America/Chicago', post_time: '07:00', live_posts: 0, mention_mode: 'quiet' });
  s.upsertGuild('G1', { mention_mode: 'ping' }, { timezone: 'x', post_time: 'y' });
  assert.equal(s.getGuild('G1')!.mention_mode, 'ping');
});

/** Drives the real command handler with a fake gateway client. */
function botHarness() {
  const store = new Store(':memory:');
  const handlers: Record<string, (e: any) => Promise<void>> = {};
  const replies: string[] = [];
  const ctx: any = { cfg: { prefix: '!', adminUserIds: ['admin1'], puzzleTimezone: TZ, publicUrl: 'https://w.test', defaultPostTime: '08:30' }, disc: { version: 't', media: '' },
    api: { channels: { createMessage: async (_c: string, b: any) => { replies.push(b.content); return { id: 'm' }; } },
           guilds: { getMember: async () => ({}), get: async () => ({ owner_id: 'nobody' }), getRoles: async () => [], getChannels: async () => [{ id: 'chan1' }] },
           users: { get: async () => { throw new Error('x'); } } } };
  registerBot(ctx, { on: (ev: string, fn: any) => { handlers[ev] = fn; } }, store, new NytClient(store, 'http://x', stub), TZ);
  const say = async (content: string, author = 'admin1') => { replies.length = 0; await handlers[GatewayDispatchEvents.MessageCreate]!({ data: { content, author: { id: author }, channel_id: 'chan1', guild_id: 'G' } }); return replies.join('\n'); };
  return { store, say };
}

test('!wordle mentions: admin-only, validated, saved, shown in status', async () => {
  const { store, say } = botHarness();
  assert.match(await say('!wordle mentions ping', 'someone-else'), /owner|Manage Community|Administrator/i);
  assert.match(await say('!wordle mentions maybe'), /ping.*quiet/s);
  assert.match(await say('!wordle mentions ping'), /names show in phone notifications/);
  assert.equal(store.getGuild('G')!.mention_mode, 'ping');
  assert.match(await say('!wordle status'), /Mentions: ping/);
  assert.match(await say('!wordle mentions quiet'), /quiet/);
  assert.equal(store.getGuild('G')!.mention_mode, 'quiet');
});

test('!wordle post: yesterday and today have separate cooldowns', async () => {
  const { store, say } = botHarness();
  await say('!wordle setup #daily');
  assert.match(await say('!wordle post yesterday'), /Nobody has finished the yesterday puzzle/);
  assert.match(await say('!wordle post yesterday'), /yesterday leaderboard was just posted/);
  assert.match(await say('!wordle post today'), /Nobody has finished the today puzzle/, 'today must not be blocked by yesterday');
  assert.match(await say('!wordle post today'), /today leaderboard was just posted/);
});

test('database upgrades from schema v3 to v4: existing games stay normal-mode, existing players stay visible', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'wordle-')), 'v3.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE users(id TEXT PRIMARY KEY, username TEXT NOT NULL, global_name TEXT, avatar TEXT, updated_at INTEGER NOT NULL);
    CREATE TABLE games(user_id TEXT NOT NULL, puzzle_date TEXT NOT NULL, guesses TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'playing', started_at INTEGER NOT NULL, finished_at INTEGER, PRIMARY KEY(user_id, puzzle_date));
    CREATE TABLE guilds(id TEXT PRIMARY KEY, channel_id TEXT, timezone TEXT NOT NULL, post_time TEXT NOT NULL, updated_at INTEGER NOT NULL, live_posts INTEGER NOT NULL DEFAULT 1, mention_mode TEXT NOT NULL DEFAULT 'quiet');
    INSERT INTO users VALUES('1','old','Old Timer',NULL,5); INSERT INTO games VALUES('1','2026-12-01','["crane","about"]','won',1,2);
    PRAGMA user_version = 3;`);
  old.close();
  const s = new Store(file);
  assert.equal(s.getUser('1')!.opted_out, 0);
  const g = s.getGame('1', '2026-12-01')!;
  assert.deepEqual([g.guesses, g.status, g.hard_mode], [['crane', 'about'], 'won', 0]);
  s.setOptOut({ id: '1', username: 'old' }, true); assert.equal(s.isOptedOut('1'), true);
  s.close(); assert.equal(new Store(file).isOptedOut('1'), true, 'reopening keeps the setting');
});
