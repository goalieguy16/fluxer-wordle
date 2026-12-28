import { config, configWarnings, validateConfig } from './config.js';
import { Store } from './db.js';
import { NytClient } from './nyt.js';
import { GameService, loadWordList } from './service.js';
import { discover, createFluxer, type Discovery, type Ctx } from './fluxer.js';
import { buildServer } from './web/server.js';
import { registerBot } from './bot.js';
import { startScheduler } from './scheduler.js';
import { postFinish } from './livepost.js';
import { readPackageInfo } from './version.js';
import { UpdateChecker } from './update.js';
import { addDays, localDate } from './dates.js';
import { runBackup } from './backup.js';

const problems = validateConfig();
if (problems.length) { console.error(`Fix these settings in .env:\n  - ${problems.join('\n  - ')}`); process.exit(1); }
for (const w of configWarnings()) console.warn(`[config] ${w}`);

const store = new Store(config.dbPath);
const nyt = new NytClient(store, config.nytUrl);
const allowed = loadWordList(config.allowedWordsPath);
console.log(`[init] ${allowed.size} allowed guesses loaded`);
const game = new GameService(store, nyt, allowed, config.puzzleTimezone);

// Discovery can fail if the instance is still booting; keep retrying in the background so the process doesn't exit.
let disc: Discovery | null = null;
for (let attempt = 1; !disc; attempt++) {
  try { disc = await discover(config.instanceUrl); }
  catch (e) {
    console.error(`[init] discovery attempt ${attempt} failed:`, (e as Error).message);
    if (attempt >= 5) { console.error('[init] giving up; check FLUXER_INSTANCE'); process.exit(1); }
    await new Promise((r) => setTimeout(r, 3000 * attempt));
  }
}
console.log(`[init] Fluxer ${disc.version} at ${config.instanceUrl}`);

const app = await buildServer(config, store, disc, game);
await app.listen({ port: config.port, host: config.host });
console.log(`[web] listening on :${config.port}, public URL ${config.publicUrl}`);

const { gateway, client, api } = createFluxer(config, disc);
const ctx: Ctx = { cfg: config, disc, api };
const pkg = readPackageInfo();
const updates = new UpdateChecker({ current: pkg.version, repo: config.updateRepo || pkg.repo, enabled: config.updateCheck });
const stopUpdates = updates.start();
console.log(`[init] fluxer-wordle v${pkg.version}${config.updateCheck ? '' : ' (update check off)'}`);
registerBot(ctx, client, store, nyt, config.puzzleTimezone, updates);
// Post a result card the moment someone finishes (never blocks the player's HTTP request).
game.onFinish = (e) => {
  postFinish(ctx, store, e)
    .then((n) => console.log(`[livepost] ${e.userId} ${e.date} ${e.status}: posted to ${n} communit${n === 1 ? 'y' : 'ies'}`))
    .catch((err) => console.error('[livepost] failed:', err));
};
await gateway.connect();
console.log('[bot] connecting to gateway…');
const stopScheduler = startScheduler(ctx, store);

// Keep today's puzzle cached and expired sessions tidy. Errors are logged, never thrown: an unhandled rejection
// from a timer would take the whole process (web app + bot) down.
const maintenance = async () => {
  const today = localDate(config.puzzleTimezone);
  try { await nyt.prefetch(today, config.prefetchDays, addDays); } catch (e) { console.error('[maint] puzzle prefetch failed:', e); }
  try { store.purgeSessions(); } catch (e) { console.error('[maint] session cleanup failed:', e); }
  try {
    const b = runBackup(store, config.backupDir, config.backupKeep, today);
    if (b.created) console.log(`[backup] wrote ${b.created}${b.removed.length ? ` and removed ${b.removed.length} old backup(s)` : ''}`);
  } catch (e) { console.error('[backup] failed:', e); }
};
void maintenance();
const maintTimer = setInterval(maintenance, 60 * 60_000);

const shutdown = async (sig: string) => {
  console.log(`[init] ${sig}, shutting down`);
  stopScheduler(); stopUpdates(); clearInterval(maintTimer);
  try { await gateway.destroy(); } catch {}
  await app.close(); store.close(); process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
