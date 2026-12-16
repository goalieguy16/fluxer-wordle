import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, statusFor, emojiGrid, scoreLabel } from '../src/game.js';
import { computeStats, groupStreak } from '../src/stats.js';
import { addDays, localDate, isValidHM, isValidTimezone } from '../src/dates.js';

test('evaluate: basic and repeated letters', () => {
  assert.deepEqual(evaluate('crane', 'crane'), Array(5).fill('correct'));
  assert.deepEqual(evaluate('speed', 'abide'), ['absent', 'absent', 'present', 'absent', 'present']);
  // both Es in 'there' are matched exactly, so the leading E in 'geese' gets no yellow
  assert.deepEqual(evaluate('geese', 'there'), ['absent', 'absent', 'correct', 'absent', 'correct']);
  // one E in the solution, guessed twice: exact match wins, the other is absent (not yellow)
  assert.deepEqual(evaluate('eerie', 'crane'), ['absent', 'absent', 'present', 'absent', 'correct']);
  // both Ls in 'hello' are exact matches (positions 3-4), so the first L is absent and O is yellow
  assert.deepEqual(evaluate('lolly', 'hello'), ['absent', 'present', 'correct', 'correct', 'absent']);
});

test('statusFor', () => {
  assert.equal(statusFor(['crane'], 'crane'), 'won');
  assert.equal(statusFor(['a', 'b'], 'crane'), 'playing');
  assert.equal(statusFor(Array(6).fill('slate'), 'crane'), 'lost');
  assert.equal(statusFor([...Array(5).fill('slate'), 'crane'], 'crane'), 'won');
});

test('emoji grid has colours only, no letters', () => {
  const g = emojiGrid([evaluate('slate', 'crane')]);
  assert.match(g, /^[🟩🟨⬛]{5}$/u);
  assert.equal(scoreLabel('won', 4), '4/6');
  assert.equal(scoreLabel('lost', 6), 'X/6');
});

test('computeStats: streaks, distribution, gaps', () => {
  const h = [
    { date: '2026-11-28', won: true, guessCount: 3 },
    { date: '2026-11-29', won: true, guessCount: 4 },
    { date: '2026-11-30', won: false, guessCount: 6 },
    { date: '2026-12-01', won: true, guessCount: 2 },
  ];
  const s = computeStats(h, '2026-12-02'); // yesterday's win keeps the streak alive
  assert.equal(s.played, 4); assert.equal(s.wins, 3); assert.equal(s.winPct, 75);
  assert.equal(s.currentStreak, 1); assert.equal(s.maxStreak, 2);
  assert.deepEqual(s.distribution, [0, 1, 1, 1, 0, 0]);
  assert.equal(computeStats(h, '2026-12-04').currentStreak, 0); // missed a day
  assert.equal(computeStats([], '2026-12-02').winPct, 0);
});

test('groupStreak counts consecutive days ending at endDate', () => {
  const dates = ['2026-12-01', '2026-11-30', '2026-11-29', '2026-11-27'];
  assert.equal(groupStreak(dates, '2026-12-01'), 3);
  assert.equal(groupStreak(dates, '2026-12-02'), 0);
});

test('date helpers', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(localDate('America/New_York', new Date('2026-12-02T03:00:00Z')), '2026-12-01');
  assert.ok(isValidHM('08:30') && !isValidHM('8:30') && !isValidHM('24:00'));
  assert.ok(isValidTimezone('America/New_York') && !isValidTimezone('Mars/Base'));
});
