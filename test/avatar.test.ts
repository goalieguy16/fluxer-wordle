import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createCanvas } from '@napi-rs/canvas';
import { checkSanity, fetchAvatarImage } from '../src/avatar.js';

const S = 128;
/** A natural-looking avatar: smooth gradient, shapes, soft edges. */
function goodAvatar(): Buffer {
  const c = createCanvas(S, S), x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, S, S); g.addColorStop(0, '#1d3557'); g.addColorStop(1, '#e9c46a');
  x.fillStyle = g; x.fillRect(0, 0, S, S);
  x.fillStyle = '#e63946'; x.beginPath(); x.arc(48, 56, 30, 0, 7); x.fill();
  x.fillStyle = '#f1faee'; x.beginPath(); x.arc(86, 78, 22, 0, 7); x.fill();
  x.strokeStyle = '#111'; x.lineWidth = 6; x.beginPath(); x.moveTo(10, 110); x.quadraticCurveTo(64, 60, 118, 118); x.stroke();
  return c.toBuffer('image/png');
}
/** Simulates the observed corruption: rows stored in interlaced (GIF-pass) order but displayed as if sequential. */
async function scrambled(png: Buffer): Promise<Buffer> {
  const { loadImage } = await import('@napi-rs/canvas');
  const img = await loadImage(png);
  const src = createCanvas(S, S); src.getContext('2d').drawImage(img, 0, 0);
  const order: number[] = [];
  for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]] as const) for (let y = start; y < S; y += step) order.push(y);
  const out = createCanvas(S, S), ox = out.getContext('2d');
  order.forEach((srcRow, i) => ox.drawImage(src, 0, srcRow, S, 1, 0, i, S, 1));
  return out.toBuffer('image/png');
}

test('sanity check: normal avatar passes, scanline-scrambled avatar is flagged', async () => {
  const good = goodAvatar();
  const ok = await checkSanity(good);
  assert.equal(ok.corrupt, false, `ratio ${ok.ratio}`);
  const bad = await checkSanity(await scrambled(good));
  assert.equal(bad.corrupt, true, `ratio ${bad.ratio}`);
  assert.ok(bad.ratio > 3 && ok.ratio < 3, `good ${ok.ratio.toFixed(2)} vs bad ${bad.ratio.toFixed(2)}`);
});

function mediaServer(handler: (url: URL) => Buffer | number) {
  const hits: string[] = [];
  const srv = http.createServer((req, res) => {
    const url = new URL(req.url!, 'http://x'); hits.push(url.pathname.split('.').pop() + '?' + url.searchParams.toString());
    const r = handler(url);
    if (typeof r === 'number') { res.statusCode = r; return res.end(); }
    res.setHeader('content-type', 'image/png'); res.end(r);
  });
  return new Promise<{ disc: any; hits: string[]; close: () => void }>((resolve) =>
    srv.listen(0, '127.0.0.1', () => resolve({ disc: { media: `http://127.0.0.1:${(srv.address() as any).port}` }, hits, close: () => srv.close() })));
}

test('animated avatar: scrambled static render is skipped, next rendition is used', async () => {
  const good = goodAvatar(), bad = await scrambled(good);
  const m = await mediaServer((u) => (u.pathname.endsWith('.png') ? bad : good));
  const got = await fetchAvatarImage(m.disc, { id: '1', avatar: 'a_hash1' });
  m.close();
  assert.ok(got && got.equals(good));
  assert.equal(m.hits.length, 2, `hits: ${m.hits}`); // png (scrambled) then gif (fine)
});

test('healthy avatar needs only one request, and results are cached', async () => {
  const good = goodAvatar();
  const m = await mediaServer(() => good);
  const user = { id: '2', avatar: 'plainhash' };
  assert.ok(await fetchAvatarImage(m.disc, user));
  assert.ok(await fetchAvatarImage(m.disc, user));
  m.close();
  assert.equal(m.hits.length, 1);
});

test('every rendition scrambled or failing => null (initials fallback)', async () => {
  const bad = await scrambled(goodAvatar());
  const m = await mediaServer((u) => (u.pathname.endsWith('.gif') ? 404 : bad));
  assert.equal(await fetchAvatarImage(m.disc, { id: '3', avatar: 'a_hash3' }), null);
  m.close();
});

test('no avatar hash => null without any request', async () => {
  assert.equal(await fetchAvatarImage({ media: 'http://127.0.0.1:1' } as any, { id: '4', avatar: null }), null);
});

test('sanity check also catches scrambled SMOOTH images, and ignores flat or plain ones', async () => {
  const mk = (draw: (x: any) => void) => { const c = createCanvas(S, S), x = c.getContext('2d'); draw(x); return c.toBuffer('image/png'); };
  const smooth = mk((x) => { const g = x.createLinearGradient(0, 0, S, S); g.addColorStop(0, '#264653'); g.addColorStop(1, '#e76f51'); x.fillStyle = g; x.fillRect(0, 0, S, S); x.fillStyle = '#f4a261'; x.beginPath(); x.arc(60, 60, 34, 0, 7); x.fill(); });
  assert.equal((await checkSanity(smooth)).corrupt, false);
  assert.equal((await checkSanity(await scrambled(smooth))).corrupt, true);
  const flat = mk((x) => { x.fillStyle = '#5865f2'; x.fillRect(0, 0, S, S); });
  assert.equal((await checkSanity(flat)).corrupt, false);
  const photoish = mk((x) => { for (let i = 0; i < 400; i++) { x.fillStyle = `hsl(${(i * 37) % 360} 60% ${30 + (i % 40)}%)`; x.beginPath(); x.arc((i * 53) % S, (i * 97) % S, 6 + (i % 14), 0, 7); x.fill(); } });
  assert.equal((await checkSanity(photoish)).corrupt, false, 'busy natural-looking image must not be flagged');
});
