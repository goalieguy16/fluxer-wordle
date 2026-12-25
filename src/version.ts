import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface PackageInfo { version: string; repo: string | null }

/** "owner/name" from package.json's `repository` (a string or { url }) when it points at GitHub. */
export function parseRepo(repository: unknown): string | null {
  const raw = typeof repository === 'string' ? repository : (repository as { url?: string } | null)?.url;
  if (!raw) return null;
  const m = /github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(raw) ?? /^github:([\w.-]+)\/([\w.-]+)$/i.exec(raw);
  return m ? `${m[1]}/${m[2]}` : null;
}

/** Finds this project's package.json whether running from src/ (tsx) or dist/src/ (built). */
export function readPackageInfo(startDir = path.dirname(fileURLToPath(import.meta.url))): PackageInfo {
  let dir = startDir;
  for (let i = 0; i < 5; i++) {
    const p = path.join(dir, 'package.json');
    if (existsSync(p)) {
      try {
        const j = JSON.parse(readFileSync(p, 'utf8'));
        if (j.name === 'fluxer-wordle') return { version: String(j.version), repo: parseRepo(j.repository) };
      } catch { /* keep looking */ }
    }
    dir = path.dirname(dir);
  }
  return { version: '0.0.0', repo: null };
}

export interface Semver { major: number; minor: number; patch: number; pre: string[] }

/** Parses "1.2.3", "v1.2.3" and "1.2.3-rc.1" (build metadata after "+" is ignored). */
export function parseSemver(s: string): Semver | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(s.trim());
  return m ? { major: +m[1]!, minor: +m[2]!, patch: +m[3]!, pre: m[4] ? m[4].split('.') : [] } : null;
}

/** Semantic-versioning order: negative if a < b, 0 if equal, positive if a > b. Returns NaN if either is not a version. */
export function compareSemver(a: string, b: string): number {
  const x = parseSemver(a), y = parseSemver(b);
  if (!x || !y) return NaN;
  for (const k of ['major', 'minor', 'patch'] as const) if (x[k] !== y[k]) return x[k] - y[k];
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1; // 1.0.0 > 1.0.0-rc.1
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i];
    if (p === undefined) return -1; if (q === undefined) return 1;
    const pn = /^\d+$/.test(p), qn = /^\d+$/.test(q);
    if (pn && qn) { if (+p !== +q) return +p - +q; } else if (pn !== qn) return pn ? -1 : 1; else if (p !== q) return p < q ? -1 : 1;
  }
  return 0;
}
