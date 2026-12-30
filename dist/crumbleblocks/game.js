import { COLS, ROWS, SHAPES, Game } from './engine.js';
import { Crumble, SETTLE_START } from './crumble.js';
import { Gesture } from './gestures.js';
import { SCORE_TO_BEAT, addScore, getLastName, getScores, qualifies } from './scores.js';
import {
  getVolume,
  isMuted,
  pauseSound,
  playCrumble,
  playTap,
  playThud,
  setMuted,
  setVolume,
  wakeSound,
} from './sound.js';
import { read, write } from './storage.js';

/** How long a completed line takes to crumble. Try values at /crumbleblocks/?tune */
const CRUMBLE_MS = 800;

const CELL = 30;
// How far the board dips when a piece lands, in pixels, and for how long.
const SLAM_JOLT = { depth: 6, ms: 140 };
const TOUCH_JOLT = { depth: 2, ms: 90 };
// Points shown where rows break, sized by how many rows went at once.
const POPUP_MS = 1300;
const POPUP_STYLES = [
  { size: 29, color: '#f5ebe0' },
  { size: 34, color: '#ffe0b8' },
  { size: 39, color: '#ffc983' },
  { size: 45, color: '#ffb54d' },
];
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
  m: 'mute',
};

const BUTTONS_KEY = 'crumbleblocks.buttons';

const $ = (id) => document.getElementById(id);
const tuning = new URLSearchParams(window.location.search).has('tune');
const touchScreen = window.matchMedia('(pointer: coarse)');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

const boardCtx = setupCanvas($('board'), COLS * CELL, ROWS * CELL);
const nextCtx = setupCanvas($('next'), 5 * CELL, 3 * CELL);

let game = new Game();
let state = 'ready'; // ready | playing | paused | over
let held = new Map(); // key or button id -> action
const gestures = new Map(); // pointer id -> Gesture
let seenPiece = 0;
let direction = 0;
let repeatTimer = 0;
let crumbles = [];
let practice = false; // set for games begun with the tuning panel's Try buttons
let popups = [];
let jolt = { ...SLAM_JOLT, left: 0 };
let crumbleMs = CRUMBLE_MS;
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
  ctx.save();
  ctx.translate(0, jolt.depth * (jolt.left / jolt.ms) ** 2);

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
    if (game.clearing?.rows.includes(y)) return; // drawn by the crumble animation
    const offset = settleOffset(y);
    row.forEach((type, x) => {
      if (type) drawBlock(ctx, x * CELL, y * CELL + offset, COLORS[type]);
    });
  });

  if (!game.clearing && (state === 'playing' || state === 'paused')) {
    const { cells, x, type } = game.piece;
    const y = game.visibleY();
    if (game.dropping) drawStreak(ctx, y);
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

  for (const crumble of crumbles) crumble.draw(ctx, drawBlock);
  for (const popup of popups) drawPopup(ctx, popup);
  ctx.restore();
}

function addPopup({ rows, points }) {
  const middle = rows.reduce((sum, { index }) => sum + index + 0.5, 0) / rows.length;
  popups.push({
    text: `+${points.toLocaleString()}`,
    y: Math.max(70, Math.min((ROWS - 1) * CELL, middle * CELL)),
    age: 0,
    ...POPUP_STYLES[rows.length - 1],
  });
}

