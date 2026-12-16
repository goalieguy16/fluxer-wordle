// Local dev server: stubbed NYT answer ("about") + /dev-login, so you can play the web app with no Fluxer or NYT access.
// Run:  npm run dev-server   then open http://127.0.0.1:3055/dev-login?id=1&name=Me
import { Store } from '../src/db.js';
import { NytClient } from '../src/nyt.js';
import { GameService, loadWordList } from '../src/service.js';
import { buildServer } from '../src/web/server.js';
import { config } from '../src/config.js';
const store = new Store(':memory:');
const stub = (async () => new Response(JSON.stringify({ solution: 'ABOUT', days_since_launch: 1995 }))) as unknown as typeof fetch;
const svc = new GameService(store, new NytClient(store, 'http://stub', stub), loadWordList('./data/allowed.txt'), 'America/New_York');
const app = await buildServer({ ...config, devLogin: true }, store, null, svc);
await app.listen({ port: 3055, host: '127.0.0.1' });
console.log('Dev server on http://127.0.0.1:3055/dev-login?id=1&name=Me  (stub answer: ABOUT)');
