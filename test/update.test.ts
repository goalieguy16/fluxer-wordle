import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareSemver, parseRepo, parseSemver, readPackageInfo } from '../src/version.js';
import { UpdateChecker } from '../src/update.js';
import { validateConfig, config } from '../src/config.js';
import { Store } from '../src/db.js';
import { NytClient } from '../src/nyt.js';
import { registerBot } from '../src/bot.js';
import { GatewayDispatchEvents } from '@discordjs/core';

test('semantic version ordering: major.minor.patch, prereleases sort before their release', () => {
  const lt = (a: string, b: string) => assert.ok(compareSemver(a, b) < 0, `${a} < ${b}`);
  lt('1.0.0', '1.0.1'); lt('1.0.9', '1.1.0'); lt('1.9.9', '2.0.0'); lt('1.0.0', '1.0.10'); lt('1.2.0', '1.10.0');
  lt('1.1.0-rc.1', '1.1.0'); lt('1.1.0-rc.1', '1.1.0-rc.2'); lt('1.1.0-alpha', '1.1.0-beta'); lt('1.1.0-rc.2', '1.1.0-rc.10');
  assert.equal(compareSemver('v1.1.0', '1.1.0'), 0);
  assert.equal(compareSemver('1.1.0+build5', '1.1.0'), 0);
  assert.ok(Number.isNaN(compareSemver('latest', '1.0.0')));
  assert.equal(parseSemver('1.2'), null);
});

test('repository parsing and the real package.json', () => {
  assert.equal(parseRepo('git+https://github.com/o/r.git'), 'o/r');
  assert.equal(parseRepo({ type: 'git', url: 'git@github.com:o/r.git' }), 'o/r');
  assert.equal(parseRepo('github:o/r'), 'o/r');
  assert.equal(parseRepo('https://gitlab.com/o/r'), null);
  const info = readPackageInfo();
  assert.ok(parseSemver(info.version), `package.json version ${info.version} is a valid version`);
  assert.equal(info.repo, 'goalieguy16/fluxer-wordle');
});

const release = (tag: string, extra: object = {}) => (async () => new Response(JSON.stringify({ tag_name: tag, html_url: `https://github.com/o/r/releases/tag/${tag}`, ...extra }))) as unknown as typeof fetch;
const checker = (current: string, fetchImpl: typeof fetch, over: object = {}) => new UpdateChecker({ current, repo: 'o/r', enabled: true, fetchImpl, ...over });

