import {
  ARENA_WIDTH,
  ARENA_HEIGHT,
  TANK_RADIUS,
  BULLET_RADIUS,
  BULLET_SELF_GRACE,
} from './constants.js?v=20261215d';

const MAX_BUFFER_FRAMES = 220;
const PRE_EVENT_SECONDS = 2.1;
const POST_EVENT_SECONDS = 0.95;
const MAX_SAVED_HIGHLIGHTS = 16;

let nextHighlightId = 1;

export class HighlightRecorder {
  constructor(renderer, { onDodgeToast, onHighlightSaved } = {}) {
    this.renderer = renderer;
    this.onDodgeToast = onDodgeToast || (() => {});
    this.onHighlightSaved = onHighlightSaved || (() => {});

    this.buffer = [];
    this.sampleAccum = 0;
    this.activeTrackers = new Map(); // key: `${tankId}|${bulletId}` -> tracker
    this.pendingClips = [];
    this.recentHitTimes = new Map(); // tankId -> roundTime
    this.lastClipTriggerTime = new Map(); // tankId -> roundTime
    this.dodgeCounts = new Map(); // tankId -> total dodges this round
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

  _getBulletUid(bullet) {
    let uid = this._bulletUidMap.get(bullet);
    if (!uid) {
      uid = this._nextBulletUid++;
      this._bulletUidMap.set(bullet, uid);
    }
    return uid;
  }

  /**
   * Call once per simulation step during AI Brawl (or any active round).
   */
  recordStep(state, dt, enabled, focusTankId, evadingMap) {
    if (!enabled) return;

    // 1. Sample compact frame snapshot at ~55-60Hz
    this.sampleAccum += dt;
    if (this.sampleAccum >= 0.0165 || this.buffer.length === 0) {
      this.sampleAccum = 0;
      this.buffer.push(this._captureSnapshot(state));
      if (this.buffer.length > MAX_BUFFER_FRAMES) {
        this.buffer.shift();
      }
    }

    // 2. Track close-call bullet dodges for living AI tanks
    const hitDist = TANK_RADIUS + BULLET_RADIUS;
    const enterRadius = hitDist + 34;
    const exitRadius = hitDist + 50;
    const liveBulletKeys = new Set();

    for (let i = 0; i < state.tanks.length; i++) {
      const tank = state.tanks[i];
      if (tank.isPlayer || tank.hp <= 0) continue;

      // If user is focused on one AI, track that AI with a generous threshold (15px);
      // otherwise track all AIs with a tight razor-dodge threshold (10.5px).
      if (focusTankId && tank.id !== focusTankId) continue;
      const dodgeThreshold = focusTankId ? 15.0 : 10.5;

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
        // Relative radial velocity: negative = bullet approaching tank
        const rvx = b.vx - tank.vx;
        const rvy = b.vy - tank.vy;
        const radialVel = (dx * rvx + dy * rvy) / dist;

        let tr = this.activeTrackers.get(key);
        if (!tr) {
          if (dist < enterRadius && radialVel < -18) {
            tr = {
              tankId: tank.id,
              tankLabel: tank.label,
              tankColor: tank.palette ? tank.palette.body : '#181A1F',
              minClearance: clearance,
              closestTime: state.roundTime,
              wasEvading: !!(evadingMap && evadingMap.get(tank.id)),
              threshold: dodgeThreshold,
              enteredAt: state.roundTime,
            };
            this.activeTrackers.set(key, tr);
          }
        } else {
          if (clearance < tr.minClearance) {
            tr.minClearance = clearance;
            tr.closestTime = state.roundTime;
            if (evadingMap && evadingMap.get(tank.id)) tr.wasEvading = true;
          }
          // Bullet has clearly passed closest approach and is receding
          if ((radialVel > 18 && dist > tr.minClearance + hitDist + 4) || dist > exitRadius) {
            this._finalizeTracker(tr, state);
            this.activeTrackers.delete(key);
          }
        }
      }
    }

    // Finalize trackers whose bullets disappeared (expired or hit wall/other tank)
    for (const [key, tr] of this.activeTrackers.entries()) {
      if (!liveBulletKeys.has(key)) {
        this._finalizeTracker(tr, state);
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

  _finalizeTracker(tr, state) {
    // Reject if the tank actually took damage right around this moment
    const lastHit = this.recentHitTimes.get(tr.tankId) ?? -99;
    if (Math.abs(state.roundTime - lastHit) < 0.25) return;

    // Must be a genuine close dodge (positive clearance, within threshold)
    if (tr.minClearance <= 0.2 || tr.minClearance > tr.threshold) return;

    const prevCount = this.dodgeCounts.get(tr.tankId) || 0;
    this.dodgeCounts.set(tr.tankId, prevCount + 1);

    // Check if there is already a pending clip for this tank we can upgrade into a multi-dodge combo!
    const existingPending = this.pendingClips.find((c) => c.tankId === tr.tankId);
    if (existingPending) {
      existingPending.dodgeCount += 1;
      existingPending.minClearance = Math.min(existingPending.minClearance, tr.minClearance);
      existingPending.endAt = Math.max(existingPending.endAt, state.roundTime + POST_EVENT_SECONDS);
      this.onDodgeToast({
        tankId: tr.tankId,
        tankLabel: tr.tankLabel,
        tankColor: tr.tankColor,
        clearance: tr.minClearance,
        combo: existingPending.dodgeCount,
      });
      return;
    }

    // Cooldown per tank to prevent overlapping spam clips
    const lastTrig = this.lastClipTriggerTime.get(tr.tankId) ?? -99;
    if (state.roundTime - lastTrig < 1.8) {
      this.onDodgeToast({
        tankId: tr.tankId,
        tankLabel: tr.tankLabel,
        tankColor: tr.tankColor,
        clearance: tr.minClearance,
        combo: 1,
      });
      return;
    }

    this.lastClipTriggerTime.set(tr.tankId, state.roundTime);
    this.pendingClips.push({
      tankId: tr.tankId,
      tankLabel: tr.tankLabel,
      tankColor: tr.tankColor,
      peakTime: tr.closestTime,
      startAt: Math.max(0, tr.closestTime - PRE_EVENT_SECONDS),
      endAt: state.roundTime + POST_EVENT_SECONDS,
      minClearance: tr.minClearance,
      dodgeCount: 1,
    });

    this.onDodgeToast({
      tankId: tr.tankId,
      tankLabel: tr.tankLabel,
      tankColor: tr.tankColor,
      clearance: tr.minClearance,
      combo: 1,
    });
  }

  _commitPendingClip(clip, maze) {
    const frames = this.buffer.filter((f) => f.t >= clip.startAt && f.t <= clip.endAt);
    if (frames.length < 12) return;

    // Locate frame closest to peak dodge moment
    let peakIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < frames.length; i++) {
      const d = Math.abs(frames[i].t - clip.peakTime);
      if (d < bestDiff) {
        bestDiff = d;
        peakIdx = i;
      }
    }

    const badge =
      clip.dodgeCount >= 3
        ? `${clip.dodgeCount}連極限閃避`
        : clip.dodgeCount === 2
          ? '雙連閃避'
          : clip.minClearance <= 6.5
            ? '極限擦彈'
            : '精準閃避';

    const hl = {
      id: nextHighlightId++,
      tankId: clip.tankId,
      tankLabel: clip.tankLabel,
      tankColor: clip.tankColor,
      roundTime: clip.peakTime,
      duration: Math.max(0.5, frames[frames.length - 1].t - frames[0].t),
      minClearance: clip.minClearance,
      dodgeCount: clip.dodgeCount,
      badge,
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

  renderThumbnail(hl) {
    const canvas = document.createElement('canvas');
    canvas.width = 180;
    canvas.height = 240;
    const ctx = canvas.getContext('2d');
    const peakFrame = hl.frames[hl.peakIdx] || hl.frames[0];
    const cam = this._computeClampedCam(peakFrame, hl.tankId, 2.05);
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
    const cam = this._computeClampedCam(peakFrame, hl.tankId, 1.95);
    const banner = `TANK MOVE · ${hl.tankLabel} ${hl.badge} (${hl.minClearance.toFixed(1)}px)`;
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

  /**
   * Exports a focused highlight video (MP4 on Safari when supported, WebM on Chrome/Firefox/Android).
   * Falls back cleanly to PNG if MediaRecorder is unavailable.
   */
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

    const banner = `TANK MOVE · ${hl.tankLabel} ${hl.badge} (${hl.minClearance.toFixed(1)}px)`;
    const zoom = 1.9;
    let camX = ARENA_WIDTH / 2;
    let camY = ARENA_HEIGHT / 2;
    const firstCam = this._computeClampedCam(hl.frames[0], hl.tankId, zoom);
    camX = firstCam.camX;
    camY = firstCam.camY;

    recorder.start();

    // Render highlight at ~0.75x smooth cinematic speed (30fps output)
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
