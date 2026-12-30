// Turns one finger on the board into moves. No DOM access, so it can be tested
// in Node. Each finger gets its own Gesture, so one thumb can drag while the
// other taps to rotate.
//
//   drag sideways       move, one column per cell of travel
//   tap                 rotate
//   drag down and hold  fall faster until the finger lifts or moves back up
//   flick down          drop

const RECENT_MS = 100;
const TAP_MS = 350;
const TAP_TRAVEL = 10;
const FLICK_TRAVEL = 30;
const FLICK_SPEED = 0.5; // pixels per millisecond
const FLICK_MAX_SOFT_MS = 250; // a longer pull was a "faster", not a flick

export class Gesture {
  /** actions: { move(direction), rotate(), soft(isOn), drop() } */
  constructor({ x, y, time, cell, actions }) {
    this.cell = cell;
    this.actions = actions;
    this.start = { x, y, time };
    this.samples = [this.start];
    this.anchorX = x;
    this.baseY = y;
    this.travel = 0;
    this.moved = false;
    this.soft = false;
    this.softAt = 0;
    this.spent = false;
  }

  /** Movement over the last moment, which says where the finger is heading. */
  recent(time) {
    this.samples = this.samples.filter((s, i, all) => i === all.length - 1 || time - s.time <= RECENT_MS);
    const first = this.samples[0];
    const last = this.samples[this.samples.length - 1];
    if (time - first.time > RECENT_MS) return { dx: 0, dy: 0, ms: RECENT_MS };
    return { dx: last.x - first.x, dy: last.y - first.y, ms: Math.max(16, time - first.time) };
  }

  setSoft(on, time) {
    if (this.soft === on) return;
    this.soft = on;
    if (on) {
      this.softAt = time;
      this.moved = true;
    }
    this.actions.soft(on);
  }

  move(x, y, time) {
    this.samples.push({ x, y, time });
    this.travel = Math.max(this.travel, Math.hypot(x - this.start.x, y - this.start.y));
    const { dx, dy } = this.recent(time);

    if (dy > 8 && dy > Math.abs(dx)) {
      // Heading down: ignore sideways drift so a flick keeps its column.
      this.anchorX = x;
    } else {
      const steps = Math.trunc((x - this.anchorX) / this.cell);
      for (let i = 0; i < Math.abs(steps); i += 1) this.actions.move(Math.sign(steps));
      if (steps !== 0) {
        this.anchorX += steps * this.cell;
        this.moved = true;
        if (!this.soft) this.baseY = y;
      }
    }

    if (this.soft) {
      this.baseY = Math.max(this.baseY, y);
      if (this.baseY - y > this.cell * 0.5) {
        this.setSoft(false, time);
        this.baseY = y;
      }
    } else {
      this.baseY = Math.min(this.baseY, y);
      if (y - this.baseY >= this.cell * 0.8 && dy > Math.abs(dx)) {
        this.setSoft(true, time);
        this.baseY = y;
      }
    }
  }

  end(x, y, time) {
    const last = this.samples[this.samples.length - 1];
    if (x !== last.x || y !== last.y) this.move(x, y, time);
    const { dx, dy, ms } = this.recent(time);
    const flicked =
      dy >= FLICK_TRAVEL &&
      dy / ms >= FLICK_SPEED &&
      dy > Math.abs(dx) * 1.5 &&
      (!this.soft || time - this.softAt < FLICK_MAX_SOFT_MS);
    const tapped = !this.moved && this.travel < TAP_TRAVEL && time - this.start.time < TAP_MS;
    this.setSoft(false, time);
    if (this.spent) return;
    if (flicked) this.actions.drop();
    else if (tapped) this.actions.rotate();
  }

  cancel() {
    this.setSoft(false, 0);
  }

  /** A new piece appeared: a pull meant for the last one must not carry over. */
  nextPiece() {
    const last = this.samples[this.samples.length - 1];
    if (this.soft) this.spent = true;
    this.setSoft(false, last.time);
    this.anchorX = last.x;
    this.baseY = last.y;
  }
}
