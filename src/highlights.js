import {
  ARENA_WIDTH,
  ARENA_HEIGHT,
  TANK_RADIUS,
  BULLET_RADIUS,
  BULLET_SELF_GRACE,
} from './constants.js?v=20261215e';

const MAX_BUFFER_FRAMES = 230;
const PRE_EVENT_SECONDS = 2.2;
const POST_EVENT_SECONDS = 0.95;
const MAX_SAVED_HIGHLIGHTS = 24;

let nextHighlightId = 1;

export class HighlightRecorder {
  constructor(renderer, { onHighlightToast, onHighlightSaved } = {}) {
    this.renderer = renderer;
    this.onHighlightToast = onHighlightToast || (() => {});
    this.onHighlightSaved = onHighlightSaved || (() => {});

    this.buffer = [];
    this.sampleAccum = 0;
    this.activeTrackers = new Map();
    this.pendingClips = [];
    this.recentHitTimes = new Map();
    this.lastClipTriggerTime = new Map();
    this.lastKillTime = new Map();
    this.killStreak = new Map();
    this.dodgeCounts = new Map();
    this.highlights = [];
    this._bulletUidMap = new WeakMap();
    this._nextBulletUid = 1;
  }

  resetRound() {
    this.buffer = [];
    this.sampleAccum = 0;
    this.activeTrackers.clear();
    this.pendingClips = [];
    this.recentHitTimes.clear();
    this.lastClipTriggerTime.clear();
    this.lastKillTime.clear();
    this.killStreak.clear();
    this.dodgeCounts.clear();
  }

  clearAllHighlights() {
    this.highlights = [];
  }

  getDodgeCount(tankId) {
    return this.dodgeCounts.get(tankId) || 0;
  }

  notifyTankHit(tankId, roundTime) {
    this.recentHitTimes.set(tankId, roundTime);
  }

  /**
   * Detects broader combat highlights: multi-bounce ricochet snipes, 1-HP clutch kills,
   * rapid multi-kills, and decisive final kills.
   */
  notifyBulletImpact(bullet, victim, shooter, state, isFinalKill = false) {
    if (!victim) return;
    this.notifyTankHit(victim.id, state.roundTime);
    if (!shooter || shooter.id === victim.id) return;

    const killed = victim.hp <= 0;
    const bounces = bullet.bounces || 0;
    let streak = 0;

    if (killed) {
      const prevKillT = this.lastKillTime.get(shooter.id) ?? -99;
      streak = state.roundTime - prevKillT <= 4.2 ? (this.killStreak.get(shooter.id) || 1) + 1 : 1;
      this.lastKillTime.set(shooter.id, state.roundTime);
      this.killStreak.set(shooter.id, streak);
    }

    let badge = null;
    let detail = '';
    let focusId = shooter.id;

    if (killed && streak >= 2) {
      badge = streak >= 3 ? `${streak}連擊殺` : '快速雙殺';
      detail = `擊毀 ${victim.label}`;
    } else if (bounces >= 2) {
      badge = killed ? `${bounces}彈反彈絕殺` : `${bounces}彈反彈神狙`;
      detail = `命中 ${victim.label}`;
      focusId = victim.id; // show the dramatic ricochet impact on victim
    } else if (killed && shooter.hp === 1) {
      badge = '殘血反殺';
      detail = `1HP 反殺 ${victim.label}`;
    } else if (killed && isFinalKill) {
      badge = bounces >= 1 ? '反彈決勝殺' : '決勝擊殺';
      detail = `終結 ${victim.label}`;
      focusId = victim.id;
    }

    if (!badge) return;

    const color = shooter.palette ? shooter.palette.body : '#181A1F';
    this.pendingClips.push({
      category: 'shot',
      tankId: focusId,
      tankLabel: shooter.label,
      tankColor: color,
      peakTime: state.roundTime,
      startAt: Math.max(0, state.roundTime - PRE_EVENT_SECONDS),
      endAt: state.roundTime + POST_EVENT_SECONDS,
      minClearance: 0,
      dodgeCount: 0,
      badgeOverride: badge,
      detailOverride: detail,
    });

    this.onHighlightToast({
      tankId: focusId,
      tankLabel: shooter.label,
      badge,
      detail,
    });
  }

