import { compareSemver, parseSemver } from './version.js';

export type UpdateState =
  | { kind: 'off' }                                   // disabled with UPDATE_CHECK=off
  | { kind: 'pending' }                               // has not completed a check yet
  | { kind: 'unknown'; reason: string }               // could not tell (offline, no releases, rate limited…)
  | { kind: 'current'; latest: string }
  | { kind: 'ahead'; latest: string }                 // running something newer than the latest release (a development build)
  | { kind: 'available'; latest: string; url: string };

export interface UpdateOptions {
  current: string;
  repo: string | null;           // "owner/name" on GitHub
  enabled: boolean;
  fetchImpl?: typeof fetch;
  now?: () => number;            // clock, replaceable in tests
}

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** `!wordle status` reuses a result younger than this, so repeated commands can't use up GitHub's hourly request limit. */
const FRESH = 5 * MINUTE;

/**
 * Minimal "is there a newer release?" check. Once a day it asks GitHub for the repository's latest published release and
 * compares it with the running version; `!wordle status` asks again if the last result is over five minutes old. It only
 * reads public information, sends no identifying data and never installs anything. The result shows up in the log and in
 * `!wordle status`.
 */
export class UpdateChecker {
  state: UpdateState;
  private announced = '';
  private transientFailure = false; // true after an error that is worth retrying soon (offline, rate limit)
  private checkedAt = -Infinity;    // when the last check finished, successful or not
  private inFlight: Promise<UpdateState> | null = null;
  constructor(private o: UpdateOptions) {
    this.state = !o.enabled ? { kind: 'off' } : !o.repo ? { kind: 'unknown', reason: 'no repository configured' } : { kind: 'pending' };
  }

  private now(): number { return (this.o.now ?? Date.now)(); }

  /** Ask GitHub now. Calls that overlap share one request. */
  check(): Promise<UpdateState> {
    return (this.inFlight ??= this.ask().finally(() => { this.checkedAt = this.now(); this.inFlight = null; }));
  }

  /** For `!wordle status`: check again unless the last result is only a few minutes old. */
  async refresh(): Promise<UpdateState> {
    return this.now() - this.checkedAt < FRESH ? this.state : this.check();
  }

  private async ask(): Promise<UpdateState> {
    if (!this.o.enabled || !this.o.repo) return this.state;
    this.transientFailure = false;
    try {
      const res = await (this.o.fetchImpl ?? fetch)(`https://api.github.com/repos/${this.o.repo}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': `fluxer-wordle/${this.o.current}` },
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 404) return (this.state = { kind: 'unknown', reason: 'no published release found' });
      if (!res.ok) {
        this.transientFailure = true;
        const hint = res.status === 403 || res.status === 429 ? ', probably a rate limit' : '';
        return (this.state = { kind: 'unknown', reason: `GitHub answered HTTP ${res.status}${hint}` });
      }
      const j = (await res.json()) as { tag_name?: unknown; html_url?: unknown };
      const tag = String(j.tag_name ?? '');
      if (!parseSemver(tag)) return (this.state = { kind: 'unknown', reason: 'latest release is not a version number' });
      const latest = tag.replace(/^v/, '');
      const cmp = compareSemver(latest, this.o.current);
      if (cmp > 0) {
        // Only ever show a github.com link, whatever the API returned.
        const url = typeof j.html_url === 'string' && /^https:\/\/github\.com\//.test(j.html_url) ? j.html_url : `https://github.com/${this.o.repo}/releases/latest`;
        this.state = { kind: 'available', latest, url };
        if (this.announced !== latest) { this.announced = latest; console.log(`[update] A newer version is available: v${latest} (you are running v${this.o.current}). ${url}`); }
      } else {
        this.state = cmp === 0 ? { kind: 'current', latest } : { kind: 'ahead', latest };
      }
    } catch (e) {
      this.transientFailure = true;
      this.state = { kind: 'unknown', reason: `could not reach GitHub (${(e as Error).message})` };
    }
    return this.state;
  }

  /** How long to wait before the next check: a day normally, an hour after a temporary failure. */
  nextDelayMs(): number { return this.transientFailure ? HOUR : DAY; }

  /** First check shortly after startup, then daily (hourly while failing). Timers never keep the process alive. */
  start(): () => void {
    if (!this.o.enabled || !this.o.repo) return () => {};
    let stopped = false, timer: NodeJS.Timeout;
    const schedule = (ms: number) => { timer = setTimeout(run, ms); timer.unref(); };
    const run = async () => { await this.check(); if (!stopped) schedule(this.nextDelayMs()); };
    schedule(30_000);
    return () => { stopped = true; clearTimeout(timer); };
  }

  private age(): string {
    const min = Math.floor((this.now() - this.checkedAt) / MINUTE);
    return min < 1 ? 'just now' : `${min} min ago`;
  }

  /** One line for `!wordle status`. */
  describe(): string {
    const v = `v${this.o.current}`, s = this.state;
    switch (s.kind) {
      case 'off': return `${v} · update check off`;
      case 'pending': return `${v} · checking for updates…`;
      case 'unknown': return `${v} · couldn't check for updates (${s.reason})`;
      case 'current': return `${v} · up to date (checked ${this.age()})`;
      case 'ahead': return `${v} · newer than the latest release (v${s.latest})`;
      case 'available': return `${v} · **update available: v${s.latest}** ${s.url}`;
    }
  }
}
