import { GatewayDispatchEvents } from '@discordjs/core';
import type { Store } from './db.js';
import type { Ctx } from './fluxer.js';
import { avatarUrl } from './fluxer.js';
import type { NytClient } from './nyt.js';
import { addDays, isValidHM, isValidTimezone, localDate } from './dates.js';
import { computeStats } from './stats.js';
import { isMember, postLeaderboard } from './leaderboard.js';
import { Cooldown } from './cooldown.js';
import type { UpdateChecker } from './update.js';

const ADMINISTRATOR = 1n << 3n;
const MANAGE_GUILD = 1n << 5n;

const HELP = (p: string, url: string) => [
  '**Wordle commands**',
  `\`${p}wordle\` — get the link to play today's puzzle (${url})`,
  `\`${p}wordle stats [@user]\` — streaks and guess distribution`,
  `\`${p}wordle post [yesterday|today]\` — post the results leaderboard now`,
  `\`${p}wordle optout\` / \`${p}wordle optin\` — hide yourself from result posts and other people's stats lookups (you can still play)`,
  '**Admin commands** (owner, or Manage Community / Administrator)',
  `\`${p}wordle setup #channel\` — post the daily results in that channel`,
  `\`${p}wordle time HH:MM\` — daily post time (24h, server timezone)`,
  `\`${p}wordle timezone Area/City\` — e.g. America/New_York`,
  `\`${p}wordle live on|off\` — post a result card whenever someone finishes today's puzzle`,
  `\`${p}wordle mentions ping|quiet\` — ping: player names show in push notifications (the player is notified); quiet: clickable names, no notifications`,
  `\`${p}wordle status\` — show settings and run diagnostics`,
].join('\n');

