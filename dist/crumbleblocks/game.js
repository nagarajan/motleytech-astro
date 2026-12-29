import { COLS, ROWS, SHAPES, Game } from './engine.js';
import { addScore, getLastName, getScores, qualifies } from './scores.js';

const CELL = 30;
const REPEAT_DELAY = 170;
const REPEAT_INTERVAL = 45;
const COLORS = {
  I: '#5ec4b6',
  O: '#e9c46a',
  T: '#c77dba',
  S: '#8ab661',
  Z: '#e2604f',
  J: '#6c8fd6',
  L: '#f0904a',
};
const KEYS = {
  arrowleft: 'left',
  a: 'left',
  arrowright: 'right',
  d: 'right',
  arrowdown: 'down',
  s: 'down',
  arrowup: 'rotate',
  w: 'rotate',
  ' ': 'drop',
  p: 'pause',
  escape: 'pause',
};

const $ = (id) => document.getElementById(id);
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

const boardCtx = setupCanvas($('board'), COLS * CELL, ROWS * CELL);
const nextCtx = setupCanvas($('next'), 5 * CELL, 3 * CELL);

let game = new Game();
let state = 'ready'; // ready | playing | paused | over
let held = new Map(); // key or button id -> action
let direction = 0;
let repeatTimer = 0;
let crumbs = [];
let lastFrame = 0;

function setupCanvas(canvas, width, height) {
  const scale = Math.max(2, window.devicePixelRatio || 1);
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  return ctx;
}

// ---------- Drawing ----------

function drawBlock(ctx, x, y, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x + 1, y + 1, CELL - 2, CELL - 2, 5);
  ctx.fill();
  ctx.fillStyle = 'rgb(255 255 255 / 0.22)';
  ctx.fillRect(x + 5, y + 4, CELL - 10, 3);
  ctx.fillStyle = 'rgb(0 0 0 / 0.18)';
  ctx.fillRect(x + 5, y + CELL - 7, CELL - 10, 3);
}

function drawBoard() {
  const ctx = boardCtx;
  ctx.fillStyle = '#15100d';
  ctx.fillRect(0, 0, COLS * CELL, ROWS * CELL);

  ctx.strokeStyle = 'rgb(255 255 255 / 0.045)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 1; x < COLS; x += 1) {
    ctx.moveTo(x * CELL, 0);
    ctx.lineTo(x * CELL, ROWS * CELL);
  }
  for (let y = 1; y < ROWS; y += 1) {
    ctx.moveTo(0, y * CELL);
    ctx.lineTo(COLS * CELL, y * CELL);
  }
  ctx.stroke();

  game.board.forEach((row, y) => {
    row.forEach((type, x) => {
      if (type) drawBlock(ctx, x * CELL, y * CELL, COLORS[type]);
    });
  });

  if (state === 'playing' || state === 'paused') {
    const { cells, x, y, type } = game.piece;
    const ghostY = game.ghostY();
    ctx.strokeStyle = COLORS[type];
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 2;
    for (const [cx, cy] of cells) {
      ctx.beginPath();
      ctx.roundRect((x + cx) * CELL + 3, (ghostY + cy) * CELL + 3, CELL - 6, CELL - 6, 4);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    for (const [cx, cy] of cells) drawBlock(ctx, (x + cx) * CELL, (y + cy) * CELL, COLORS[type]);
  }

  for (const c of crumbs) {
    ctx.globalAlpha = Math.max(0, Math.min(1, c.life * 2));
    ctx.fillStyle = c.color;
    ctx.fillRect(c.x, c.y, c.size, c.size);
  }
  ctx.globalAlpha = 1;
}

function drawNext() {
  nextCtx.clearRect(0, 0, 5 * CELL, 3 * CELL);
  if (state === 'ready') return;
  const { cells } = SHAPES[game.next];
  const xs = cells.map(([x]) => x);
  const ys = cells.map(([, y]) => y);
  const offsetX = (5 - (Math.max(...xs) - Math.min(...xs) + 1)) / 2 - Math.min(...xs);
  const offsetY = (3 - (Math.max(...ys) - Math.min(...ys) + 1)) / 2 - Math.min(...ys);
  for (const [x, y] of cells) {
    drawBlock(nextCtx, (x + offsetX) * CELL, (y + offsetY) * CELL, COLORS[game.next]);
  }
}

function crumble(rows) {
  if (reducedMotion.matches) return;
  for (const { index, row } of rows) {
    row.forEach((type, x) => {
      for (let i = 0; i < 5; i += 1) {
        crumbs.push({
          x: (x + Math.random() * 0.8) * CELL,
          y: (index + Math.random() * 0.8) * CELL,
          vx: (Math.random() - 0.5) * 160,
          vy: -Math.random() * 160,
          size: 4 + Math.random() * 7,
          life: 0.6 + Math.random() * 0.5,
          color: COLORS[type],
        });
      }
    });
  }
}

function updateCrumbs(dt) {
  const seconds = dt / 1000;
  for (const c of crumbs) {
    c.vy += 900 * seconds;
    c.x += c.vx * seconds;
    c.y += c.vy * seconds;
    c.life -= seconds;
  }
  crumbs = crumbs.filter((c) => c.life > 0);
}

function setText(id, value) {
  const text = String(value);
  if ($(id).textContent !== text) $(id).textContent = text;
}

function updateStats() {
  setText('score', game.score.toLocaleString());
  setText('level', game.level);
  setText('lines', game.lines);
}

