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
  allowedWordsPath: env.ALLOWED_WORDS_PATH ?? './data/allowed.txt',
  /** Once a day, ask GitHub whether a newer release exists (log + `!wordle status` only). UPDATE_CHECK=off disables it. */
  updateCheck: !['off', 'false', '0', 'no'].includes((env.UPDATE_CHECK ?? '').toLowerCase()),
  /** GitHub "owner/name" to check. Defaults to the repository in package.json; forks can point at their own. */
  updateRepo: env.UPDATE_CHECK_REPO ?? '',
  /** Enables /dev-login. Never enable on a real deployment. */
  devLogin: env.DEV_LOGIN === '1',
};
export type Config = typeof config;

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
  if (c.devLogin && !isLocalUrl(c.publicUrl)) {
    problems.push('DEV_LOGIN=1 lets anyone sign in as anyone, so it only works when PUBLIC_URL is localhost. Remove it from .env');
  }
  return problems;
}
