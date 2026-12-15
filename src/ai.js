import {
  TANK_RADIUS,
  BULLET_RADIUS,
  BULLET_SPEED,
  BULLET_SELF_GRACE,
  TANK_MUZZLE_LENGTH,
  ARENA_WIDTH,
  ARENA_HEIGHT,
} from './constants.js?v=20261215c';
import {
  wrapAngle,
  stepTankPhysics,
  simulateBulletPath,
  samplePathAtTime,
  raycastWalls,
} from './physics.js?v=20261215c';
import { posToCell, cellCenter, findShortestPath, computeBfsDistances } from './maze.js?v=20261215c';

/**
 * Upgraded Ultra-High Difficulty Fair Algorithmic AI:
 * - Multi-opponent awareness (supports 1vN and AI-vs-AI Brawl).
 * - Anti-Suicidal-Rush Kiting & Punish: detects charging enemies, maintains kiting
 *   spacing along open escape corridors (never cornered), and pre-aims intercept shots.
 * - 90-ray multi-bounce ricochet solver + 0.35-deg local refinement (up to 6 bounces).
 * - 27-candidate MPC/DWA real-physics bullet evasion rollout.
 * - Cover-seeking when reloading at 0 ammo (unless infiniteAmmo is enabled).
 */
export class TankAI {
  constructor() {
    this.cachedShot = null;
    this.shotScanTimer = Math.random() * 0.04;
    this.lastControl = { jx: 0, jy: 0 };
    this.pathCache = [];
    this.pathTimer = 0;
    this.fireHoldCooldown = 0;
  }

  reset() {
    this.cachedShot = null;
    this.shotScanTimer = Math.random() * 0.04;
    this.lastControl = { jx: 0, jy: 0 };
    this.pathCache = [];
    this.pathTimer = 0;
    this.fireHoldCooldown = 0;
  }

  /**
   * Computes fair control input { jx, jy, fire } for `ai` against all other living tanks.
   */
  decide(ai, allTanks, bullets, maze, dt) {
    const enemies = [];
    for (let i = 0; i < allTanks.length; i++) {
      const t = allTanks[i];
      if (t.id !== ai.id && t.hp > 0) enemies.push(t);
    }

    if (ai.hp <= 0 || enemies.length === 0) {
      return { jx: 0, jy: 0, fire: false };
    }

    const walls = maze.walls;
    const hasAmmo = ai.infiniteAmmo || ai.ammo > 0;
    this.shotScanTimer -= dt;
    this.pathTimer -= dt;
    if (this.fireHoldCooldown > 0) this.fireHoldCooldown -= dt;

    // ---------------------------------------------------------
    // 1. Detect Suicidal Rushers & Pick Primary Target
    // ---------------------------------------------------------
    const rushers = [];
    let primaryEnemy = enemies[0];
    let bestTargetScore = -Infinity;

    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      const dx = ai.x - e.x;
      const dy = ai.y - e.y;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;
      const closingSpeed = e.vx * ux + e.vy * uy;

      // Suicidal rush detection: high closing velocity at close/medium range
      const isRushing =
        (closingSpeed > 90 && dist < 250) ||
        (closingSpeed > 40 && dist < 135) ||
        dist < 85;

      if (isRushing) {
        const losBlocked = raycastWalls(e.x, e.y, ux, uy, dist, walls, 2);
        rushers.push({
          enemy: e,
          dist,
          closingSpeed,
          hasLos: !losBlocked,
          ux, // direction from enemy -> AI (escape vector)
          uy,
        });
      }

      // Target priority: rushers > close low-HP enemies > nearest
      let tScore = -dist;
      if (e.hp === 1) tScore += 110;
      if (isRushing) tScore += 160;
      if (tScore > bestTargetScore) {
        bestTargetScore = tScore;
        primaryEnemy = e;
      }
    }

    rushers.sort((a, b) => a.dist - b.dist);
    const activeRusher = rushers.length > 0 ? rushers[0] : null;

    // ---------------------------------------------------------
    // 2. Predict all live bullets' multi-bounce trajectories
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
      const safeUntil = b.owner === ai.id && b.bounces === 0 ? Math.max(0, BULLET_SELF_GRACE - b.age) : 0;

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

