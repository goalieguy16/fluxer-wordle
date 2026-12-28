import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/db.js';
import { NytClient } from '../src/nyt.js';
import { GameService, type FinishEvent } from '../src/service.js';
import { postFinish, finishText } from '../src/livepost.js';
import { postLeaderboard } from '../src/leaderboard.js';
import { localDate } from '../src/dates.js';

const TZ = 'America/New_York';
const WORDS = new Set(['crane', 'slate', 'adieu', 'sound', 'about']);
const stub = (async () => new Response(JSON.stringify({ solution: 'ABOUT', days_since_launch: 1999 }))) as unknown as typeof fetch;

function setup() {
  const store = new Store(':memory:');
  const svc = new GameService(store, new NytClient(store, 'http://x', stub), WORDS, TZ);
  store.upsertUser({ id: '42', username: 'tester' });
  return { store, svc, user: store.getUser('42')! };
}

test('onFinish fires exactly once, only when the game ends', async () => {
  const { svc, user } = setup(); const events: FinishEvent[] = [];
  svc.onFinish = (e) => events.push(e);
  await svc.guess(user, 'crane'); await svc.guess(user, 'slate');
  assert.equal(events.length, 0);
  await svc.guess(user, 'about');
  assert.equal(events.length, 1);
  assert.deepEqual({ ...events[0], date: 'x' }, { userId: '42', date: 'x', status: 'won', guesses: ['crane', 'slate', 'about'], hard: false });
  await assert.rejects(() => svc.guess(user, 'sound')); // game over: no second event
  assert.equal(events.length, 1);
});

test('onFinish also fires for a loss, and a throwing hook cannot break the guess', async () => {
  const { svc, user } = setup(); let calls = 0;
  svc.onFinish = () => { calls++; throw new Error('boom'); };
  let v; for (const w of ['crane', 'slate', 'adieu', 'sound', 'crane', 'slate']) v = await svc.guess(user, w);
  assert.equal(v!.status, 'lost'); assert.equal(calls, 1);
});

function fakeCtx(memberOf: Record<string, boolean>) {
  const sent: { channel: string; body: any }[] = [];
  const ctx: any = {
    cfg: { publicUrl: 'https://w.test' }, disc: { media: 'http://127.0.0.1:1' },
    api: {
      users: { get: async () => { throw new Error('offline'); } },
      guilds: { getMember: async (g: string) => { if (memberOf[g]) return {}; throw Object.assign(new Error('Unknown Member'), { status: 404 }); } },
      channels: { createMessage: async (channel: string, body: any) => { sent.push({ channel, body }); return { id: 'm' + sent.length }; } },
    },
  };
  return { ctx, sent };
}

test('postFinish: posts a spoiler-free card only to live-enabled communities the player belongs to', async () => {
  const { store, svc, user } = setup();
  const d = (await svc.getState(user)).date;
  const defaults = { timezone: TZ, post_time: '08:30' };
  store.upsertGuild('A', { channel_id: 'chanA' }, defaults);                 // live on, member
  store.upsertGuild('B', { channel_id: 'chanB', live_posts: 0 }, defaults);  // live off
  store.upsertGuild('C', { channel_id: 'chanC' }, defaults);                 // live on, NOT a member
  store.upsertGuild('D', {}, defaults);                                      // no channel set
  const { ctx, sent } = fakeCtx({ A: true, B: true, C: false, D: true });
  for (const w of ['crane', 'about']) await svc.guess(user, w);
  const n = await postFinish(ctx, store, { userId: '42', date: d, status: 'won', guesses: ['crane', 'about'] });
  assert.equal(n, 1); assert.equal(sent.length, 1); assert.equal(sent[0]!.channel, 'chanA');
  const body = sent[0]!.body;
  assert.match(body.content, /^🎉 <@42> solved Wordle No\. 1999 in 2\/6: Magnificent!$/);
  assert.ok(body.files?.[0]?.data?.subarray(1, 4).toString() === 'PNG', 'sends a PNG card');
  assert.doesNotMatch(JSON.stringify(body.content), /about|crane/i, 'no guess or answer letters in the text');
  assert.deepEqual(body.allowed_mentions, { parse: [] });
});

