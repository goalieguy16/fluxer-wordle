import { REST } from '@discordjs/rest';
import { WebSocketManager, WebSocketShardEvents } from '@discordjs/ws';
import { Client, GatewayDispatchEvents, type API } from '@discordjs/core';
import type { Config } from './config.js';

export interface Discovery { api: string; gateway: string; media: string; webapp: string; version: string }

/** Never hard-code fluxer.com URLs: every instance publishes its own endpoints. */
export async function discover(instanceUrl: string): Promise<Discovery> {
  const res = await fetch(`${instanceUrl}/.well-known/fluxer`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`discovery failed: HTTP ${res.status} from ${instanceUrl}/.well-known/fluxer`);
  const wk: any = await res.json();
  const ep = wk.endpoints ?? {};
  const strip = (s: string) => String(s ?? '').replace(/\/+$/, '');
  const api = strip(ep.api_public ?? ep.api).replace(/\/v1$/, '');
  if (!api || !ep.gateway) throw new Error('discovery response is missing endpoints.api_public / endpoints.gateway');
  return { api, gateway: ep.gateway, media: strip(ep.media), webapp: strip(ep.webapp ?? instanceUrl), version: String(wk.version ?? '?') };
}

export interface Ctx { cfg: Config; disc: Discovery; api: API }

export function createFluxer(cfg: Config, disc: Discovery) {
  const rest = new REST({ api: disc.api, version: '1', authPrefix: 'Bot' }).setToken(cfg.botToken);
  const gateway = new WebSocketManager({
    token: cfg.botToken, rest, version: '1',
    intents: 1 | (1 << 9) | (1 << 15), // Guilds | GuildMessages | MessageContent
  });
  // @discordjs/ws always asks GET /gateway/bot; point it at the discovered gateway instead.
  gateway.fetchGatewayInformation = async () => ({
    url: disc.gateway, shards: 1,
    session_start_limit: { total: 1000, remaining: 1000, reset_after: 0, max_concurrency: 1 },
  });
  const client = new Client({ rest, gateway });
  gateway.on(WebSocketShardEvents.Closed, ((arg: any) => console.error(`[gateway] closed (code ${typeof arg === 'number' ? arg : arg?.code})`)) as any);
  gateway.on('error' as any, (e: any) => console.error('[gateway] error:', e?.message ?? e));
  return { rest, gateway, client, api: client.api, GatewayDispatchEvents };
}

export function avatarUrl(disc: Discovery, user: { id: string; avatar: string | null }): string | null {
  if (!user.avatar) return null;
  return `${disc.media}/avatars/${user.id}/${user.avatar}.png?size=128`;
}
