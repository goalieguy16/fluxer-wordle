const $ = (s) => document.querySelector(s);
const ROWS = 6, COLS = 5;
const WIN_WORDS = ['Genius', 'Magnificent', 'Impressive', 'Splendid', 'Great', 'Phew'];
const KEYS = ['qwertyuiop', 'asdfghjkl', '+zxcvbnm-'];
const RANK = { absent: 1, present: 2, correct: 3 };

let game = null;          // last server view
let current = '';         // letters typed on the active row
let busy = false;         // true while submitting / animating
const keyState = {};      // letter -> best mark so far

// ---------- theme
const savedTheme = localStorage.getItem('theme');
setTheme(savedTheme ?? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));
function setTheme(t) { document.documentElement.dataset.theme = t; localStorage.setItem('theme', t); }
$('#btn-theme').onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');

// ---------- animations toggle (on by default; independent of the OS setting so the tile flip always shows)
setMotion(localStorage.getItem('motion') ?? 'on');
function setMotion(m) { document.documentElement.dataset.motion = m; localStorage.setItem('motion', m); $('#btn-motion').setAttribute('aria-pressed', String(m === 'on')); }
$('#btn-motion').onclick = () => { const m = document.documentElement.dataset.motion === 'on' ? 'off' : 'on'; setMotion(m); toast(m === 'on' ? 'Animations on' : 'Animations off', 1200); };

// ---------- DOM building
const board = $('#board');
for (let r = 0; r < ROWS; r++) {
  const row = document.createElement('div'); row.className = 'row'; row.setAttribute('role', 'row');
  for (let c = 0; c < COLS; c++) { const t = document.createElement('div'); t.className = 'tile'; t.setAttribute('role', 'gridcell'); row.append(t); }
  board.append(row);
}
const tile = (r, c) => board.children[r].children[c];

// Size the board to the space actually left above the keyboard (iOS 100vh includes the hidden toolbars, so don't use it).
const wrap = $('#board-wrap');
function fitBoard() {
  const w = wrap.clientWidth, h = wrap.clientHeight;
  if (!w || !h) return;
  board.style.setProperty('--board-w', Math.floor(Math.max(140, Math.min(350, w - 16, (h - 24) * 5 / 6))) + 'px');
}
new ResizeObserver(fitBoard).observe(wrap);
addEventListener('resize', fitBoard);
addEventListener('orientationchange', () => setTimeout(fitBoard, 250));
window.visualViewport?.addEventListener('resize', fitBoard);
fitBoard();

const kb = $('#keyboard');
for (const line of KEYS) {
  const row = document.createElement('div'); row.className = 'krow';
  if (line.length === 9 && line[0] === 'a') row.append(Object.assign(document.createElement('div'), { className: 'spacer' }));
  for (const ch of line) {
    const b = document.createElement('button'); b.className = 'key'; b.type = 'button';
    if (ch === '+') { b.textContent = 'Enter'; b.dataset.key = 'Enter'; b.classList.add('wide'); }
    else if (ch === '-') { b.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24"><path fill="currentColor" d="M22 3H7c-.69 0-1.23.35-1.59.88L0 12l5.41 8.11c.36.53.9.89 1.59.89h15a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm0 16H7.07L2.4 12l4.66-7H22v14zm-11.59-2L14 13.41 17.59 17 19 15.59 15.41 12 19 8.41 17.59 7 14 10.59 10.41 7 9 8.41 12.59 12 9 15.59z"/></svg>'; b.dataset.key = 'Backspace'; b.classList.add('wide'); b.setAttribute('aria-label', 'backspace'); }
    else { b.textContent = ch; b.dataset.key = ch; }
    row.append(b);
  }
  if (line.length === 9 && line[0] === 'a') row.append(Object.assign(document.createElement('div'), { className: 'spacer' }));
  kb.append(row);
}
kb.addEventListener('click', (e) => { const b = e.target.closest('.key'); if (b) press(b.dataset.key); });
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || !$('#modal').hidden && e.key !== 'Escape') return;
  if (e.key === 'Escape') return closeModal();
  if (e.key === 'Enter' || e.key === 'Backspace') { e.preventDefault(); press(e.key); }
  else if (/^[a-zA-Z]$/.test(e.key)) press(e.key.toLowerCase());
});

// ---------- helpers
function toast(msg, ms = 1500) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; $('#toasts').prepend(t);
  if (ms) setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, ms);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const activeRow = () => game ? game.guesses.length : 0;
function shake(r) { const row = board.children[r]; row.classList.remove('shake'); void row.offsetWidth; row.classList.add('shake'); setTimeout(() => row.classList.remove('shake'), 650); }
function updateKeys(marks, word) {
  [...word].forEach((ch, i) => { if (!keyState[ch] || RANK[marks[i]] > RANK[keyState[ch]]) keyState[ch] = marks[i]; });
  for (const b of kb.querySelectorAll('.key')) { const s = keyState[b.dataset.key]; if (s) b.dataset.state = s; }
}
async function api(path, opts) {
  const res = await fetch(path, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...opts });
  let body = null; try { body = await res.json(); } catch {}
  return { ok: res.ok, status: res.status, body };
}

