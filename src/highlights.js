import {
  ARENA_WIDTH,
  ARENA_HEIGHT,
  TANK_RADIUS,
  BULLET_RADIUS,
  BULLET_SPEED,
  BULLET_SELF_GRACE,
} from './constants.js?v=20261216a';

const MAX_BUFFER_FRAMES = 240;
const PRE_EVENT_SECONDS = 2.2;
const POST_EVENT_SECONDS = 1.0;
const MAX_SAVED_HIGHLIGHTS = 30;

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
   * Detects broad combat & tactical highlights across the entire arena:
   * - Rapid multi-kills (2+ kills within 4.5s)
   * - Multi-bounce ricochet snipes / kills (2+ bounces) & 1-bounce bank kills
   * - Long-range snipes (bullet flight >= 1.45s / ~350px)
   * - 1-HP clutch kills (殘血反殺)
   * - Anti-rush close-quarters counter-kills (反衝鋒反殺)
   * - Match-deciding final kills (決勝擊殺)
   */
  notifyBulletImpact(bullet, victim, shooter, state, isFinalKill = false) {
    if (!victim) return;
    this.notifyTankHit(victim.id, state.roundTime);
    if (!shooter || shooter.id === victim.id) return;

    const killed = victim.hp <= 0;
    const bounces = bullet.bounces || 0;
    const flightDist = (bullet.age || 0) * BULLET_SPEED;
    const shooterVictimDist = Math.hypot(shooter.x - victim.x, shooter.y - victim.y);
    let streak = 0;

    if (killed) {
      const prevKillT = this.lastKillTime.get(shooter.id) ?? -99;
      streak = state.roundTime - prevKillT <= 4.5 ? (this.killStreak.get(shooter.id) || 1) + 1 : 1;
      this.lastKillTime.set(shooter.id, state.roundTime);
      this.killStreak.set(shooter.id, streak);
    }

    // Check if victim was rushing toward shooter
    let victimWasRushing = false;
    if (shooterVictimDist < 125 && shooterVictimDist > 1) {
      const ux = (shooter.x - victim.x) / shooterVictimDist;
      const uy = (shooter.y - victim.y) / shooterVictimDist;
      const closing = victim.vx * ux + victim.vy * uy;
      if (closing > 55) victimWasRushing = true;
    }

    let badge = null;
    let detail = '';
    let category = 'shot';
    let focusId = shooter.id;
    let secondaryId = victim.id;
    let priority = 50;

    if (killed && streak >= 2) {
      badge = streak >= 3 ? `${streak}連擊殺` : '快速雙殺';
      detail = `擊毀 ${victim.label}`;
      category = 'shot';
      priority = 95 + streak * 5;
    } else if (bounces >= 2) {
      badge = killed ? `${bounces}彈反彈絕殺` : `${bounces}彈反彈神狙`;
      detail = `命中 ${victim.label}`;
      category = 'shot';
      focusId = victim.id;
      secondaryId = shooter.id;
      priority = killed ? 92 : 76;
    } else if (killed && shooter.hp === 1) {
      badge = '殘血反殺';
      detail = `1HP 反殺 ${victim.label}`;
      category = 'tactical';
      priority = 90;
    } else if (killed && victimWasRushing) {
      badge = '反衝鋒反殺';
      detail = `近距攔截 ${victim.label}`;
      category = 'tactical';
      priority = 82;
    } else if (killed && bounces === 1) {
      badge = '折角反彈擊殺';
      detail = `反彈擊毀 ${victim.label}`;
      category = 'shot';
      focusId = victim.id;
      secondaryId = shooter.id;
      priority = 78;
    } else if (flightDist >= 350) {
      badge = killed ? '超遠程狙殺' : '超遠程狙擊';
      detail = `${Math.round(flightDist)}px 命中 ${victim.label}`;
      category = 'shot';
      focusId = victim.id;
      secondaryId = shooter.id;
      priority = killed ? 80 : 65;
    } else if (killed && isFinalKill) {
      badge = '決勝擊殺';
      detail = `終結 ${victim.label}`;
      category = 'shot';
      focusId = victim.id;
      secondaryId = shooter.id;
      priority = 84;
    }

    if (!badge) return;

    const color = shooter.palette ? shooter.palette.body : '#181A1F';
    this.pendingClips.push({
      category,
      priority,
      tankId: focusId,
      secondaryId,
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
      secondaryId,
      tankLabel: shooter.label,
      badge,
      detail,
      priority,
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

    // 2. Global counterfactual + razor-graze bullet dodge tracking across ALL tanks
    const hitDist = TANK_RADIUS + BULLET_RADIUS;
    const enterRadius = hitDist + 60;
    const exitRadius = hitDist + 76;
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
          if (dist < enterRadius && radialVel < -14) {
            const cfDist = linearClosestApproach(
              tank.x,
              tank.y,
              tank.vx,
              tank.vy,
              b.x,
              b.y,
              b.vx,
              b.vy,
              0.6
            );
            tr = {
              tankId: tank.id,
              tankLabel: tank.label,
              tankColor: tank.palette ? tank.palette.body : '#181A1F',
              tankHp: tank.hp,
              tankZeroAmmo: !tank.infiniteAmmo && tank.ammo === 0,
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
            };
            this.activeTrackers.set(key, tr);
          }
        } else {
          if (clearance < tr.minClearance) {
            tr.minClearance = clearance;
            tr.closestTime = state.roundTime;
            tr.tankHp = tank.hp;
            tr.tankZeroAmmo = !tank.infiniteAmmo && tank.ammo === 0;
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
            this._finalizeDodgeTracker(tr, state);
            this.activeTrackers.delete(key);
          }
        }
      }
    }

    for (const [key, tr] of this.activeTrackers.entries()) {
      if (!liveBulletKeys.has(key)) {
        this._finalizeDodgeTracker(tr, state);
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

  _finalizeDodgeTracker(tr, state) {
    const hitDist = TANK_RADIUS + BULLET_RADIUS;

    const lastHit = this.recentHitTimes.get(tr.tankId) ?? -99;
    if (Math.abs(state.roundTime - lastHit) < 0.25) return;
    if (tr.minClearance <= 0.15) return;

    const razorLimit = tr.isFocused ? 11.0 : 9.0;
    const isRazorGraze = tr.minClearance <= razorLimit;

    const wasLethalThreat = tr.counterfactualDist <= hitDist + 5.5;
    const activeLimit = tr.isFocused ? 26.0 : 22.0;
    const isActiveSwerve =
      wasLethalThreat &&
      tr.minClearance <= activeLimit &&
      (tr.evasionDisplacement >= 8.0 || tr.wasEvading);

    if (!isRazorGraze && !isActiveSwerve) return;

    const prevCount = this.dodgeCounts.get(tr.tankId) || 0;
    this.dodgeCounts.set(tr.tankId, prevCount + 1);

    // Upgrade existing pending dodge clip for same tank into multi-dodge weave!
    const existingPending = this.pendingClips.find(
      (c) => (c.category === 'dodge' || c.category === 'tactical') && c.dodgeCount > 0 && c.tankId === tr.tankId
    );
    if (existingPending) {
      existingPending.dodgeCount += 1;
      existingPending.category = 'dodge';
      existingPending.priority = Math.max(existingPending.priority, 85 + existingPending.dodgeCount * 8);
      existingPending.minClearance = Math.min(existingPending.minClearance, tr.minClearance);
      existingPending.endAt = Math.max(existingPending.endAt, state.roundTime + POST_EVENT_SECONDS);
      const badge = existingPending.dodgeCount >= 3 ? `${existingPending.dodgeCount}連極限閃避` : '雙連閃避';
      this.onHighlightToast({
        tankId: tr.tankId,
        tankLabel: tr.tankLabel,
        badge,
        detail: `淨距 ${existingPending.minClearance.toFixed(1)}px`,
        priority: existingPending.priority,
      });
      return;
    }

    // Classify dodge subtype (including 1-HP clutch dodge & 0-ammo survival dodge!)
    let category = 'dodge';
    let dodgeBadge = '精準閃避';
    let priority = 62;
    if (tr.minClearance <= 5.8) {
      dodgeBadge = '極限擦彈';
      priority = 86;
    } else if (tr.tankHp === 1) {
      category = 'tactical';
      dodgeBadge = '殘血閃避';
      priority = 80;
    } else if (tr.tankZeroAmmo) {
      category = 'tactical';
      dodgeBadge = '空彈求生';
      priority = 76;
    } else if (isActiveSwerve) {
      dodgeBadge = '身法急閃';
      priority = 72;
    }

    const lastTrig = this.lastClipTriggerTime.get(tr.tankId) ?? -99;
    if (state.roundTime - lastTrig < 1.5) {
      this.onHighlightToast({
        tankId: tr.tankId,
        tankLabel: tr.tankLabel,
        badge: dodgeBadge,
        detail: `淨距 ${tr.minClearance.toFixed(1)}px`,
        priority,
      });
      return;
    }

    this.lastClipTriggerTime.set(tr.tankId, state.roundTime);
    this.pendingClips.push({
      category,
      priority,
      tankId: tr.tankId,
      secondaryId: null,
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
      priority,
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
    if (clip.dodgeCount >= 3) badge = `${clip.dodgeCount}連極限閃避`;
    else if (clip.dodgeCount === 2) badge = '雙連閃避';
    else if (clip.category === 'dodge' && clip.minClearance <= 5.8) badge = '極限擦彈';

    const detailText =
      clip.detailOverride ||
      `淨距 ${clip.minClearance.toFixed(1)}px`;

    const hl = {
      id: nextHighlightId++,
      category: clip.category || 'dodge',
      priority: clip.priority || 60,
      tankId: clip.tankId,
      secondaryId: clip.secondaryId || null,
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
      // Keep the most recent 20 plus highest-priority older ones up to MAX_SAVED_HIGHLIGHTS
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

  _computeClampedCam(frame, focusTankId, zoom = 1.9, secondaryId = null) {
    const tank = frame.tanks.find((t) => t.id === focusTankId);
    if (!tank) return { camX: ARENA_WIDTH / 2, camY: ARENA_HEIGHT / 2, camZoom: 1 };

    let tx = tank.x;
    let ty = tank.y;
    let z = zoom;

    if (secondaryId) {
      const sec = frame.tanks.find((t) => t.id === secondaryId && t.hp > 0);
      if (sec) {
        const d = Math.hypot(sec.x - tank.x, sec.y - tank.y);
        if (d < 240) {
          tx = tank.x * 0.62 + sec.x * 0.38;
          ty = tank.y * 0.62 + sec.y * 0.38;
          z = Math.max(1.38, Math.min(1.85, 290 / (d + 115)));
        }
      }
    }

    const halfW = ARENA_WIDTH / (2 * z);
    const halfH = ARENA_HEIGHT / (2 * z);
    return {
      camX: Math.max(halfW, Math.min(ARENA_WIDTH - halfW, tx)),
      camY: Math.max(halfH, Math.min(ARENA_HEIGHT - halfH, ty)),
      camZoom: z,
    };
  }

  /**
   * Upgraded Global Highlight Hunter (Auto-Director v2):
   * - Evaluates every living tank with predictive time-to-impact threat, crossfire density,
   *   1-HP clutch survival, 0-ammo reload vulnerability, and close-quarters duel tension.
   * - Returns secondaryId & recommendedZoom for smart 2-tank duel framing, plus currentScore
   *   for smooth hysteresis (zero camera ping-ponging) and a Chinese reason label.
   */
  findGlobalHotspot(state, evadingMap, currentFocusId = null) {
    const hitDist = TANK_RADIUS + BULLET_RADIUS;
    let bestId = null;
    let bestSecondaryId = null;
    let bestScore = -1;
    let bestReason = '高能追蹤';
    let bestZoom = 1.85;
    let currentScore = 0;

    for (let i = 0; i < state.tanks.length; i++) {
      const t = state.tanks[i];
      if (t.hp <= 0) continue;

      let score = 0;
      let reason = '高能追蹤';
      const isEvading = !!(evadingMap && evadingMap.get(t.id));
      const isZeroAmmo = !t.infiniteAmmo && t.ammo === 0;

      if (isEvading) {
        score += 75;
        reason = '極限走位';
      }
      if (t.hp === 1) score += 32;

      let urgentCount = 0;
      let maxBulletThreat = 0;
      for (let bIdx = 0; bIdx < state.bullets.length; bIdx++) {
        const b = state.bullets[bIdx];
        if (b.owner === t.id && b.bounces === 0 && b.age < BULLET_SELF_GRACE) continue;
        const dx = b.x - t.x;
        const dy = b.y - t.y;
        const dist = Math.hypot(dx, dy) || 1;
        if (dist > 240) continue;

        const rvx = b.vx - t.vx;
        const rvy = b.vy - t.vy;
        const radialVel = (dx * rvx + dy * rvy) / dist;
        if (radialVel < -18) {
          const cfDist = linearClosestApproach(t.x, t.y, t.vx, t.vy, b.x, b.y, b.vx, b.vy, 0.8);
          if (cfDist < hitDist + 42) {
            urgentCount++;
            const tti = Math.max(0.08, dist / Math.max(60, -radialVel));
            const threat = (145 / (tti + 0.22)) * (cfDist < hitDist + 14 ? 1.45 : 0.85);
            score += threat;
            if (threat > maxBulletThreat) maxBulletThreat = threat;
          }
        }
      }

      if (urgentCount >= 2) {
        score += urgentCount * 68;
        reason = '交叉火力';
      } else if (t.hp === 1 && urgentCount >= 1) {
        score += 85;
        reason = '殘血危機';
      } else if (isZeroAmmo && urgentCount >= 1) {
        score += 55;
        reason = '空彈求生';
      }

      // Close-quarters duel detection for smart 2-tank framing
      let nearestEnemy = null;
      let nearestDist = Infinity;
      for (let j = 0; j < state.tanks.length; j++) {
        if (i === j) continue;
        const o = state.tanks[j];
        if (o.hp <= 0) continue;
        const d = Math.hypot(o.x - t.x, o.y - t.y);
        if (d < nearestDist) {
          nearestDist = d;
          nearestEnemy = o;
        }
      }

      let secId = null;
      let recZoom = 1.86;
      if (nearestEnemy && nearestDist < 175) {
        score += (175 - nearestDist) * 0.45;
        secId = nearestEnemy.id;
        recZoom = Math.max(1.40, Math.min(1.82, 270 / (nearestDist + 105)));
        if (urgentCount === 0 && !isEvading) reason = '近身對決';
      }

      if (t.id === currentFocusId) {
        currentScore = score;
      }

      if (score > bestScore) {
        bestScore = score;
        bestId = t.id;
        bestSecondaryId = secId;
        bestReason = reason;
        bestZoom = recZoom;
      }
    }

    return {
      tankId: bestId,
      secondaryId: bestSecondaryId,
      score: bestScore,
      currentScore,
      reason: bestReason,
      recommendedZoom: bestZoom,
    };
  }

  renderThumbnail(hl) {
    const canvas = document.createElement('canvas');
    canvas.width = 180;
    canvas.height = 240;
    const ctx = canvas.getContext('2d');
    const peakFrame = hl.frames[hl.peakIdx] || hl.frames[0];
    const cam = this._computeClampedCam(peakFrame, hl.tankId, 2.0, hl.secondaryId);
    this.renderer.renderFrameToContext(
      ctx,
      canvas.width,
      canvas.height,
      { ...peakFrame, maze: { walls: hl.mazeWalls } },
      { ...cam, focusTankId: hl.tankId }
    );
    return canvas.toDataURL('image/png');
  }

  /**
   * Builds a crisp 600x800 key-frame PNG canvas for download or mobile Web Share.
   */
  _buildKeyFrameCanvas(hl) {
    const canvas = document.createElement('canvas');
    canvas.width = 600;
    canvas.height = 800;
    const ctx = canvas.getContext('2d');
    const peakFrame = hl.frames[hl.peakIdx] || hl.frames[0];
    const cam = this._computeClampedCam(peakFrame, hl.tankId, 1.92, hl.secondaryId);
    const banner = `TANK MOVE · ${hl.tankLabel} ${hl.badge} (${hl.detailText})`;
    this.renderer.renderFrameToContext(
      ctx,
      canvas.width,
      canvas.height,
      { ...peakFrame, maze: { walls: hl.mazeWalls } },
      { ...cam, focusTankId: hl.tankId, highlightBanner: banner, peakPulse: 0.9 }
    );
    return canvas;
  }

  /**
   * Builds a universal 2x2 4-frame architectural Storyboard PNG (works on 100% of browsers/apps).
   */
  _buildStoryboardCanvas(hl) {
    const W = 900;
    const H = 1260;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#F3F2EE';
    ctx.fillRect(0, 0, W, H);

    // Header bar
    ctx.fillStyle = '#181A1F';
    ctx.font = '800 28px -apple-system, BlinkMacSystemFont, "Noto Sans TC", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`TANK MOVE · ${hl.tankLabel} ${hl.badge}`, 32, 42);

    ctx.fillStyle = '#5C626E';
    ctx.font = '600 18px -apple-system, BlinkMacSystemFont, "Noto Sans TC", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`${hl.detailText} · ${hl.roundTime.toFixed(1)}s`, W - 32, 42);

    const n = hl.frames.length;
    const p = hl.peakIdx;
    const indices = [
      Math.max(0, Math.min(n - 1, Math.round(p * 0.35))),
      Math.max(0, Math.min(n - 1, p - Math.max(4, Math.round(n * 0.08)))),
      Math.max(0, Math.min(n - 1, p)),
      Math.max(0, Math.min(n - 1, p + Math.max(8, Math.round(n * 0.16)))),
    ];
    const labels = ['1 · 起手', '2 · 迫近', '3 · 關鍵瞬間', '4 · 結果'];

    const cellW = 414;
    const cellH = 552;
    const gap = 24;
    const startX = 24;
    const startY = 82;

    const tmp = document.createElement('canvas');
    tmp.width = cellW;
    tmp.height = cellH;
    const tCtx = tmp.getContext('2d');

    for (let i = 0; i < 4; i++) {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = startX + col * (cellW + gap);
      const y = startY + row * (cellH + gap);
      const f = hl.frames[indices[i]] || hl.frames[0];
      const cam = this._computeClampedCam(f, hl.tankId, 1.9, hl.secondaryId);

      this.renderer.renderFrameToContext(
        tCtx,
        cellW,
        cellH,
        { ...f, maze: { walls: hl.mazeWalls } },
        {
          ...cam,
          focusTankId: hl.tankId,
          highlightBanner: `${labels[i]} (${f.t.toFixed(2)}s)`,
          peakPulse: i === 2 ? 0.95 : 0,
        }
      );

      ctx.drawImage(tmp, x, y);
      ctx.strokeStyle = 'rgba(24, 26, 31, 0.16)';
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, cellW, cellH);
    }

    return canvas;
  }

  downloadPng(hl) {
    const canvas = this._buildKeyFrameCanvas(hl);
    const link = document.createElement('a');
    link.download = `tank-move-${hl.tankLabel}-${hl.roundTime.toFixed(1)}s.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }

  downloadStoryboardPng(hl) {
    const canvas = this._buildStoryboardCanvas(hl);
    const link = document.createElement('a');
    link.download = `tank-move-4grid-${hl.tankLabel}-${hl.roundTime.toFixed(1)}s.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }

  async _renderVideoBlob(hl, onProgress = () => {}) {
    const canvas = document.createElement('canvas');
    canvas.width = 450;
    canvas.height = 600;
    const ctx = canvas.getContext('2d');

    if (typeof canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
      return null;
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
    if (!chosen) return null;

    const stream = canvas.captureStream(30);
    const recorder = new MediaRecorder(stream, {
      mimeType: chosen.mime,
      videoBitsPerSecond: 2_400_000,
    });
    const chunks = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const donePromise = new Promise((resolve) => {
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: chosen.mime });
        resolve({ blob, mime: chosen.mime, ext: chosen.ext });
      };
    });

    const banner = `TANK MOVE · ${hl.tankLabel} ${hl.badge} (${hl.detailText})`;
    const firstCam = this._computeClampedCam(hl.frames[0], hl.tankId, 1.9, hl.secondaryId);
    let camX = firstCam.camX;
    let camY = firstCam.camY;
    let camZoom = firstCam.camZoom;

    recorder.start();

    const stepStride = Math.max(1, Math.round(hl.frames.length / 95));
    for (let i = 0; i < hl.frames.length; i += stepStride) {
      const f = hl.frames[i];
      const targetCam = this._computeClampedCam(f, hl.tankId, 1.9, hl.secondaryId);
      camX += (targetCam.camX - camX) * 0.22;
      camY += (targetCam.camY - camY) * 0.22;
      camZoom += (targetCam.camZoom - camZoom) * 0.22;

      const peakDist = Math.abs(i - hl.peakIdx);
      const peakPulse = peakDist <= 10 ? 1 - peakDist / 10 : 0;

      this.renderer.renderFrameToContext(
        ctx,
        canvas.width,
        canvas.height,
        { ...f, maze: { walls: hl.mazeWalls } },
        {
          camX,
          camY,
          camZoom,
          focusTankId: hl.tankId,
          highlightBanner: banner,
          peakPulse,
          progress: i / Math.max(1, hl.frames.length - 1),
        }
      );

      onProgress(Math.min(1, i / hl.frames.length));
      await new Promise((r) => setTimeout(r, 33));
    }

    onProgress(1);
    recorder.stop();
    return donePromise;
  }

  /**
   * Exports highlight video (MP4/WebM) with native mobile Web Share fallback / storyboard fallback.
   */
  async downloadVideo(hl, onProgress = () => {}, preferShare = false) {
    const res = await this._renderVideoBlob(hl, onProgress);
    if (!res) {
      // Universal fallback for browsers without MediaRecorder (e.g. WeChat / legacy iOS)
      this.downloadStoryboardPng(hl);
      return { format: 'storyboard-png' };
    }

    const filename = `tank-move-${hl.tankLabel}-${hl.roundTime.toFixed(1)}s.${res.ext}`;
    if (preferShare && typeof navigator !== 'undefined' && navigator.share && navigator.canShare) {
      try {
        const file = new File([res.blob], filename, { type: res.mime });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: `TANK MOVE · ${hl.tankLabel} ${hl.badge}`,
            text: `${hl.tankLabel} ${hl.badge} (${hl.detailText})`,
          });
          return { format: `share-${res.ext}` };
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return { format: 'cancelled' };
      }
    }

    const url = URL.createObjectURL(res.blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return { format: res.ext };
  }
}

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
