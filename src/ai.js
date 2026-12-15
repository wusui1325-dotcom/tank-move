import {
  TANK_RADIUS,
  BULLET_RADIUS,
  BULLET_SPEED,
  BULLET_SELF_GRACE,
  TANK_MUZZLE_LENGTH,
  ARENA_WIDTH,
  ARENA_HEIGHT,
} from './constants.js';
import {
  wrapAngle,
  stepTankPhysics,
  simulateBulletPath,
  samplePathAtTime,
  raycastWalls,
} from './physics.js';
import { posToCell, cellCenter, findShortestPath } from './maze.js';

/**
 * Ultra-High Difficulty Strictly Fair Algorithmic AI.
 *
 * Rules guarantee:
 * - Outputs ONLY { jx, jy, fire }, fed into the EXACT SAME physics & firing code as the player.
 * - Zero speed boost, zero turn-rate boost, zero instant-aim, zero extra HP/ammo.
 *
 * Core Algorithms:
 * 1. Exact Multi-Bounce Bullet Trajectory Prediction (up to 3.2s / 6 bounces ahead).
 * 2. Model Predictive Control (MPC / DWA) Evasion: rolls out 25 candidate joystick commands
 *    through the real tracked-tank physics engine over 0.72s to weave through crisscrossing bullets.
 * 3. Multi-Bounce Ricochet & Lead-Shot Solver: scans 72 rays + fine binary/local refinement
 *    around walls (up to 5 bounces) with moving-target lead interception and self-hit safety check.
 * 4. Opportunistic Mid-Dodge Snap-Shot + Maze BFS Flanking Navigation.
 */
export class TankAI {
  constructor() {
    this.cachedShot = null;
    this.shotScanTimer = 0;
    this.lastControl = { jx: 0, jy: 0 };
    this.pathCache = [];
    this.pathTimer = 0;
    this.fireHoldCooldown = 0; // small tactical spacing between burst shots unless guaranteed kill
  }

  reset() {
    this.cachedShot = null;
    this.shotScanTimer = 0;
    this.lastControl = { jx: 0, jy: 0 };
    this.pathCache = [];
    this.pathTimer = 0;
    this.fireHoldCooldown = 0;
  }

