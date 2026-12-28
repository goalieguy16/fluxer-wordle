import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.js';
import { NytClient } from '../src/nyt.js';
import { GameService, GameError, type FinishEvent } from '../src/service.js';
import { formatText } from '../src/leaderboard.js';
import { finishText } from '../src/livepost.js';

const TZ = 'America/New_York';
// Answer is ABOUT. "alert" reveals A (green, position 1) and T (green, position 5).
const WORDS = new Set(['alert', 'about', 'boast', 'crane', 'abbot', 'adult']);
const stub = (async () => new Response(JSON.stringify({ solution: 'ABOUT', days_since_launch: 2014 }))) as unknown as typeof fetch;
function setup() {
  const store = new Store(':memory:');
  const svc = new GameService(store, new NytClient(store, 'http://x', stub), WORDS, TZ);
  store.upsertUser({ id: '1', username: 'p' });
  return { store, svc, user: store.getUser('1')! };
}
const code = (p: Promise<unknown>) => p.then(() => 'accepted', (e) => (e instanceof GameError ? e.code : `unexpected: ${e}`));

test('hard mode chosen on the first guess is remembered by the server and enforced from then on', async () => {
  const { svc, user } = setup();
  const v1 = await svc.guess(user, 'alert', true);
  assert.equal(v1.hardMode, true);
  assert.equal(await code(svc.guess(user, 'boast', true)), 'hard_mode');       // A moved: illegal
  assert.equal((await svc.getState(user)).hardMode, true, 'a reload (or another device) sees that the game is in hard mode');
});

test('a crafted request cannot slip an illegal guess past hard mode: leaving the flag out means leaving hard mode', async () => {
  const { svc, user } = setup();
  await svc.guess(user, 'alert', true);
  const v = await svc.guess(user, 'boast', false);                              // the "bypass"
  assert.equal(v.hardMode, false, 'the game is no longer a hard-mode game');
  assert.equal(await code(svc.guess(user, 'abbot', true)), 'accepted', 'and it cannot be switched back on');
  assert.equal((await svc.getState(user)).hardMode, false);
});

test('hard mode cannot be turned on in the middle of a game', async () => {
  const { svc, user } = setup();
  await svc.guess(user, 'alert', false);
  assert.equal(await code(svc.guess(user, 'boast', true)), 'accepted', 'the flag is ignored, so no enforcement and no hard mode');
  assert.equal((await svc.getState(user)).hardMode, false);
});

test('the shared result carries NYT-style "*" only for a game that stayed in hard mode to the end', async () => {
  const a = setup(); await a.svc.guess(a.user, 'alert', true);
  const won = await a.svc.guess(a.user, 'about', true);
  assert.match(won.share!, /^Wordle 2,014 2\/6\*\n/);
  const b = setup(); await b.svc.guess(b.user, 'alert', true);
  const bypassed = await b.svc.guess(b.user, 'about', false);
  assert.match(bypassed.share!, /^Wordle 2,014 2\/6\n/, 'switching it off drops the asterisk');
  const c = setup(); await c.svc.guess(c.user, 'alert', false);
  assert.match((await c.svc.guess(c.user, 'about', false)).share!, /2\/6\n/);
});

test('the finish event and chat posts mention hard mode; plain games read exactly as before', async () => {
  const { svc, user } = setup(); const events: FinishEvent[] = []; svc.onFinish = (e) => events.push(e);
  await svc.guess(user, 'alert', true); await svc.guess(user, 'about', true);
  assert.equal(events[0]!.hard, true);
  assert.match(finishText('7', 2014, 'won', 2, true), /^🎉 <@7> solved Wordle No\. 2014 in 2\/6 on Hard Mode: Magnificent!$/);
  assert.match(finishText('7', 2014, 'won', 2), /^🎉 <@7> solved Wordle No\. 2014 in 2\/6: Magnificent!$/);
  const entry = (id: string, hard: number) => ({ game: { user_id: id, hard_mode: hard } as any, won: true, label: '4/6' });
  const recap = formatText([entry('1', 1), entry('2', 0)], 0, 'yesterday', 'https://w.test');
  assert.match(recap, /4\/6: <@1>\* <@2>\n\* played on Hard Mode/);
  assert.doesNotMatch(formatText([entry('2', 0)], 0, 'yesterday', 'u'), /Hard Mode|\*/);
});