  _getBulletUid(bullet) {
    let uid = this._bulletUidMap.get(bullet);
    if (!uid) {
      uid = this._nextBulletUid++;
      this._bulletUidMap.set(bullet, uid);
    }
    return uid;
  }

  /**
   * Call once per simulation step during active play (both AI Brawl & VS Mode).
   */
  recordStep(state, dt, enabled, focusTankId, evadingMap) {
    if (!enabled) return;

    // 1. Sample compact frame snapshot at ~60Hz
    this.sampleAccum += dt;
    if (this.sampleAccum >= 0.0165 || this.buffer.length === 0) {
      this.sampleAccum = 0;
      this.buffer.push(this._captureSnapshot(state));
      if (this.buffer.length > MAX_BUFFER_FRAMES) {
        this.buffer.shift();
      }
    }

    // 2. Counterfactual + razor-graze bullet dodge tracking
    const hitDist = TANK_RADIUS + BULLET_RADIUS;
    const enterRadius = hitDist + 56;
    const exitRadius = hitDist + 72;
    const liveBulletKeys = new Set();

    for (let i = 0; i < state.tanks.length; i++) {
      const tank = state.tanks[i];
      if (tank.hp <= 0) continue;

      const isFocused = !!(focusTankId && tank.id === focusTankId);

      for (let bIdx = 0; bIdx < state.bullets.length; bIdx++) {
        const b = state.bullets[bIdx];
        if (b.owner === tank.id && b.bounces === 0 && b.age < BULLET_SELF_GRACE) continue;

        const bUid = this._getBulletUid(b);
        const key = `${tank.id}|${bUid}`;
        liveBulletKeys.add(key);

        const dx = b.x - tank.x;
        const dy = b.y - tank.y;
        const dist = Math.hypot(dx, dy) || 0.001;
        const clearance = dist - hitDist;
        const rvx = b.vx - tank.vx;
        const rvy = b.vy - tank.vy;
        const radialVel = (dx * rvx + dy * rvy) / dist;

        let tr = this.activeTrackers.get(key);
        if (!tr) {
          if (dist < enterRadius && radialVel < -15) {
            // Compute counterfactual: if tank kept its entry velocity without evading, how close would this bullet come?
            const cfDist = linearClosestApproach(
              tank.x,
              tank.y,
              tank.vx,
              tank.vy,
              b.x,
              b.y,
              b.vx,
              b.vy,
              0.55
            );
            tr = {
              tankId: tank.id,
              tankLabel: tank.label,
              tankColor: tank.palette ? tank.palette.body : '#181A1F',
              isFocused,
              entryTime: state.roundTime,
              entryX: tank.x,
              entryY: tank.y,
              entryVx: tank.vx,
              entryVy: tank.vy,
              counterfactualDist: cfDist,
              minClearance: clearance,
              closestTime: state.roundTime,
              evasionDisplacement: 0,
              wasEvading: !!(evadingMap && evadingMap.get(tank.id)),
              bouncesSeen: b.bounces || 0,
            };
            this.activeTrackers.set(key, tr);
          }
        } else {
          if (clearance < tr.minClearance) {
            tr.minClearance = clearance;
            tr.closestTime = state.roundTime;
            const elapsed = Math.max(0, state.roundTime - tr.entryTime);
            const unEvadedX = tr.entryX + tr.entryVx * elapsed;
            const unEvadedY = tr.entryY + tr.entryVy * elapsed;
            tr.evasionDisplacement = Math.max(
              tr.evasionDisplacement,
              Math.hypot(tank.x - unEvadedX, tank.y - unEvadedY)
            );
            if (evadingMap && evadingMap.get(tank.id)) tr.wasEvading = true;
          }
          if ((radialVel > 16 && dist > tr.minClearance + hitDist + 4) || dist > exitRadius) {
            this._finalizeDodgeTracker(tr, state, focusTankId);
            this.activeTrackers.delete(key);
          }
        }
      }
    }

    for (const [key, tr] of this.activeTrackers.entries()) {
      if (!liveBulletKeys.has(key)) {
        this._finalizeDodgeTracker(tr, state, focusTankId);
        this.activeTrackers.delete(key);
      }
    }

    // 3. Finalize pending clips once post-event tail is complete
    for (let i = this.pendingClips.length - 1; i >= 0; i--) {
      const clip = this.pendingClips[i];
      if (state.roundTime >= clip.endAt) {
        this._commitPendingClip(clip, state.maze);
        this.pendingClips.splice(i, 1);
      }
    }
  }

