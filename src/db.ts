import { DatabaseSync } from 'node:sqlite';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';
import type { HistoryRow } from './stats.js';

export interface UserRow { id: string; username: string; global_name: string | null; avatar: string | null; updated_at: number; opted_out: number }
export interface PuzzleRow { date: string; puzzle_no: number; solution: string; fetched_at: number }
export interface GameRow { user_id: string; puzzle_date: string; guesses: string[]; status: 'playing' | 'won' | 'lost'; started_at: number; finished_at: number | null; hard_mode: number }
export type MentionMode = 'quiet' | 'ping';
export interface GuildRow { id: string; channel_id: string | null; timezone: string; post_time: string; live_posts: number; mention_mode: MentionMode }

const SCHEMA = `
CREATE TABLE users(id TEXT PRIMARY KEY, username TEXT NOT NULL, global_name TEXT, avatar TEXT, updated_at INTEGER NOT NULL);
CREATE TABLE sessions(id_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL);
CREATE TABLE puzzles(date TEXT PRIMARY KEY, puzzle_no INTEGER NOT NULL, solution TEXT NOT NULL, fetched_at INTEGER NOT NULL);
CREATE TABLE games(
  user_id TEXT NOT NULL, puzzle_date TEXT NOT NULL, guesses TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'playing', started_at INTEGER NOT NULL, finished_at INTEGER,
  PRIMARY KEY(user_id, puzzle_date));
CREATE INDEX games_by_date ON games(puzzle_date, status);
CREATE TABLE guilds(id TEXT PRIMARY KEY, channel_id TEXT, timezone TEXT NOT NULL, post_time TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE guild_players(guild_id TEXT NOT NULL, user_id TEXT NOT NULL, is_member INTEGER NOT NULL, checked_at INTEGER NOT NULL, PRIMARY KEY(guild_id, user_id));
CREATE TABLE posts(guild_id TEXT NOT NULL, puzzle_date TEXT NOT NULL, message_id TEXT, posted_at INTEGER NOT NULL, PRIMARY KEY(guild_id, puzzle_date));
`;

