// Game rules for CrumbleBlocks. No DOM access, so it can be tested in Node.

export const COLS = 10;
export const ROWS = 20;
export const LINES_PER_LEVEL = 10;

const LOCK_DELAY = 500;
const MAX_LOCK_RESETS = 15;
const SOFT_DROP_INTERVAL = 45;
const LINE_SCORES = [0, 100, 300, 500, 800];

/** Each shape sits in a size x size box, so rotating the box keeps it in place. */
export const SHAPES = {
  I: { size: 4, cells: [[0, 1], [1, 1], [2, 1], [3, 1]] },
  O: { size: 2, cells: [[0, 0], [1, 0], [0, 1], [1, 1]] },
  T: { size: 3, cells: [[1, 0], [0, 1], [1, 1], [2, 1]] },
  S: { size: 3, cells: [[1, 0], [2, 0], [0, 1], [1, 1]] },
  Z: { size: 3, cells: [[0, 0], [1, 0], [1, 1], [2, 1]] },
  J: { size: 3, cells: [[0, 0], [0, 1], [1, 1], [2, 1]] },
  L: { size: 3, cells: [[2, 0], [0, 1], [1, 1], [2, 1]] },
};

/** Milliseconds per row. Each level is 15% quicker than the last, down to 30ms. */
export function gravityInterval(level) {
  return Math.max(30, 800 * 0.85 ** (level - 1));
}