export function registerBot(ctx: Ctx, client: any, store: Store, nyt: NytClient, tzDefault: string, updates?: UpdateChecker) {
  const { cfg, api } = ctx;
  const postCooldown = new Cooldown(60_000); // per community AND per day requested, so `post yesterday` then `post today` both work
  const say = (channelId: string, content: string) =>
    api.channels.createMessage(channelId, { content, allowed_mentions: { parse: [] } } as any).catch((e: any) =>
      console.warn('[bot] reply failed:', e?.message ?? e));

  async function canManage(guildId: string, userId: string): Promise<boolean> {
    if (cfg.adminUserIds.includes(userId)) return true;
    try {
      const guild: any = await api.guilds.get(guildId);
      if (guild.owner_id === userId) return true;
      const [member, roles]: any[] = await Promise.all([api.guilds.getMember(guildId, userId), api.guilds.getRoles(guildId)]);
      let perms = 0n;
      for (const r of roles) if (r.id === guildId || member.roles?.includes(r.id)) perms |= BigInt(r.permissions);
      return (perms & (ADMINISTRATOR | MANAGE_GUILD)) !== 0n;
    } catch (e: any) {
      console.warn('[bot] permission check failed:', e?.message ?? e);
      return false;
    }
  }

  client.on(GatewayDispatchEvents.MessageCreate, async ({ data }: any) => {
    try {
      if (data.author?.bot || !data.content) return;
      const p = cfg.prefix;
      const m = new RegExp(`^${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:wordle|w)\\b\\s*(.*)$`, 'is').exec(data.content.trim());
      if (!m) return;
      const [sub = '', ...args] = m[1]!.trim().split(/\s+/).filter(Boolean);
      const channelId: string = data.channel_id, guildId: string | undefined = data.guild_id, userId: string = data.author.id;
      const cmd = sub.toLowerCase();

      if (!cmd || cmd === 'play') return void say(channelId, `Play today's Wordle: ${cfg.publicUrl}`);
      if (cmd === 'help') return void say(channelId, HELP(p, cfg.publicUrl));

      if (cmd === 'stats') {
        const target = /<@!?(\d+)>/.exec(args.join(' '))?.[1] ?? userId;
        if (target !== userId) { // looking up someone else: only members of this community, and only if they share
          if (!guildId) return void say(channelId, 'Look up other players from a community channel.');
          if (store.isOptedOut(target)) return void say(channelId, 'That player has opted out of sharing their results.');
          if (!(await isMember(ctx, store, guildId, target))) return void say(channelId, "I can't find that player in this community.");
        }
        const s = computeStats(store.history(target), localDate(cfg.puzzleTimezone));
        const max = Math.max(1, ...s.distribution);
        const bars = s.distribution.map((n, i) => `${i + 1} ${'▇'.repeat(Math.round((n / max) * 12)) || '▏'} ${n}`).join('\n');
        return void say(channelId, `**Wordle stats for <@${target}>**\nPlayed **${s.played}** · Win **${s.winPct}%** · Streak **${s.currentStreak}** · Best **${s.maxStreak}**\n\`\`\`\n${bars}\n\`\`\``);
      }

      if (cmd === 'optout' || cmd === 'optin') {
        const a = data.author;
        store.setOptOut({ id: userId, username: a.username ?? userId, global_name: a.global_name ?? null, avatar: a.avatar ?? null }, cmd === 'optout');
        return void say(channelId, cmd === 'optout'
          ? "✅ You're opted out. I won't post your results or let others look up your stats, in any community. You can still play. Use `" + p + "wordle optin` to come back."
          : "✅ You're opted back in. Your results can appear in result posts again.");
      }

      if (cmd === 'post') {
        if (!guildId) return void say(channelId, 'Run this command inside a community channel.');
        const g = store.getGuild(guildId);
        if (!g?.channel_id) return void say(channelId, `The leaderboard channel isn't set up yet. An admin can run \`${p}wordle setup #channel\`.`);
        const which = (args[0] ?? 'yesterday').toLowerCase() === 'today' ? 'today' : 'yesterday';
        if (!postCooldown.tryAcquire(`${guildId}:${which}`)) return void say(channelId, `The ${which} leaderboard was just posted. Try again in a minute.`);
        const today = localDate(cfg.puzzleTimezone); // puzzle days follow PUZZLE_TIMEZONE, not the community's zone
        const r = await postLeaderboard(ctx, store, guildId, which === 'today' ? today : addDays(today, -1), which);
        if (r.status === 'empty') return void say(channelId, `Nobody has finished the ${which} puzzle yet, so there is nothing to post.`);
        if (r.status === 'error') return void say(channelId, `❌ Posting failed: ${r.detail}`);
        if (g.channel_id !== channelId) return void say(channelId, `✅ Posted in <#${g.channel_id}>.`);
        return;
      }

      // Everything below is admin-only and needs a guild.
      if (!['setup', 'time', 'timezone', 'live', 'mentions', 'status'].includes(cmd)) return;
      if (!guildId) return void say(channelId, 'Run this command inside a community channel.');
      if (!(await canManage(guildId, userId))) return void say(channelId, 'You need to be the community owner, or have Manage Community / Administrator, to do that.');
      const defaults = { timezone: tzDefault, post_time: cfg.defaultPostTime };

      if (cmd === 'setup') {
        const chan = /<#(\d+)>/.exec(args.join(' '))?.[1] ?? channelId;
        // A pasted <#id> can point at a channel in ANOTHER community the bot is in; don't let one community's admin
        // aim the bot at someone else's channel. (If the lookup itself fails, keep the old behaviour and log it.)
        if (chan !== channelId) {
          try {
            const channels: any[] = await api.guilds.getChannels(guildId);
            if (!channels.some((c) => c.id === chan)) return void say(channelId, `<#${chan}> isn't a channel in this community. Pick one from here.`);
          } catch (e: any) { console.warn('[bot] could not verify setup channel:', e?.message ?? e); }
        }
        store.upsertGuild(guildId, { channel_id: chan }, defaults);
        const g = store.getGuild(guildId)!;
        return void say(channelId, `✅ Daily Wordle results will post in <#${chan}> at **${g.post_time}** (${g.timezone}). Change with \`${p}wordle time\` / \`${p}wordle timezone\`.`);
      }
      if (cmd === 'time') {
        const t = args[0] ?? '';
        if (!isValidHM(t)) return void say(channelId, `Use 24-hour time like \`08:30\`.`);
        store.upsertGuild(guildId, { post_time: t }, defaults);
        return void say(channelId, `✅ Post time set to **${t}**.`);
      }
      if (cmd === 'timezone') {
        const tz = args[0] ?? '';
        if (!isValidTimezone(tz)) return void say(channelId, `Unknown timezone. Use an IANA name like \`America/New_York\`.`);
        store.upsertGuild(guildId, { timezone: tz }, defaults);
        return void say(channelId, `✅ Timezone set to **${tz}**.`);
      }
      if (cmd === 'live') {
        const v = (args[0] ?? '').toLowerCase();
        if (v !== 'on' && v !== 'off') return void say(channelId, `Use \`${p}wordle live on\` or \`${p}wordle live off\`.`);
        store.upsertGuild(guildId, { live_posts: v === 'on' ? 1 : 0 }, defaults);
        return void say(channelId, v === 'on' ? '✅ Result cards will be posted as people finish.' : '✅ Result cards are off. Only the daily recap will post.');
      }
      if (cmd === 'mentions') {
        const v = (args[0] ?? '').toLowerCase();
        if (v !== 'ping' && v !== 'quiet') return void say(channelId, `Use \`${p}wordle mentions ping\` or \`${p}wordle mentions quiet\`.`);
        store.upsertGuild(guildId, { mention_mode: v }, defaults);
        return void say(channelId, v === 'ping'
          ? '✅ Mentions are now real mentions: names show in phone notifications, and the named player gets a mention notification.'
          : '✅ Mentions are now quiet: clickable names with no notifications (phone notifications show the raw ID).');
      }
      if (cmd === 'status') {
        const g = store.getGuild(guildId);
        const today = localDate(cfg.puzzleTimezone);
        const puzzle = await nyt.getPuzzle(today);
        const u = store.getUser(userId);
        const av = u ? avatarUrl(ctx.disc, u) : null;
        return void say(channelId, [
          '**Wordle status**',
          `Channel: ${g?.channel_id ? `<#${g.channel_id}>` : '*not set*'} · Time: ${g?.post_time ?? cfg.defaultPostTime} · Timezone: ${g?.timezone ?? tzDefault} · Live result cards: ${g && !g.live_posts ? 'off' : 'on'} · Mentions: ${g?.mention_mode ?? 'quiet'}`,
          `Puzzle date (${cfg.puzzleTimezone}): ${today} — NYT puzzle ${puzzle ? `OK (#${puzzle.puzzle_no})` : '**unavailable**'}`,
          `Instance ${ctx.disc.version} · web app ${cfg.publicUrl}`,
          ...(updates ? [`Wordle app: ${updates.describe()}`] : []),
          `Your avatar URL: ${av ? `\`${av}\`` : '*none (have you signed in to the web app?)*'}`,
        ].join('\n'));
      }
    } catch (e) { console.error('[bot] command error:', e); }
  });
}
