import { readFileSync } from 'node:fs';
import type { Store, UserRow } from './db.js';
import type { NytClient } from './nyt.js';
import { evaluate, meetsHardMode, statusFor, MAX_GUESSES, WORD_LENGTH, emojiGrid, type Mark, type Status } from './game.js';
import { computeStats, type UserStats } from './stats.js';
import { localDate, nextMidnightMs } from './dates.js';

export interface FinishEvent { userId: string; date: string; status: Status; guesses: string[] }

export class GameError extends Error {
  constructor(public code: string, public httpStatus = 400) { super(code); }
}

export interface GameView {
  date: string; puzzleNo: number; status: Status; maxGuesses: number;
  guesses: { word: string; marks: Mark[] }[];
  solution?: string; share?: string;
  stats: UserStats; nextPuzzleAt: number;
}

export function loadWordList(path: string): Set<string> {
  return new Set(readFileSync(path, 'utf8').split(/\r?\n/).map((w) => w.trim().toLowerCase()).filter((w) => /^[a-z]{5}$/.test(w)));
}

export class GameService {
  /** Called once, fire-and-forget, the moment a player's game ends (won or lost). */
  onFinish?: (e: FinishEvent) => void;
  constructor(private store: Store, private nyt: NytClient, private allowed: Set<string>, private tz: string) {}

  today(): string { return localDate(this.tz); }

  async getState(user: UserRow): Promise<GameView> {
    const date = this.today();
    const puzzle = await this.nyt.getPuzzle(date);
    if (!puzzle) throw new GameError('puzzle_unavailable', 503);
    const game = this.store.getGame(user.id, date) ?? this.store.createGame(user.id, date);
    return this.view(user.id, date, puzzle.puzzle_no, puzzle.solution, game.guesses, game.status);
  }

  async guess(user: UserRow, raw: unknown, hardmode = false): Promise<GameView> {
    const word = String(raw ?? '').trim().toLowerCase();
    if (word.length !== WORD_LENGTH || !/^[a-z]+$/.test(word)) throw new GameError('too_short');
    const date = this.today();
    const puzzle = await this.nyt.getPuzzle(date);
    if (!puzzle) throw new GameError('puzzle_unavailable', 503);
    const game = this.store.getGame(user.id, date) ?? this.store.createGame(user.id, date);
    if (game.status !== 'playing') throw new GameError('game_over');
    if (!this.allowed.has(word) && word !== puzzle.solution) throw new GameError('not_in_list');
    if (hardmode && !meetsHardMode(word, game.guesses, puzzle.solution)) throw new GameError('hard_mode');
    const guesses = [...game.guesses, word];
    const status = statusFor(guesses, puzzle.solution);
    this.store.saveGame(user.id, date, guesses, status);
    if (status !== 'playing') {
      try { this.onFinish?.({ userId: user.id, date, status, guesses }); } catch (e) { console.error('[service] onFinish hook failed:', e); }
    }
    return this.view(user.id, date, puzzle.puzzle_no, puzzle.solution, guesses, status);
  }

  private view(userId: string, date: string, puzzleNo: number, solution: string, guesses: string[], status: Status): GameView {
    const rows = guesses.map((w) => ({ word: w, marks: evaluate(w, solution) }));
    const done = status !== 'playing';
    const view: GameView = {
      date, puzzleNo, status, maxGuesses: MAX_GUESSES, guesses: rows,
      stats: computeStats(this.store.history(userId), date),
      nextPuzzleAt: nextMidnightMs(this.tz),
    };
    if (done) { // never reveal the answer (or a shareable grid) until the game is over
      view.solution = solution;
      view.share = `Wordle ${puzzleNo.toLocaleString('en-US')} ${status === 'won' ? guesses.length : 'X'}/${MAX_GUESSES}\n\n${emojiGrid(rows.map((r) => r.marks))}`;
    }
    return view;
  }
}
