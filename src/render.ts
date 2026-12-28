import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas';
import type { Mark } from './game.js';
import { config } from './config.js';

export interface PlayerCard { avatar: Buffer | null; initial: string; rows: Mark[][] }

const FONT = 'WordleSans';
let fontLoaded = false;
function ensureFont() {
  if (fontLoaded) return;
  fontLoaded = true;
  const p = config.fontPath;
  try { GlobalFonts.registerFromPath(p, FONT); } catch { console.warn(`[render] could not load font at ${p}; text may not render`); }
}

const COLORS = {
  bg: '#121213', card: '#19191b', cardBorder: '#2e2e30', title: '#ececec',
  correct: '#538d4e', present: '#b59f3b', absent: '#3a3a3c',
  emptyFill: '#0e0e0f', emptyBorder: '#262628', avatarFallback: '#4a4a52',
};
const CELL = 17, GAP = 3, COLS = 5, ROWS = 6;
const GRID_W = COLS * CELL + (COLS - 1) * GAP, GRID_H = ROWS * CELL + (ROWS - 1) * GAP;
const AVATAR = 72, PAD = 16;
const CARD_W = GRID_W + PAD * 2 + 2, CARD_H = PAD + AVATAR + 14 + GRID_H + PAD;
const MARGIN = 24, CARD_GAP = 14, TITLE_H = 34, MAX_PER_ROW = 5, SCALE = 2;

/** Renders the spoiler-free leaderboard card: avatars + colour-only grids (never any letters). */
export async function renderLeaderboard(opts: { puzzleNo: number; players: PlayerCard[] }): Promise<Buffer> {
  ensureFont();
  const n = Math.max(opts.players.length, 1);
  const perRow = Math.min(MAX_PER_ROW, n);
  const rowCount = Math.ceil(n / MAX_PER_ROW);
  const width = Math.max(340, MARGIN * 2 + perRow * CARD_W + (perRow - 1) * CARD_GAP);
  const height = MARGIN + TITLE_H + rowCount * CARD_H + (rowCount - 1) * CARD_GAP + MARGIN;

  const canvas = createCanvas(width * SCALE, height * SCALE);
  const ctx = canvas.getContext('2d');
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = COLORS.bg; ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = COLORS.title; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `500 15px "${FONT}", sans-serif`;
  ctx.fillText(`Wordle No. ${opts.puzzleNo}`, width / 2, MARGIN + TITLE_H / 2 - 4);

  for (let i = 0; i < opts.players.length; i++) {
    const rowIdx = Math.floor(i / MAX_PER_ROW), colIdx = i % MAX_PER_ROW;
    const inThisRow = Math.min(MAX_PER_ROW, opts.players.length - rowIdx * MAX_PER_ROW);
    const rowW = inThisRow * CARD_W + (inThisRow - 1) * CARD_GAP;
    const x = (width - rowW) / 2 + colIdx * (CARD_W + CARD_GAP);
    const y = MARGIN + TITLE_H + rowIdx * (CARD_H + CARD_GAP);
    await drawCard(ctx, opts.players[i]!, x, y);
  }
  return canvas.toBuffer('image/png');
}

async function drawCard(ctx: any, p: PlayerCard, x: number, y: number) {
  ctx.beginPath(); ctx.roundRect(x, y, CARD_W, CARD_H, 14);
  ctx.fillStyle = COLORS.card; ctx.fill(); ctx.strokeStyle = COLORS.cardBorder; ctx.lineWidth = 1; ctx.stroke();

  const cx = x + CARD_W / 2, cy = y + PAD + AVATAR / 2;
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, AVATAR / 2, 0, Math.PI * 2); ctx.clip();
  let drawn = false;
  if (p.avatar) {
    try { const img = await loadImage(p.avatar); ctx.drawImage(img, cx - AVATAR / 2, cy - AVATAR / 2, AVATAR, AVATAR); drawn = true; } catch { /* fall back below */ }
  }
  if (!drawn) {
    ctx.fillStyle = COLORS.avatarFallback; ctx.fillRect(cx - AVATAR / 2, cy - AVATAR / 2, AVATAR, AVATAR);
    ctx.fillStyle = '#ffffff'; ctx.font = `600 32px "${FONT}", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText((p.initial || '?').slice(0, 1).toUpperCase(), cx, cy + 1);
  }
  ctx.restore();

  const gx = x + (CARD_W - GRID_W) / 2, gy = y + PAD + AVATAR + 14;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const mark = p.rows[r]?.[c];
      const cellX = gx + c * (CELL + GAP), cellY = gy + r * (CELL + GAP);
      ctx.beginPath(); ctx.roundRect(cellX, cellY, CELL, CELL, 2);
      if (mark) { ctx.fillStyle = COLORS[mark]; ctx.fill(); }
      else { ctx.fillStyle = COLORS.emptyFill; ctx.fill(); ctx.strokeStyle = COLORS.emptyBorder; ctx.lineWidth = 1; ctx.stroke(); }
    }
  }
}