test('update check: newer release is reported with a github link; same or older is not', async () => {
  const a = checker('1.0.0', release('v1.1.0'));
  assert.deepEqual(await a.check(), { kind: 'available', latest: '1.1.0', url: 'https://github.com/o/r/releases/tag/v1.1.0' });
  assert.match(a.describe(), /update available: v1\.1\.0\*\* https:\/\/github\.com\//);
  assert.equal((await checker('1.1.0', release('v1.1.0')).check()).kind, 'current');
  assert.equal(checker('1.1.0', release('v1.1.0')).describe(), 'v1.1.0 · checking for updates…');
  const ahead = checker('1.2.0-dev', release('v1.1.0')); assert.equal((await ahead.check()).kind, 'ahead');
  assert.equal((await checker('1.0.0', release('v1.0.1')).check()).kind, 'available');
});

test('update check never trusts what GitHub returns for the link, and ignores odd tags', async () => {
  const evil = checker('1.0.0', release('v2.0.0', { html_url: 'https://evil.example/phish' }));
  const s = await evil.check(); assert.equal(s.kind, 'available');
  assert.equal((s as any).url, 'https://github.com/o/r/releases/latest');
  assert.equal((await checker('1.0.0', release('nightly')).check()).kind, 'unknown');
});

test('update check fails quietly: offline, rate-limited, no releases, bad JSON', async () => {
  const mk = (r: () => Response | Promise<Response>) => checker('1.0.0', (async () => r()) as unknown as typeof fetch);
  assert.equal((await mk(() => new Response('{}', { status: 404 })).check()).kind, 'unknown');
  const limited = await mk(() => new Response('{}', { status: 403 })).check(); assert.match((limited as any).reason, /HTTP 403/);
  assert.equal((await mk(() => new Response('not json')).check()).kind, 'unknown');
  const off = checker('1.0.0', (async () => { throw new Error('ENOTFOUND'); }) as unknown as typeof fetch);
  assert.match(((await off.check()) as any).reason, /could not reach GitHub/);
  assert.match(off.describe(), /couldn't check for updates/);
});

test('after a temporary failure the next check is in an hour, otherwise a day', async () => {
  const HOUR = 3_600_000;
  const c = checker('1.0.0', (async () => new Response('{}', { status: 403 })) as unknown as typeof fetch);
  await c.check(); assert.equal(c.nextDelayMs(), HOUR); assert.match(c.describe(), /probably a rate limit/);
  const offline = checker('1.0.0', (async () => { throw new Error('down'); }) as unknown as typeof fetch);
  await offline.check(); assert.equal(offline.nextDelayMs(), HOUR);
  const fine = checker('1.0.0', release('v1.0.0')); await fine.check(); assert.equal(fine.nextDelayMs(), 24 * HOUR);
  const none = checker('1.0.0', (async () => new Response('{}', { status: 404 })) as unknown as typeof fetch);
  await none.check(); assert.equal(none.nextDelayMs(), 24 * HOUR, 'no release yet is not a failure to retry hourly');
});

test('UPDATE_CHECK=off makes no network request at all', async () => {
  let calls = 0; const f = (async () => { calls++; return new Response('{}'); }) as unknown as typeof fetch;
  const c = checker('1.0.0', f, { enabled: false });
  await c.check(); await c.refresh(); c.start()();
  assert.equal(calls, 0); assert.equal(c.describe(), 'v1.0.0 · update check off');
  assert.equal(checker('1.0.0', f, { repo: null }).state.kind, 'unknown');
});

test('config: UPDATE_CHECK_REPO must look like owner/name', () => {
  assert.ok(validateConfig({ ...config, updateRepo: 'someone/their-fork' }, { PUBLIC_URL: 'x' } as any).every((p) => !p.includes('UPDATE_CHECK_REPO')));
  assert.ok(validateConfig({ ...config, updateRepo: 'not a repo' }, { PUBLIC_URL: 'x' } as any).some((p) => p.includes('UPDATE_CHECK_REPO')));
});

test('refresh re-checks a stale result, reuses a fresh one, and shares overlapping requests', async () => {
  let now = 0, calls = 0, tag = 'v1.0.0';
  const f = (async () => { calls++; return new Response(JSON.stringify({ tag_name: tag })); }) as unknown as typeof fetch;
  const c = checker('1.0.0', f, { now: () => now });
  await c.refresh(); assert.equal(calls, 1, 'never checked, so it checks');
  assert.equal(c.describe(), 'v1.0.0 · up to date (checked just now)');
  tag = 'v1.0.1'; now = 4 * 60_000;
  await c.refresh(); assert.equal(calls, 1, 'four minutes old: reused');
  assert.equal(c.describe(), 'v1.0.0 · up to date (checked 4 min ago)');
  now = 5 * 60_000;
  await Promise.all([c.refresh(), c.refresh()]); assert.equal(calls, 2, 'one shared request');
  assert.equal(c.state.kind, 'available');
});

test('a failed check is not repeated by every status command either', async () => {
  let calls = 0; const f = (async () => { calls++; return new Response('{}', { status: 403 }); }) as unknown as typeof fetch;
  const c = checker('1.0.0', f, { now: () => 0 });
  await c.refresh(); await c.refresh(); assert.equal(calls, 1);
});

test('!wordle status notices a release published since the last check, and shows no avatar URL', async () => {
  const store = new Store(':memory:'); const handlers: Record<string, any> = {}; const out: string[] = [];
  const stub = (async () => new Response(JSON.stringify({ solution: 'ABOUT', days_since_launch: 1 }))) as unknown as typeof fetch;
  const ctx: any = { cfg: { prefix: '!', adminUserIds: ['a'], puzzleTimezone: 'America/New_York', publicUrl: 'https://w.test', defaultPostTime: '08:30' }, disc: { version: 't', media: '' },
    api: { channels: { createMessage: async (_c: string, b: any) => { out.push(b.content); return { id: 'm' }; } }, guilds: {}, users: {} } };
  let now = 0, tag = 'v1.0.0'; const updates = checker('1.0.0', (async () => release(tag)('')) as unknown as typeof fetch, { now: () => now });
  await updates.check(); assert.equal(updates.state.kind, 'current'); // the daily check, just before the release
  tag = 'v1.1.0'; now = 3_600_000;
  registerBot(ctx, { on: (e: string, f: any) => { handlers[e] = f; } }, store, new NytClient(store, 'http://x', stub), 'America/New_York', updates);
  await handlers[GatewayDispatchEvents.MessageCreate]({ data: { content: '!wordle status', author: { id: 'a' }, channel_id: 'c', guild_id: 'G' } });
  assert.match(out.join('\n'), /Wordle app: v1\.0\.0 · \*\*update available: v1\.1\.0\*\* https:\/\/github\.com\/o\/r\/releases\/tag\/v1\.1\.0/);
  assert.doesNotMatch(out.join('\n'), /avatar/i);
});