  /**
   * Computes fair control input { jx, jy, fire } for this frame.
   */
  decide(ai, player, bullets, maze, dt) {
    if (ai.hp <= 0 || player.hp <= 0) {
      return { jx: 0, jy: 0, fire: false };
    }

    const walls = maze.walls;
    this.shotScanTimer -= dt;
    this.pathTimer -= dt;
    if (this.fireHoldCooldown > 0) this.fireHoldCooldown -= dt;

    // ---------------------------------------------------------
    // 1. Predict all live bullets' multi-bounce trajectories
    // ---------------------------------------------------------
    const predictedBullets = [];
    let urgentThreat = false;
    let highestDanger = 0;

    for (let i = 0; i < bullets.length; i++) {
      const b = bullets[i];
      const remLife = Math.max(0, b.lifetime - b.age);
      const horizon = Math.min(remLife, 3.0);
      if (horizon <= 0.02) continue;

      const segs = simulateBulletPath(b.x, b.y, b.vx, b.vy, horizon, walls, 6);
      // Grace period for own newly fired shell
      const safeUntil = b.owner === ai.id && b.bounces === 0 ? Math.max(0, BULLET_SELF_GRACE - b.age) : 0;

      // Quick proximity check against AI's current position
      let minDistToAi = Infinity;
      let earliestThreatT = Infinity;
      for (let s = 0; s < segs.length; s++) {
        const seg = segs[s];
        if (seg.t1 < safeUntil) continue;
        const d = pointToSegmentDist(ai.x, ai.y, seg.x0, seg.y0, seg.x1, seg.y1);
        if (d < minDistToAi) {
          minDistToAi = d;
          earliestThreatT = Math.max(safeUntil, seg.t0);
        }
      }

      if (minDistToAi < TANK_RADIUS + BULLET_RADIUS + 68 && earliestThreatT < 2.2) {
        const dScore = (TANK_RADIUS + BULLET_RADIUS + 68 - minDistToAi) / (earliestThreatT + 0.18);
        if (dScore > highestDanger) highestDanger = dScore;
        if (minDistToAi < TANK_RADIUS + BULLET_RADIUS + 46 && earliestThreatT < 1.65) {
          urgentThreat = true;
        }
      }

      predictedBullets.push({ bullet: b, segs, safeUntil });
    }

    // ---------------------------------------------------------
    // 2. Refresh multi-bounce firing solution (at ~20Hz)
    // ---------------------------------------------------------
    if (ai.ammo > 0 && this.shotScanTimer <= 0) {
      this.shotScanTimer = 0.05;
      this.cachedShot = this.findBestShot(ai, player, walls);
    } else if (ai.ammo <= 0) {
      this.cachedShot = null;
    }

    // ---------------------------------------------------------
    // 3. Check opportunistic fire right now along current hull angle
    // ---------------------------------------------------------
    let shouldFire = false;
    if (ai.ammo > 0 && this.fireHoldCooldown <= 0) {
      const currentSnap = this.evaluateShotAngle(ai, player, ai.angle, walls, 4, 3.6);
      if (currentSnap && currentSnap.hitsPlayer && currentSnap.safeForSelf) {
        // Don't waste last shell on a very long 4-bounce low-probability shot
        const isGoodShot =
          currentSnap.flightTime < 2.5 ||
          currentSnap.bounces <= 2 ||
          ai.ammo >= 2;
        if (isGoodShot) {
          shouldFire = true;
          // Space burst shots slightly (~0.18s) so 2 shots fan/cover escape angles unless point-blank
          this.fireHoldCooldown = currentSnap.flightTime < 0.45 ? 0.08 : 0.22;
        }
      }
    }

    // ---------------------------------------------------------
    // 4. Compute desired tactical heading (Aim vs Navigate)
    // ---------------------------------------------------------
    let desiredVec = { x: 0, y: 0 };
    let aimingMode = false;

    if (this.cachedShot && ai.ammo > 0 && !urgentThreat) {
      // Turn hull smoothly toward the calculated firing angle!
      const aimAngle = this.cachedShot.angle;
      const angleErr = Math.abs(wrapAngle(aimAngle - ai.angle));
      aimingMode = true;

      if (angleErr > 0.06) {
        // Pivot/steer gently toward aimAngle (low magnitude avoids overshooting into walls)
        const mag = angleErr > 0.6 ? 0.75 : 0.36;
        desiredVec = {
          x: Math.cos(aimAngle) * mag,
          y: Math.sin(aimAngle) * mag,
        };
      } else {
        // Aligned! Hold steady or slight micro-adjust
        desiredVec = {
          x: Math.cos(aimAngle) * 0.12,
          y: Math.sin(aimAngle) * 0.12,
        };
      }
    } else {
      // Navigate maze toward strong tactical position around player
      desiredVec = this.computeNavigationVector(ai, player, maze);
    }

    // ---------------------------------------------------------
    // 5. MPC / DWA Evasive Maneuvering Rollout (High-Skill Dodge)
    // ---------------------------------------------------------
    let chosen;
    if (predictedBullets.length > 0 && (urgentThreat || highestDanger > 18)) {
      chosen = this.selectEvasiveControl(ai, predictedBullets, walls, desiredVec, maze);
    } else {
      // Even when not under immediate threat, verify desiredVec doesn't drive into a stray bullet!
      if (predictedBullets.length > 0) {
        const directRisk = this.evaluateTrajectoryRisk(ai, desiredVec.x, desiredVec.y, predictedBullets, walls);
        if (directRisk.hit || directRisk.minClearance < 16) {
          chosen = this.selectEvasiveControl(ai, predictedBullets, walls, desiredVec, maze);
        } else {
          chosen = { jx: desiredVec.x, jy: desiredVec.y };
        }
      } else {
        chosen = { jx: desiredVec.x, jy: desiredVec.y };
      }
    }

    // Smooth micro-jitter slightly when not in urgent dodge
    if (!urgentThreat && !aimingMode) {
      chosen.jx = chosen.jx * 0.72 + this.lastControl.jx * 0.28;
      chosen.jy = chosen.jy * 0.72 + this.lastControl.jy * 0.28;
    }

    this.lastControl = { jx: chosen.jx, jy: chosen.jy };
    return { jx: chosen.jx, jy: chosen.jy, fire: shouldFire };
  }

