import {
  ARENA_WIDTH,
  ARENA_HEIGHT,
  CELL_SIZE,
  MAZE_COLS,
  MAZE_ROWS,
  TANK_RADIUS,
  BULLET_RADIUS,
  TANK_MUZZLE_LENGTH,
  MAX_AMMO,
  RELOAD_TIME,
  COLORS,
} from './constants.js?v=20261216a';

export class ArenaRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dpr = 1;
    this.camX = ARENA_WIDTH / 2;
    this.camY = ARENA_HEIGHT / 2;
    this.camZoom = 1;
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

  resetCamera() {
    this.camX = ARENA_WIDTH / 2;
    this.camY = ARENA_HEIGHT / 2;
    this.camZoom = 1;
  }

  /**
   * Converts a client (pointer) coordinate on the canvas into arena coordinates,
   * accounting for active focus camera zoom & pan.
   */
  clientToArena(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: ARENA_WIDTH / 2, y: ARENA_HEIGHT / 2 };
    const nx = (clientX - rect.left) / rect.width;
    const ny = (clientY - rect.top) / rect.height;
    const viewW = ARENA_WIDTH / this.camZoom;
    const viewH = ARENA_HEIGHT / this.camZoom;
    const left = this.camX - viewW / 2;
    const top = this.camY - viewH / 2;
    return {
      x: left + nx * viewW,
      y: top + ny * viewH,
    };
  }

  render(state, dt = 0.016) {
    // Compute target camera state from focusTankId
    let targetZoom = 1;
    let targetX = ARENA_WIDTH / 2;
    let targetY = ARENA_HEIGHT / 2;
    let focusedTank = null;

    if (state.focusTankId) {
      focusedTank = state.tanks.find((t) => t.id === state.focusTankId) || null;
      if (focusedTank) {
        let aimX = focusedTank.x;
        let aimY = focusedTank.y;
        targetZoom = state.focusZoom || 1.85;
        if (state.focusSecondaryId) {
          const sec = state.tanks.find((t) => t.id === state.focusSecondaryId && t.hp > 0);
          if (sec) {
            const d = Math.hypot(sec.x - focusedTank.x, sec.y - focusedTank.y);
            if (d < 230) {
              aimX = focusedTank.x * 0.64 + sec.x * 0.36;
              aimY = focusedTank.y * 0.64 + sec.y * 0.36;
              targetZoom = Math.max(1.38, Math.min(targetZoom, 275 / (d + 108)));
            }
          }
        }
        const halfW = ARENA_WIDTH / (2 * targetZoom);
        const halfH = ARENA_HEIGHT / (2 * targetZoom);
        targetX = Math.max(halfW, Math.min(ARENA_WIDTH - halfW, aimX));
        targetY = Math.max(halfH, Math.min(ARENA_HEIGHT - halfH, aimY));
      }
    }

    const smooth = 1 - Math.exp(-8.5 * Math.min(0.05, Math.max(0.004, dt)));
    this.camZoom += (targetZoom - this.camZoom) * smooth;
    this.camX += (targetX - this.camX) * smooth;
    this.camY += (targetY - this.camY) * smooth;

    // Clamp current camera cleanly inside arena bounds
    const curHalfW = ARENA_WIDTH / (2 * this.camZoom);
    const curHalfH = ARENA_HEIGHT / (2 * this.camZoom);
    this.camX = Math.max(curHalfW, Math.min(ARENA_WIDTH - curHalfW, this.camX));
    this.camY = Math.max(curHalfH, Math.min(ARENA_HEIGHT - curHalfH, this.camY));

    this.renderFrameToContext(
      this.ctx,
      this.canvas.width,
      this.canvas.height,
      state,
      {
        camX: this.camX,
        camY: this.camY,
        camZoom: this.camZoom,
        focusTankId: state.focusTankId || null,
        highlightBanner: null,
      }
    );
  }

  /**
   * Renders any live state or recorded snapshot onto any 2D canvas context
   * (used by both live gameplay and highlight replay / video exporter).
   */
  renderFrameToContext(ctx, canvasW, canvasH, frame, opts = {}) {
    const camX = opts.camX ?? ARENA_WIDTH / 2;
    const camY = opts.camY ?? ARENA_HEIGHT / 2;
    const camZoom = opts.camZoom ?? 1;
    const focusTankId = opts.focusTankId ?? null;

    const scaleX = canvasW / ARENA_WIDTH;
    const scaleY = canvasH / ARENA_HEIGHT;

    ctx.save();
    ctx.scale(scaleX, scaleY);

    // Apply camera transform
    ctx.translate(ARENA_WIDTH / 2, ARENA_HEIGHT / 2);
    ctx.scale(camZoom, camZoom);
    ctx.translate(-camX, -camY);

    if (frame.shake > 0.05) {
      const sx = (Math.random() - 0.5) * frame.shake * 8;
      const sy = (Math.random() - 0.5) * frame.shake * 8;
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

    ctx.fillStyle = 'rgba(24, 26, 31, 0.08)';
    for (let r = 1; r < MAZE_ROWS; r++) {
      for (let c = 1; c < MAZE_COLS; c++) {
        ctx.beginPath();
        ctx.arc(c * CELL_SIZE, r * CELL_SIZE, 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 2. Tank tread marks
    this._drawTreadMarks(ctx, frame.treadMarks || []);

    // 3. Maze walls
    this._drawWalls(ctx, frame.maze.walls);

    // Focused tank reference
    const focusedTank = focusTankId
      ? frame.tanks.find((t) => t.id === focusTankId && t.hp > 0) || null
      : null;

    // 3.5 Subtle predictive threat hairlines for focused AI
    if (focusedTank && frame.bullets && frame.bullets.length) {
      this._drawFocusThreatGuides(ctx, focusedTank, frame.bullets);
    }

    // 4. Bullet trails & pointed shells
    this._drawBullets(ctx, frame.bullets || []);

    // 5. All living tanks
    const showLabels = frame.tanks.length > 2 || !!focusTankId;
    for (let i = 0; i < frame.tanks.length; i++) {
      const t = frame.tanks[i];
      if (t.hp > 0) {
        const isFocused = focusTankId && t.id === focusTankId;
        const dimmed = !!(focusTankId && !isFocused);
        this._drawTank(ctx, t, t.palette || COLORS.player, showLabels, isFocused, dimmed);
      }
    }

    // 6. Particles
    this._drawParticles(ctx, frame.particles || []);

    // 7. Focus Reticle & Peak Highlight Ring
    if (focusedTank) {
      this._drawFocusReticle(ctx, focusedTank, opts.peakPulse || 0);
    }

    ctx.restore();

    // Subtle soft edge vignette in screen space when zoomed into Focus View
    if (camZoom > 1.08) {
      const vigAlpha = Math.min(0.24, (camZoom - 1) * 0.25);
      ctx.save();
      const grad = ctx.createRadialGradient(
        canvasW * 0.5,
        canvasH * 0.5,
        Math.min(canvasW, canvasH) * 0.30,
        canvasW * 0.5,
        canvasH * 0.5,
        Math.max(canvasW, canvasH) * 0.68
      );
      grad.addColorStop(0, 'rgba(24, 26, 31, 0)');
      grad.addColorStop(1, `rgba(24, 26, 31, ${vigAlpha.toFixed(3)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvasW, canvasH);
      ctx.restore();
    }

    // Optional clean minimalist watermark / banner for exported highlight video & PNG
    if (opts.highlightBanner) {
      ctx.save();
      const pad = Math.round(canvasW * 0.032);
      const pillH = Math.round(canvasH * 0.048);
      ctx.font = `700 ${Math.round(pillH * 0.48)}px -apple-system, BlinkMacSystemFont, "Noto Sans TC", sans-serif`;
      const text = opts.highlightBanner;
      const tw = ctx.measureText(text).width;
      const pillW = tw + pad * 1.8;
      ctx.fillStyle = 'rgba(24, 26, 31, 0.84)';
      this._roundRect(ctx, pad, pad, pillW, pillH, pillH / 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(text, pad + pad * 0.9, pad + pillH / 2 + 1);
      ctx.restore();
    }

    // Minimalist bottom progress bar for highlight replays & exported videos
    if (typeof opts.progress === 'number') {
      ctx.save();
      const barH = Math.max(3, Math.round(canvasH * 0.007));
      ctx.fillStyle = 'rgba(24, 26, 31, 0.14)';
      ctx.fillRect(0, canvasH - barH, canvasW, barH);
      ctx.fillStyle = '#181A1F';
      ctx.fillRect(0, canvasH - barH, canvasW * Math.max(0, Math.min(1, opts.progress)), barH);
      ctx.restore();
    }
  }

  _drawFocusThreatGuides(ctx, focusedTank, bullets) {
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.1;
    for (let i = 0; i < bullets.length; i++) {
      const b = bullets[i];
      const dx = focusedTank.x - b.x;
      const dy = focusedTank.y - b.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 180 || dist < 1) continue;
      const bSpd = Math.hypot(b.vx, b.vy) || 1;
      const dot = (dx * b.vx + dy * b.vy) / (dist * bSpd);
      if (dot < 0.45) continue; // only approaching bullets

      ctx.strokeStyle = 'rgba(24, 26, 31, 0.24)';
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x + (b.vx / bSpd) * Math.min(dist + 26, 150), b.y + (b.vy / bSpd) * Math.min(dist + 26, 150));
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawFocusReticle(ctx, tank, peakPulse = 0) {
    const pal = tank.palette || COLORS.player;
    const r = TANK_RADIUS + 14;
    ctx.save();
    ctx.translate(tank.x, tank.y);
    if (peakPulse > 0.02) {
      ctx.beginPath();
      ctx.arc(0, 0, r + 6 + (1 - peakPulse) * 16, 0, Math.PI * 2);
      ctx.strokeStyle = pal.body;
      ctx.globalAlpha = peakPulse * 0.55;
      ctx.lineWidth = 2.4;
      ctx.stroke();
    }

    // Subtle hairline circle
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.strokeStyle = pal.body;
    ctx.globalAlpha = 0.26;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Minimal architectural corner ticks (4 arcs)
    ctx.globalAlpha = 0.78;
    ctx.lineWidth = 2.0;
    ctx.lineCap = 'round';
    const arcSpan = 0.34;
    for (let k = 0; k < 4; k++) {
      const a0 = k * (Math.PI / 2) + Math.PI / 4 - arcSpan / 2;
      ctx.beginPath();
      ctx.arc(0, 0, r + 3.5, a0, a0 + arcSpan);
      ctx.stroke();
    }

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
    ctx.fillStyle = COLORS.wallShadow;
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      if (w.outer) continue;
      this._roundRect(ctx, w.x + 3, w.y + 4, w.w, w.h, 3.5);
      ctx.fill();
    }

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

  _drawTank(ctx, tank, palette, showLabel, isFocused = false, dimmed = false) {
    ctx.save();
    if (dimmed) ctx.globalAlpha = 0.72;
    ctx.translate(tank.x, tank.y);

    // Reload progress ring
    if (!tank.infiniteAmmo && tank.ammo < MAX_AMMO) {
      const progress = Math.min(1, tank.reloadTimer / RELOAD_TIME);
      ctx.beginPath();
      ctx.arc(0, 0, TANK_RADIUS + 8.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
      ctx.strokeStyle = palette.body;
      ctx.globalAlpha = (dimmed ? 0.24 : 0.34);
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.globalAlpha = dimmed ? 0.72 : 1;
    }

    ctx.save();
    ctx.rotate(tank.angle);

    // Ground drop shadow
    ctx.save();
    ctx.translate(2.5, 3.5);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
    this._roundRect(ctx, -17, -15, 34, 30, 5);
    ctx.fill();
    ctx.restore();

    // Left & Right Tracks
    this._drawSingleTrack(ctx, -16, -15, 32, 6.5, tank.leftTrackPos);
    this._drawSingleTrack(ctx, -16, 8.5, 32, 6.5, tank.rightTrackPos);

    // Hull
    const hullFill = tank.hitFlash > 0 ? '#FFFFFF' : palette.body;
    ctx.fillStyle = hullFill;
    this._roundRect(ctx, -14.5, -10.5, 29, 21, 5);
    ctx.fill();

    ctx.strokeStyle = palette.bodyDark;
    ctx.lineWidth = isFocused ? 1.8 : 1.4;
    ctx.stroke();

    ctx.fillStyle = 'rgba(15, 23, 42, 0.18)';
    ctx.fillRect(-11.5, -6, 2, 12);
    ctx.fillRect(-8.5, -6, 2, 12);

    // Barrel
    const recoil = tank.recoilVisual;
    const barrelLen = TANK_MUZZLE_LENGTH - 3 - recoil;
    ctx.fillStyle = palette.turret;
    this._roundRect(ctx, 2 - recoil, -3.1, barrelLen, 6.2, 2.2);
    ctx.fill();

    ctx.fillStyle = COLORS.trackDark;
    this._roundRect(ctx, 2 - recoil + barrelLen - 3.5, -3.6, 4.2, 7.2, 1.5);
    ctx.fill();

    // Turret cap
    ctx.beginPath();
    ctx.arc(-1, 0, 8.2, 0, Math.PI * 2);
    ctx.fillStyle = tank.hitFlash > 0 ? '#FFFFFF' : palette.bodyDark;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(-1.8, 0, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = palette.accent;
    ctx.globalAlpha = (dimmed ? 0.6 : 0.85);
    ctx.fill();
    ctx.globalAlpha = dimmed ? 0.72 : 1;

    ctx.restore();

    // Compact overhead label
    if (showLabel) {
      ctx.font = isFocused
        ? '800 9.5px -apple-system, BlinkMacSystemFont, sans-serif'
        : '700 9px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = isFocused ? palette.bodyDark : 'rgba(24, 26, 31, 0.72)';
      ctx.fillText(tank.label, 0, isFocused ? -28 : -23);
    }

    ctx.restore();
  }

  _drawSingleTrack(ctx, x, y, w, h, trackPos) {
    ctx.save();
    ctx.fillStyle = COLORS.trackDark;
    this._roundRect(ctx, x, y, w, h, 2.5);
    ctx.fill();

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
      const palette = b.palette || COLORS.player;
      const rem = b.lifetime - b.age;
      const fadeAlpha = rem < 1.2 ? Math.max(0.15, rem / 1.2) : 1;

      const trail = b.trail;
      if (trail && trail.length >= 2) {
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

      const angle = Math.atan2(b.vy, b.vx);
      ctx.save();
      ctx.globalAlpha = fadeAlpha;
      ctx.translate(b.x, b.y);
      ctx.rotate(angle);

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

      ctx.beginPath();
      ctx.moveTo(9.5, 0);
      ctx.quadraticCurveTo(3.5, -4.4, -5.8, -3.6);
      ctx.lineTo(-7.2, 0);
      ctx.lineTo(-5.8, 3.6);
      ctx.quadraticCurveTo(3.5, 4.4, 9.5, 0);
      ctx.closePath();
      ctx.fillStyle = palette.bullet;
      ctx.fill();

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
