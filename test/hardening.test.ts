import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GatewayDispatchEvents } from '@discordjs/core';
import { Store } from '../src/db.js';
import { NytClient } from '../src/nyt.js';
import { GameService } from '../src/service.js';
import { buildServer } from '../src/web/server.js';
import { config, validateConfig } from '../src/config.js';
import { registerBot } from '../src/bot.js';
import { addDays, lastFinishedPuzzleDate, localDate } from '../src/dates.js';

const TZ = 'America/New_York';
const good = { ...config, instanceUrl: 'https://chat.test', botToken: '1.x', clientSecret: 's', publicUrl: 'https://w.test', devLogin: false, port: 3000, puzzleTimezone: TZ, defaultPostTime: '08:30' };

test('config: a correct .env passes', () => {
  assert.deepEqual(validateConfig(good, { PUBLIC_URL: 'https://w.test' }), []);
});

test('config: bad timezone, post time without leading zero, bad port and prod DEV_LOGIN are all reported', () => {
  const problems = validateConfig({ ...good, puzzleTimezone: 'America/Boston', defaultPostTime: '8:30', port: NaN, devLogin: true }, { PUBLIC_URL: 'https://w.test', PORT: 'abc' });
  assert.equal(problems.length, 5, problems.join('\n')); // DEV_LOGIN is wrong twice: public URL and bind address
  assert.match(problems.join('\n'), /PUZZLE_TIMEZONE.*America\/Boston/);
  assert.match(problems.join('\n'), /DEFAULT_POST_TIME.*8:30/);
  assert.match(problems.join('\n'), /PORT/);
  assert.match(problems.join('\n'), /DEV_LOGIN/);
  // DEV_LOGIN is fine for local testing
  assert.deepEqual(validateConfig({ ...good, devLogin: true, publicUrl: 'http://localhost:3000', host: '127.0.0.1' }, { PUBLIC_URL: 'x' }), []);
  // ...but not while the port is reachable from the network (the default HOST is 0.0.0.0)
  const exposed = validateConfig({ ...good, devLogin: true, publicUrl: 'http://localhost:3000', host: '0.0.0.0' }, { PUBLIC_URL: 'x' });
  assert.equal(exposed.length, 1); assert.match(exposed[0]!, /HOST=127\.0\.0\.1/);
});

test('dates: "yesterday" is decided by the puzzle timezone, not the community timezone', () => {
  const at = new Date('2026-12-16T23:30:00Z'); // 18:30 Dec 16 in New York, 08:30 Dec 17 in Tokyo
  assert.equal(lastFinishedPuzzleDate(TZ, at), '2026-12-15');
  // The old rule (community-local yesterday) would have picked Dec 16, which New York is still playing.
  assert.equal(addDays(localDate('Asia/Tokyo', at), -1), '2026-12-16');
});

test('HTTP: CSP and anti-framing headers on every response', async () => {
  const store = new Store(':memory:');
  const app = await buildServer(good, store, null, new GameService(store, new NytClient(store, 'http://x'), new Set(), TZ));
  for (const url of ['/', '/api/me', '/healthz']) {
    const r = await app.inject(url);
    assert.match(String(r.headers['content-security-policy']), /frame-ancestors 'none'/, url);
    assert.match(String(r.headers['content-security-policy']), /script-src 'self'/, url);
    assert.equal(r.headers['x-frame-options'], 'DENY', url);
  }
  await app.close();
});

test('HTTP: X-Forwarded-For is only trusted from a local/private proxy', async () => {
  const store = new Store(':memory:');
  const app = await buildServer(good, store, null, new GameService(store, new NytClient(store, 'http://x'), new Set(), TZ));
  app.get('/_ip', async (req) => ({ ip: req.ip }));
  const spoof = { 'x-forwarded-for': '6.6.6.6' };
  assert.equal((await app.inject({ url: '/_ip', headers: spoof, remoteAddress: '203.0.113.9' })).json().ip, '203.0.113.9');
  assert.equal((await app.inject({ url: '/_ip', headers: spoof, remoteAddress: '127.0.0.1' })).json().ip, '6.6.6.6');
  assert.equal((await app.inject({ url: '/_ip', headers: spoof, remoteAddress: '172.18.0.5' })).json().ip, '6.6.6.6'); // Docker proxy
  await app.close();
});