function renderScores(latest = -1) {
  const scores = getScores();
  setText('best', (scores[0]?.score ?? 0).toLocaleString());
  setText('best-name', scores[0]?.name ?? 'No scores yet');

  const items = scores.map((entry, index) => {
    const li = document.createElement('li');
    if (index === latest) li.className = 'latest';
    li.title = `Level ${entry.level}, ${entry.lines} lines`;
    const parts = [
      ['rank', `${index + 1}.`],
      ['who', entry.name],
      ['points', entry.score.toLocaleString()],
    ];
    for (const [className, text] of parts) {
      const span = document.createElement('span');
      span.className = className;
      span.textContent = text;
      li.append(span);
    }
    return li;
  });
  if (items.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'Be the first!';
    items.push(li);
  }
  $('score-list').replaceChildren(...items);
}

function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.remove('show');
  void el.offsetWidth; // restart the animation
  el.classList.add('show');
}

// ---------- Game flow ----------

function showOverlay({ title, text, button, askName = false }) {
  setText('overlay-title', title);
  setText('overlay-text', text);
  setText('play', button);
  $('name-form').hidden = !askName;
  $('play').hidden = askName;
  $('play-hint').hidden = askName;
  $('overlay').hidden = false;
}

function releaseAll() {
  held = new Map();
  direction = 0;
}

function start() {
  game = new Game();
  crumbs = [];
  releaseAll();
  state = 'playing';
  $('overlay').hidden = true;
  document.activeElement?.blur();
  renderScores();
}

function pause() {
  if (state !== 'playing') return;
  state = 'paused';
  releaseAll();
  showOverlay({ title: 'Paused', text: 'Take your time.', button: 'Resume' });
}

function resume() {
  state = 'playing';
  $('overlay').hidden = true;
  document.activeElement?.blur();
}

function finish() {
  state = 'over';
  releaseAll();
  const askName = qualifies(game.score);
  showOverlay({
    title: 'Game over',
    text: `${game.score.toLocaleString()} points, level ${game.level}`,
    button: 'Play again',
    askName,
  });
  if (askName) {
    $('name').value = getLastName();
    // Short pause so keys still being mashed don't end up in the name.
    setTimeout(() => $('name').select(), 500);
  }
}

function primaryAction() {
  if (state === 'paused') resume();
  else if (state === 'ready' || (state === 'over' && $('name-form').hidden)) start();
}

function handleEvents() {
  for (const event of game.events.splice(0)) {
    if (event.type === 'clear') crumble(event.rows);
    if (event.type === 'level') toast(`Level ${event.level}`);
    if (event.type === 'over') finish();
  }
}

// ---------- Input ----------

function heldDirection() {
  // The most recently pressed direction wins.
  const last = [...held.values()].filter((a) => a === 'left' || a === 'right').pop();
  if (!last) return 0;
  return last === 'left' ? -1 : 1;
}

function press(id, action) {
  if (action === 'pause') {
    if (state === 'playing') pause();
    else if (state === 'paused') resume();
    return;
  }
  if (state !== 'playing' || held.has(id)) return;
  held.set(id, action);
  if (action === 'left' || action === 'right') {
    direction = heldDirection();
    repeatTimer = REPEAT_DELAY;
    game.move(direction);
  } else if (action === 'rotate') {
    game.rotate();
  } else if (action === 'drop') {
    game.hardDrop();
  }
  handleEvents();
}

function release(id) {
  if (!held.delete(id)) return;
  const now = heldDirection();
  if (now !== direction) {
    direction = now;
    repeatTimer = REPEAT_DELAY;
  }
}

function repeatMove(dt) {
  if (direction === 0) return;
  repeatTimer -= dt;
  while (repeatTimer <= 0) {
    repeatTimer += REPEAT_INTERVAL;
    game.move(direction);
  }
}

window.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.target instanceof HTMLInputElement) return;
  const key = event.key.toLowerCase();
  if (key === 'enter') {
    if (event.repeat || event.target instanceof HTMLButtonElement) return;
    primaryAction();
    return;
  }
  const action = KEYS[key];
  if (!action) return;
  // Space must still activate a focused button when no game is running.
  if (state !== 'playing' && action === 'drop' && event.target instanceof HTMLButtonElement) return;
  event.preventDefault();
  if (!event.repeat) press(key, action);
});
window.addEventListener('keyup', (event) => release(event.key.toLowerCase()));
window.addEventListener('blur', pause);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause();
});

for (const button of document.querySelectorAll('.touch button')) {
  const id = `touch-${button.dataset.action}`;
  button.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    press(id, button.dataset.action);
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
    button.addEventListener(type, () => release(id));
  }
  button.addEventListener('contextmenu', (event) => event.preventDefault());
}

$('play').addEventListener('click', primaryAction);
$('name-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (state !== 'over' || $('name-form').hidden) return;
  const rank = addScore({
    name: $('name').value,
    score: game.score,
    level: game.level,
    lines: game.lines,
  });
  $('name').blur();
  renderScores(rank);
  showOverlay({
    title: rank === 0 ? 'New high score!' : `You're number ${rank + 1}`,
    text: `${game.score.toLocaleString()} points, level ${game.level}`,
    button: 'Play again',
  });
});

function frame(now) {
  const dt = Math.min(100, now - lastFrame);
  lastFrame = now;
  if (state === 'playing') {
    repeatMove(dt);
    game.tick(dt, [...held.values()].includes('down'));
    handleEvents();
  }
  if (state !== 'paused') updateCrumbs(dt);
  drawBoard();
  drawNext();
  updateStats();
  requestAnimationFrame(frame);
}

renderScores();
requestAnimationFrame((now) => {
  lastFrame = now;
  frame(now);
});
