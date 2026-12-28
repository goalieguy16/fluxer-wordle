import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/db.js';
import { runBackup } from '../src/backup.js';
import { NytClient } from '../src/nyt.js';
import { addDays } from '../src/dates.js';

const tmp = () => mkdtempSync(path.join(tmpdir(), 'wordle-ops-'));

test('backup: writes a real, openable copy containing the data; one per day; prunes to the newest N', () => {
  const dir = tmp(), live = path.join(dir, 'live.db');
  const store = new Store(live);
  store.upsertUser({ id: '1', username: 'alice' }); store.createGame('1', '2026-12-01');
  const out = path.join(dir, 'backups');
  const first = runBackup(store, out, 3, '2026-12-26');
  assert.equal(first.created, path.join(out, 'wordle-2026-12-26.db'));
  const copy = new Store(first.created!);                       // opens as a normal database...
  assert.equal(copy.getUser('1')!.username, 'alice'); assert.ok(copy.getGame('1', '2026-12-01'));   // ...with the data in it
  copy.close();
  assert.equal(runBackup(store, out, 3, '2026-12-26').created, null, 'a second run on the same day does nothing');
  store.upsertUser({ id: '2', username: 'bob' });
  for (const d of ['2026-12-27', '2026-12-28', '2026-12-29']) runBackup(store, out, 3, d);
  assert.deepEqual(readdirSync(out).sort(), ['wordle-2026-12-27.db', 'wordle-2026-12-28.db', 'wordle-2026-12-29.db'], 'only the newest 3 remain');
  assert.equal(new Store(path.join(out, 'wordle-2026-12-29.db')).getUser('2')!.username, 'bob', 'later backups include later data');
  store.close();
});

test('backup: BACKUP_KEEP=0 is off; leftover temp files and unrelated files are left alone or cleaned safely', () => {
  const dir = tmp(), store = new Store(':memory:'), out = path.join(dir, 'b');
  assert.deepEqual(runBackup(store, out, 0, '2026-12-26'), { created: null, removed: [] });
  assert.equal(existsSync(out), false, 'nothing is created when backups are off');
  const store2 = new Store(path.join(dir, 'live.db'));
  runBackup(store2, out, 2, '2026-12-01');
  writeFileSync(path.join(out, 'notes.txt'), 'mine'); writeFileSync(path.join(out, 'wordle-2026-12-02.db.tmp'), 'half-written');
  const r = runBackup(store2, out, 2, '2026-12-02');
  assert.ok(r.created); assert.ok(existsSync(path.join(out, 'notes.txt')), 'unrelated files are never deleted');
  assert.equal(new Store(r.created!).db.prepare('PRAGMA integrity_check').get()!['integrity_check' as never], 'ok');
});

test('upgrade safety net: an older database is copied aside before it is migrated, and the copy stays in the old layout', () => {
  const file = path.join(tmp(), 'wordle.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE users(id TEXT PRIMARY KEY, username TEXT NOT NULL, global_name TEXT, avatar TEXT, updated_at INTEGER NOT NULL);
    CREATE TABLE games(user_id TEXT NOT NULL, puzzle_date TEXT NOT NULL, guesses TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'playing', started_at INTEGER NOT NULL, finished_at INTEGER, PRIMARY KEY(user_id, puzzle_date));
    CREATE TABLE guilds(id TEXT PRIMARY KEY, channel_id TEXT, timezone TEXT NOT NULL, post_time TEXT NOT NULL, updated_at INTEGER NOT NULL, live_posts INTEGER NOT NULL DEFAULT 1, mention_mode TEXT NOT NULL DEFAULT 'quiet');
    INSERT INTO users VALUES('1','keep-me',NULL,NULL,1); PRAGMA user_version = 3;`);
  old.close();
  new Store(file).close();
  const saved = `${file}.pre-migration-v3`;
  assert.ok(existsSync(saved), 'safety copy exists');
  const c = new DatabaseSync(saved);
  assert.equal((c.prepare('PRAGMA user_version').get() as any).user_version, 3);
  assert.equal((c.prepare("SELECT username FROM users").get() as any).username, 'keep-me');
  assert.equal(c.prepare("SELECT name FROM pragma_table_info('games') WHERE name='hard_mode'").all().length, 0, 'the copy is the pre-upgrade layout');
  c.close();
  new Store(file).close();                                            // reopening an up-to-date database makes no new copies
  assert.deepEqual(readdirSync(path.dirname(file)).filter((f) => f.includes('pre-migration')), ['wordle.db.pre-migration-v3']);
});

test('a brand-new database makes no safety copy', () => {
  const file = path.join(tmp(), 'new.db'); new Store(file).close();
  assert.deepEqual(readdirSync(path.dirname(file)).filter((f) => f.includes('pre-migration')), []);
});

test('prefetch: stores today and the next days, tolerates days that are not published yet, and is quiet about it', async () => {
  const store = new Store(':memory:'); const asked: string[] = [];
  const published = new Set(['2026-12-26', '2026-12-27']);               // the day after tomorrow is not out yet
  const f = (async (url: string) => {
    const d = String(url).match(/(\d{4}-\d{2}-\d{2})\.json/)![1]!; asked.push(d);
    return published.has(d) ? new Response(JSON.stringify({ solution: 'ABOUT', days_since_launch: 1 })) : new Response('nope', { status: 404 });
  }) as unknown as typeof fetch;
  const logged: unknown[][] = []; const orig = console.error; console.error = (...a: unknown[]) => { logged.push(a); };
  try {
    const nyt = new NytClient(store, 'http://x', f);
    assert.equal(await nyt.prefetch('2026-12-26', 2, addDays), 2);
    assert.ok(store.getPuzzle('2026-12-26') && store.getPuzzle('2026-12-27') && !store.getPuzzle('2026-12-28'));
    assert.equal(logged.length, 0, 'a not-yet-published future day must not be logged as an error');
    asked.length = 0; await new NytClient(store, 'http://x', f).prefetch('2026-12-26', 2, addDays); // the next hourly run (the 30 s failure backoff has long passed)
    assert.deepEqual(asked, ['2026-12-28'], 'already-stored days are not fetched again');
    // a failure for TODAY is still reported
    await new NytClient(new Store(':memory:'), 'http://x', f).prefetch('2026-12-30', 0, addDays);
    assert.equal(logged.length, 1);
  } finally { console.error = orig; }
  assert.equal(await new NytClient(store, 'http://x', f).prefetch('2026-12-26', 0, addDays), 0, 'prefetch off (0 days) fetches only today, if missing');
});
