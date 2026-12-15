import {
  ARENA_WIDTH,
  ARENA_HEIGHT,
  CELL_SIZE,
  MAZE_COLS,
  MAZE_ROWS,
  TANK_RADIUS,
  TANK_MUZZLE_LENGTH,
  MAX_AMMO,
  RELOAD_TIME,
  COLORS,
} from './constants.js';

export class ArenaRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dpr = 1;
    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.dpr = dpr;
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  render(state) {
    const ctx = this.ctx;
    const scaleX = this.canvas.width / ARENA_WIDTH;
    const scaleY = this.canvas.height / ARENA_HEIGHT;

    ctx.save();
    ctx.scale(scaleX, scaleY);

    // Subtle screen shake on hit
    if (state.shake > 0.05) {
      const sx = (Math.random() - 0.5) * state.shake * 8;
      const sy = (Math.random() - 0.5) * state.shake * 8;
      ctx.translate(sx, sy);
    }

    // 1. Matte architectural floor
    ctx.fillStyle = COLORS.floor;
    ctx.fillRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);

    // Subtle hairline cell grid
    ctx.strokeStyle = COLORS.gridLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let c = 1; c < MAZE_COLS; c++) {
      const x = c * CELL_SIZE;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, ARENA_HEIGHT);
    }
    for (let r = 1; r < MAZE_ROWS; r++) {
      const y = r * CELL_SIZE;
      ctx.moveTo(0, y);
      ctx.lineTo(ARENA_WIDTH, y);
    }
    ctx.stroke();

    // Subtle corner alignment dots at cell intersections
    ctx.fillStyle = 'rgba(24, 26, 31, 0.08)';
    for (let r = 1; r < MAZE_ROWS; r++) {
      for (let c = 1; c < MAZE_COLS; c++) {
        ctx.beginPath();
        ctx.arc(c * CELL_SIZE, r * CELL_SIZE, 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 2. Tank tread marks on floor
    this._drawTreadMarks(ctx, state.treadMarks);

    // 3. Maze walls with clean architectural shadow & bevel
    this._drawWalls(ctx, state.maze.walls);

    // 4. Bullet trajectory trails & pointed shells
    this._drawBullets(ctx, state.bullets);

    // 5. Tanks
    if (state.player.hp > 0) {
      this._drawTank(ctx, state.player, COLORS.player);
    }
    if (state.ai.hp > 0) {
      this._drawTank(ctx, state.ai, COLORS.ai);
    }

    // 6. Modern geometric particles (bounce sparks, hit bursts)
    this._drawParticles(ctx, state.particles);

    ctx.restore();
  }

  _drawTreadMarks(ctx, marks) {
    if (!marks.length) return;
    ctx.fillStyle = COLORS.treadMark;
    for (let i = 0; i < marks.length; i++) {
      const m = marks[i];
      const alpha = Math.max(0, m.life / m.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(m.x, m.y);
      ctx.rotate(m.angle);
      ctx.fillRect(-2.5, -13.5, 5, 4);
      ctx.fillRect(-2.5, 9.5, 5, 4);
      ctx.restore();
    }
  }

  _drawWalls(ctx, walls) {
    // Soft directional architectural shadow pass
    ctx.fillStyle = COLORS.wallShadow;
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      if (w.outer) continue;
      this._roundRect(ctx, w.x + 3, w.y + 4, w.w, w.h, 3.5);
      ctx.fill();
    }

    // Main matte wall bodies
    ctx.fillStyle = COLORS.wallFill;
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      if (w.outer) {
        ctx.fillRect(w.x, w.y, w.w, w.h);
      } else {
        this._roundRect(ctx, w.x, w.y, w.w, w.h, 3.5);
        ctx.fill();
      }
    }

    // Subtle architectural top-edge chamfer highlight
    ctx.fillStyle = COLORS.wallTop;
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      if (w.outer) continue;
      if (w.w > w.h) {
        this._roundRect(ctx, w.x + 1.5, w.y + 1.2, w.w - 3, 2.2, 1);
      } else {
        this._roundRect(ctx, w.x + 1.2, w.y + 1.5, 2.2, w.h - 3, 1);
      }
      ctx.fill();
    }
  }

  _drawTank(ctx, tank, palette) {
    ctx.save();
    ctx.translate(tank.x, tank.y);

    // Subtle reload progress ring around tank when reloading (< 3 ammo)
    if (tank.ammo < MAX_AMMO) {
      const progress = Math.min(1, tank.reloadTimer / RELOAD_TIME);
      ctx.beginPath();
      ctx.arc(0, 0, TANK_RADIUS + 8.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
      ctx.strokeStyle = palette.body;
      ctx.globalAlpha = 0.32;
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    ctx.rotate(tank.angle);

    // Ground drop shadow
    ctx.save();
    ctx.translate(2.5, 3.5);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
    this._roundRect(ctx, -17, -15, 34, 30, 5);
    ctx.fill();
    ctx.restore();

    // Left & Right Tracks with animated tread segments
    this._drawSingleTrack(ctx, -16, -15, 32, 6.5, tank.leftTrackPos);
    this._drawSingleTrack(ctx, -16, 8.5, 32, 6.5, tank.rightTrackPos);

    // Tank Hull (chamfered modern rectangle)
    const hullFill = tank.hitFlash > 0 ? '#FFFFFF' : palette.body;
    ctx.fillStyle = hullFill;
    this._roundRect(ctx, -14.5, -10.5, 29, 21, 5);
    ctx.fill();

    // Hull subtle border & front direction indicator notch
    ctx.strokeStyle = palette.bodyDark;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Rear engine louvers (subtle architectural detail)
    ctx.fillStyle = 'rgba(15, 23, 42, 0.18)';
    ctx.fillRect(-11.5, -6, 2, 12);
    ctx.fillRect(-8.5, -6, 2, 12);

    // Cannon Barrel (fixed to hull direction, kicks back on fire)
    const recoil = tank.recoilVisual;
    const barrelLen = TANK_MUZZLE_LENGTH - 3 - recoil;
    ctx.fillStyle = palette.turret;
    this._roundRect(ctx, 2 - recoil, -3.1, barrelLen, 6.2, 2.2);
    ctx.fill();

    // Muzzle tip accent
    ctx.fillStyle = COLORS.trackDark;
    this._roundRect(ctx, 2 - recoil + barrelLen - 3.5, -3.6, 4.2, 7.2, 1.5);
    ctx.fill();

    // Modern circular turret cap
    ctx.beginPath();
    ctx.arc(-1, 0, 8.2, 0, Math.PI * 2);
    ctx.fillStyle = tank.hitFlash > 0 ? '#FFFFFF' : palette.bodyDark;
    ctx.fill();

    // Inner hatch specular ring
    ctx.beginPath();
    ctx.arc(-1.8, 0, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = palette.accent;
    ctx.globalAlpha = 0.85;
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.restore();
  }

  _drawSingleTrack(ctx, x, y, w, h, trackPos) {
    ctx.save();
    ctx.fillStyle = COLORS.trackDark;
    this._roundRect(ctx, x, y, w, h, 2.5);
    ctx.fill();

    // Clip tread grooves inside track
    ctx.beginPath();
    this._roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 2);
    ctx.clip();

    const spacing = 5.5;
    const offset = ((trackPos % spacing) + spacing) % spacing;
    ctx.fillStyle = COLORS.trackGroove;
    for (let gx = x - spacing + offset; gx < x + w + spacing; gx += spacing) {
      ctx.fillRect(gx, y, 2.1, h);
    }
    ctx.restore();
  }

  _drawBullets(ctx, bullets) {
    for (let i = 0; i < bullets.length; i++) {
      const b = bullets[i];
      const palette = b.owner === 'player' ? COLORS.player : COLORS.ai;
      const rem = b.lifetime - b.age;
      const fadeAlpha = rem < 1.2 ? Math.max(0.15, rem / 1.2) : 1;

      // 1. Crisp tapered trajectory trail
      const trail = b.trail;
      if (trail.length >= 2) {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let t = 1; t < trail.length; t++) {
          const frac = t / (trail.length - 1);
          ctx.beginPath();
          ctx.moveTo(trail[t - 1].x, trail[t - 1].y);
          ctx.lineTo(trail[t].x, trail[t].y);
          ctx.strokeStyle = palette.bullet;
          ctx.globalAlpha = frac * frac * 0.34 * fadeAlpha;
          ctx.lineWidth = 1.2 + frac * 3.8;
          ctx.stroke();
        }
        // Connect last trail sample to current bullet position
        const last = trail[trail.length - 1];
        ctx.beginPath();
        ctx.moveTo(last.x, last.y);
        ctx.lineTo(b.x, b.y);
        ctx.strokeStyle = palette.bullet;
        ctx.globalAlpha = 0.36 * fadeAlpha;
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.restore();
      }

      // 2. Pointed / Ogive Warhead Shell (尖頭砲彈)
      const angle = Math.atan2(b.vy, b.vx);
      ctx.save();
      ctx.globalAlpha = fadeAlpha;
      ctx.translate(b.x, b.y);
      ctx.rotate(angle);

      // Subtle shadow
      ctx.save();
      ctx.translate(1.2, 1.8);
      ctx.beginPath();
      ctx.moveTo(9.5, 0);
      ctx.quadraticCurveTo(3.5, -4.4, -5.8, -3.6);
      ctx.lineTo(-7.2, 0);
      ctx.lineTo(-5.8, 3.6);
      ctx.quadraticCurveTo(3.5, 4.4, 9.5, 0);
      ctx.closePath();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
      ctx.fill();
      ctx.restore();

      // Main pointed shell body
      ctx.beginPath();
      ctx.moveTo(9.5, 0); // sharp pointed nose
      ctx.quadraticCurveTo(3.5, -4.4, -5.8, -3.6);
      ctx.lineTo(-7.2, 0); // tapered tail base
      ctx.lineTo(-5.8, 3.6);
      ctx.quadraticCurveTo(3.5, 4.4, 9.5, 0);
      ctx.closePath();
      ctx.fillStyle = palette.bullet;
      ctx.fill();

      // Crisp metallic tip highlight
      ctx.beginPath();
      ctx.moveTo(7.4, 0);
      ctx.quadraticCurveTo(2.5, -1.9, -2.5, -1.4);
      ctx.lineTo(-2.5, 0.2);
      ctx.closePath();
      ctx.fillStyle = '#FFFFFF';
      ctx.globalAlpha = 0.55 * fadeAlpha;
      ctx.fill();

      ctx.restore();
    }
  }

  _drawParticles(ctx, particles) {
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot || 0);
      ctx.fillStyle = p.color;
      if (p.shape === 'ring') {
        ctx.beginPath();
        ctx.arc(0, 0, p.size * (1.8 - alpha * 0.8), 0, Math.PI * 2);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2 * alpha;
        ctx.stroke();
      } else {
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
      }
      ctx.restore();
    }
  }

  _roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }
}