  flushPending(maze) {
    for (let i = 0; i < this.pendingClips.length; i++) {
      this._commitPendingClip(this.pendingClips[i], maze);
    }
    this.pendingClips = [];
  }

  _finalizeDodgeTracker(tr, state, focusTankId) {
    const hitDist = TANK_RADIUS + BULLET_RADIUS;

    // Reject if tank took damage around this moment
    const lastHit = this.recentHitTimes.get(tr.tankId) ?? -99;
    if (Math.abs(state.roundTime - lastHit) < 0.25) return;
    if (tr.minClearance <= 0.15) return;

    // Accurate dual verification:
    // A) Razor Graze: hair's-breadth miss <= 8.5px (<= 10.5px for focused tank)
    const razorLimit = tr.isFocused ? 10.5 : 8.5;
    const isRazorGraze = tr.minClearance <= razorLimit;

    // B) Active Counterfactual Swerve: bullet WOULD have hit un-evaded path, and tank actively swerved out!
    const wasLethalThreat = tr.counterfactualDist <= hitDist + 5.0;
    const activeLimit = tr.isFocused ? 26.0 : 21.0;
    const isActiveSwerve =
      wasLethalThreat &&
      tr.minClearance <= activeLimit &&
      (tr.evasionDisplacement >= 8.5 || tr.wasEvading);

    if (!isRazorGraze && !isActiveSwerve) return;

    // Global highlight hunting: record verified dodges across ALL tanks in the entire arena
    // (regardless of which tank the camera is currently focused on).

    const prevCount = this.dodgeCounts.get(tr.tankId) || 0;
    this.dodgeCounts.set(tr.tankId, prevCount + 1);

    // Upgrade existing pending dodge clip for same tank into multi-dodge weave!
    const existingPending = this.pendingClips.find((c) => c.category === 'dodge' && c.tankId === tr.tankId);
    if (existingPending) {
      existingPending.dodgeCount += 1;
      existingPending.minClearance = Math.min(existingPending.minClearance, tr.minClearance);
      existingPending.endAt = Math.max(existingPending.endAt, state.roundTime + POST_EVENT_SECONDS);
      const badge = existingPending.dodgeCount >= 3 ? `${existingPending.dodgeCount}連極限閃避` : '雙連閃避';
      this.onHighlightToast({
        tankId: tr.tankId,
        tankLabel: tr.tankLabel,
        badge,
        detail: `淨距 ${existingPending.minClearance.toFixed(1)}px`,
      });
      return;
    }

    const lastTrig = this.lastClipTriggerTime.get(tr.tankId) ?? -99;
    const dodgeBadge = isRazorGraze && tr.minClearance <= 6.0 ? '極限擦彈' : isActiveSwerve ? '身法急閃' : '精準閃避';

    if (state.roundTime - lastTrig < 1.6) {
      this.onHighlightToast({
        tankId: tr.tankId,
        tankLabel: tr.tankLabel,
        badge: dodgeBadge,
        detail: `淨距 ${tr.minClearance.toFixed(1)}px`,
      });
      return;
    }

    this.lastClipTriggerTime.set(tr.tankId, state.roundTime);
    this.pendingClips.push({
      category: 'dodge',
      tankId: tr.tankId,
      tankLabel: tr.tankLabel,
      tankColor: tr.tankColor,
      peakTime: tr.closestTime,
      startAt: Math.max(0, tr.closestTime - PRE_EVENT_SECONDS),
      endAt: state.roundTime + POST_EVENT_SECONDS,
      minClearance: tr.minClearance,
      dodgeCount: 1,
      badgeOverride: dodgeBadge,
      detailOverride: null,
    });

    this.onHighlightToast({
      tankId: tr.tankId,
      tankLabel: tr.tankLabel,
      badge: dodgeBadge,
      detail: `淨距 ${tr.minClearance.toFixed(1)}px`,
    });
  }

