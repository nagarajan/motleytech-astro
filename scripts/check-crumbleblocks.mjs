// Rule checks for CrumbleBlocks. Run with: node --test scripts/check-crumbleblocks.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { COLS, ROWS, SHAPES, Game, gravityInterval } from '../public/crumbleblocks/engine.js';
import { Gesture } from '../public/crumbleblocks/gestures.js';
import { addScore, getScores, qualifies } from '../public/crumbleblocks/scores.js';
import { write } from '../public/crumbleblocks/storage.js';

function gameWith(type) {
  const game = new Game();
  game.next = type;
  game.spawn();
  return game;
}

const absolute = ({ cells, x, y }) =>
  cells.map(([cx, cy]) => `${x + cx},${y + cy}`).sort().join(' ');

test('every level is faster than the one before, up to level 21', () => {
  for (let level = 2; level <= 21; level += 1) {
    assert.ok(gravityInterval(level) < gravityInterval(level - 1), `level ${level}`);
  }
});

test('each run of seven pieces contains every shape once', () => {
  const game = new Game();
  game.bag = [];
  const drawn = Array.from({ length: 7 }, () => game.draw());
  assert.deepEqual(drawn.sort(), Object.keys(SHAPES).sort());
});

test('rotation is clockwise, stays in place, and returns after four turns', () => {
  const game = gameWith('T');
  game.piece.y = 8;
  const before = absolute(game.piece);
  const { x, y } = game.piece;
  game.rotate();
  // A T pointing up points right after one clockwise turn.
  assert.equal(absolute(game.piece), absolute({ x, y, cells: [[1, 0], [1, 1], [2, 1], [1, 2]] }));
  for (let i = 0; i < 3; i += 1) game.rotate();
  assert.equal(absolute(game.piece), before);
});

test('pieces stop at both walls and can still rotate there', () => {
  for (const type of Object.keys(SHAPES)) {
    for (const dx of [-1, 1]) {
      const game = gameWith(type);
      game.piece.y = 8;
      game.rotate();
      while (game.move(dx));
      assert.ok(game.fits(game.piece));
      assert.ok(game.rotate(), `${type} rotates at wall ${dx}`);
      assert.ok(game.fits(game.piece));
    }
  }
});

test('soft drop speeds the piece up without jumping or dropping it fully', () => {
  const game = gameWith('O');
  game.tick(790);
  assert.equal(game.piece.y, 0);
  game.tick(16, true);
  assert.equal(game.piece.y, 1);
  for (let i = 0; i < 20; i += 1) game.tick(16, true);
  assert.ok(game.piece.y > 5 && game.piece.y < ROWS - 2, `y=${game.piece.y}`);
});

test('hard drop falls fast, ignores input on the way, then lands and locks', () => {
  const game = gameWith('O');
  const { x } = game.piece;
  game.hardDrop();
  assert.equal(game.board.flat().filter(Boolean).length, 0);
  let last = game.visibleY();
  let elapsed = 0;
  while (game.dropping) {
    assert.equal(game.move(-1) || game.rotate(), false);
    game.hardDrop();
    assert.equal(game.piece.x, x);
    assert.ok(game.visibleY() >= last && game.visibleY() <= ROWS - 2);
    last = game.visibleY();
    game.tick(16);
    elapsed += 16;
  }
  assert.ok(elapsed >= 100 && elapsed <= 200, `took ${elapsed}ms`);
  assert.equal(game.board[ROWS - 1].filter(Boolean).length, 2);
  assert.equal(game.score, (ROWS - 2) * 2);
  assert.deepEqual(game.events.map((e) => e.type), ['slam']);
});

test('a piece that lands on its own is announced once per landing', () => {
  const touches = (game) => game.events.filter((e) => e.type === 'touch').length;
  const game = gameWith('O');
  game.board[10] = [null, null, null, null, 'J', 'J', 'J', null, null, null];
  while (!game.grounded()) {
    assert.equal(touches(game), 0);
    game.tick(100);
  }
  assert.equal(touches(game), 1);
  game.move(1);
  game.rotate();
  game.tick(100);
  assert.equal(touches(game), 1, 'sliding along the ledge is quiet');
  while (game.move(1));
  while (!game.grounded()) game.tick(100, true);
  assert.equal(touches(game), 2, 'falling off the ledge lands again');
  while (game.board[ROWS - 1].every((c) => c === null)) game.tick(100);
  assert.equal(touches(game), 2, 'locking adds nothing');
  assert.ok(game.events.every((e) => e.type !== 'slam'));
});