function botHarness(getChannels: () => Promise<any[]>) {
  const store = new Store(':memory:');
  const sent: string[] = [];
  let handler: (e: any) => Promise<void> = async () => {};
  const client = { on: (ev: string, fn: any) => { if (ev === GatewayDispatchEvents.MessageCreate) handler = fn; } };
  const ctx: any = {
    cfg: { ...good, adminUserIds: ['9'] }, disc: { media: 'http://x', version: 't' },
    api: { guilds: { getChannels }, channels: { createMessage: async (_c: string, b: any) => { sent.push(b.content); return {}; } } },
  };
  registerBot(ctx, client, store, new NytClient(store, 'http://x'), TZ);
  const say = (content: string) => handler({ data: { content, channel_id: '100', guild_id: 'G', author: { id: '9' } } });
  return { store, sent, say };
}

test('bot: setup refuses a channel from another community', async () => {
  const h = botHarness(async () => [{ id: '100' }, { id: '101' }]);
  await h.say('!wordle setup <#999>');
  assert.equal(h.store.getGuild('G')?.channel_id ?? null, null);
  assert.match(h.sent.at(-1)!, /isn't a channel in this community/);
  await h.say('!wordle setup <#101>');
  assert.equal(h.store.getGuild('G')?.channel_id, '101');
  await h.say('!wordle setup'); // current channel needs no lookup
  assert.equal(h.store.getGuild('G')?.channel_id, '100');
});

test('bot: setup still works if this Fluxer build cannot list channels', async () => {
  const h = botHarness(async () => { throw new Error('404'); });
  await h.say('!wordle setup <#101>');
  assert.equal(h.store.getGuild('G')?.channel_id, '101');
});

test('startup: unsupported Node versions get a clear message; supported ones pass', async () => {
  const { nodeVersionProblem } = await import('../src/nodecheck.js');
  for (const bad of ['20.19.0', '22.0.0', '22.12.9', '18.20.4']) assert.match(nodeVersionProblem(bad)!, /needs Node\.js 22\.13 or newer.*Node/, bad);
  for (const ok of ['22.13.0', '22.22.1', '24.0.0', '26.1.0']) assert.equal(nodeVersionProblem(ok), null, ok);
  assert.equal(nodeVersionProblem(), null, 'the Node running these tests is supported');
});

test('startup: a missing valid-guess list is reported with the v1.2.0 move hint; a missing font is only a warning', async () => {
  const { configWarnings } = await import('../src/config.js');
  const problems = validateConfig({ ...good, allowedWordsPath: './data/allowed.txt' }, { PUBLIC_URL: 'https://w.test' });
  assert.equal(problems.length, 1); assert.match(problems[0]!, /\.\/assets\/allowed\.txt/);
  assert.equal(validateConfig({ ...good, fontPath: './nope.ttf' }, { PUBLIC_URL: 'https://w.test' }).length, 0, 'font problems must not stop startup');
  assert.match(configWarnings({ ...good, fontPath: './nope.ttf' })[0]!, /Font not found/);
  assert.deepEqual(configWarnings(good), []);
});

test('config: prefetch and backup counts are range-checked', () => {
  for (const [k, v] of [['prefetchDays', 8], ['prefetchDays', 1.5], ['backupKeep', -1], ['backupKeep', 400]] as const) {
    assert.ok(validateConfig({ ...good, [k]: v }, { PUBLIC_URL: 'https://w.test' }).some((p) => p.includes(k === 'prefetchDays' ? 'PREFETCH_DAYS' : 'BACKUP_KEEP')), `${k}=${v}`);
  }
  assert.deepEqual(validateConfig({ ...good, prefetchDays: 0, backupKeep: 0 }, { PUBLIC_URL: 'https://w.test' }), []);
});
