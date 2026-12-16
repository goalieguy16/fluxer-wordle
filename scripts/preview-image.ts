// Renders a sample leaderboard so you can check the look without running the bot:  npm run preview
import { writeFileSync } from 'node:fs';
import { renderLeaderboard } from '../src/render.js';
import { evaluate } from '../src/game.js';

const sol = 'crane';
const g = (...w: string[]) => w.map((x) => evaluate(x, sol));
const png = await renderLeaderboard({
  puzzleNo: 1990,
  players: [
    { avatar: null, initial: 'A', rows: g('slate', 'crane') },
    { avatar: null, initial: 'B', rows: g('adieu', 'sound', 'brace', 'trace', 'grace', 'crane') },
    { avatar: null, initial: 'C', rows: g('audio', 'slate', 'crone', 'crane') },
  ],
});
writeFileSync('preview.png', png);
console.log('wrote preview.png', png.length, 'bytes');