  _commitPendingClip(clip, maze) {
    const frames = this.buffer.filter((f) => f.t >= clip.startAt && f.t <= clip.endAt);
    if (frames.length < 10) return;

    let peakIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < frames.length; i++) {
      const d = Math.abs(frames[i].t - clip.peakTime);
      if (d < bestDiff) {
        bestDiff = d;
        peakIdx = i;
      }
    }

    let badge = clip.badgeOverride;
    if (clip.category === 'dodge') {
      if (clip.dodgeCount >= 3) badge = `${clip.dodgeCount}連極限閃避`;
      else if (clip.dodgeCount === 2) badge = '雙連閃避';
      else if (clip.minClearance <= 6.0) badge = '極限擦彈';
    }

    const detailText =
      clip.detailOverride ||
      `淨距 ${clip.minClearance.toFixed(1)}px`;

    const hl = {
      id: nextHighlightId++,
      category: clip.category || 'dodge',
      tankId: clip.tankId,
      tankLabel: clip.tankLabel,
      tankColor: clip.tankColor,
      roundTime: clip.peakTime,
      duration: Math.max(0.5, frames[frames.length - 1].t - frames[0].t),
      minClearance: clip.minClearance,
      dodgeCount: clip.dodgeCount,
      badge,
      detailText,
      peakIdx,
      mazeWalls: maze.walls.map((w) => ({ ...w })),
      frames,
      thumbnailUrl: '',
    };

    hl.thumbnailUrl = this.renderThumbnail(hl);

    this.highlights.unshift(hl);
    if (this.highlights.length > MAX_SAVED_HIGHLIGHTS) {
      this.highlights.length = MAX_SAVED_HIGHLIGHTS;
    }

