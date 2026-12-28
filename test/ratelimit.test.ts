import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RateLimiter } from '../src/ratelimit.js';
import { Store } from '../src/db.js';
import { NytClient } from '../src/nyt.js';
import { GameService } from '../src/service.js';
import { buildServer } from '../src/web/server.js';
import { config } from '../src/config.js';

test('limiter: allows up to the limit, then says how long to wait; window slides; keys are independent', () => {
  let t = 0; const l = new RateLimiter(3, 10_000, () => t);
  assert.deepEqual([l.take('a'), l.take('a'), l.take('a')], [0, 0, 0]);
  assert.equal(l.take('a'), 10, 'fourth hit inside the window waits ~10 s');
  assert.equal(l.take('b'), 0, 'another key is unaffected');
  t = 4_000; assert.equal(l.take('a'), 6);
  t = 10_001; assert.equal(l.take('a'), 0, 'the first hit has aged out');
  t = 30_000; for (let i = 0; i < 600; i++) l.take(`k${i}`);   // exercises the sweep without growing forever
  assert.equal(l.take('a'), 0);
});

const stub = (async () => new Response(JSON.stringify({ solution: 'ABOUT', days_since_launch: 1 }))) as unknown as typeof fetch;
async function app(over: object = {}) {
  const store = new Store(':memory:');
  const svc = new GameService(store, new NytClient(store, 'http://x', stub), new Set(['about', 'crane']), 'America/New_York');
  const a = await buildServer({ ...config, devLogin: true, rateLimit: true, ...over }, store, null, svc);
  const login = async (id: string) => ({ wsid: (await a.inject(`/dev-login?id=${id}&name=u${id}`)).cookies.find((c) => c.name === 'wsid')!.value });
  return { a, login };
}

test('web: guesses are limited per player, with 429 + Retry-After, and other players are unaffected', async () => {
  const { a, login } = await app(); const me = await login('1'), other = await login('2');
  const post = (cookies: Record<string, string>) => a.inject({ method: 'POST', url: '/api/guess', cookies, payload: { word: 'zzzzz' } });   // invalid words still count
  for (let i = 0; i < 60; i++) assert.equal((await post(me)).statusCode, 400);
  const blocked = await post(me);
  assert.equal(blocked.statusCode, 429); assert.deepEqual(blocked.json(), { error: 'rate_limited' });
  assert.ok(Number(blocked.headers['retry-after']) >= 1);
  assert.equal((await post(other)).statusCode, 400, 'a different player is not affected');
  assert.equal((await a.inject({ url: '/healthz' })).statusCode, 200, 'health checks and static files are never limited');
  await a.close();
});

test('web: signed-out API calls and the login routes are limited per address', async () => {
  const { a } = await app();
  for (let i = 0; i < 60; i++) assert.equal((await a.inject('/api/me')).statusCode, 401);
  assert.equal((await a.inject('/api/me')).statusCode, 429);
  for (let i = 0; i < 60; i++) await a.inject('/auth/callback?code=x&state=y');
  const r = await a.inject('/auth/callback?code=x&state=y');
  assert.equal(r.statusCode, 429); assert.match(r.body, /Too many requests/);
  await a.close();
});

test('web: RATE_LIMIT=off disables limiting', async () => {
  const { a } = await app({ rateLimit: false });
  for (let i = 0; i < 130; i++) assert.equal((await a.inject('/api/me')).statusCode, 401);
  await a.close();
});
