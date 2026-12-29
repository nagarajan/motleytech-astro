// The line-clear animation: bricks crack, break into shards, and tumble down.
//
// Everything is a function of t = elapsed / duration, so changing the duration
// speeds up or slows down the whole effect. The rows leave the board at t = 1;
// loose rubble keeps falling until t = END.

export const SETTLE_START = 0.78; // rows above begin dropping into the gap
const CRACK_TIME = 0.22;
const RUBBLE_LIFE = 0.95;
const END = 1.6;
const GRAVITY = 1400;

const between = (min, max) => min + Math.random() * (max - min);

/** Point on the edge of a unit square; whole numbers are the corners. */
function edgePoint(u) {
  const side = Math.floor(u) % 4;
  const f = u - Math.floor(u);
  return [[f, 0], [1, f], [1 - f, 1], [0, 1 - f]][side];
}

/** Splits a brick along jagged cracks that run from a point near its middle. */
function fracture(size) {
  const count = 5 + Math.floor(Math.random() * 2);
  const centre = [between(0.35, 0.65) * size, between(0.35, 0.65) * size];
  const offset = Math.random() * 4;
  const cracks = Array.from({ length: count }, (_, i) => {
    const u = offset + ((i + between(-0.25, 0.25)) * 4) / count;
    const edge = edgePoint((u + 4) % 4).map((v) => v * size);
    const bend = [0, 1].map((k) => (centre[k] + edge[k]) / 2 + between(-0.09, 0.09) * size);
    return { u, bend, edge };
  });
  const pieces = cracks.map((crack, i) => {
    const next = cracks[(i + 1) % count];
    const nextU = i + 1 === count ? next.u + 4 : next.u;
    const corners = [];
    for (let c = Math.ceil(crack.u); c < nextU; c += 1) {
      corners.push(edgePoint((c + 4) % 4).map((v) => v * size));
    }
    return [centre, crack.bend, crack.edge, ...corners, next.edge, next.bend];
  });
  return { centre, cracks, pieces };
}

function makeShard(points, x, y, release) {
  const cx = points.reduce((sum, p) => sum + p[0], 0) / points.length;
  const cy = points.reduce((sum, p) => sum + p[1], 0) / points.length;
  return {
    points: points.map(([px, py]) => [px - cx, py - cy]),
    x: x + cx,
    y: y + cy,
    vx: between(-90, 90),
    vy: between(-70, 50),
    spin: between(-6, 6),
    shade: between(0, 0.3),
    release: release + between(0, 0.06),
  };
}

function grit(size) {
  const x = between(0, size);
  const y = between(0, size);
  const s = between(2, 4.5);
  return [[x, y], [x + s, y + s * 0.3], [x + s * 0.6, y + s]];
}

export class Crumble {
  constructor({ rows, column, duration }, { cell, colors, calm }) {
    this.duration = Math.max(1, duration);
    this.elapsed = 0;
    this.cell = cell;
    this.calm = calm; // reduced motion: fade instead of shaking and falling
    this.bricks = rows.flatMap(({ index, row }) =>
      row.map((type, col) => {
        const reach = Math.max(column, row.length - column);
        const distance = Math.min(1, Math.abs(col + 0.5 - column) / reach);
        const x = col * cell;
        const y = index * cell;
        const release = 0.26 + distance * 0.18 + between(0, 0.05);
        const { centre, cracks, pieces } = fracture(cell);
        const bits = [...pieces, grit(cell), grit(cell), grit(cell)];
        return {
          x,
          y,
          color: colors[type],
          centre,
          cracks,
          crackAt: distance * 0.16,
          release,
          dust: { x: between(0, 1), y: between(0, 1), size: between(0.8, 1.6) },
          shards: bits.map((points) => makeShard(points, x, y, release)),
        };
      }),
    );
  }

  get done() {
    return this.elapsed >= this.duration * END;
  }

  draw(ctx, drawBlock) {
    const t = this.elapsed / this.duration;
    if (this.calm) {
      ctx.globalAlpha = Math.max(0, 1 - t / SETTLE_START);
      for (const b of this.bricks) drawBlock(ctx, b.x, b.y, b.color);
      ctx.globalAlpha = 1;
      return;
    }
    for (const b of this.bricks) if (t < b.release) this.drawCracking(ctx, b, t, drawBlock);
    for (const b of this.bricks) if (t >= b.release) this.drawRubble(ctx, b, t);
    ctx.globalAlpha = 1;
  }

  drawCracking(ctx, brick, t, drawBlock) {
    const progress = Math.max(0, Math.min(1, (t - brick.crackAt) / CRACK_TIME));
    const shake = progress * 1.4;
    const x = brick.x + between(-shake, shake);
    const y = brick.y + between(-shake, shake);
    drawBlock(ctx, x, y, brick.color);
    if (progress === 0) return;

    const trace = (nudge) => {
      ctx.beginPath();
      for (const { bend, edge } of brick.cracks) {
        const first = Math.min(1, progress * 2);
        const second = Math.max(0, progress * 2 - 1);
        const [cx, cy] = brick.centre;
        ctx.moveTo(x + cx + nudge, y + cy + nudge);
        ctx.lineTo(x + cx + (bend[0] - cx) * first + nudge, y + cy + (bend[1] - cy) * first + nudge);
        if (second > 0) {
          ctx.lineTo(
            x + bend[0] + (edge[0] - bend[0]) * second + nudge,
            y + bend[1] + (edge[1] - bend[1]) * second + nudge,
          );
        }
      }
      ctx.stroke();
    };
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgb(255 255 255 / 0.35)';
    trace(1);
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = 'rgb(20 10 5 / 0.9)';
    trace(0);
  }

  drawRubble(ctx, brick, t) {
    const dust = (t - brick.release) / 0.5;
    if (dust < 1) {
      const x = brick.x + this.cell * brick.dust.x;
      const y = brick.y + this.cell * brick.dust.y + dust * 14;
      const radius = this.cell * brick.dust.size * (0.6 + dust);
      const puff = ctx.createRadialGradient(x, y, 0, x, y, radius);
      puff.addColorStop(0, 'rgb(205 180 156 / 0.3)');
      puff.addColorStop(1, 'rgb(205 180 156 / 0)');
      ctx.globalAlpha = 1 - dust;
      ctx.fillStyle = puff;
      ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }
    for (const s of brick.shards) {
      const fall = Math.max(0, t - s.release);
      if (fall >= RUBBLE_LIFE) continue;
      ctx.save();
      ctx.globalAlpha = Math.min(1, (RUBBLE_LIFE - fall) / 0.4);
      ctx.translate(s.x + s.vx * fall, s.y + s.vy * fall + 0.5 * GRAVITY * fall * fall);
      ctx.rotate(s.spin * fall);
      ctx.beginPath();
      for (const [px, py] of s.points) ctx.lineTo(px, py);
      ctx.closePath();
      ctx.fillStyle = brick.color;
      ctx.fill();
      ctx.fillStyle = `rgb(0 0 0 / ${s.shade})`;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgb(20 10 5 / 0.6)';
      ctx.stroke();
      ctx.restore();
    }
  }
}
