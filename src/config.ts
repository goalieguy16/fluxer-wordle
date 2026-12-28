import { existsSync } from 'node:fs';
import { isValidHM, isValidTimezone } from './dates.js';

const env = process.env;
const trim = (s: string) => s.replace(/\/+$/, '');

const botToken = env.FLUXER_BOT_TOKEN ?? '';
const publicUrl = trim(env.PUBLIC_URL ?? 'http://localhost:3000');

/** TRUST_PROXY: "true"/"false", or a comma list of IPs/CIDRs (also accepts loopback, linklocal, uniquelocal). */
function parseTrustProxy(v: string | undefined): boolean | string {
  if (v === undefined || v.trim() === '') return 'loopback,linklocal,uniquelocal';
  if (v === 'true') return true;
  if (v === 'false') return false;
  return v;
}

export const config = {
  instanceUrl: trim(env.FLUXER_INSTANCE ?? ''),
  botToken,
  clientId: env.FLUXER_CLIENT_ID ?? botToken.split('.')[0] ?? '',
  clientSecret: env.FLUXER_CLIENT_SECRET ?? '',
  publicUrl,
  secureCookies: publicUrl.startsWith('https://'),
  port: Number(env.PORT ?? 3000),
  host: env.HOST ?? '0.0.0.0',
  /**
   * Which peers may set X-Forwarded-* headers. Default: this machine and private networks, i.e. a reverse proxy on the
   * same box, in Docker, or on the LAN. Random internet clients can't spoof their IP if the port is ever exposed.
   */
  trustProxy: parseTrustProxy(env.TRUST_PROXY),
  dbPath: env.DB_PATH ?? './data/wordle.db',
  /** Timezone that defines when a new puzzle starts (NYT uses each player's local day; one shared zone keeps leaderboards consistent). */
  puzzleTimezone: env.PUZZLE_TIMEZONE ?? 'America/New_York',
  defaultPostTime: env.DEFAULT_POST_TIME ?? '08:30',
  prefix: env.COMMAND_PREFIX ?? '!',
  adminUserIds: (env.ADMIN_USER_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  nytUrl: trim(env.NYT_URL ?? 'https://www.nytimes.com/svc/wordle/v2'),
  /** Bundled assets live in ./assets (read-only); ./data is only for the live database and backups. */
  allowedWordsPath: env.ALLOWED_WORDS_PATH ?? './assets/allowed.txt',
  fontPath: env.FONT_PATH ?? './assets/fonts/Inter.ttf',
  /** Fetch this many upcoming days' puzzles ahead of time, to ride out short NYT outages and make midnight instant. 0 = off. */
  prefetchDays: Number(env.PREFETCH_DAYS ?? 2),
  /** Daily database backups (SQLite VACUUM INTO): where to put them and how many to keep. BACKUP_KEEP=0 turns them off. */
  backupDir: env.BACKUP_DIR ?? './data/backups',
  backupKeep: Number(env.BACKUP_KEEP ?? 14),
  /** In-memory request limits on the web API. RATE_LIMIT=off disables them. */
  rateLimit: !['off', 'false', '0', 'no'].includes((env.RATE_LIMIT ?? '').toLowerCase()),
  /** Once a day, ask GitHub whether a newer release exists (log + `!wordle status` only). UPDATE_CHECK=off disables it. */
  updateCheck: !['off', 'false', '0', 'no'].includes((env.UPDATE_CHECK ?? '').toLowerCase()),
  /** GitHub "owner/name" to check. Defaults to the repository in package.json; forks can point at their own. */
  updateRepo: env.UPDATE_CHECK_REPO ?? '',
  /** Enables /dev-login. Never enable on a real deployment. */
  devLogin: env.DEV_LOGIN === '1',
};
export type Config = typeof config;

export function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]' || host.startsWith('127.');
}

export function isLocalUrl(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return h === 'localhost' || h.endsWith('.localhost') || h === '127.0.0.1' || h === '[::1]';
  } catch { return false; }
}

/** Returns a human-readable problem for every bad setting (empty = good to go). */
export function validateConfig(c: Config = config, rawEnv: NodeJS.ProcessEnv = env): string[] {
  const problems: string[] = [];
  if (!c.instanceUrl) problems.push('FLUXER_INSTANCE is missing');
  if (!c.botToken) problems.push('FLUXER_BOT_TOKEN is missing');
  if (!c.clientSecret) problems.push('FLUXER_CLIENT_SECRET is missing');
  if (!rawEnv.PUBLIC_URL) problems.push('PUBLIC_URL is missing');
  if (!isValidTimezone(c.puzzleTimezone)) problems.push(`PUZZLE_TIMEZONE "${c.puzzleTimezone}" is not an IANA timezone (e.g. America/New_York)`);
  // The scheduler compares "HH:MM" strings, so "8:30" would silently mean the leaderboard never posts.
  if (!isValidHM(c.defaultPostTime)) problems.push(`DEFAULT_POST_TIME "${c.defaultPostTime}" must be 24-hour HH:MM with a leading zero (e.g. 08:30)`);
  if (!Number.isInteger(c.port) || c.port < 1 || c.port > 65535) problems.push(`PORT "${rawEnv.PORT}" is not a valid port number`);
  if (c.updateRepo && !/^[\w.-]+\/[\w.-]+$/.test(c.updateRepo)) problems.push(`UPDATE_CHECK_REPO "${c.updateRepo}" must look like owner/name`);
  if (!Number.isInteger(c.prefetchDays) || c.prefetchDays < 0 || c.prefetchDays > 7) problems.push(`PREFETCH_DAYS "${rawEnv.PREFETCH_DAYS}" must be a whole number from 0 to 7`);
  if (!Number.isInteger(c.backupKeep) || c.backupKeep < 0 || c.backupKeep > 365) problems.push(`BACKUP_KEEP "${rawEnv.BACKUP_KEEP}" must be a whole number from 0 (off) to 365`);
  if (!existsSync(c.allowedWordsPath)) problems.push(`The valid-guess list was not found at ${c.allowedWordsPath}. (Since v1.2.0 it lives in ./assets/allowed.txt. If your .env sets ALLOWED_WORDS_PATH to ./data/allowed.txt, remove or update it.)`);
  if (c.devLogin && !isLoopbackHost(c.host)) {
    problems.push(`DEV_LOGIN=1 would expose /dev-login to your network because HOST is ${c.host}. Set HOST=127.0.0.1 as well, or remove DEV_LOGIN`);
  }
  if (c.devLogin && !isLocalUrl(c.publicUrl)) {
    problems.push('DEV_LOGIN=1 lets anyone sign in as anyone, so it only works when PUBLIC_URL is localhost. Remove it from .env');
  }
  return problems;
}

/** Things worth telling the operator about that should not stop the app from starting. */
export function configWarnings(c: Config = config): string[] {
  const w: string[] = [];
  if (!existsSync(c.fontPath)) w.push(`Font not found at ${c.fontPath}: leaderboard images will have no text. (Since v1.2.0 it lives in ./assets/fonts. If .env sets FONT_PATH to ./data/fonts/..., update it.)`);
  return w;
}
