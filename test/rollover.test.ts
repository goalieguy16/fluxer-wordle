import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.js';
import { NytClient } from '../src/nyt.js';
import { GameService, GameError } from '../src/service.js';
import { buildServer } from '../src/web/server.js';
import { config } from '../src/config.js';
import { nextMidnightMs } from '../src/dates.js';

const TZ = 'America/New_York';
const WORDS = new Set(['crane', 'slate', 'hedge', 'quest', 'about']);
const SOLUTIONS: Record<string, string> = { '2026-12-23': 'HEDGE', '2026-12-24': 'ABOUT' };
const stub = (async (url: string) => {
  const d = String(url).match(/(\d{4}-\d{2}-\d{2})\.json/)![1]!;
  return new Response(JSON.stringify({ solution: SOLUTIONS[d], days_since_launch: d === '2026-12-23' ? 2013 : 2014 }));
}) as unknown as typeof fetch;

function setup(startIso = '2026-12-23T15:00:00Z') {
  const clock = { now: new Date(startIso) };
  const store = new Store(':memory:');
  const svc = new GameService(store, new NytClient(store, 'http://x', stub), WORDS, TZ, () => clock.now);
  store.upsertUser({ id: '9', username: 'me' });
  return { clock, store, svc, user: store.getUser('9')! };
}
const code = (p: Promise<unknown>) => p.then(() => 'accepted', (e) => (e instanceof GameError ? e.code : `unexpected: ${e}`));

test('a tab left open past midnight cannot put a guess into the new day (the reported bug)', async () => {
  const { clock, store, svc, user } = setup();
  const day1 = await svc.getState(user);
  assert.equal(day1.date, '2026-12-23');
  await svc.guess(user, 'crane', false, { date: day1.date, guesses: 0 });
  clock.now = new Date('2026-12-24T15:00:00Z');                                  // midnight passes while the tab stays open
  assert.equal(await code(svc.guess(user, 'hedge', false, { date: '2026-12-23', guesses: 1 })), 'wrong_day');
  assert.equal(store.getGame('9', '2026-12-24'), undefined, 'the stale guess must not create or touch today\'s game');
  assert.deepEqual(store.getGame('9', '2026-12-23')!.guesses, ['crane'], 'yesterday\'s game is untouched');
  const day2 = await svc.getState(user);                                          // what the reloaded tab shows
  assert.deepEqual([day2.date, day2.puzzleNo, day2.guesses.length], ['2026-12-24', 2014, 0]);
});

test('wrong_day is a 409 over HTTP and the answer never leaks in the error', async () => {
  const { store, svc, user } = setup();
  const app = await buildServer({ ...config, devLogin: true }, store, null, svc);
  const sid = (await app.inject('/dev-login?id=9&name=me')).cookies.find((c) => c.name === 'wsid')!.value;
  const cookies = { wsid: sid }; void user;
  const post = (payload: object) => app.inject({ method: 'POST', url: '/api/guess', cookies, payload });
  const stale = await post({ word: 'crane', date: '2020-01-01', guesses: 0 });
  assert.equal(stale.statusCode, 409); assert.deepEqual(stale.json(), { error: 'wrong_day' });
  assert.equal((await post({ word: 'crane', date: '2026-12-23', guesses: 0 })).statusCode, 200);
  const desync = await post({ word: 'slate', date: '2026-12-23', guesses: 0 });  // this tab still thinks it has 0 guesses
  assert.equal(desync.statusCode, 409); assert.deepEqual(desync.json(), { error: 'out_of_sync' });
  await app.close();
});

test('two tabs on the same day: the stale one is refused, then in sync after reloading', async () => {
  const { store, svc, user } = setup();
  await svc.getState(user);
  await svc.guess(user, 'crane', false, { date: '2026-12-23', guesses: 0 });      // tab B plays
  assert.equal(await code(svc.guess(user, 'slate', false, { date: '2026-12-23', guesses: 0 })), 'out_of_sync'); // tab A is behind
  assert.deepEqual(store.getGame('9', '2026-12-23')!.guesses, ['crane']);
  assert.equal(await code(svc.guess(user, 'slate', false, { date: '2026-12-23', guesses: 1 })), 'accepted');       // A after refreshing
});

test('clients that send no expectations keep working (older cached pages, other tools)', async () => {
  const { svc, user } = setup();
  assert.equal(await code(svc.guess(user, 'crane')), 'accepted');
  assert.equal(await code(svc.guess(user, 'slate', false, {})), 'accepted');
});

test('a finished game in another tab reports game_over, not a silent extra guess', async () => {
  const { svc, user } = setup();
  await svc.guess(user, 'hedge', false, { date: '2026-12-23', guesses: 0 });       // wins (answer is HEDGE)
  assert.equal(await code(svc.guess(user, 'crane', false, { date: '2026-12-23', guesses: 0 })), 'game_over');
});

test('nextPuzzleAt is the real next midnight, including 23- and 25-hour daylight-saving days', () => {
  const close = (got: number, iso: string) => assert.ok(Math.abs(got - Date.parse(iso)) <= 1000, `${new Date(got).toISOString()} vs ${iso}`);
  close(nextMidnightMs(TZ, new Date('2026-12-23T15:00:00Z')), '2026-12-24T05:00:00Z');   // ordinary winter day
  close(nextMidnightMs(TZ, new Date('2026-11-01T12:00:00Z')), '2026-11-02T05:00:00Z');   // clocks go back: a 25-hour day
  close(nextMidnightMs(TZ, new Date('2027-03-14T06:00:00Z')), '2027-03-15T04:00:00Z');   // clocks go forward: a 23-hour day
  close(nextMidnightMs('Asia/Tokyo', new Date('2026-12-23T12:00:00Z')), '2026-12-23T15:00:00Z');
  const { clock, svc, user } = setup();
  return svc.getState(user).then((v) => close(v.nextPuzzleAt, '2026-12-24T05:00:00Z')).then(() => void clock);
});
