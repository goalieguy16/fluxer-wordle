/** Date helpers. All "puzzle dates" are YYYY-MM-DD strings in a given IANA timezone. */

export function localDate(tz: string, at: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

export function localHM(tz: string, at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const h = parts.find((p) => p.type === 'hour')!.value;
  const m = parts.find((p) => p.type === 'minute')!.value;
  return `${h}:${m}`;
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * The most recent puzzle day that is completely over. Decided by the PUZZLE timezone, not a community's own zone:
 * a community far east of it (e.g. Asia/Tokyo vs America/New_York) would otherwise post "yesterday" while it is
 * still being played.
 */
export function lastFinishedPuzzleDate(puzzleTz: string, at: Date = new Date()): string {
  return addDays(localDate(puzzleTz, at), -1);
}

/**
 * Which puzzle day's results a community should have by `at`: the most recent FINISHED puzzle day as of the
 * community's latest post-time instant. This keeps both promises at once: the post fires at the community's own
 * local post time (08:30 means 08:30 for Los Angeles and Tokyo too), and it never reports a puzzle day that is still
 * being played in PUZZLE_TIMEZONE.
 */
export function resultsDueDate(communityTz: string, postTime: string, puzzleTz: string, at: Date = new Date()): string {
  const toMin = (hm: string) => { const [h, m] = hm.split(':').map(Number); return h! * 60 + m!; };
  const sinceMin = (toMin(localHM(communityTz, at)) - toMin(postTime) + 1440) % 1440; // minutes since the local post time last passed
  return lastFinishedPuzzleDate(puzzleTz, new Date(at.getTime() - sinceMin * 60_000));
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
}

/** Epoch ms of the next local midnight in tz (ignores the odd DST-change hour). */
export function nextMidnightMs(tz: string, at: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const elapsed = g('hour') * 3600 + g('minute') * 60 + g('second');
  return at.getTime() + (86_400 - elapsed) * 1000;
}

export function isValidTimezone(tz: string): boolean {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

export function isValidHM(s: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}
