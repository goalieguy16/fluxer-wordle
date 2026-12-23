/** Pure game rules: no I/O so it is trivially testable. */
export type Mark = 'correct' | 'present' | 'absent';
export const MAX_GUESSES = 6;
export const WORD_LENGTH = 5;

/** Standard Wordle scoring, including correct handling of repeated letters. */
export function evaluate(guess: string, solution: string): Mark[] {
  const marks: Mark[] = Array(WORD_LENGTH).fill('absent');
  const remaining: Record<string, number> = {};
  for (let i = 0; i < WORD_LENGTH; i++) {
    if (guess[i] === solution[i]) marks[i] = 'correct';
    else remaining[solution[i]!] = (remaining[solution[i]!] ?? 0) + 1;
  }
  for (let i = 0; i < WORD_LENGTH; i++) {
    if (marks[i] === 'correct') continue;
    const ch = guess[i]!;
    if ((remaining[ch] ?? 0) > 0) { marks[i] = 'present'; remaining[ch]!--; }
  }
  return marks;
}

export function meetsHardMode(guess: string, previous: string[], solution: string): boolean {
  return previous.every((prev) => {
    const marks = evaluate(prev, solution);
    const needed: Record<string, number> = {};
    for (let i = 0; i < WORD_LENGTH; i++) {
      // If any previous characters were correct (green) then the new guess must contain those characters in the same spot(s)
      if (marks[i] === 'correct' && guess[i] !== prev[i]) return false;
      // If any previous characters were not absent (yellow) then mark them as needed since the new guess must contain those characters
      if (marks[i] !== 'absent') needed[prev[i]!] = (needed[prev[i]!] ?? 0) + 1;
    }
    // Check that the new guess contains every needed character
    return Object.entries(needed).every(([ch, n]) => guess.split(ch).length - 1 >= n);
  });
}

export type Status = 'playing' | 'won' | 'lost';

export function statusFor(guesses: string[], solution: string): Status {
  if (guesses.includes(solution)) return 'won';
  return guesses.length >= MAX_GUESSES ? 'lost' : 'playing';
}

const EMOJI: Record<Mark, string> = { correct: '🟩', present: '🟨', absent: '⬛' };
export const emojiRow = (marks: Mark[]) => marks.map((m) => EMOJI[m]).join('');
export const emojiGrid = (rows: Mark[][]) => rows.map(emojiRow).join('\n');

export function scoreLabel(status: Status, guessCount: number): string {
  return status === 'won' ? `${guessCount}/${MAX_GUESSES}` : `X/${MAX_GUESSES}`;
}