test('hard drop on a piece that has already landed locks at once', () => {
  const game = gameWith('O');
  game.piece.y = game.ghostY();
  game.hardDrop();
  assert.equal(game.board[ROWS - 1].filter(Boolean).length, 2);
});

test('clearing four lines scores, shifts rows down, and levels up at ten lines', () => {
  const game = gameWith('I');
  for (let y = ROWS - 4; y < ROWS; y += 1) {
    game.board[y] = Array(COLS).fill('J');
    game.board[y][0] = null;
  }
  game.board[ROWS - 5][5] = 'S';
  game.lines = 6;
  game.rotate();
  while (game.move(-1));
  const { score } = game;
  const fall = (game.ghostY() - game.piece.y) * 2;
  game.events = [];
  game.hardDrop();
  game.tick(200);
  assert.equal(game.lines, 10);
  assert.equal(game.level, 2);
  assert.equal(game.score, score + fall + 800);
  assert.equal(game.board[ROWS - 1][5], 'S');
  assert.equal(game.board.flat().filter(Boolean).length, 1);
  assert.equal(game.board.length, ROWS);
  assert.deepEqual(game.events.map((e) => e.type), ['slam', 'clear', 'level']);
});

test('full rows stay up while crumbling, then drop and bring the next piece', () => {
  const game = gameWith('O');
  game.clearDelay = 800;
  game.board[ROWS - 1] = Array(COLS).fill('J');
  game.board[ROWS - 2][0] = 'S';
  const { piece } = game;
  game.startClear();
  game.tick(400);
  assert.deepEqual(game.clearing.rows, [ROWS - 1]);
  assert.equal(game.board[ROWS - 1].filter(Boolean).length, COLS);
  assert.equal(game.move(1) || game.rotate(), false);
  game.hardDrop();
  assert.equal(game.piece, piece);
  assert.equal(game.score, 100);
  game.tick(400);
  assert.equal(game.clearing, null);
  assert.equal(game.board[ROWS - 1][0], 'S');
  assert.equal(game.board.flat().filter(Boolean).length, 1);
  assert.notEqual(game.piece, piece);
});

test('clearing more rows at once earns more, multiplied by level', () => {
  [100, 300, 500, 800].forEach((base, i) => {
    const game = gameWith('O');
    game.level = 5;
    for (let n = 1; n <= i + 1; n += 1) game.board[ROWS - n] = Array(COLS).fill('J');
    game.startClear();
    assert.equal(game.score, base * 5);
    assert.equal(game.events.find((e) => e.type === 'clear').points, base * 5);
  });
});

test('a landed piece cannot be kept alive forever', () => {
  const game = gameWith('O');
  const { piece } = game;
  game.piece = { ...piece, y: game.ghostY() };
  let elapsed = 0;
  while (game.board.flat().every((c) => c === null) && elapsed < 20000) {
    game.move(elapsed % 200 === 0 ? 1 : -1);
    game.tick(100);
    elapsed += 100;
  }
  assert.ok(elapsed < 5000, `locked after ${elapsed}ms`);
});

test('random play always ends cleanly', () => {
  for (let run = 0; run < 200; run += 1) {
    const game = new Game();
    game.clearDelay = run % 2 ? 300 : 0;
    let steps = 0;
    while (!game.over && steps < 20000) {
      const roll = Math.random();
      if (roll < 0.3) game.move(-1);
      else if (roll < 0.6) game.move(1);
      else if (roll < 0.8) game.rotate();
      else if (roll < 0.85) game.hardDrop();
      else game.tick(50, roll < 0.95);
      // While rows crumble, the landed piece is already part of the board.
      if (!game.over && !game.clearing) assert.ok(game.fits(game.piece));
      steps += 1;
    }
    assert.ok(game.over);
    assert.ok(game.board.every((row) => row.length === COLS));
  }
});