/** Pops in, drifts up a little, then fades. */
function drawPopup(ctx, { text, y, age, size, color }) {
  const t = age / POPUP_MS;
  const calm = reducedMotion.matches;
  const grow = calm ? 1 : 0.6 + 0.4 * Math.min(1, age / 120);
  ctx.save();
  ctx.globalAlpha = Math.min(1, (1 - t) / 0.3);
  ctx.translate((COLS * CELL) / 2, y - (calm ? 0 : 34 * t));
  ctx.scale(grow, grow);
  ctx.font = `800 ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 8;
  ctx.strokeStyle = 'rgb(20 10 5 / 0.95)';
  // Two passes of dark glow lift the number off the rubble behind it.
  ctx.shadowColor = '#000';
  ctx.shadowBlur = 36;
  ctx.strokeText(text, 0, 0);
  ctx.strokeText(text, 0, 0);
  ctx.shadowBlur = 0;
  ctx.fillStyle = color;
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

/** A fading trail above a dropping piece, so the eye can follow it. */
function drawStreak(ctx, y) {
  const { cells, x, type } = game.piece;
  const columns = new Map();
  for (const [cx, cy] of cells) columns.set(cx, Math.min(cy, columns.get(cx) ?? cy));
  for (const [cx, cy] of columns) {
    const bottom = (y + cy) * CELL + 4;
    const top = Math.max((game.dropping.from + cy) * CELL, bottom - 7 * CELL);
    const fade = ctx.createLinearGradient(0, top, 0, bottom);
    fade.addColorStop(0, `${COLORS[type]}00`);
    fade.addColorStop(1, `${COLORS[type]}88`);
    ctx.fillStyle = fade;
    ctx.fillRect((x + cx) * CELL + 3, top, CELL - 6, bottom - top);
  }
}

/** How far a row above the gap has dropped, in pixels. */
function settleOffset(y) {
  if (!game.clearing) return 0;
  const { rows, elapsed, duration } = game.clearing;
  const t = Math.max(0, (elapsed / duration - SETTLE_START) / (1 - SETTLE_START));
  return rows.filter((row) => row > y).length * CELL * Math.min(1, t * t);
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

function updateCrumbles(dt) {
  crumbles.forEach((crumble, i) => {
    // While rows are breaking, follow the game's own clock exactly.
    const current = game.clearing && i === crumbles.length - 1;
    crumble.elapsed = current ? game.clearing.elapsed : crumble.elapsed + dt;
  });
  crumbles = crumbles.filter((crumble) => !crumble.done);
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
  setText('best', (scores[0]?.score ?? SCORE_TO_BEAT).toLocaleString());
  setText('best-name', scores[0]?.name ?? 'Score to beat');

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
    li.textContent = `Beat ${SCORE_TO_BEAT.toLocaleString()} to be the first!`;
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
  $('overlay').dataset.state = state;
  $('overlay').hidden = false;
  $('overlay').scrollTop = 0;
}

function releaseAll() {
  gestures.clear();
  for (const button of document.querySelectorAll('.pressed')) button.classList.remove('pressed');
  held = new Map();
  direction = 0;
}

function start() {
  practice = false;
  game = new Game();
  game.clearDelay = crumbleMs;
  crumbles = [];
  popups = [];
  jolt.left = 0;
  wakeSound();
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
  pauseSound();
  showOverlay({ title: 'Paused', text: 'Take your time.', button: 'Resume' });
}

function resume() {
  state = 'playing';
  wakeSound();
  $('overlay').hidden = true;
  document.activeElement?.blur();
}

function finish() {
  state = 'over';
  releaseAll();
  const askName = !practice && qualifies(game.score);
  let note = '';
  if (practice) note = '. Started with a Try button, so not saved.';
  else if (game.score <= SCORE_TO_BEAT) note = `. Beat ${SCORE_TO_BEAT.toLocaleString()} to save a high score.`;
  else if (!askName) note = '. Not a top 10 score this time.';
  showOverlay({
    title: 'Game over',
    text: `${game.score.toLocaleString()} points, level ${game.level}${note}`,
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

function startJolt(kind) {
  if (!reducedMotion.matches) jolt = { ...kind, left: kind.ms };
}

function handleEvents() {
  for (const event of game.events.splice(0)) {
    if (event.type === 'slam') {
      startJolt(SLAM_JOLT);
      playThud(event.rows);
    }
    if (event.type === 'touch') {
      startJolt(TOUCH_JOLT);
      playTap();
    }
    if (event.type === 'clear') {
      crumbles.push(new Crumble(event, { cell: CELL, colors: COLORS, calm: reducedMotion.matches }));
      playCrumble(event.duration, event.rows.length);
      addPopup(event);
    }
    if (event.type === 'level') toast(`Level ${event.level}`);
    if (event.type === 'over') finish();
  }
}

function toggleMute() {
  setMuted(!isMuted());
  showSound();
}

function showSound() {
  $('volume').value = getVolume();
  $('sound').setAttribute('aria-pressed', String(!isMuted()));
  $('sound').title = isMuted() ? 'Sound off (M)' : 'Sound on (M)';
}

/** Tuning only: starts a game with full rows at the bottom and breaks them. */
function previewClear(count) {
  start();
  practice = true;
  const types = Object.keys(SHAPES);
  const pick = () => types[Math.floor(Math.random() * types.length)];
  for (let y = ROWS - count - 3; y < ROWS; y += 1) {
    const full = y >= ROWS - count;
    game.board[y] = Array.from({ length: COLS }, () => (full || Math.random() < 0.6 ? pick() : null));
    if (!full) game.board[y][Math.floor(Math.random() * COLS)] = null;
  }
  game.startClear();
  handleEvents();
}

// ---------- Input ----------

function heldDirection() {
  // The most recently pressed direction wins.
  const last = [...held.values()].filter((a) => a === 'left' || a === 'right').pop();
  if (!last) return 0;
  return last === 'left' ? -1 : 1;
}

function press(id, action) {
  if (action === 'mute') {
    toggleMute();
    return;
  }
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

for (const button of document.querySelectorAll('[data-action]')) {
  const id = `touch-${button.dataset.action}`;
  button.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    button.classList.add('pressed');
    press(id, button.dataset.action);
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
    button.addEventListener(type, () => {
      button.classList.remove('pressed');
      release(id);
    });
  }
  button.addEventListener('contextmenu', (event) => event.preventDefault());
}

// Fingers anywhere outside the buttons and menus steer the piece.
document.addEventListener('pointerdown', (event) => {
  if (state !== 'playing' || event.pointerType === 'mouse') return;
  if (event.target.closest('button, a, input, label, #overlay, .tune')) return;
  const id = `finger-${event.pointerId}`;
  const tap = (action) => {
    press(`${id}-${action}`, action);
    release(`${id}-${action}`);
  };
  gestures.set(
    event.pointerId,
    new Gesture({
      x: event.clientX,
      y: event.clientY,
      time: event.timeStamp,
      cell: $('board').clientWidth / COLS,
      actions: {
        move: (step) => {
          game.move(step);
          handleEvents();
        },
        soft: (on) => (on ? press(id, 'down') : release(id)),
        rotate: () => tap('rotate'),
        drop: () => tap('drop'),
      },
    }),
  );
});
document.addEventListener('pointermove', (event) => {
  gestures.get(event.pointerId)?.move(event.clientX, event.clientY, event.timeStamp);
});
document.addEventListener('pointerup', (event) => {
  const gesture = gestures.get(event.pointerId);
  gestures.delete(event.pointerId);
  gesture?.end(event.clientX, event.clientY, event.timeStamp);
});
document.addEventListener('pointercancel', (event) => {
  gestures.get(event.pointerId)?.cancel();
  gestures.delete(event.pointerId);
});

/** Touch screens keep only the game in view; the rest moves into the menu. */
function arrangeScreen() {
  const find = (selector) => document.querySelector(selector);
  const tune = find('.tune');
  if (touchScreen.matches) {
    document.body.append($('overlay'));
    $('overlay').prepend(find('header'));
    find('.stats').append(find('.next'));
    $('extras').append(find('.volume'), find('.scores'));
    if (tune) $('extras').append(tune);
  } else {
    document.body.prepend(find('header'));
    find('.board-wrap').append($('overlay'));
    find('aside').prepend(find('.next'), find('.volume'), find('.scores'));
    if (tune) document.body.append(tune);
  }
}

function showButtons(on) {
  $('show-buttons').checked = on;
  document.body.classList.toggle('no-buttons', !on);
}

touchScreen.addEventListener('change', arrangeScreen);
// Turning the phone moves everything, so give the player a moment.
window.matchMedia('(orientation: landscape)').addEventListener('change', () => {
  if (touchScreen.matches) pause();
});
$('show-buttons').addEventListener('change', () => {
  const on = $('show-buttons').checked;
  write(BUTTONS_KEY, on ? 'yes' : 'no');
  showButtons(on);
});

$('play').addEventListener('click', primaryAction);
$('sound').addEventListener('click', () => {
  toggleMute();
  $('sound').blur();
});
$('volume').addEventListener('change', () => {
  setVolume(Number($('volume').value));
  showSound();
  wakeSound();
  playThud(12); // a sample at the new level
});
// After a mouse or touch drag, give the arrow keys back to the game.
$('volume').addEventListener('pointerup', () => $('volume').blur());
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
    if (game.spawned !== seenPiece) {
      seenPiece = game.spawned;
      for (const gesture of gestures.values()) gesture.nextPiece();
    }
  }
  if (state !== 'paused') {
    updateCrumbles(dt);
    for (const popup of popups) popup.age += dt;
    popups = popups.filter((popup) => popup.age < POPUP_MS);
    jolt.left = Math.max(0, jolt.left - dt);
  }
  drawBoard();
  drawNext();
  updateStats();
  requestAnimationFrame(frame);
}

if (tuning) {
  import('./tune.js').then(({ openTuningPanel }) => {
    openTuningPanel({
      initial: CRUMBLE_MS,
      onChange: (ms) => {
        crumbleMs = ms;
        game.clearDelay = ms;
      },
      onPreview: previewClear,
    });
    arrangeScreen();
  });
}

arrangeScreen();
showButtons(read(BUTTONS_KEY) !== 'no');
showSound();
renderScores();
requestAnimationFrame((now) => {
  lastFrame = now;
  frame(now);
});