// ---------- typing
function press(key) {
  if (busy || !game || game.status !== 'playing') return;
  const r = activeRow();
  if (key === 'Enter') return submit();
  if (key === 'Backspace') { if (current) { current = current.slice(0, -1); const t = tile(r, current.length); t.textContent = ''; delete t.dataset.state; } return; }
  if (current.length >= COLS) return;
  const t = tile(r, current.length); t.textContent = key; t.dataset.state = 'filled';
  t.classList.remove('pop'); void t.offsetWidth; t.classList.add('pop'); current += key;
}

async function submit() {
  const r = activeRow();
  if (current.length < COLS) { shake(r); return toast('Not enough letters'); }
  busy = true;
  try {
    const hardmode = document.documentElement.dataset.hardmode === 'on';
    // Say which day and which row this guess is for, so a stale tab can never land in the wrong game.
    const { ok, body } = await api('/api/guess', { method: 'POST', body: JSON.stringify({ word: current, hardmode, date: game.date, guesses: game.guesses.length }) });
    if (!ok) {
      if (body?.error === 'not_in_list') { shake(r); return toast('Not in word list'); }
      if (body?.error === 'unauthenticated') return showLogin();
      if (body?.error === 'wrong_day') { toast('A new puzzle is ready. Loading it…', 2500); return await load(); }
      if (body?.error === 'out_of_sync' || body?.error === 'game_over') { toast('This game was updated in another tab. Refreshing…', 2500); return await load(); }
      if (body?.error === 'rate_limited') return toast('Slow down a moment, then try again', 3000);
      if (body?.error === 'puzzle_unavailable') return toast('Puzzle unavailable right now', 2500);
      if (body?.error === 'hard_mode') { shake(r); return toast('Hard Mode: use all revealed hints', 2000); }
      return toast('Something went wrong', 2000);
    }
    // Trust the server's list over our own row counter: if they ever disagree, redraw from the server.
    if (body.guesses.length - 1 !== r) { game = body; render(); return; }
    const marks = body.guesses[r].marks, word = body.guesses[r].word;
    await reveal(r, word, marks);
    game = body; current = ''; updateKeys(marks, word);
    if (game.status === 'won') {
      await bounce(r); toast(WIN_WORDS[Math.min(r, 5)], 2000); setTimeout(() => openModal(), 2200);
    } else if (game.status === 'lost') {
      toast(game.solution.toUpperCase(), 0); setTimeout(() => openModal(), 2200);
    }
  } catch (err) { // a dropped connection or unexpected error must never leave the keyboard dead
    console.error(err); toast('Connection problem. Please try again.', 2500);
  } finally {
    busy = false;
  }
}

async function reveal(r, word, marks) {
  for (let c = 0; c < COLS; c++) {
    const t = tile(r, c); t.classList.remove('pop'); t.style.animationDelay = `${c * 300}ms`; t.classList.add('flip');
    setTimeout(() => { t.dataset.state = marks[c]; }, c * 300 + 250);
  }
  await sleep(COLS * 300 + 250);
  for (let c = 0; c < COLS; c++) { const t = tile(r, c); t.classList.remove('flip'); t.style.animationDelay = ''; }
}
async function bounce(r) {
  for (let c = 0; c < COLS; c++) { const t = tile(r, c); t.style.animationDelay = `${c * 100}ms`; t.classList.add('bounce'); }
  await sleep(COLS * 100 + 600);
}

// ---------- render from server state (no animation)
function render() {
  const sub = $('#meta');
  const d = new Date(game.date + 'T12:00:00');
  sub.innerHTML = `${d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })} &nbsp; <b>No. ${game.puzzleNo.toLocaleString('en-US')}</b>`;
  sub.hidden = false;
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) { const t = tile(r, c); t.textContent = ''; delete t.dataset.state; t.className = 'tile'; t.style.animationDelay = ''; }
  for (const k of Object.keys(keyState)) delete keyState[k];
  for (const b of kb.querySelectorAll('.key')) delete b.dataset.state;
  game.guesses.forEach((g, r) => { [...g.word].forEach((ch, c) => { const t = tile(r, c); t.textContent = ch; t.dataset.state = g.marks[c]; }); updateKeys(g.marks, g.word); });
  current = '';
}

