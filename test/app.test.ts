import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.js';
import { NytClient } from '../src/nyt.js';
import { GameService, GameError } from '../src/service.js';
import { buildServer } from '../src/web/server.js';
import { config } from '../src/config.js';
import { formatText } from '../src/leaderboard.js';
import { localDate } from '../src/dates.js';

const TZ = 'America/New_York';
const WORDS = new Set(['crane', 'slate', 'adieu', 'sound', 'about']);

function setup(solution = 'about') {
  const store = new Store(':memory:');
  let calls = 0;
  const fakeFetch = (async (url: string) => {
    calls++;
    if (solution === 'FAIL') return new Response('nope', { status: 500 });
    return new Response(JSON.stringify({ id: 1, solution: solution.toUpperCase(), days_since_launch: 1990, print_date: url.slice(-15, -5) }), { status: 200 });
  }) as unknown as typeof fetch;
  const nyt = new NytClient(store, 'https://nyt.test', fakeFetch);
  const svc = new GameService(store, nyt, WORDS, TZ);
  store.upsertUser({ id: '42', username: 'tester' });
  return { store, svc, nyt, user: store.getUser('42')!, calls: () => calls };
}

test('NYT puzzle is cached after first fetch', async () => {
  const { nyt, calls } = setup();
  const d = localDate(TZ);
  assert.equal((await nyt.getPuzzle(d))?.solution, 'about');
  await nyt.getPuzzle(d);
  assert.equal(calls(), 1);
});

test('NYT failure returns null and service reports puzzle_unavailable', async () => {
  const { svc, user } = setup('FAIL');
  await assert.rejects(() => svc.getState(user), (e: any) => e instanceof GameError && e.code === 'puzzle_unavailable' && e.httpStatus === 503);
});

test('full game: answer hidden while playing, revealed with share grid when done', async () => {
  const { svc, user } = setup('about');
  let v = await svc.getState(user);
  assert.equal(v.status, 'playing'); assert.equal(v.solution, undefined); assert.equal(v.share, undefined);
  await assert.rejects(() => svc.guess(user, 'zzzzz'), (e: any) => e.code === 'not_in_list');
  await assert.rejects(() => svc.guess(user, 'abc'), (e: any) => e.code === 'too_short');
  v = await svc.guess(user, 'crane');
  assert.equal(v.status, 'playing'); assert.equal(v.solution, undefined);
  assert.equal(JSON.stringify(v).includes('about'), false, 'answer must not leak mid-game');
  v = await svc.guess(user, 'about');
  assert.equal(v.status, 'won'); assert.equal(v.solution, 'about');
  assert.match(v.share!, /^Wordle 1,990 2\/6\n\n[🟩🟨⬛]{5}\n🟩{5}$/u);
  await assert.rejects(() => svc.guess(user, 'slate'), (e: any) => e.code === 'game_over');
  assert.equal(v.stats.played, 1); assert.equal(v.stats.currentStreak, 1);
});

test('losing after 6 wrong guesses', async () => {
  const { svc, user } = setup('about');
  let v;
  for (const w of ['crane', 'slate', 'adieu', 'sound', 'crane', 'slate']) v = await svc.guess(user, w);
  assert.equal(v!.status, 'lost'); assert.equal(v!.solution, 'about'); assert.match(v!.share!, /X\/6/);
});

test('HTTP: auth required, session cookie, guess flow', async () => {
  const { store, svc } = setup('about');
  const app = await buildServer({ ...config, devLogin: true }, store, null, svc);
  assert.equal((await app.inject('/api/game')).statusCode, 401);
  assert.equal((await app.inject('/api/me')).statusCode, 401);
  const login = await app.inject('/dev-login?id=7&name=Zed');
  assert.equal(login.statusCode, 302);
  const sid = login.cookies.find((c) => c.name === 'wsid')!;
  assert.ok(sid.httpOnly);
  const cookies = { wsid: sid.value };
  const me = await app.inject({ url: '/api/me', cookies });
  assert.equal(me.json().username, 'Zed');
  const g = await app.inject({ url: '/api/game', cookies });
  assert.equal(g.statusCode, 200); assert.equal(g.json().guesses.length, 0);
  const bad = await app.inject({ method: 'POST', url: '/api/guess', cookies, payload: { word: 'qqqqq' } });
  assert.equal(bad.statusCode, 400); assert.equal(bad.json().error, 'not_in_list');
  const ok = await app.inject({ method: 'POST', url: '/api/guess', cookies, payload: { word: 'about' } });
  assert.equal(ok.json().status, 'won');
  await app.inject({ method: 'POST', url: '/api/logout', cookies });
  assert.equal((await app.inject({ url: '/api/me', cookies })).statusCode, 401);
  await app.close();
});

test('HTTP: dev-login is not mounted unless enabled; OAuth state is enforced', async () => {
  const { store, svc } = setup();
  const app = await buildServer({ ...config, devLogin: false }, store, null, svc);
  assert.equal((await app.inject('/dev-login?id=1')).statusCode, 404);
  const r = await app.inject('/auth/callback?code=abc&state=forged');
  assert.equal(r.statusCode, 400);
  await app.close();
});

test('leaderboard text: crown for winner, grouped by score, streak banner', () => {
  const mk = (id: string, label: string, won: boolean) => ({ game: { user_id: id } as any, won, label });
  const txt = formatText([mk('1', '2/6', true), mk('2', '6/6', true), mk('3', '6/6', true)], 23, 'yesterday', 'https://w.test');
  assert.match(txt, /23 day streak/);
  assert.match(txt, /👑 2\/6: <@1>\n6\/6: <@2> <@3>/);
  assert.match(txt, /\[Play now!\]\(https:\/\/w\.test\)/);
  assert.doesNotMatch(formatText([mk('1', 'X/6', false)], 1, 'yesterday', 'u'), /👑|streak/);
});

test('HTTP: static web app is served, and path traversal is refused', async () => {
  const { store, svc } = setup();
  const app = await buildServer({ ...config, devLogin: false }, store, null, svc);
  for (const [url, type] of [['/', 'text/html'], ['/app.js', 'javascript'], ['/style.css', 'text/css']] as const) {
    const r = await app.inject(url);
    assert.equal(r.statusCode, 200, url); assert.match(String(r.headers['content-type']), new RegExp(type));
  }
  for (const evil of ['/../package.json', '/%2e%2e/package.json', '/..%2fsrc/config.ts', '/.env']) {
    const r = await app.inject(evil);
    assert.notEqual(r.statusCode, 200, `must not serve ${evil}`);
    assert.doesNotMatch(r.body, /"name": "fluxer-wordle"|botToken/);
  }
  await app.close();
});