  /**
   * Simulates 25 candidate joystick commands using the REAL tracked-tank physics
   * over the next 0.72 seconds and picks the safest, smartest evasive maneuver.
   */
  selectEvasiveControl(ai, predictedBullets, walls, desiredVec, maze) {
    const candidates = [{ jx: 0, jy: 0 }]; // Full brake option

    // 16 full-speed directions
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      candidates.push({ jx: Math.cos(a), jy: Math.sin(a) });
    }
    // 8 half-speed precision juke directions
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      candidates.push({ jx: Math.cos(a) * 0.52, jy: Math.sin(a) * 0.52 });
    }
    // Also include current tactical vector and previous control for continuity
    candidates.push({ jx: desiredVec.x, jy: desiredVec.y });
    candidates.push({ jx: this.lastControl.jx, jy: this.lastControl.jy });

    let bestScore = -Infinity;
    let bestCand = { jx: 0, jy: 0 };

    for (let c = 0; c < candidates.length; c++) {
      const cand = candidates[c];
      const evalRes = this.evaluateTrajectoryRisk(ai, cand.jx, cand.jy, predictedBullets, walls);

      let score = 0;
      // Dominant survival objective
      if (evalRes.hit) {
        // Delay death as long as possible if cornered, heavily penalized
        score -= 100000 - evalRes.earliestHitTime * 12000;
      } else {
        score += Math.min(evalRes.minClearance, 75) * 18;
      }

      // Continuous danger integral penalty
      score -= evalRes.dangerIntegral * 340;

      // Prefer open cells (higher maze degree) and staying away from tight corners
      const [endR, endC] = posToCell(evalRes.endX, evalRes.endY);
      const cellDegree = maze.adj[endR][endC].length;
      score += cellDegree * 22;

      // Slight reward for keeping away from outer/wall pinch
      const centerDist = Math.hypot(
        evalRes.endX - cellCenter(endR, endC).x,
        evalRes.endY - cellCenter(endR, endC).y
      );
      score -= centerDist * 0.35;

      // Tactical alignment tie-breaker
      const dotDes = cand.jx * desiredVec.x + cand.jy * desiredVec.y;
      score += dotDes * 35;

      // Mild smoothness tie-breaker to prevent oscillating between two equally safe dodges
      const dotPrev = cand.jx * this.lastControl.jx + cand.jy * this.lastControl.jy;
      score += dotPrev * 18;

      if (score > bestScore) {
        bestScore = score;
        bestCand = cand;
      }
    }

    return bestCand;
  }

  /**
   * Forward-simulates AI tank state for 0.72s under constant joystick (jx, jy)
   * and evaluates clearance against all predicted bullet paths at matching timestamps.
   */
  evaluateTrajectoryRisk(ai, jx, jy, predictedBullets, walls) {
    const sim = {
      x: ai.x,
      y: ai.y,
      angle: ai.angle,
      vx: ai.vx,
      vy: ai.vy,
      forwardSpeed: ai.forwardSpeed,
      lateralSpeed: ai.lateralSpeed,
      angularVel: ai.angularVel,
      leftTrackPos: 0,
      rightTrackPos: 0,
      ammo: ai.ammo,
      reloadTimer: ai.reloadTimer,
      recoilVisual: 0,
      hitFlash: 0,
    };

    const steps = 11;
    const stepDt = 0.065; // ~0.715s lookahead
    const hitRadius = TANK_RADIUS + BULLET_RADIUS + 2.5; // +2.5 safety margin

    let hit = false;
    let earliestHitTime = Infinity;
    let minClearance = Infinity;
    let dangerIntegral = 0;

    for (let s = 1; s <= steps; s++) {
      stepTankPhysics(sim, jx, jy, stepDt, walls);
      const t = s * stepDt;

      for (let b = 0; b < predictedBullets.length; b++) {
        const pb = predictedBullets[b];
        if (t < pb.safeUntil) continue;

        const pt = samplePathAtTime(pb.segs, t);
        if (!pt) continue;

        const dist = Math.hypot(sim.x - pt.x, sim.y - pt.y);
        const clearance = dist - hitRadius;

        if (clearance < minClearance) {
          minClearance = clearance;
        }
        if (clearance <= 0) {
          hit = true;
          if (t < earliestHitTime) earliestHitTime = t;
        } else if (clearance < 34) {
          const proximity = (34 - clearance) / 34;
          dangerIntegral += (proximity * proximity) / (t + 0.22);
        }
      }
    }

    // Also check slightly further out (up to 1.45s) assuming AI holds end position
    for (let b = 0; b < predictedBullets.length; b++) {
      const pb = predictedBullets[b];
      for (let t = 0.85; t <= 1.45; t += 0.15) {
        if (t < pb.safeUntil) continue;
        const pt = samplePathAtTime(pb.segs, t);
        if (!pt) continue;
        const clearance = Math.hypot(sim.x - pt.x, sim.y - pt.y) - hitRadius;
        if (clearance < 24) {
          const proximity = Math.max(0, 24 - clearance) / 24;
          dangerIntegral += (proximity * proximity * 0.45) / (t + 0.3);
        }
      }
    }

    return {
      hit,
      earliestHitTime,
      minClearance,
      dangerIntegral,
      endX: sim.x,
      endY: sim.y,
    };
  }

  /**
   * Scans direct lead shot + 72-ray multi-bounce bank shots + fine local refinement
   * to find the highest-probability safe firing angle.
   */
  findBestShot(ai, player, walls) {
    let best = null;

    // 1. Direct lead-shot analytical candidate
    const directAngle = this.computeDirectLeadAngle(ai, player);
    if (directAngle !== null) {
      const directEval = this.evaluateShotAngle(ai, player, directAngle, walls, 2, 2.8);
      if (directEval && directEval.hitsPlayer && directEval.safeForSelf) {
        best = directEval;
      }
    }

    // 2. Coarse 72-ray 360-degree multi-bounce scan (every 5 degrees)
    const promising = [];
    const numRays = 72;
    for (let i = 0; i < numRays; i++) {
      const angle = -Math.PI + (i / numRays) * Math.PI * 2;
      const res = this.evaluateShotAngle(ai, player, angle, walls, 5, 3.8);
      if (res && res.safeForSelf && res.minTargetDist < TANK_RADIUS * 2.4) {
        promising.push(res);
      }
    }

    promising.sort((a, b) => a.minTargetDist - b.minTargetDist);
    const topK = promising.slice(0, 4);

    // 3. Fine local search (±2.5 deg in 0.5 deg steps) around top promising angles
    for (let k = 0; k < topK.length; k++) {
      const baseAngle = topK[k].angle;
      for (let step = -5; step <= 5; step++) {
        const testAngle = wrapAngle(baseAngle + step * 0.0087); // ~0.5 deg
        const res = this.evaluateShotAngle(ai, player, testAngle, walls, 5, 3.8);
        if (res && res.hitsPlayer && res.safeForSelf) {
          if (!best || res.score > best.score) {
            best = res;
          }
        }
      }
    }

    return best;
  }

  computeDirectLeadAngle(ai, player) {
    let px = player.x;
    let py = player.y;
    for (let iter = 0; iter < 3; iter++) {
      const dist = Math.hypot(px - ai.x, py - ai.y);
      const t = Math.min(1.5, dist / BULLET_SPEED);
      px = Math.max(TANK_RADIUS, Math.min(ARENA_WIDTH - TANK_RADIUS, player.x + player.vx * t * 0.85));
      py = Math.max(TANK_RADIUS, Math.min(ARENA_HEIGHT - TANK_RADIUS, player.y + player.vy * t * 0.85));
    }
    return Math.atan2(py - ai.y, px - ai.x);
  }

  /**
   * Simulates a hypothetical shot from `ai` along `angle` and checks:
   * - Whether it intercepts the player's predicted position (lead-adjusted)
   * - Whether it avoids hitting the AI itself within the next 2.2s
   */
  evaluateShotAngle(ai, player, angle, walls, maxBounces = 5, maxTime = 3.8) {
    const fx = Math.cos(angle);
    const fy = Math.sin(angle);

    let ox = ai.x + fx * TANK_MUZZLE_LENGTH;
    let oy = ai.y + fy * TANK_MUZZLE_LENGTH;
    let dx = fx;
    let dy = fy;

    const muzzleHit = raycastWalls(ai.x, ai.y, fx, fy, TANK_MUZZLE_LENGTH, walls, BULLET_RADIUS);
    if (muzzleHit) {
      const safeT = Math.max(0, muzzleHit.t - 0.5);
      ox = ai.x + fx * safeT;
      oy = ai.y + fy * safeT;
      const dot = dx * muzzleHit.nx + dy * muzzleHit.ny;
      dx -= 2 * dot * muzzleHit.nx;
      dy -= 2 * dot * muzzleHit.ny;
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
    }

    const segs = simulateBulletPath(ox, oy, dx * BULLET_SPEED, dy * BULLET_SPEED, maxTime, walls, maxBounces);

    let safeForSelf = true;
    let minTargetDist = Infinity;
    let hitTime = Infinity;
    let hitBounces = 99;
    let hitsPlayer = false;

    const hitThresh = TANK_RADIUS + BULLET_RADIUS - 1.5;

    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i];

      // Self-safety check (after muzzle grace)
      if (seg.t1 > BULLET_SELF_GRACE && seg.t0 < 2.2) {
        const selfDist = pointToSegmentDist(ai.x, ai.y, seg.x0, seg.y0, seg.x1, seg.y1);
        if (selfDist < TANK_RADIUS + BULLET_RADIUS + 4) {
          safeForSelf = false;
        }
      }

      // Predict player's position at midpoint of this segment (damped lead so long bank shots stay centered)
      const midT = (seg.t0 + seg.t1) * 0.5;
      const leadFactor = Math.min(0.82, Math.exp(-midT * 0.45));
      const predPx = Math.max(TANK_RADIUS, Math.min(ARENA_WIDTH - TANK_RADIUS, player.x + player.vx * midT * leadFactor));
      const predPy = Math.max(TANK_RADIUS, Math.min(ARENA_HEIGHT - TANK_RADIUS, player.y + player.vy * midT * leadFactor));

      const d = pointToSegmentDist(predPx, predPy, seg.x0, seg.y0, seg.x1, seg.y1);
      if (d < minTargetDist) {
        minTargetDist = d;
      }

      if (d <= hitThresh) {
        // Compute approximate exact time of closest approach
        const segLen = Math.hypot(seg.x1 - seg.x0, seg.y1 - seg.y0) || 1;
        const proj = ((predPx - seg.x0) * (seg.x1 - seg.x0) + (predPy - seg.y0) * (seg.y1 - seg.y0)) / (segLen * segLen);
        const u = Math.max(0, Math.min(1, proj));
        const tHit = seg.t0 + u * (seg.t1 - seg.t0);
        if (tHit < hitTime) {
          hitTime = tHit;
          hitBounces = seg.bounceIndex;
          hitsPlayer = true;
        }
        break; // Bullet stops on hitting player
      }
    }

    if (!safeForSelf) return { angle, hitsPlayer: false, safeForSelf: false, minTargetDist: Infinity, score: -Infinity };

    // Prefer fast shots, fewer bounces, and smaller turn time from AI's current heading
    const turnTime = Math.abs(wrapAngle(angle - ai.angle)) / 4.5;
    const score = hitsPlayer
      ? 1000 - hitTime * 240 - hitBounces * 85 - turnTime * 110 - minTargetDist * 8
      : -minTargetDist;

    return {
      angle,
      hitsPlayer,
      safeForSelf,
      minTargetDist,
      flightTime: hitTime,
      bounces: hitBounces,
      score,
    };
  }

  /**
   * Uses maze BFS pathfinding to close into tactical striking distance (2-3 cells away)
   * or flank around corners when no shot is available.
   */
  computeNavigationVector(ai, player, maze) {
    const [aiR, aiC] = posToCell(ai.x, ai.y);
    const [plR, plC] = posToCell(player.x, player.y);

    if (this.pathTimer <= 0 || this.pathCache.length === 0) {
      this.pathTimer = 0.28;
      this.pathCache = findShortestPath(maze.adj, aiR, aiC, plR, plC);
    }

    // If reloading with 0 ammo, keep healthy distance (don't rush into player's barrel)
    if (ai.ammo === 0 && this.pathCache.length <= 2) {
      const awayX = ai.x - player.x;
      const awayY = ai.y - player.y;
      const len = Math.hypot(awayX, awayY) || 1;
      return { x: awayX / len, y: awayY / len };
    }

    // Pick next waypoint cell
    let targetPt;
    if (this.pathCache.length >= 2) {
      const nextCell = this.pathCache[1];
      targetPt = cellCenter(nextCell[0], nextCell[1]);
      // If very close to next cell center and there's a 3rd cell, look ahead for smooth cornering
      if (this.pathCache.length >= 3 && Math.hypot(targetPt.x - ai.x, targetPt.y - ai.y) < 34) {
        const thirdCell = this.pathCache[2];
        targetPt = cellCenter(thirdCell[0], thirdCell[1]);
      }
    } else {
      targetPt = { x: player.x, y: player.y };
    }

    const dx = targetPt.x - ai.x;
    const dy = targetPt.y - ai.y;
    const dist = Math.hypot(dx, dy) || 1;
    return { x: dx / dist, y: dy / dist };
  }
}

function pointToSegmentDist(px, py, x0, y0, x1, y1) {
  const vx = x1 - x0;
  const vy = y1 - y0;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-8) return Math.hypot(px - x0, py - y0);
  let t = ((px - x0) * vx + (py - y0) * vy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const cx = x0 + t * vx;
  const cy = y0 + t * vy;
  return Math.hypot(px - cx, py - cy);
}