test('only scores above 1000 count, and only the best ten are kept', () => {
  const entry = (score) => ({ name: 'A', score, level: 1, lines: 1 });
  assert.equal(qualifies(1000), false);
  assert.equal(qualifies(1001), true);
  write('crumbleblocks.scores', JSON.stringify([entry(464), entry(1000), entry(1500)]));
  assert.deepEqual(getScores().map((s) => s.score), [1500]);
  for (let i = 1; i <= 9; i += 1) addScore(entry(2000 + i));
  assert.equal(getScores().length, 10);
  assert.equal(qualifies(1500), false);
  assert.equal(qualifies(1501), true);
  assert.equal(addScore(entry(9000)), 0);
  assert.equal(getScores().length, 10);
});

/** Plays a finger path of [x, y, ms] points and returns what it did. */
function swipe(points, { lift = true, cell = 26 } = {}) {
  const log = [];
  const actions = {
    move: (d) => log.push(d < 0 ? 'left' : 'right'),
    rotate: () => log.push('rotate'),
    drop: () => log.push('drop'),
    soft: (on) => log.push(on ? 'fast' : 'slow'),
  };
  const [[x, y, time], ...rest] = points;
  const gesture = new Gesture({ x, y, time, cell, actions });
  for (const p of rest) gesture.move(...p);
  if (lift) gesture.end(...points[points.length - 1]);
  return { log, gesture };
}
/** A straight path sampled every 8ms, like a real touch screen. */
function line(from, to, ms, t0 = 0) {
  const n = Math.max(1, Math.round(ms / 8));
  return Array.from({ length: n + 1 }, (_, i) => [
    from[0] + ((to[0] - from[0]) * i) / n,
    from[1] + ((to[1] - from[1]) * i) / n,
    t0 + (ms * i) / n,
  ]);
}

test('touch: a tap rotates, even with a slight wobble, but a long press does not', () => {
  assert.deepEqual(swipe([[100, 100, 0], [104, 103, 60]]).log, ['rotate']);
  const { log, gesture } = swipe([[100, 100, 0]], { lift: false });
  gesture.end(100, 100, 600);
  assert.deepEqual(log, []);
});

test('touch: dragging moves one column per cell and can reverse', () => {
  assert.deepEqual(swipe(line([100, 100], [180, 104], 300)).log, ['right', 'right', 'right']);
  const there = line([100, 100], [155, 100], 200);
  const back = line([155, 100], [100, 100], 200, 208);
  assert.deepEqual(swipe([...there, ...back]).log, ['right', 'right', 'left', 'left']);
  assert.deepEqual(swipe(line([200, 100], [140, 102], 60)).log, ['left', 'left']);
});

test('touch: a flick down drops without changing column', () => {
  for (const ms of [50, 90, 150, 220]) {
    const { log } = swipe(line([100, 100], [130, 240], ms));
    assert.equal(log.at(-1), 'drop', `${ms}ms: ${log}`);
    assert.ok(!log.includes('left') && !log.includes('right'), `${ms}ms: ${log}`);
    assert.equal(log.filter((a) => a === 'drop').length, 1);
  }
});

test('touch: a slow pull only speeds the piece up, until lifted or moved back up', () => {
  assert.deepEqual(swipe(line([100, 100], [102, 220], 900)).log, ['fast', 'slow']);
  const pull = line([100, 100], [100, 180], 500);
  const up = line([100, 180], [100, 150], 200, 508);
  assert.deepEqual(swipe([...pull, ...up], { lift: false }).log, ['fast', 'slow']);
});

test('touch: a pull does not carry over to the next piece', () => {
  const { log, gesture } = swipe(line([100, 100], [100, 180], 400), { lift: false });
  gesture.nextPiece();
  assert.deepEqual(log, ['fast', 'slow']);
  for (const p of line([100, 180], [100, 260], 80, 410)) gesture.move(...p);
  gesture.end(100, 260, 490);
  assert.ok(!log.includes('drop'), String(log));
});