    this.onHighlightSaved(hl);
  }

  _captureSnapshot(state) {
    return {
      t: state.roundTime,
      shake: state.shake,
      tanks: state.tanks.map((t) => ({
        id: t.id,
        label: t.label,
        x: t.x,
        y: t.y,
        angle: t.angle,
        hp: t.hp,
        ammo: t.ammo,
        reloadTimer: t.reloadTimer,
        infiniteAmmo: t.infiniteAmmo,
        leftTrackPos: t.leftTrackPos,
        rightTrackPos: t.rightTrackPos,
        recoilVisual: t.recoilVisual,
        hitFlash: t.hitFlash,
        palette: t.palette,
      })),
      bullets: state.bullets.map((b) => ({
        x: b.x,
        y: b.y,
        vx: b.vx,
        vy: b.vy,
        age: b.age,
        lifetime: b.lifetime,
        palette: b.palette,
        trail: b.trail.map((pt) => ({ x: pt.x, y: pt.y })),
      })),
      particles: state.particles.map((p) => ({
        x: p.x,
        y: p.y,
        size: p.size,
        color: p.color,
        life: p.life,
        maxLife: p.maxLife,
        rot: p.rot,
        shape: p.shape,
      })),
      treadMarks: state.treadMarks.slice(-80).map((m) => ({
        x: m.x,
        y: m.y,
        angle: m.angle,
        life: m.life,
        maxLife: m.maxLife,
      })),
    };
  }

  _computeClampedCam(frame, focusTankId, zoom = 1.9) {
    const tank = frame.tanks.find((t) => t.id === focusTankId);
    if (!tank) return { camX: ARENA_WIDTH / 2, camY: ARENA_HEIGHT / 2, camZoom: 1 };
    const halfW = ARENA_WIDTH / (2 * zoom);
    const halfH = ARENA_HEIGHT / (2 * zoom);
    return {
      camX: Math.max(halfW, Math.min(ARENA_WIDTH - halfW, tank.x)),
      camY: Math.max(halfH, Math.min(ARENA_HEIGHT - halfH, tank.y)),
      camZoom: zoom,
    };
  }


  /**
   * Global Highlight Hunter (Auto-Director):
   * Scores every living tank across the entire arena by imminent bullet danger,
   * active evasive maneuvering, crossfire density, and 1-HP clutch tension.
   * Returns { tankId, score } for the hottest moment on the map.
   */
  findGlobalHotspot(state, evadingMap) {
    const hitDist = TANK_RADIUS + BULLET_RADIUS;
    let bestId = null;
    let bestScore = -1;

    for (let i = 0; i < state.tanks.length; i++) {
      const t = state.tanks[i];
      if (t.hp <= 0) continue;

      let score = 0;
      if (evadingMap && evadingMap.get(t.id)) score += 75;
      if (t.hp === 1) score += 35;

      let urgentCount = 0;
      for (let bIdx = 0; bIdx < state.bullets.length; bIdx++) {
        const b = state.bullets[bIdx];
        if (b.owner === t.id && b.bounces === 0 && b.age < BULLET_SELF_GRACE) continue;
        const dx = b.x - t.x;
        const dy = b.y - t.y;
        const dist = Math.hypot(dx, dy) || 1;
        if (dist > 220) continue;

        const rvx = b.vx - t.vx;
        const rvy = b.vy - t.vy;
        const radialVel = (dx * rvx + dy * rvy) / dist;
        if (radialVel < -20) {
          const cfDist = linearClosestApproach(t.x, t.y, t.vx, t.vy, b.x, b.y, b.vx, b.vy, 0.75);
          if (cfDist < hitDist + 38) {
            urgentCount++;
            score += (160 / (dist / 120 + 0.35)) * (cfDist < hitDist + 14 ? 1.45 : 0.85);
          }
        }
      }
      if (urgentCount >= 2) score += urgentCount * 55;

      // Slight proximity tension bonus when two tanks are in close duel
      for (let j = 0; j < state.tanks.length; j++) {
        if (i === j) continue;
        const o = state.tanks[j];
        if (o.hp <= 0) continue;
        const d = Math.hypot(o.x - t.x, o.y - t.y);
        if (d < 160) score += (160 - d) * 0.25;
      }

      if (score > bestScore) {
        bestScore = score;
        bestId = t.id;
      }
    }

    return { tankId: bestId, score: bestScore };
  }

  renderThumbnail(hl) {
    const canvas = document.createElement('canvas');
    canvas.width = 180;
    canvas.height = 240;
    const ctx = canvas.getContext('2d');
    const peakFrame = hl.frames[hl.peakIdx] || hl.frames[0];
    const cam = this._computeClampedCam(peakFrame, hl.tankId, 2.0);
    this.renderer.renderFrameToContext(
      ctx,
      canvas.width,
      canvas.height,
      { ...peakFrame, maze: { walls: hl.mazeWalls } },
      { ...cam, focusTankId: hl.tankId }
    );
    return canvas.toDataURL('image/png');
  }

  downloadPng(hl) {
    const canvas = document.createElement('canvas');
    canvas.width = 600;
    canvas.height = 800;
    const ctx = canvas.getContext('2d');
    const peakFrame = hl.frames[hl.peakIdx] || hl.frames[0];
    const cam = this._computeClampedCam(peakFrame, hl.tankId, 1.92);
    const banner = `TANK MOVE · ${hl.tankLabel} ${hl.badge} (${hl.detailText})`;
    this.renderer.renderFrameToContext(
      ctx,
      canvas.width,
      canvas.height,
      { ...peakFrame, maze: { walls: hl.mazeWalls } },
      { ...cam, focusTankId: hl.tankId, highlightBanner: banner }
    );
    const link = document.createElement('a');
    link.download = `tank-move-${hl.tankLabel}-${hl.roundTime.toFixed(1)}s.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }

  async downloadVideo(hl, onProgress = () => {}) {
    const canvas = document.createElement('canvas');
    canvas.width = 450;
    canvas.height = 600;
    const ctx = canvas.getContext('2d');

    if (typeof canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
      this.downloadPng(hl);
      return { format: 'png' };
    }

    const mimeCandidates = [
      { mime: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
      { mime: 'video/mp4', ext: 'mp4' },
      { mime: 'video/webm;codecs=vp9', ext: 'webm' },
      { mime: 'video/webm;codecs=vp8', ext: 'webm' },
      { mime: 'video/webm', ext: 'webm' },
    ];
    let chosen = null;
    for (const c of mimeCandidates) {
      if (MediaRecorder.isTypeSupported(c.mime)) {
        chosen = c;
        break;
      }
    }
    if (!chosen) {
      this.downloadPng(hl);
      return { format: 'png' };
    }

    const stream = canvas.captureStream(30);
    const recorder = new MediaRecorder(stream, {
      mimeType: chosen.mime,
      videoBitsPerSecond: 2_200_000,
    });
    const chunks = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const donePromise = new Promise((resolve) => {
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: chosen.mime });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `tank-move-${hl.tankLabel}-${hl.roundTime.toFixed(1)}s.${chosen.ext}`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        resolve({ format: chosen.ext });
      };
    });

    const banner = `TANK MOVE · ${hl.tankLabel} ${hl.badge} (${hl.detailText})`;
    const zoom = 1.9;
    const firstCam = this._computeClampedCam(hl.frames[0], hl.tankId, zoom);
    let camX = firstCam.camX;
    let camY = firstCam.camY;

    recorder.start();

    const stepStride = Math.max(1, Math.round(hl.frames.length / 95));
    for (let i = 0; i < hl.frames.length; i += stepStride) {
      const f = hl.frames[i];
      const targetCam = this._computeClampedCam(f, hl.tankId, zoom);
      camX += (targetCam.camX - camX) * 0.25;
      camY += (targetCam.camY - camY) * 0.25;

      this.renderer.renderFrameToContext(
        ctx,
        canvas.width,
        canvas.height,
        { ...f, maze: { walls: hl.mazeWalls } },
        {
          camX,
          camY,
          camZoom: zoom,
          focusTankId: hl.tankId,
          highlightBanner: banner,
        }
      );

      onProgress(Math.min(1, i / hl.frames.length));
      await new Promise((r) => setTimeout(r, 33));
    }

    onProgress(1);
    recorder.stop();
    return donePromise;
  }
}

/**
 * Exact minimum Euclidean distance between two linearly moving points over t in [0, maxT].
 */
function linearClosestApproach(ax, ay, avx, avy, bx, by, bvx, bvy, maxT) {
  const rx = ax - bx;
  const ry = ay - by;
  const dvx = avx - bvx;
  const dvy = avy - bvy;
  const denom = dvx * dvx + dvy * dvy;
  let t = 0;
  if (denom > 1e-6) {
    t = -(rx * dvx + ry * dvy) / denom;
    if (t < 0) t = 0;
    else if (t > maxT) t = maxT;
  }
  return Math.hypot(rx + dvx * t, ry + dvy * t);
}
