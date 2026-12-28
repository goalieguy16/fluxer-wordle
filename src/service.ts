import { readFileSync } from 'node:fs';
import type { Store, UserRow } from './db.js';
import type { NytClient } from './nyt.js';
import { evaluate, meetsHardMode, statusFor, MAX_GUESSES, WORD_LENGTH, emojiGrid, type Mark, type Status } from './game.js';
import { computeStats, type UserStats } from './stats.js';
import { localDate, nextMidnightMs } from './dates.js';

export interface FinishEvent { userId: string; date: string; status: Status; guesses: string[]; hard?: boolean }

export class GameError extends Error {
  constructor(public code: string, public httpStatus = 400) { super(code); }
}

export interface GameView {
  date: string; puzzleNo: number; status: Status; maxGuesses: number;
  guesses: { word: string; marks: Mark[] }[];
  /** Whether this game is currently being played in hard mode. Held by the server once the first guess is made. */
  hardMode: boolean;
  solution?: string; share?: string;
  stats: UserStats; nextPuzzleAt: number;
}

export function loadWordList(path: string): Set<string> {
  return new Set(readFileSync(path, 'utf8').split(/\r?\n/).map((w) => w.trim().toLowerCase()).filter((w) => /^[a-z]{5}$/.test(w)));
}

/** What the player's browser believes it is playing, sent with each guess so the server can refuse a mismatch. */
export interface GuessExpectation { date?: string; guesses?: number }

export class GameService {
  /** Called once, fire-and-forget, the moment a player's game ends (won or lost). */
  onFinish?: (e: FinishEvent) => void;
  constructor(private store: Store, private nyt: NytClient, private allowed: Set<string>, private tz: string, private now: () => Date = () => new Date()) {}

  today(): string { return localDate(this.tz, this.now()); }

  async getState(user: UserRow): Promise<GameView> {
    const date = this.today();
    const puzzle = await this.nyt.getPuzzle(date);
    if (!puzzle) throw new GameError('puzzle_unavailable', 503);
    const game = this.store.getGame(user.id, date) ?? this.store.createGame(user.id, date);
    return this.view(user.id, date, puzzle.puzzle_no, puzzle.solution, game.guesses, game.status, !!game.hard_mode);
  }

  async guess(user: UserRow, raw: unknown, hardmode = false, expect: GuessExpectation = {}): Promise<GameView> {
    const word = String(raw ?? '').trim().toLowerCase();
    if (word.length !== WORD_LENGTH || !/^[a-z]+$/.test(word)) throw new GameError('too_short');
    const date = this.today();
    // A tab left open past midnight still shows yesterday's board. Refuse its guess instead of silently counting it as
    // the first guess of today's puzzle (the browser then loads the new day).
    if (expect.date !== undefined && expect.date !== date) throw new GameError('wrong_day', 409);
    const puzzle = await this.nyt.getPuzzle(date);
    if (!puzzle) throw new GameError('puzzle_unavailable', 503);
    const game = this.store.getGame(user.id, date) ?? this.store.createGame(user.id, date);
    if (game.status !== 'playing') throw new GameError('game_over');
    // Same day, but another tab (or device) already made guesses this tab hasn't seen: its board is out of date.
    if (expect.guesses !== undefined && expect.guesses !== game.guesses.length) throw new GameError('out_of_sync', 409);
    if (!this.allowed.has(word) && word !== puzzle.solution) throw new GameError('not_in_list');
    // Hard mode belongs to the game and the server remembers it, so it can't be dodged from another tab or a crafted
    // request. It is chosen with the first guess; afterwards it can be switched off (the game then no longer counts as a
    // hard-mode game) but never switched on.
    let hard = !!game.hard_mode;
    if (game.guesses.length === 0) hard = hardmode === true;
    else if (hardmode !== true) hard = false;
    if (hard && !meetsHardMode(word, game.guesses, puzzle.solution)) throw new GameError('hard_mode');
    const guesses = [...game.guesses, word];
    const status = statusFor(guesses, puzzle.solution);
    this.store.saveGame(user.id, date, guesses, status, hard);
    if (status !== 'playing') {
      try { this.onFinish?.({ userId: user.id, date, status, guesses, hard }); } catch (e) { console.error('[service] onFinish hook failed:', e); }
    }
    return this.view(user.id, date, puzzle.puzzle_no, puzzle.solution, guesses, status, hard);
  }

  private view(userId: string, date: string, puzzleNo: number, solution: string, guesses: string[], status: Status, hard: boolean): GameView {
    const rows = guesses.map((w) => ({ word: w, marks: evaluate(w, solution) }));
    const done = status !== 'playing';
    const view: GameView = {
      date, puzzleNo, status, maxGuesses: MAX_GUESSES, guesses: rows, hardMode: hard,
      stats: computeStats(this.store.history(userId), date),
      nextPuzzleAt: nextMidnightMs(this.tz, this.now()),
    };
    if (done) { // never reveal the answer (or a shareable grid) until the game is over
      view.solution = solution;
      view.share = `Wordle ${puzzleNo.toLocaleString('en-US')} ${status === 'won' ? guesses.length : 'X'}/${MAX_GUESSES}${hard ? '*' : ''}\n\n${emojiGrid(rows.map((r) => r.marks))}`;
    }
    return view;
  }
}
