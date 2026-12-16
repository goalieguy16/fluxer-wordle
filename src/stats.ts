import { addDays } from './dates.js';

export interface HistoryRow { date: string; won: boolean; guessCount: number }
export interface UserStats {
  played: number; wins: number; winPct: number;
  currentStreak: number; maxStreak: number;
  distribution: number[]; // index 0 => solved in 1 guess ... index 5 => 6 guesses
}

/** Per-player stats. `asOf` is today's puzzle date: a streak survives if the last win was today or yesterday. */
export function computeStats(history: HistoryRow[], asOf: string): UserStats {
  const rows = [...history].sort((a, b) => a.date.localeCompare(b.date));
  const distribution = [0, 0, 0, 0, 0, 0];
  let wins = 0, max = 0, run = 0, lastWin: string | null = null;
  for (const r of rows) {
    if (r.won) {
      wins++;
      distribution[Math.min(Math.max(r.guessCount, 1), 6) - 1]!++;
      run = lastWin !== null && addDays(lastWin, 1) === r.date ? run + 1 : 1;
      lastWin = r.date;
      max = Math.max(max, run);
    } else {
      run = 0; lastWin = null;
    }
  }
  const alive = lastWin !== null && (lastWin === asOf || addDays(lastWin, 1) === asOf);
  return {
    played: rows.length, wins,
    winPct: rows.length ? Math.round((wins / rows.length) * 100) : 0,
    currentStreak: alive ? run : 0, maxStreak: max, distribution,
  };
}

/** Group streak: consecutive days ending at `endDate` on which at least one member finished. */
export function groupStreak(activeDates: Iterable<string>, endDate: string): number {
  const set = new Set(activeDates);
  let n = 0, d = endDate;
  while (set.has(d)) { n++; d = addDays(d, -1); }
  return n;
}
