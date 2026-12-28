// Local dev server: stubbed NYT answer ("about") + /dev-login, so you can play the web app with no Fluxer or NYT access.
// Run:  npm run dev-server   then open http://127.0.0.1:3055/dev-login?id=1&name=Me
import { Store } from '../src/db.js';
import { NytClient } from '../src/nyt.js';
import { GameService, loadWordList } from '../src/service.js';
import { buildServer } from '../src/web/server.js';
import { config } from '../src/config.js';
const store = new Store(':memory:');
// Puzzle numbers count up from #2013 on 2026-12-23, like the real thing.
const stub = (async (url: string) => {
  const d = String(url).match(/(\d{4}-\d{2}-\d{2})\.json/)![1]!;
  return new Response(JSON.stringify({ solution: 'ABOUT', days_since_launch: 2013 + Math.round((Date.parse(d) - Date.parse('2026-12-23')) / 864e5) }));
}) as unknown as typeof fetch;
const svc = new GameService(store, new NytClient(store, 'http://stub', stub), loadWordList('./assets/allowed.txt'), 'America/New_York');
const app = await buildServer({ ...config, devLogin: true }, store, null, svc);
await app.listen({ port: 3055, host: '127.0.0.1' });
console.log('Dev server on http://127.0.0.1:3055/dev-login?id=1&name=Me  (stub answer: ABOUT)');