      if (minDistToAi < TANK_RADIUS + BULLET_RADIUS + 72 && earliestThreatT < 2.2) {
        const dScore = (TANK_RADIUS + BULLET_RADIUS + 72 - minDistToAi) / (earliestThreatT + 0.16);
        if (dScore > highestDanger) highestDanger = dScore;
        if (minDistToAi < TANK_RADIUS + BULLET_RADIUS + 50 && earliestThreatT < 1.7) {
          urgentThreat = true;
        }
      }

      predictedBullets.push({ bullet: b, segs, safeUntil, threatRank: minDistToAi + earliestThreatT * 90 });
    }

    if (predictedBullets.length > 10) {
      predictedBullets.sort((a, b) => a.threatRank - b.threatRank);
      predictedBullets.length = 10;
    }

    // ---------------------------------------------------------
    // 3. Refresh multi-bounce firing solution (against primary & any opportunistic target)
    // ---------------------------------------------------------
    if (hasAmmo && this.shotScanTimer <= 0) {
      this.shotScanTimer = activeRusher ? 0.035 : 0.055;
      this.cachedShot = this.findBestShot(ai, enemies, primaryEnemy, walls);
    } else if (!hasAmmo) {
      this.cachedShot = null;
    }

    // ---------------------------------------------------------
    // 4. Opportunistic snap-shot along current hull angle
    // ---------------------------------------------------------
    let shouldFire = false;
    if (hasAmmo && this.fireHoldCooldown <= 0) {
      const snap = this.evaluateShotAngleAllEnemies(ai, enemies, ai.angle, walls, 4, 3.4);
      if (snap && snap.hitsEnemy && snap.safeForSelf) {
        const isGoodShot =
          snap.flightTime < 2.4 ||
          snap.bounces <= 2 ||
          ai.infiniteAmmo ||
          ai.ammo >= 2;
        if (isGoodShot) {
          shouldFire = true;
          this.fireHoldCooldown = ai.infiniteAmmo
            ? 0.16
            : snap.flightTime < 0.45
              ? 0.08
              : 0.20;
        }
      }
    }

    // ---------------------------------------------------------
    // 5. Compute desired tactical heading (Anti-Rush Kite vs Aim vs Navigate)
    // ---------------------------------------------------------
    let desiredVec = { x: 0, y: 0 };
    let aimingMode = false;

    if (activeRusher && activeRusher.dist < 130 && !ai.infiniteAmmo && ai.ammo === 0) {
      // Out of ammo against a suicidal rusher: pure escape / kite!
      desiredVec = this.computeKiteVector(ai, activeRusher, maze);
    } else if (activeRusher && activeRusher.dist < 110 && activeRusher.hasLos && hasAmmo) {
      // Punish suicidal rusher: pivot to intercept angle while keeping slight backward/lateral kite
      const interceptAngle = this.computeDirectLeadAngle(ai, activeRusher.enemy);
      const angleErr = Math.abs(wrapAngle(interceptAngle - ai.angle));
      aimingMode = true;
      if (angleErr > 0.14) {
        desiredVec = {
          x: Math.cos(interceptAngle) * 0.55,
          y: Math.sin(interceptAngle) * 0.55,
        };
      } else {
        // Already aimed at rusher — backpedal/kite away while keeping barrel on target or strafe
        desiredVec = this.computeKiteVector(ai, activeRusher, maze);
      }
    } else if (this.cachedShot && hasAmmo && !urgentThreat) {
      const aimAngle = this.cachedShot.angle;
      const angleErr = Math.abs(wrapAngle(aimAngle - ai.angle));
      aimingMode = true;
      if (angleErr > 0.055) {
        const mag = angleErr > 0.6 ? 0.78 : 0.34;
        desiredVec = {
          x: Math.cos(aimAngle) * mag,
          y: Math.sin(aimAngle) * mag,
        };
      } else {
        desiredVec = {
          x: Math.cos(aimAngle) * 0.12,
          y: Math.sin(aimAngle) * 0.12,
        };
      }
    } else if (activeRusher && activeRusher.dist < 165) {
      desiredVec = this.computeKiteVector(ai, activeRusher, maze);
    } else {
      desiredVec = this.computeNavigationVector(ai, primaryEnemy, maze);
    }

    // ---------------------------------------------------------
    // 6. MPC / DWA Evasive + Anti-Rush Rollout
    // ---------------------------------------------------------
    let chosen;
    const needEvasion = predictedBullets.length > 0 && (urgentThreat || highestDanger > 16);
    const needAntiRushRollout = activeRusher && activeRusher.dist < 150;

    if (needEvasion || needAntiRushRollout) {
      chosen = this.selectEvasiveControl(ai, predictedBullets, rushers, walls, desiredVec, maze);
    } else if (predictedBullets.length > 0) {
      const directRisk = this.evaluateTrajectoryRisk(ai, desiredVec.x, desiredVec.y, predictedBullets, rushers, walls);
      if (directRisk.hit || directRisk.minClearance < 18) {
        chosen = this.selectEvasiveControl(ai, predictedBullets, rushers, walls, desiredVec, maze);
      } else {
        chosen = { jx: desiredVec.x, jy: desiredVec.y };
      }
    } else {
      chosen = { jx: desiredVec.x, jy: desiredVec.y };
    }

    if (!urgentThreat && !aimingMode && !needAntiRushRollout) {
      chosen.jx = chosen.jx * 0.74 + this.lastControl.jx * 0.26;
      chosen.jy = chosen.jy * 0.74 + this.lastControl.jy * 0.26;
    }

    this.lastControl = { jx: chosen.jx, jy: chosen.jy };
    return { jx: chosen.jx, jy: chosen.jy, fire: shouldFire };
  }

  /**
   * Computes an intelligent escape/kite vector away from a suicidal rusher
   * toward open maze intersections (never backing blindly into a dead end).
   */
  computeKiteVector(ai, rusher, maze) {
    const [aiR, aiC] = posToCell(ai.x, ai.y);
    const [rR, rC] = posToCell(rusher.enemy.x, rusher.enemy.y);
    const rusherDistGrid = computeBfsDistances(maze.adj, rR, rC);

    // Evaluate current cell and its open neighbors
    const candidates = [[aiR, aiC], ...maze.adj[aiR][aiC]];
    let bestCell = [aiR, aiC];
    let bestScore = -Infinity;

    for (const [nr, nc] of candidates) {
      const dToRusher = rusherDistGrid[nr][nc];
      const degree = maze.adj[nr][nc].length;
      const center = cellCenter(nr, nc);
      const euclidean = Math.hypot(center.x - rusher.enemy.x, center.y - rusher.enemy.y);

      // Prefer cells farther from rusher with high escape degree (avoid dead-end degree 1)
      let sc = dToRusher * 45 + euclidean * 0.4 + degree * 28;
      if (degree <= 1) sc -= 80;
      if (sc > bestScore) {
        bestScore = sc;
        bestCell = [nr, nc];
      }
    }

    const target = cellCenter(bestCell[0], bestCell[1]);
    // Combine cell escape with direct perpendicular sidestep if very close
    let vx = target.x - ai.x;
    let vy = target.y - ai.y;
    if (Math.hypot(vx, vy) < 10) {
      // Sidestep perpendicular to rusher's charge + away
      vx = rusher.ux * 0.7 - rusher.uy * 0.7;
      vy = rusher.uy * 0.7 + rusher.ux * 0.7;
    }
    const len = Math.hypot(vx, vy) || 1;
    return { x: vx / len, y: vy / len };
  }

  selectEvasiveControl(ai, predictedBullets, rushers, walls, desiredVec, maze) {
    const candidates = [{ jx: 0, jy: 0 }];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      candidates.push({ jx: Math.cos(a), jy: Math.sin(a) });
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      candidates.push({ jx: Math.cos(a) * 0.52, jy: Math.sin(a) * 0.52 });
    }
    candidates.push({ jx: desiredVec.x, jy: desiredVec.y });
    candidates.push({ jx: this.lastControl.jx, jy: this.lastControl.jy });

    let bestScore = -Infinity;
    let bestCand = { jx: 0, jy: 0 };

    for (let c = 0; c < candidates.length; c++) {
      const cand = candidates[c];
      const evalRes = this.evaluateTrajectoryRisk(ai, cand.jx, cand.jy, predictedBullets, rushers, walls);

      let score = 0;
      if (evalRes.hit) {
        score -= 100000 - evalRes.earliestHitTime * 12000;
      } else {
        score += Math.min(evalRes.minClearance, 75) * 19;
      }

      score -= evalRes.dangerIntegral * 360;
      score -= evalRes.rushPenalty;

      const [endR, endC] = posToCell(evalRes.endX, evalRes.endY);
      const cellDegree = maze.adj[endR][endC].length;
      score += cellDegree * 26;

      const centerDist = Math.hypot(
        evalRes.endX - cellCenter(endR, endC).x,
        evalRes.endY - cellCenter(endR, endC).y
      );
      score -= centerDist * 0.35;

      const dotDes = cand.jx * desiredVec.x + cand.jy * desiredVec.y;
      score += dotDes * 32;

      const dotPrev = cand.jx * this.lastControl.jx + cand.jy * this.lastControl.jy;
      score += dotPrev * 16;

      if (score > bestScore) {
        bestScore = score;
        bestCand = cand;
      }
    }

    return bestCand;
  }

  evaluateTrajectoryRisk(ai, jx, jy, predictedBullets, rushers, walls) {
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
      infiniteAmmo: ai.infiniteAmmo,
      recoilVisual: 0,
      hitFlash: 0,
    };

    const steps = 11;
    const stepDt = 0.065;
    const hitRadius = TANK_RADIUS + BULLET_RADIUS + 2.8;

    let hit = false;
    let earliestHitTime = Infinity;
    let minClearance = Infinity;
    let dangerIntegral = 0;
    let rushPenalty = 0;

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
        if (clearance < minClearance) minClearance = clearance;
        if (clearance <= 0) {
          hit = true;
          if (t < earliestHitTime) earliestHitTime = t;
        } else if (clearance < 36) {
          const proximity = (36 - clearance) / 36;
          dangerIntegral += (proximity * proximity) / (t + 0.22);
        }
      }

      // Anti-Suicidal-Rush spacing penalty: avoid colliding with or getting cornered by rushers
      for (let r = 0; r < rushers.length; r++) {
        const re = rushers[r].enemy;
        const predRx = Math.max(TANK_RADIUS, Math.min(ARENA_WIDTH - TANK_RADIUS, re.x + re.vx * t * 0.75));
        const predRy = Math.max(TANK_RADIUS, Math.min(ARENA_HEIGHT - TANK_RADIUS, re.y + re.vy * t * 0.75));
        const rDist = Math.hypot(sim.x - predRx, sim.y - predRy);
        const safeSep = TANK_RADIUS * 4.2;
        if (rDist < safeSep) {
          rushPenalty += ((safeSep - rDist) / safeSep) * 140;
        }
      }
    }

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
      rushPenalty,
      endX: sim.x,
      endY: sim.y,
    };
  }

  findBestShot(ai, enemies, primaryEnemy, walls) {
    let best = null;

    // 1. Direct lead shots on closest/primary enemies
    for (let eIdx = 0; eIdx < enemies.length; eIdx++) {
      const directAngle = this.computeDirectLeadAngle(ai, enemies[eIdx]);
      const res = this.evaluateShotAngleAllEnemies(ai, enemies, directAngle, walls, 2, 2.8);
      if (res && res.hitsEnemy && res.safeForSelf) {
        if (!best || res.score > best.score) best = res;
      }
    }

    // 2. 90-ray 360-degree multi-bounce scan (every 4 degrees)
    const promising = [];
    const numRays = 90;
    for (let i = 0; i < numRays; i++) {
      const angle = -Math.PI + (i / numRays) * Math.PI * 2;
      const res = this.evaluateShotAngleAllEnemies(ai, enemies, angle, walls, 6, 4.0);
      if (res && res.safeForSelf && res.minTargetDist < TANK_RADIUS * 2.5) {
        promising.push(res);
      }
    }

    promising.sort((a, b) => a.minTargetDist - b.minTargetDist);
    const topK = promising.slice(0, 5);

    // 3. Fine local search (±2.1 deg in 0.35 deg steps)
    for (let k = 0; k < topK.length; k++) {
      const baseAngle = topK[k].angle;
      for (let step = -6; step <= 6; step++) {
        const testAngle = wrapAngle(baseAngle + step * 0.0061); // ~0.35 deg
        const res = this.evaluateShotAngleAllEnemies(ai, enemies, testAngle, walls, 6, 4.0);
        if (res && res.hitsEnemy && res.safeForSelf) {
          if (!best || res.score > best.score) {
            best = res;
          }
        }
      }
    }

    return best;
  }

  computeDirectLeadAngle(ai, target) {
    let px = target.x;
    let py = target.y;
    for (let iter = 0; iter < 3; iter++) {
      const dist = Math.hypot(px - ai.x, py - ai.y);
      const t = Math.min(1.5, dist / BULLET_SPEED);
      px = Math.max(TANK_RADIUS, Math.min(ARENA_WIDTH - TANK_RADIUS, target.x + target.vx * t * 0.88));
      py = Math.max(TANK_RADIUS, Math.min(ARENA_HEIGHT - TANK_RADIUS, target.y + target.vy * t * 0.88));
    }
    return Math.atan2(py - ai.y, px - ai.x);
  }

  evaluateShotAngleAllEnemies(ai, enemies, angle, walls, maxBounces = 5, maxTime = 3.8) {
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
    let hitsEnemy = false;
    let hitLowHpBonus = 0;

    const hitThresh = TANK_RADIUS + BULLET_RADIUS - 1.5;

    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i];

      if (seg.t1 > BULLET_SELF_GRACE && seg.t0 < 2.2) {
        const selfDist = pointToSegmentDist(ai.x, ai.y, seg.x0, seg.y0, seg.x1, seg.y1);
        if (selfDist < TANK_RADIUS + BULLET_RADIUS + 4) {
          safeForSelf = false;
        }
      }

      const midT = (seg.t0 + seg.t1) * 0.5;
      const leadFactor = Math.min(0.85, Math.exp(-midT * 0.42));

      for (let eIdx = 0; eIdx < enemies.length; eIdx++) {
        const enemy = enemies[eIdx];
        const predPx = Math.max(TANK_RADIUS, Math.min(ARENA_WIDTH - TANK_RADIUS, enemy.x + enemy.vx * midT * leadFactor));
        const predPy = Math.max(TANK_RADIUS, Math.min(ARENA_HEIGHT - TANK_RADIUS, enemy.y + enemy.vy * midT * leadFactor));

        const d = pointToSegmentDist(predPx, predPy, seg.x0, seg.y0, seg.x1, seg.y1);
        if (d < minTargetDist) minTargetDist = d;

        if (d <= hitThresh) {
          const segLen = Math.hypot(seg.x1 - seg.x0, seg.y1 - seg.y0) || 1;
          const proj = ((predPx - seg.x0) * (seg.x1 - seg.x0) + (predPy - seg.y0) * (seg.y1 - seg.y0)) / (segLen * segLen);
          const u = Math.max(0, Math.min(1, proj));
          const tHit = seg.t0 + u * (seg.t1 - seg.t0);
          if (tHit < hitTime) {
            hitTime = tHit;
            hitBounces = seg.bounceIndex;
            hitsEnemy = true;
            hitLowHpBonus = enemy.hp === 1 ? 120 : 0;
          }
        }
      }
      if (hitsEnemy) break;
    }

    if (!safeForSelf) {
      return { angle, hitsEnemy: false, safeForSelf: false, minTargetDist: Infinity, score: -Infinity };
    }

    const turnTime = Math.abs(wrapAngle(angle - ai.angle)) / 4.5;
    const score = hitsEnemy
      ? 1000 + hitLowHpBonus - hitTime * 240 - hitBounces * 80 - turnTime * 110 - minTargetDist * 8
      : -minTargetDist;

    return {
      angle,
      hitsEnemy,
      safeForSelf,
      minTargetDist,
      flightTime: hitTime,
      bounces: hitBounces,
      score,
    };
  }

  computeNavigationVector(ai, target, maze) {
    const [aiR, aiC] = posToCell(ai.x, ai.y);
    const [tR, tC] = posToCell(target.x, target.y);

    if (this.pathTimer <= 0 || this.pathCache.length === 0) {
      this.pathTimer = 0.24;
      this.pathCache = findShortestPath(maze.adj, aiR, aiC, tR, tC);
    }

    // Tactical cover when reloading at 0 ammo: keep distance & break line of sight
    if (!ai.infiniteAmmo && ai.ammo === 0 && this.pathCache.length <= 2) {
      const awayX = ai.x - target.x;
      const awayY = ai.y - target.y;
      const len = Math.hypot(awayX, awayY) || 1;
      return { x: awayX / len, y: awayY / len };
    }

    let targetPt;
    if (this.pathCache.length >= 2) {
      const nextCell = this.pathCache[1];
      targetPt = cellCenter(nextCell[0], nextCell[1]);
      if (this.pathCache.length >= 3 && Math.hypot(targetPt.x - ai.x, targetPt.y - ai.y) < 34) {
        const thirdCell = this.pathCache[2];
        targetPt = cellCenter(thirdCell[0], thirdCell[1]);
      }
    } else {
      targetPt = { x: target.x, y: target.y };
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
