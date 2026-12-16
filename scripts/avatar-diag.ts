// Avatar diagnostics:  npm run avatar-diag
// For every user with an avatar, downloads each rendition, prints what the server sent, and writes avatar-diag.png
// (a contact sheet) so you can SEE which renditions are scrambled. Safe to run while the bot is running.
import { writeFileSync } from 'node:fs';
import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas';
import { Store } from '../src/db.js';
import { config } from '../src/config.js';
import { discover } from '../src/fluxer.js';
import { VARIANTS, variantUrl, checkSanity } from '../src/avatar.js';

try { GlobalFonts.registerFromPath(process.env.FONT_PATH ?? './data/fonts/Inter.ttf', 'WordleSans'); } catch {}
const store = new Store(config.dbPath);
const disc = await discover(config.instanceUrl);
const users = store.db.prepare('SELECT id, username, global_name, avatar FROM users WHERE avatar IS NOT NULL').all() as any[];
if (!users.length) { console.log('No users with avatars in the database yet. Sign in to the web app first.'); process.exit(0); }

const T = 96, PAD = 10, LABEL = 34, LEFT = 130, TOP = 44;
const W = LEFT + VARIANTS.length * (T + PAD) + PAD, H = TOP + users.length * (T + LABEL + PAD) + PAD;
const canvas = createCanvas(W, H), ctx = canvas.getContext('2d');
ctx.fillStyle = '#222'; ctx.fillRect(0, 0, W, H);
ctx.font = '12px WordleSans, sans-serif'; ctx.fillStyle = '#ddd'; ctx.textAlign = 'center';
VARIANTS.forEach((v, i) => ctx.fillText(`#${i} ${v.ext}${v.query.includes('animated') ? ' anim' : ''}${v.query.includes('lossless') ? ' lossless' : ''}`, LEFT + i * (T + PAD) + T / 2, 26));

for (const [r, u] of users.entries()) {
  const y = TOP + r * (T + LABEL + PAD);
  ctx.textAlign = 'left'; ctx.fillStyle = '#ddd'; ctx.fillText((u.global_name ?? u.username).slice(0, 16), 8, y + T / 2);
  ctx.fillStyle = '#888'; ctx.fillText(u.avatar.startsWith('a_') ? 'animated' : 'static', 8, y + T / 2 + 16);
  console.log(`\n${u.global_name ?? u.username} (${u.id}) avatar=${u.avatar}`);
  for (const [i, v] of VARIANTS.entries()) {
    const x = LEFT + i * (T + PAD);
    ctx.textAlign = 'center';
    if (v.animatedOnly && !u.avatar.startsWith('a_')) { ctx.fillStyle = '#666'; ctx.fillText('n/a', x + T / 2, y + T / 2); continue; }
    try {
      const res = await fetch(variantUrl(disc, u, v), { signal: AbortSignal.timeout(10_000) });
      const buf = Buffer.from(await res.arrayBuffer());
      const head = buf.subarray(0, 12).toString('latin1').replace(/[^\x20-\x7e]/g, '.');
      const s = res.ok ? await checkSanity(buf).catch(() => null) : null;
      console.log(`  #${i} ${v.ext}?${v.query}\n      HTTP ${res.status} ${res.headers.get('content-type')} ${buf.length} bytes, starts "${head}", ${s ? `ratio ${s.ratio.toFixed(2)} ${s.corrupt ? 'SCRAMBLED' : 'ok'}` : 'not decodable'}`);
      if (s) { ctx.drawImage(await loadImage(buf), x, y, T, T); ctx.fillStyle = s.corrupt ? '#ff6b6b' : '#6bd66b'; ctx.fillText(`${s.corrupt ? 'SCRAMBLED' : 'ok'} ${s.ratio.toFixed(1)}`, x + T / 2, y + T + 16); }
      else { ctx.fillStyle = '#ff6b6b'; ctx.fillText(`HTTP ${res.status}`, x + T / 2, y + T / 2); }
    } catch (e) { console.log(`  #${i} failed: ${(e as Error).message}`); ctx.fillStyle = '#ff6b6b'; ctx.fillText('error', x + T / 2, y + T / 2); }
  }
}
writeFileSync('avatar-diag.png', canvas.toBuffer('image/png'));
console.log('\nWrote avatar-diag.png');