const SCHEMA_VERSION = 4;

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export class Store {
  readonly db: DatabaseSync;
  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    // Before upgrading an existing database to a newer layout, keep a copy of it exactly as it was.
    const existing = path !== ':memory:' && existsSync(path) ? path : null;
    if (existing) {
      const probe = new DatabaseSync(existing, { readOnly: true });
      const before = (probe.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
      probe.close();
      if (before >= 1 && before < SCHEMA_VERSION) copyFileSync(existing, `${existing}.pre-migration-v${before}`);
    }
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    const v = (this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    if (v < 1) { this.db.exec(SCHEMA); this.db.exec('PRAGMA user_version = 1'); }
    if (v < 2) { // v2: per-community switch for the "post when someone finishes" messages (on by default)
      this.db.exec('ALTER TABLE guilds ADD COLUMN live_posts INTEGER NOT NULL DEFAULT 1');
      this.db.exec('PRAGMA user_version = 2');
    }
    if (v < 3) { // v3: how mentions in the bot's posts behave: 'quiet' (no notification) or 'ping' (names show in push, player is notified)
      this.db.exec("ALTER TABLE guilds ADD COLUMN mention_mode TEXT NOT NULL DEFAULT 'quiet'");
      this.db.exec('PRAGMA user_version = 3');
    }
    if (v < 4) { // v4: hard mode is remembered per game by the server; players can opt out of being shown in chat
      this.db.exec('ALTER TABLE games ADD COLUMN hard_mode INTEGER NOT NULL DEFAULT 0');
      this.db.exec('ALTER TABLE users ADD COLUMN opted_out INTEGER NOT NULL DEFAULT 0');
      this.db.exec('PRAGMA user_version = 4');
    }
  }
  close() { this.db.close(); }

  /** Writes a consistent copy of the whole database to `file` (which must not exist yet). */
  backupTo(file: string) { this.db.prepare('VACUUM INTO ?').run(file); }

  // ---- users & sessions
  upsertUser(u: { id: string; username: string; global_name?: string | null; avatar?: string | null }) {
    this.db.prepare(`INSERT INTO users(id,username,global_name,avatar,updated_at) VALUES(?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET username=excluded.username, global_name=excluded.global_name, avatar=excluded.avatar, updated_at=excluded.updated_at`)
      .run(u.id, u.username, u.global_name ?? null, u.avatar ?? null, Date.now());
  }
  getUser(id: string): UserRow | undefined {
    return this.db.prepare('SELECT * FROM users WHERE id=?').get(id) as UserRow | undefined;
  }
  /** Players who opt out are never shown by the bot (result cards, recaps, other people's `!wordle stats`). */
  setOptOut(u: { id: string; username: string; global_name?: string | null; avatar?: string | null }, optedOut: boolean) {
    this.upsertUser(u);
    this.db.prepare('UPDATE users SET opted_out=? WHERE id=?').run(optedOut ? 1 : 0, u.id);
  }
  isOptedOut(userId: string): boolean {
    return !!(this.db.prepare('SELECT opted_out FROM users WHERE id=?').get(userId) as { opted_out: number } | undefined)?.opted_out;
  }
  /** How many rows exist about a player, per table (used for the dry run of the delete command). */
  userFootprint(userId: string): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [table, col] of [['users', 'id'], ['games', 'user_id'], ['sessions', 'user_id'], ['guild_players', 'user_id']] as const) {
      out[table] = Number((this.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${col}=?`).get(userId) as { n: number }).n);
    }
    return out;
  }
  /** Removes everything stored about a player. Returns how many rows went from each table. */
  deleteUser(userId: string): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [table, col] of [['sessions', 'user_id'], ['games', 'user_id'], ['guild_players', 'user_id'], ['users', 'id']] as const) {
      out[table] = Number(this.db.prepare(`DELETE FROM ${table} WHERE ${col}=?`).run(userId).changes);
    }
    return out;
  }
  createSession(token: string, userId: string, ttlMs: number) {
    this.db.prepare('INSERT INTO sessions(id_hash,user_id,expires_at) VALUES(?,?,?)').run(sha256(token), userId, Date.now() + ttlMs);
  }
  getSessionUser(token: string): UserRow | undefined {
    return this.db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id_hash=? AND s.expires_at>?`)
      .get(sha256(token), Date.now()) as UserRow | undefined;
  }
  deleteSession(token: string) { this.db.prepare('DELETE FROM sessions WHERE id_hash=?').run(sha256(token)); }
  purgeSessions() { this.db.prepare('DELETE FROM sessions WHERE expires_at<?').run(Date.now()); }

  // ---- puzzles
  getPuzzle(date: string): PuzzleRow | undefined {
    return this.db.prepare('SELECT * FROM puzzles WHERE date=?').get(date) as PuzzleRow | undefined;
  }
  savePuzzle(p: { date: string; puzzle_no: number; solution: string }) {
    this.db.prepare('INSERT OR REPLACE INTO puzzles(date,puzzle_no,solution,fetched_at) VALUES(?,?,?,?)').run(p.date, p.puzzle_no, p.solution, Date.now());
  }

  // ---- games
  private toGame(r: any): GameRow { return { ...r, guesses: JSON.parse(r.guesses) } as GameRow; }
  getGame(userId: string, date: string): GameRow | undefined {
    const r = this.db.prepare('SELECT * FROM games WHERE user_id=? AND puzzle_date=?').get(userId, date);
    return r ? this.toGame(r) : undefined;
  }
  createGame(userId: string, date: string): GameRow {
    this.db.prepare('INSERT OR IGNORE INTO games(user_id,puzzle_date,started_at) VALUES(?,?,?)').run(userId, date, Date.now());
    return this.getGame(userId, date)!;
  }
  saveGame(userId: string, date: string, guesses: string[], status: GameRow['status'], hardMode = false) {
    this.db.prepare('UPDATE games SET guesses=?, status=?, finished_at=?, hard_mode=? WHERE user_id=? AND puzzle_date=?')
      .run(JSON.stringify(guesses), status, status === 'playing' ? null : Date.now(), hardMode ? 1 : 0, userId, date);
  }
  finishedGames(date: string): GameRow[] {
    return (this.db.prepare(`SELECT * FROM games WHERE puzzle_date=? AND status!='playing' ORDER BY finished_at`).all(date) as any[]).map((r) => this.toGame(r));
  }
  history(userId: string): HistoryRow[] {
    return (this.db.prepare(`SELECT puzzle_date, guesses, status FROM games WHERE user_id=? AND status!='playing'`).all(userId) as any[])
      .map((r) => ({ date: r.puzzle_date, won: r.status === 'won', guessCount: JSON.parse(r.guesses).length }));
  }

  // ---- guilds
  getGuild(id: string): GuildRow | undefined {
    return this.db.prepare('SELECT id,channel_id,timezone,post_time,live_posts,mention_mode FROM guilds WHERE id=?').get(id) as GuildRow | undefined;
  }
  listConfiguredGuilds(): GuildRow[] {
    return this.db.prepare('SELECT id,channel_id,timezone,post_time,live_posts,mention_mode FROM guilds WHERE channel_id IS NOT NULL').all() as unknown as GuildRow[];
  }
  upsertGuild(id: string, patch: Partial<Omit<GuildRow, 'id'>>, defaults: { timezone: string; post_time: string }) {
    const cur = this.getGuild(id) ?? { id, channel_id: null, ...defaults, live_posts: 1, mention_mode: 'quiet' as MentionMode };
    const next = { ...cur, ...patch };
    this.db.prepare(`INSERT INTO guilds(id,channel_id,timezone,post_time,live_posts,mention_mode,updated_at) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET channel_id=excluded.channel_id, timezone=excluded.timezone, post_time=excluded.post_time, live_posts=excluded.live_posts, mention_mode=excluded.mention_mode, updated_at=excluded.updated_at`)
      .run(id, next.channel_id, next.timezone, next.post_time, next.live_posts, next.mention_mode, Date.now());
  }
  getMemberCache(guildId: string, userId: string): { is_member: number; checked_at: number } | undefined {
    return this.db.prepare('SELECT is_member, checked_at FROM guild_players WHERE guild_id=? AND user_id=?').get(guildId, userId) as any;
  }
  setMember(guildId: string, userId: string, isMember: boolean) {
    this.db.prepare('INSERT OR REPLACE INTO guild_players(guild_id,user_id,is_member,checked_at) VALUES(?,?,?,?)').run(guildId, userId, isMember ? 1 : 0, Date.now());
  }
  /** Dates (newest first) on which at least one verified member of the guild finished a puzzle. */
  groupActiveDates(guildId: string): string[] {
    return (this.db.prepare(`SELECT DISTINCT g.puzzle_date AS d FROM games g
      JOIN guild_players p ON p.user_id=g.user_id AND p.guild_id=? AND p.is_member=1
      JOIN users u ON u.id=g.user_id AND u.opted_out=0
      WHERE g.status!='playing' ORDER BY d DESC`).all(guildId) as any[]).map((r) => r.d);
  }

  // ---- posts
  hasPosted(guildId: string, date: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM posts WHERE guild_id=? AND puzzle_date=?').get(guildId, date);
  }
  recordPost(guildId: string, date: string, messageId: string | null) {
    this.db.prepare('INSERT OR REPLACE INTO posts(guild_id,puzzle_date,message_id,posted_at) VALUES(?,?,?,?)').run(guildId, date, messageId, Date.now());
  }
}