/** How long a full drop takes: about 150ms from the top, less when closer. */
function dropDuration(rows) {
  return rows === 0 ? 0 : 60 + rows * 5;
}

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
    this.bag = [];
    this.score = 0;
    this.lines = 0;
    this.level = 1;
    this.over = false;
    this.events = [];
    this.clearDelay = 0; // ms that full rows stay up while they crumble
    this.clearing = null;
    this.dropping = null;
    this.spawned = 0;
    this.next = this.draw();
    this.spawn();
  }

  /** Deals all seven shapes in random order before repeating any. */
  draw() {
    if (this.bag.length === 0) {
      this.bag = Object.keys(SHAPES);
      for (let i = this.bag.length - 1; i > 0; i -= 1) {
        const j = Math.floor(this.random() * (i + 1));
        [this.bag[i], this.bag[j]] = [this.bag[j], this.bag[i]];
      }
    }
    return this.bag.pop();
  }

  /** True while the player has no control: a drop or a crumble is under way. */
  get busy() {
    return this.over || this.clearing !== null || this.dropping !== null;
  }

  spawn() {
    const type = this.next;
    const { size, cells } = SHAPES[type];
    this.next = this.draw();
    this.spawned += 1;
    this.piece = {
      type,
      size,
      cells,
      x: Math.floor((COLS - size) / 2),
      y: type === 'I' ? -1 : 0,
    };
    this.fallTimer = 0;
    this.lockTimer = 0;
    this.lockResets = 0;
    this.lowestY = this.piece.y;
    this.touchedY = -Infinity; // lowest row where this piece has come to rest
    if (!this.fits(this.piece)) this.end();
  }

  fits({ cells, x, y }) {
    return cells.every(([cx, cy]) => {
      const col = x + cx;
      const row = y + cy;
      if (col < 0 || col >= COLS || row >= ROWS) return false;
      return row < 0 || this.board[row][col] === null;
    });
  }

  tryPlace(change) {
    const candidate = { ...this.piece, ...change };
    if (!this.fits(candidate)) return false;
    this.piece = candidate;
    return true;
  }

  grounded() {
    return !this.fits({ ...this.piece, y: this.piece.y + 1 });
  }

  /** Lets a landed piece be adjusted, but not kept alive forever. */
  touchLock() {
    if (this.lockResets < MAX_LOCK_RESETS) {
      this.lockResets += 1;
      this.lockTimer = 0;
    }
  }

  move(dx) {
    if (this.busy || !this.tryPlace({ x: this.piece.x + dx })) return false;
    this.touchLock();
    return true;
  }

  rotate() {
    if (this.busy) return false;
    const { size, x, y } = this.piece;
    const cells = this.piece.cells.map(([cx, cy]) => [size - 1 - cy, cx]);
    // In place first; nudge only when a wall or block is in the way.
    const nudges = [[0, 0], [-1, 0], [1, 0], [0, -1], [-2, 0], [2, 0]];
    for (const [dx, dy] of nudges) {
      if (this.tryPlace({ cells, x: x + dx, y: y + dy })) {
        this.touchLock();
        return true;
      }
    }
    return false;
  }

  stepDown() {
    if (!this.tryPlace({ y: this.piece.y + 1 })) return false;
    this.lockTimer = 0;
    if (this.piece.y > this.lowestY) {
      this.lowestY = this.piece.y;
      this.lockResets = 0;
    }
    return true;
  }

  ghostY() {
    let { y } = this.piece;
    while (this.fits({ ...this.piece, y: y + 1 })) y += 1;
    return y;
  }

  hardDrop() {
    if (this.busy) return;
    const from = this.piece.y;
    const to = this.ghostY();
    this.score += (to - from) * 2;
    this.dropping = { from, to, elapsed: 0, duration: dropDuration(to - from) };
    if (to === from) this.land();
  }

  land() {
    const { from, to } = this.dropping;
    this.dropping = null;
    this.piece = { ...this.piece, y: to };
    this.events.push({ type: 'slam', rows: to - from });
    this.lock();
  }

  /** Row to draw the piece at; fractional, and accelerating, during a drop. */
  visibleY() {
    if (!this.dropping) return this.piece.y;
    const { from, to, elapsed, duration } = this.dropping;
    return from + (to - from) * Math.min(1, elapsed / duration) ** 1.5;
  }

  tick(dt, softDrop = false) {
    if (this.over) return;
    if (this.clearing) {
      this.clearing.elapsed += dt;
      if (this.clearing.elapsed >= this.clearing.duration) this.finishClear();
      return;
    }
    if (this.dropping) {
      this.dropping.elapsed += dt;
      if (this.dropping.elapsed >= this.dropping.duration) this.land();
      return;
    }
    const gravity = gravityInterval(this.level);
    const interval = softDrop ? Math.min(SOFT_DROP_INTERVAL, gravity / 2) : gravity;
    // Clamp banked time so pressing "down" speeds the piece up without a jump.
    this.fallTimer = Math.min(this.fallTimer, interval) + dt;
    while (this.fallTimer >= interval) {
      this.fallTimer -= interval;
      if (!this.stepDown()) {
        this.fallTimer = 0;
        break;
      }
      if (softDrop) this.score += 1;
    }
    if (this.grounded()) {
      // Once per depth, so sliding or turning a landed piece stays quiet.
      if (this.piece.y > this.touchedY) {
        this.touchedY = this.piece.y;
        this.events.push({ type: 'touch' });
      }
      this.lockTimer += dt;
      if (this.lockTimer >= LOCK_DELAY) this.lock();
    }
  }

  lock() {
    const { type, cells, x, y } = this.piece;
    if (cells.some(([, cy]) => y + cy < 0)) {
      this.end();
      return;
    }
    for (const [cx, cy] of cells) this.board[y + cy][x + cx] = type;
    if (!this.startClear()) this.spawn();
  }

  /** Scores any full rows and starts crumbling them. False if there are none. */
  startClear() {
    const rows = [];
    this.board.forEach((row, index) => {
      if (row.every(Boolean)) rows.push({ index, row });
    });
    if (rows.length === 0) return false;

    const points = LINE_SCORES[rows.length] * this.level;
    this.score += points;
    this.lines += rows.length;
    this.clearing = { rows: rows.map((r) => r.index), elapsed: 0, duration: this.clearDelay };
    this.events.push({
      type: 'clear',
      rows,
      points,
      duration: this.clearDelay,
      column: this.piece.x + this.piece.size / 2,
    });
    if (this.clearDelay <= 0) this.finishClear();
    return true;
  }

  finishClear() {
    const kept = this.board.filter((_, index) => !this.clearing.rows.includes(index));
    const fresh = this.clearing.rows.map(() => Array(COLS).fill(null));
    this.board = [...fresh, ...kept];
    this.clearing = null;

    const level = Math.floor(this.lines / LINES_PER_LEVEL) + 1;
    if (level > this.level) {
      this.level = level;
      this.events.push({ type: 'level', level });
    }
    this.spawn();
  }

  end() {
    this.over = true;
    this.events.push({ type: 'over' });
  }
}
