import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import type { Config } from '../config.js';
import type { Store, UserRow } from '../db.js';
import type { Discovery } from '../fluxer.js';
import { GameError, type GameService } from '../service.js';
import { RateLimiter } from '../ratelimit.js';

const SESSION_COOKIE = 'wsid';
const SESSION_TTL = 30 * 86_400_000;
// Only our own scripts run, nothing can frame the page, and nothing is loaded from other origins.
// ('unsafe-inline' styles are needed for the guess-distribution bar widths and the error page.)
const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:",
  "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');

export async function buildServer(cfg: Config, store: Store, disc: Discovery | null, game: GameService, fetchImpl: typeof fetch = fetch) {
  const app = Fastify({ logger: { level: 'warn' }, trustProxy: cfg.trustProxy });
  await app.register(cookie);

  const cookieOpts = { httpOnly: true, sameSite: 'lax' as const, secure: cfg.secureCookies, path: '/' };
  const redirectUri = `${cfg.publicUrl}/auth/callback`;

  const userFrom = (req: FastifyRequest): UserRow | undefined => {
    const t = req.cookies[SESSION_COOKIE];
    return t ? store.getSessionUser(t) : undefined;
  };
  const startSession = (reply: FastifyReply, userId: string) => {
    const token = randomBytes(32).toString('hex');
    store.createSession(token, userId, SESSION_TTL);
    reply.setCookie(SESSION_COOKIE, token, { ...cookieOpts, maxAge: SESSION_TTL / 1000 });
  };

  app.addHook('onSend', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
    reply.header('Content-Security-Policy', CSP);
    reply.header('X-Frame-Options', 'DENY');
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
  });

  // Request limits. They are far above anything a real player does (a game is at most six guesses a day) and exist only to
  // stop a runaway script. Signed-in players are limited per account, everyone else per address.
  const limiters = cfg.rateLimit ? {
    guess: new RateLimiter(60, 60_000), api: new RateLimiter(120, 60_000),
    anon: new RateLimiter(60, 60_000), auth: new RateLimiter(60, 60_000),
  } : null;
  app.addHook('onRequest', async (req, reply) => {
    if (!limiters) return;
    const url = req.url.split('?')[0]!;
    const isApi = url.startsWith('/api/');
    let wait = 0;
    if (url === '/login' || url === '/auth/callback') wait = limiters.auth.take(`ip:${req.ip}`);
    else if (isApi) {
      const u = userFrom(req);
      wait = !u ? limiters.anon.take(`ip:${req.ip}`) : (url === '/api/guess' ? limiters.guess : limiters.api).take(`u:${u.id}`);
    }
    if (wait > 0) {
      reply.header('Retry-After', String(wait));
      return reply.code(429).type(isApi ? 'application/json' : 'text/html')
        .send(isApi ? { error: 'rate_limited' } : page('Slow down', 'Too many requests. Please wait a moment and try again.'));
    }
  });

  app.get('/healthz', async () => ({ ok: true }));

  // ---------- OAuth2 login (authorization code grant, identify scope only)
  app.get('/login', async (_req, reply) => {
    if (!disc) return reply.code(503).send('Fluxer instance not reachable yet. Try again shortly.');
    const state = randomBytes(16).toString('hex');
    reply.setCookie('oauth_state', state, { ...cookieOpts, maxAge: 600 });
    const u = new URL(`${disc.webapp}/oauth2/authorize`);
    u.search = new URLSearchParams({ response_type: 'code', client_id: cfg.clientId, redirect_uri: redirectUri, scope: 'identify', state }).toString();
    return reply.redirect(u.toString());
  });

  async function exchangeCode(code: string): Promise<string> {
    const fields = { grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: cfg.clientId, client_secret: cfg.clientSecret };
    const url = `${disc!.api}/v1/oauth2/token`;
    let res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields) });
    if (!res.ok && res.status !== 401) { // some builds document multipart; try that too
      const fd = new FormData(); for (const [k, v] of Object.entries(fields)) fd.append(k, v);
      res = await fetchImpl(url, { method: 'POST', body: fd });
    }
    if (!res.ok) throw new Error(`token exchange failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    const j: any = await res.json();
    if (!j.access_token) throw new Error('token exchange returned no access_token');
    return j.access_token;
  }

  async function fetchIdentity(accessToken: string) {
    let lastErr = '';
    for (const p of ['/v1/users/@me', '/v1/oauth2/userinfo']) {
      const res = await fetchImpl(`${disc!.api}${p}`, { headers: { Authorization: `Bearer ${accessToken}` } });
      if (!res.ok) { lastErr = `${p} -> HTTP ${res.status}`; continue; }
      const j: any = await res.json();
      const id = String(j.id ?? j.sub ?? '');
      if (!id) { lastErr = `${p} -> no id`; continue; }
      return { id, username: String(j.username ?? j.preferred_username ?? id), global_name: j.global_name ?? j.name ?? null, avatar: j.avatar ?? null };
    }
    throw new Error(`could not read identity (${lastErr})`);
  }

  app.get('/auth/callback', async (req, reply) => {
    const q = req.query as Record<string, string | undefined>;
    const expected = req.cookies.oauth_state;
    reply.clearCookie('oauth_state', cookieOpts);
    if (q.error) return reply.code(400).type('text/html').send(page('Login cancelled', 'You declined the authorization request.'));
    if (!q.code || !q.state || !expected || q.state !== expected) {
      return reply.code(400).type('text/html').send(page('Login failed', 'The login session expired. Please try again.'));
    }
    try {
      const identity = await fetchIdentity(await exchangeCode(q.code));
      store.upsertUser(identity);
      startSession(reply, identity.id);
      return reply.redirect('/');
    } catch (e) {
      app.log.error(e);
      console.error('[web] login failed:', (e as Error).message);
      return reply.code(502).type('text/html').send(page('Login failed', 'Could not complete sign-in with Fluxer. Ask the admin to check the server log.'));
    }
  });

  if (cfg.devLogin) { // local testing only
    app.get('/dev-login', async (req, reply) => {
      const q = req.query as Record<string, string>;
      const id = q.id ?? '1'; store.upsertUser({ id, username: q.name ?? `dev${id}` });
      startSession(reply, id);
      return reply.redirect('/');
    });
  }

  app.post('/api/logout', async (req, reply) => {
    const t = req.cookies[SESSION_COOKIE];
    if (t) store.deleteSession(t);
    reply.clearCookie(SESSION_COOKIE, cookieOpts);
    return { ok: true };
  });

  // ---------- game API
  app.get('/api/me', async (req, reply) => {
    const u = userFrom(req);
    if (!u) return reply.code(401).send({ error: 'unauthenticated' });
    return { id: u.id, username: u.username, name: u.global_name ?? u.username };
  });

  const guarded = (fn: (u: UserRow, req: FastifyRequest) => Promise<unknown>) => async (req: FastifyRequest, reply: FastifyReply) => {
    const u = userFrom(req);
    if (!u) return reply.code(401).send({ error: 'unauthenticated' });
    try { return await fn(u, req); }
    catch (e) {
      if (e instanceof GameError) return reply.code(e.httpStatus).send({ error: e.code });
      app.log.error(e); return reply.code(500).send({ error: 'server_error' });
    }
  };
  app.get('/api/game', guarded((u) => game.getState(u)));
  app.post('/api/guess', guarded((u, req) => {
    const b = req.body as any;
    const expect = {
      date: typeof b?.date === 'string' ? b.date : undefined,
      guesses: Number.isInteger(b?.guesses) ? (b.guesses as number) : undefined,
    };
    return game.guess(u, b?.word, b?.hardmode === true, expect);
  }));

  await app.register(fastifyStatic, { root: path.resolve(process.cwd(), 'public'), index: 'index.html' });
  return app;
}

const page = (title: string, msg: string) =>
  `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>${title}</title>
<body style="font-family:system-ui;background:#121213;color:#fff;display:grid;place-items:center;height:100vh;margin:0">
<div style="text-align:center;max-width:420px;padding:24px"><h2>${title}</h2><p style="color:#aaa">${msg}</p><p><a style="color:#6aaa64" href="/">Back to Wordle</a></p></div>`;
