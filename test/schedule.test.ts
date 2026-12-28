import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localDate, localHM, resultsDueDate } from '../src/dates.js';

const PUZZLE_TZ = 'America/New_York';

/** Replays the scheduler's rule minute by minute and returns every moment a post would fire. */
function simulate(communityTz: string, postTime: string, days = 7) {
  const posted = new Set<string>(), fired: { target: string; at: Date }[] = [];
  const start = Date.parse('2026-12-10T00:00:00Z');
  for (let t = start; t < start + days * 86_400_000; t += 5 * 60_000) {
    const at = new Date(t);
    const target = resultsDueDate(communityTz, postTime, PUZZLE_TZ, at);
    if (posted.has(target)) continue;
    posted.add(target); fired.push({ target, at });
  }
  return fired.slice(2); // skip the first catch-up posts; look at the steady state
}

for (const tz of ['America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Europe/London', 'Asia/Kolkata', 'Asia/Tokyo', 'Pacific/Auckland']) {
  test(`daily post fires at the community's local post time and never reports an unfinished day: ${tz}`, () => {
    const fired = simulate(tz, '08:30');
    assert.ok(fired.length >= 4, `expected one post per day, got ${fired.length}`);
    for (const f of fired) {
      assert.equal(localHM(tz, f.at), '08:30', `${tz} posted ${f.target} at ${localHM(tz, f.at)} local, not 08:30`);
      assert.ok(f.target < localDate(PUZZLE_TZ, f.at), `${f.target} was still being played in ${PUZZLE_TZ} when it was posted`);
    }
    const days = new Set(fired.map((f) => f.target));
    assert.equal(days.size, fired.length, 'each puzzle day is posted exactly once');
  });
}

test('a late-evening post time works too', () => {
  for (const f of simulate('America/Los_Angeles', '23:55')) assert.equal(localHM('America/Los_Angeles', f.at), '23:55');
});

test('catch-up: which day is due at various moments (New York)', () => {
  assert.equal(resultsDueDate('America/New_York', '08:30', PUZZLE_TZ, new Date('2026-12-15T15:00:00Z')), '2026-12-14'); // 10:00 local
  assert.equal(resultsDueDate('America/New_York', '08:30', PUZZLE_TZ, new Date('2026-12-15T12:00:00Z')), '2026-12-13'); // 07:00 local: today's post is not due yet, so the latest due one is yesterday's (covering Dec 13)
  assert.equal(resultsDueDate('America/New_York', '08:30', PUZZLE_TZ, new Date('2026-12-15T13:30:00Z')), '2026-12-14'); // 08:30 sharp
});

// Daylight-saving changes: the daily post must still fire once per day, at the community's local post time, even on the
// 23- and 25-hour days and for post times close to the 2 a.m. clock change.
const DST_CASES: [string, string, string][] = [
  ['America/New_York', '08:30', '2027-03-11T00:00:00Z'], ['America/New_York', '08:30', '2026-10-29T00:00:00Z'],
  ['Europe/London', '08:30', '2027-03-25T00:00:00Z'], ['Europe/London', '08:30', '2026-10-23T00:00:00Z'],
  ['America/Los_Angeles', '08:30', '2027-03-11T00:00:00Z'], ['Australia/Sydney', '08:30', '2026-10-01T00:00:00Z'],
  ['America/New_York', '00:30', '2027-03-11T00:00:00Z'], ['America/New_York', '01:30', '2026-10-29T00:00:00Z'],
  ['America/New_York', '03:30', '2027-03-11T00:00:00Z'], ['America/New_York', '23:55', '2027-03-11T00:00:00Z'],
];
for (const [tz, post, from] of DST_CASES) {
  test(`daylight saving: ${tz} at ${post} around ${from.slice(0, 10)}`, () => {
    const posted = new Set<string>(), fired: { target: string; at: Date }[] = [];
    for (let t = Date.parse(from); t < Date.parse(from) + 10 * 86_400_000; t += 5 * 60_000) {
      const at = new Date(t), target = resultsDueDate(tz, post, PUZZLE_TZ, at);
      if (!posted.has(target)) { posted.add(target); fired.push({ target, at }); }
    }
    const steady = fired.slice(2);
    assert.ok(steady.length >= 8, `one post per day, got ${steady.length}`);
    steady.forEach((f, i) => {
      assert.equal(localHM(tz, f.at), post, `${f.target} fired at the wrong local time`);
      assert.ok(f.target < localDate(PUZZLE_TZ, f.at), `${f.target} was still in play`);
      if (i) assert.equal(Date.parse(f.target) - Date.parse(steady[i - 1]!.target), 86_400_000, 'no skipped or repeated puzzle day');
    });
  });
}
