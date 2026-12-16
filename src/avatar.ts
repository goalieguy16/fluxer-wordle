import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { Discovery } from './fluxer.js';

/**
 * Avatar fetching with a corruption guard.
 *
 * Animated avatars (e.g. Klipy GIFs) can come back from the media proxy as a still frame whose scanlines are
 * scrambled (it looks like horizontal stripes). A scrambled image has far more change between adjacent ROWS than
 * between adjacent COLUMNS, while a normal picture has about the same. Measured on real avatars: good ≈ 0.8–1.0,
 * scrambled ≈ 4–9 (threshold 3). We try several renditions of the avatar and use the first that looks sane.
 */
export interface Sanity { corrupt: boolean; ratio: number; rowDiff: number }

export async function checkSanity(buf: Buffer): Promise<Sanity> {
  const img = await loadImage(buf);
  const S = Math.min(128, img.width, img.height);
  if (S < 16) return { corrupt: false, ratio: 1, rowDiff: 0 };
  const c = createCanvas(S, S); const ctx = c.getContext('2d');
  ctx.fillStyle = '#808080'; ctx.fillRect(0, 0, S, S); // composite transparency over neutral grey
  ctx.drawImage(img, 0, 0, S, S);
  const a = Math.floor(S * 0.25), n = Math.floor(S * 0.5); // inner square, away from the circular edge
  const d = ctx.getImageData(a, a, n, n).data;
  const g = (x: number, y: number) => { const i = (y * n + x) * 4; return 0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!; };
  let row = 0, col = 0, cnt = 0;
  for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) {
    row += Math.abs(g(x, y + 1) - g(x, y)); col += Math.abs(g(x + 1, y) - g(x, y)); cnt++;
  }
  row /= cnt; col /= cnt;
  const ratio = (row + 1e-6) / (col + 1e-6);
  return { corrupt: row > 3 && ratio > 3, ratio, rowDiff: row };
}

interface Variant { ext: string; query: string; animatedOnly?: boolean }
export const VARIANTS: Variant[] = [
  { ext: 'png', query: 'size=128' },                                  // static render (default)
  { ext: 'gif', query: 'size=128&animated=true', animatedOnly: true }, // original GIF; we only draw its first frame
  { ext: 'webp', query: 'size=128' },
  { ext: 'webp', query: 'size=128&animated=true', animatedOnly: true },
  { ext: 'png', query: 'size=128&quality=lossless' },
];

export function variantUrl(disc: Discovery, user: { id: string; avatar: string }, v: Variant): string {
  return `${disc.media}/avatars/${user.id}/${user.avatar}.${v.ext}?${v.query}`;
}

const cache = new Map<string, Buffer | null>(); // keyed by user + avatar hash, so each avatar is only checked once per process
const CACHE_MAX = 500;

export async function fetchAvatarImage(disc: Discovery, user: { id: string; avatar: string | null }): Promise<Buffer | null> {
  if (!user.avatar) return null;
  const key = `${user.id}:${user.avatar}`;
  if (cache.has(key)) return cache.get(key)!;
  const animated = user.avatar.startsWith('a_');
  const tried: string[] = [];
  let result: Buffer | null = null;
  for (const [i, v] of VARIANTS.entries()) {
    if (v.animatedOnly && !animated) continue;
    try {
      const res = await fetch(variantUrl(disc, user as { id: string; avatar: string }, v), { signal: AbortSignal.timeout(8000) });
      if (!res.ok) { tried.push(`#${i} HTTP ${res.status}`); continue; }
      const buf = Buffer.from(await res.arrayBuffer());
      const s = await checkSanity(buf);
      if (s.corrupt) { tried.push(`#${i} scrambled (ratio ${s.ratio.toFixed(1)})`); continue; }
      result = buf;
      console.log(`[avatar] ${user.id}: using variant #${i} (${v.ext}?${v.query})${tried.length ? ` after: ${tried.join(', ')}` : ''}`);
      break;
    } catch (e) { tried.push(`#${i} ${(e as Error).message}`); }
  }
  if (!result) console.warn(`[avatar] ${user.id}: no usable rendition (${tried.join(', ') || 'none tried'}); using initials`);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, result);
  return result;
}
