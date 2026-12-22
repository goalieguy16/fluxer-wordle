import type { MentionMode } from './db.js';

/**
 * Fluxer builds push-notification text from the message's list of mentioned users. A mention that is not on that list
 * (what "quiet" produces) still renders as a clickable name inside the app, but shows as "@<id>" on a lock screen.
 * "ping" puts the player on the list, so the name shows everywhere, and the player is eligible for a mention notification.
 */
export function mentionControl(mode: MentionMode): { allowed_mentions: { parse: string[] } } {
  return { allowed_mentions: { parse: mode === 'ping' ? ['users'] : [] } };
}

/**
 * Message bodies to try, richest first. Each is tried with the community's mention rule and then, if the API rejects
 * that field, without it. Mentions never become @everyone/@here/role pings.
 */
export function buildAttempts(mode: MentionMode, content: string, files: unknown[] | undefined, textFallback: string): any[] {
  const m = mentionControl(mode);
  const out: any[] = [];
  if (files) out.push({ content, files, ...m }, { content, files });
  out.push({ content: textFallback, ...m }, { content: textFallback });
  return out;
}