test('postFinish: falls back to emoji text if the image upload is rejected; nothing happens without a stored puzzle', async () => {
  const { store, svc, user } = setup();
  const d = (await svc.getState(user)).date;
  store.upsertGuild('A', { channel_id: 'chanA' }, { timezone: TZ, post_time: '08:30' });
  const { ctx, sent } = fakeCtx({ A: true });
  const orig = ctx.api.channels.createMessage;
  ctx.api.channels.createMessage = async (c: string, b: any) => { if (b.files) throw new Error('uploads disabled'); return orig(c, b); };
  await svc.guess(user, 'about');
  assert.equal(await postFinish(ctx, store, { userId: '42', date: d, status: 'won', guesses: ['about'] }), 1);
  assert.match(sent[0]!.body.content, /Genius/); assert.match(sent[0]!.body.content, /\n🟩{5}$/u);
  assert.deepEqual(sent[0]!.body.allowed_mentions, { parse: [] }, 'the text fallback must not ping the player');
  assert.equal(await postFinish(ctx, store, { userId: '42', date: '1999-01-01', status: 'won', guesses: ['about'] }), 0);
});

test('finishText wording', () => {
  assert.match(finishText('1', 5, 'won', 6), /Phew/);
  assert.match(finishText('1', 5, 'lost', 6), /with X\/6\. Better luck tomorrow/);
  assert.doesNotMatch(finishText('1', 5, 'won', 2), /\*/, 'no markdown: Fluxer shows it literally in push previews');
});

test('DB migration: an existing v1 database gains live_posts (default on) without losing data', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'wordle-')), 'old.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE users(id TEXT PRIMARY KEY, username TEXT NOT NULL, global_name TEXT, avatar TEXT, updated_at INTEGER NOT NULL);
    CREATE TABLE games(user_id TEXT NOT NULL, puzzle_date TEXT NOT NULL, guesses TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'playing', started_at INTEGER NOT NULL, finished_at INTEGER, PRIMARY KEY(user_id, puzzle_date));
    CREATE TABLE guilds(id TEXT PRIMARY KEY, channel_id TEXT, timezone TEXT NOT NULL, post_time TEXT NOT NULL, updated_at INTEGER NOT NULL);
    INSERT INTO guilds VALUES('G1','chan1','America/New_York','08:30',1); PRAGMA user_version = 1;`);
  old.close();
  const s = new Store(file);
  assert.deepEqual({ ...s.getGuild('G1') }, { id: 'G1', channel_id: 'chan1', timezone: 'America/New_York', post_time: '08:30', live_posts: 1, mention_mode: 'quiet' });
  s.upsertGuild('G1', { live_posts: 0 }, { timezone: 'x', post_time: 'y' });
  assert.equal(s.getGuild('G1')!.live_posts, 0);
  s.close(); assert.equal(new Store(file).getGuild('G1')!.live_posts, 0); // reopening is a no-op
});

test('daily leaderboard: when the image upload fails, the text fallback still suppresses mentions', async () => {
  const { store, svc, user } = setup();
  const d = (await svc.getState(user)).date;
  store.upsertGuild('A', { channel_id: 'chanA' }, { timezone: TZ, post_time: '08:30' });
  await svc.guess(user, 'about');
  const { ctx, sent } = fakeCtx({ A: true });
  const orig = ctx.api.channels.createMessage;
  ctx.api.channels.createMessage = async (c: string, b: any) => { if (b.files) throw new Error('uploads disabled'); return orig(c, b); };
  const r = await postLeaderboard(ctx, store, 'A', d, 'today');
  assert.equal(r.status, 'posted');
  assert.equal(sent.length, 1);
  assert.ok(!sent[0]!.body.files); assert.deepEqual(sent[0]!.body.allowed_mentions, { parse: [] });
  assert.match(sent[0]!.body.content, /<@42>/);
});
