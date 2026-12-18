import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.js';
import { NytClient } from '../src/nyt.js';
import { GameService } from '../src/service.js';

// Node handles one request at a time and node:sqlite is synchronous, so a guess's read-modify-write can't interleave
// with another. This test documents that guarantee so a future async change can't silently break it.
test('simultaneous guesses from one player never lose an update or double-fire the finish hook', async () => {
  const store = new Store(':memory:');
  const stub = (async () => new Response(JSON.stringify({ solution: 'ABOUT', days_since_launch: 1 }))) as unknown as typeof fetch;
  const words = new Set(['crane', 'slate', 'adieu', 'sound', 'audio', 'about', 'house']);
  const svc = new GameService(store, new NytClient(store, 'http://x', stub), words, 'America/New_York');
  store.upsertUser({ id: '1', username: 'racer' });
  const user = store.getUser('1')!;
  let finishes = 0; svc.onFinish = () => finishes++;
  const results = await Promise.allSettled(['crane', 'slate', 'adieu', 'sound', 'audio', 'about', 'about', 'house'].map((w) => svc.guess(user, w)));
  const accepted = results.filter((r) => r.status === 'fulfilled').length;
  const game = store.getGame('1', svc.today())!;
  assert.equal(game.guesses.length, accepted, 'every accepted guess was stored');
  assert.equal(game.status, 'won');
  assert.equal(finishes, 1);
});
