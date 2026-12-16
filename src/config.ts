const env = process.env;
const trim = (s: string) => s.replace(/\/+$/, '');

const botToken = env.FLUXER_BOT_TOKEN ?? '';
const publicUrl = trim(env.PUBLIC_URL ?? 'http://localhost:3000');

export const config = {
  instanceUrl: trim(env.FLUXER_INSTANCE ?? ''),
  botToken,
  clientId: env.FLUXER_CLIENT_ID ?? botToken.split('.')[0] ?? '',
  clientSecret: env.FLUXER_CLIENT_SECRET ?? '',
  publicUrl,
  secureCookies: publicUrl.startsWith('https://'),
  port: Number(env.PORT ?? 3000),
  host: env.HOST ?? '0.0.0.0',
  dbPath: env.DB_PATH ?? './data/wordle.db',
  /** Timezone that defines when a new puzzle starts (NYT uses each player's local day; one shared zone keeps leaderboards consistent). */
  puzzleTimezone: env.PUZZLE_TIMEZONE ?? 'America/New_York',
  defaultPostTime: env.DEFAULT_POST_TIME ?? '08:30',
  prefix: env.COMMAND_PREFIX ?? '!',
  adminUserIds: (env.ADMIN_USER_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  nytUrl: trim(env.NYT_URL ?? 'https://www.nytimes.com/svc/wordle/v2'),
  allowedWordsPath: env.ALLOWED_WORDS_PATH ?? './data/allowed.txt',
  /** Enables /dev-login. Never enable on a real deployment. */
  devLogin: env.DEV_LOGIN === '1',
};

export function validateConfig(): string[] {
  const missing: string[] = [];
  if (!config.instanceUrl) missing.push('FLUXER_INSTANCE');
  if (!config.botToken) missing.push('FLUXER_BOT_TOKEN');
  if (!config.clientSecret) missing.push('FLUXER_CLIENT_SECRET');
  if (!env.PUBLIC_URL) missing.push('PUBLIC_URL');
  return missing;
}
export type Config = typeof config;
