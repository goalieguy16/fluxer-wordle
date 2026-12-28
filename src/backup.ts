import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { Store } from './db.js';

const NAME = /^wordle-(\d{4}-\d{2}-\d{2})\.db$/;

export interface BackupResult { created: string | null; removed: string[] }

/**
 * Daily database backup. Makes at most one consistent copy per day (SQLite `VACUUM INTO`, safe while the app is running)
 * and keeps the newest `keep`. `keep` of 0 turns backups off. Copies are written under a temporary name and renamed, so
 * a crash can never leave a half-written file that looks like a good backup.
 */
export function runBackup(store: Store, dir: string, keep: number, date: string): BackupResult {
  const result: BackupResult = { created: null, removed: [] };
  if (keep <= 0) return result;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const target = path.join(dir, `wordle-${date}.db`);
  if (!existsSync(target)) {
    const tmp = `${target}.tmp`;
    rmSync(tmp, { force: true });
    store.backupTo(tmp);
    renameSync(tmp, target);
    result.created = target;
  }
  const files = readdirSync(dir).filter((f) => NAME.test(f)).sort().reverse(); // newest first (the date is in the name)
  for (const f of files.slice(keep)) { rmSync(path.join(dir, f), { force: true }); result.removed.push(f); }
  return result;
}