// ---------- stats modal
let timer = null;
function openModal() {
  if (!game) return;
  const s = game.stats;
  $('#stats-row').innerHTML = [['Played', s.played], ['Win %', s.winPct], ['Current Streak', s.currentStreak], ['Max Streak', s.maxStreak]]
    .map(([l, v]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`).join('');
  const max = Math.max(1, ...s.distribution);
  const hl = game.status === 'won' ? game.guesses.length : 0;
  $('#dist').innerHTML = s.distribution.map((n, i) => `<div class="drow"><span class="n">${i + 1}</span><div class="bar${hl === i + 1 ? ' hl' : ''}" style="width:${Math.max(7, (n / max) * 100)}%">${n}</div></div>`).join('');
  const done = game.status !== 'playing';
  $('#modal-foot').hidden = !done;
  $('#modal').hidden = false;
  clearInterval(timer);
  if (done) { tick(); timer = setInterval(tick, 1000); }
}
function tick() {
  const ms = Math.max(0, game.nextPuzzleAt - Date.now());
  const p = (n) => String(n).padStart(2, '0');
  $('#countdown').textContent = `${p(Math.floor(ms / 3.6e6))}:${p(Math.floor(ms / 6e4) % 60)}:${p(Math.floor(ms / 1e3) % 60)}`;
  if (ms === 0) { clearInterval(timer); checkRollover(); }
}
function closeModal() { $('#modal').hidden = true; clearInterval(timer); }
$('#btn-stats').onclick = openModal;
$('#modal-close').onclick = closeModal;
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
$('#btn-share').onclick = async () => {
  try { await navigator.clipboard.writeText(game.share); toast('Copied results to clipboard'); }
  catch { const ta = Object.assign(document.createElement('textarea'), { value: game.share }); document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast('Copied results to clipboard'); }
};
setHardMode(localStorage.getItem('hardmode') ?? 'off');
// `remember` also stores it as the player's preference for future puzzles. A game already under way keeps its own mode
// (the server holds it), so showing that mode must not overwrite the preference.
function setHardMode(m, remember = true) {
  document.documentElement.dataset.hardmode = m;
  if (remember) localStorage.setItem('hardmode', m);
  $('#btn-hardmode').setAttribute('aria-pressed', String(m === 'on'));
}
$('#btn-hardmode').onclick = () => {
  const turningOn = document.documentElement.dataset.hardmode === 'off';
  const midGame = game?.status === 'playing' && game.guesses.length > 0;
  if (turningOn && midGame) return toast('Hard Mode can only be turned on before your first guess', 2200);
  setHardMode(turningOn ? 'on' : 'off');
  if (!turningOn && midGame && game.hardMode) return toast("Hard Mode off. Today's result won't count as Hard Mode", 3200);
  toast(game && game.status !== 'playing' ? `Hard Mode ${turningOn ? 'on' : 'off'}: applies from the next puzzle` : `Hard Mode ${turningOn ? 'on' : 'off'}`, 1600);
};
$('#btn-logout').onclick = async () => { await api('/api/logout', { method: 'POST', body: '{}' }); location.reload(); };
$('#btn-retry').onclick = () => load();

// ---------- boot
function show(which) { for (const id of ['game', 'login', 'unavailable']) $('#' + id).hidden = id !== which; }
function showLogin() { show('login'); $('#meta').hidden = true; $('#btn-logout').hidden = true; }

// ---------- day rollover: a tab left open overnight must move to the new puzzle, not keep playing yesterday's board
let rolloverTimer = null, checkingRollover = false;
function scheduleRollover() {
  clearTimeout(rolloverTimer);
  if (!game) return;
  rolloverTimer = setTimeout(checkRollover, Math.max(1000, Math.min(game.nextPuzzleAt - Date.now() + 1500, 2 ** 31 - 1)));
}
async function checkRollover() {
  if (!game || checkingRollover || Date.now() < game.nextPuzzleAt) return;
  if (busy) { clearTimeout(rolloverTimer); rolloverTimer = setTimeout(checkRollover, 2000); return; }
  checkingRollover = true;
  try {
    const g = await api('/api/game');
    if (g.ok && g.body.date !== game.date) { location.reload(); return; } // the server really is on a new day
  } catch { /* offline: try again below */ } finally { checkingRollover = false; }
  clearTimeout(rolloverTimer); rolloverTimer = setTimeout(checkRollover, 30000); // our clock may be a little ahead, or the new puzzle isn't ready yet
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkRollover(); });
addEventListener('focus', checkRollover);
addEventListener('pageshow', checkRollover);

async function load() {
  const me = await api('/api/me');
  if (me.status === 429) { toast('Too many requests. Please wait a moment and refresh.', 5000); return; }
  if (me.status === 401) return showLogin();
  $('#btn-logout').hidden = false;
  const g = await api('/api/game');
  if (g.status === 401) return showLogin();
  if (!g.ok) { show('unavailable'); return; }
  game = g.body; show('game'); render(); scheduleRollover();
  if (game.status === 'playing' && game.guesses.length > 0) setHardMode(game.hardMode ? 'on' : 'off', false); // the server's record wins for a game under way
  if (game.status !== 'playing') { toast(game.status === 'won' ? WIN_WORDS[Math.min(game.guesses.length - 1, 5)] : game.solution.toUpperCase(), game.status === 'won' ? 1800 : 0); setTimeout(openModal, 500); }
}
load();
