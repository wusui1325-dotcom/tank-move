import {
  TANK_RADIUS,
  BULLET_RADIUS,
  BULLET_SPEED,
  BULLET_SELF_GRACE,
  TANK_MUZZLE_LENGTH,
  ARENA_WIDTH,
  ARENA_HEIGHT,
} from './constants.js?v=20261215e';
import {
  wrapAngle,
  stepTankPhysics,
  simulateBulletPath,
  samplePathAtTime,
  raycastWalls,
} from './physics.js?v=20261215e';
import { posToCell, cellCenter, findShortestPath, computeBfsDistances } from './maze.js?v=20261215e';

/**
 * Ultra-High Difficulty Fair Algorithmic AI (v4 Shooting + v3 Evasion):
 * - 100% fair: identical tracked-vehicle physics, speed, ammo, and cooldowns.
 * - Evasion: Continuous swept segment-vs-trajectory clearance (zero tunneling),
 *   threat-perpendicular sidesteps, reverse-gear brake, 2-stage crossfire weave solver,
 *   and predictive enemy muzzle corridor avoidance.
 * - Shooting (v4 Upgrade):
 *   1. Exact analytical closest-approach lead on every bounce segment (with wall-clamped target prediction).
 *   2. 144-ray (2.5-deg) multi-bounce scan + direct specular wall-mirror bank-shot candidates
 *      + 0.22-deg ultra-fine local refinement (up to 6 bounces).
 *   3. Moving-self safety check (predicts AI's own trajectory so it avoids rebounding into itself while advancing).
 *   4. Turn-through instant snap-fire & multi-shot cutoff suppression against evading/reloading targets.
 */
export class TankAI {
  constructor() {
    this.cachedShot = null;
    this.shotScanTimer = Math.random() * 0.03;
    this.lastControl = { jx: 0, jy: 0 };
    this.pathCache = [];
    this.pathTimer = 0;
    this.fireHoldCooldown = 0;
    this.isEvading = false;
  }

  reset() {
    this.cachedShot = null;
    this.shotScanTimer = Math.random() * 0.03;
    this.lastControl = { jx: 0, jy: 0 };
    this.pathCache = [];
    this.pathTimer = 0;
    this.fireHoldCooldown = 0;
    this.isEvading = false;
  }

  decide(ai, allTanks, bullets, maze, dt) {
    const enemies = [];
    for (let i = 0; i < allTanks.length; i++) {
      const t = allTanks[i];
      if (t.id !== ai.id && t.hp > 0) enemies.push(t);
    }

    if (ai.hp <= 0 || enemies.length === 0) {
      this.isEvading = false;
      return { jx: 0, jy: 0, fire: false, evading: false };
    }

    const walls = maze.walls;
    const hasAmmo = ai.infiniteAmmo || ai.ammo > 0;
    this.shotScanTimer -= dt;
    this.pathTimer -= dt;
    if (this.fireHoldCooldown > 0) this.fireHoldCooldown -= dt;

    // ---------------------------------------------------------
    // 1. Detect Suicidal Rushers, Muzzle Threats & Pick Primary Target
    // ---------------------------------------------------------
    const rushers = [];
    const muzzleThreats = [];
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

      const isRushing =
        (closingSpeed > 90 && dist < 250) ||
        (closingSpeed > 40 && dist < 135) ||
        dist < 85;

      let hasLos = false;
      if (isRushing || dist < 340) {
        const losBlocked = raycastWalls(e.x, e.y, ux, uy, dist, walls, 2);
        hasLos = !losBlocked;
      }

      if (isRushing) {
        rushers.push({ enemy: e, dist, closingSpeed, hasLos, ux, uy });
      }

      if (hasLos && (e.infiniteAmmo || e.ammo > 0) && dist < 340) {
        const angleToAi = Math.atan2(dy, dx);
        const aimErr = Math.abs(wrapAngle(angleToAi - e.angle));
        if (aimErr < 0.34) {
          muzzleThreats.push({
            x: e.x,
            y: e.y,
            dirX: Math.cos(e.angle),
            dirY: Math.sin(e.angle),
            dist,
            aimErr,
          });
        }
      }

      let tScore = -dist;
      if (e.hp === 1) tScore += 130;
      if (!e.infiniteAmmo && e.ammo === 0) tScore += 95; // punish reloading enemy
      if (isRushing) tScore += 165;
      if (tScore > bestTargetScore) {
        bestTargetScore = tScore;
        primaryEnemy = e;
      }
    }

    rushers.sort((a, b) => a.dist - b.dist);
    const activeRusher = rushers.length > 0 ? rushers[0] : null;

    // ---------------------------------------------------------
    // 2. Predict live bullets' multi-bounce trajectories
    // ---------------------------------------------------------
    const predictedBullets = [];
    let urgentThreat = false;
    let highestDanger = 0;

    for (let i = 0; i < bullets.length; i++) {
      const b = bullets[i];
      const remLife = Math.max(0, b.lifetime - b.age);
      const horizon = Math.min(remLife, 3.2);
      if (horizon <= 0.02) continue;

      const segs = simulateBulletPath(b.x, b.y, b.vx, b.vy, horizon, walls, 6);
      const safeUntil = b.owner === ai.id && b.bounces === 0 ? Math.max(0, BULLET_SELF_GRACE - b.age) : 0;

      let minDistToAi = Infinity;
      let earliestThreatT = Infinity;
      let threatDirX = b.vx / BULLET_SPEED;
      let threatDirY = b.vy / BULLET_SPEED;

      for (let s = 0; s < segs.length; s++) {
        const seg = segs[s];
        if (seg.t1 < safeUntil) continue;
        const d = pointToSegmentDist(ai.x, ai.y, seg.x0, seg.y0, seg.x1, seg.y1);
        if (d < minDistToAi) {
          minDistToAi = d;
          const segLen = Math.hypot(seg.x1 - seg.x0, seg.y1 - seg.y0) || 1;
          const proj = ((ai.x - seg.x0) * (seg.x1 - seg.x0) + (ai.y - seg.y0) * (seg.y1 - seg.y0)) / (segLen * segLen);
          const u = Math.max(0, Math.min(1, proj));
          earliestThreatT = Math.max(safeUntil, seg.t0 + u * (seg.t1 - seg.t0));
          threatDirX = (seg.x1 - seg.x0) / segLen;
          threatDirY = (seg.y1 - seg.y0) / segLen;
        }
      }

      if (minDistToAi < TANK_RADIUS + BULLET_RADIUS + 82 && earliestThreatT < 2.4) {
        const dScore = (TANK_RADIUS + BULLET_RADIUS + 82 - minDistToAi) / (earliestThreatT + 0.14);
        if (dScore > highestDanger) highestDanger = dScore;
        if (minDistToAi < TANK_RADIUS + BULLET_RADIUS + 58 && earliestThreatT < 1.85) {
          urgentThreat = true;
        }
      }

      predictedBullets.push({
        bullet: b,
        segs,
        safeUntil,
        minDistToAi,
        earliestThreatT,
        threatDirX,
        threatDirY,
        threatRank: minDistToAi + earliestThreatT * 85,
      });
    }

    if (predictedBullets.length > 1) {
      predictedBullets.sort((a, b) => a.threatRank - b.threatRank);
      if (predictedBullets.length > 12) {
        predictedBullets.length = 12;
      }
    }

    // ---------------------------------------------------------
    // 3. Refresh upgraded multi-bounce + mirror-bank firing solution
    // ---------------------------------------------------------
    if (hasAmmo && this.shotScanTimer <= 0) {
      this.shotScanTimer = activeRusher ? 0.03 : 0.045;
      this.cachedShot = this.findBestShot(ai, enemies, primaryEnemy, walls, maze);
    } else if (!hasAmmo) {
      this.cachedShot = null;
    }

    // ---------------------------------------------------------
    // 4. Upgraded Turn-Through Snap-Shot & Cutoff Suppression Fire
    // ---------------------------------------------------------
    let shouldFire = false;
    if (hasAmmo && this.fireHoldCooldown <= 0) {
      const snap = this.evaluateShotAngleAllEnemies(ai, enemies, ai.angle, walls, maze, 5, 3.6);
      if (snap && snap.hitsEnemy && snap.safeForSelf) {
        const isHighConfidence =
          snap.flightTime < 2.6 ||
          snap.bounces <= 3 ||
          snap.targetReloading ||
          ai.infiniteAmmo ||
          ai.ammo >= 2;
        if (isHighConfidence) {
          shouldFire = true;
          // Rapid double-tap / cutoff suppression when close or with surplus ammo
          if (ai.infiniteAmmo) {
            this.fireHoldCooldown = snap.flightTime < 0.7 ? 0.12 : 0.15;
          } else if (snap.flightTime < 0.55 || snap.targetLowHp) {
            this.fireHoldCooldown = 0.075;
          } else if (ai.ammo >= 2 && snap.flightTime < 1.35) {
            this.fireHoldCooldown = 0.13;
          } else {
            this.fireHoldCooldown = 0.19;
          }
        }
      } else if (
        this.cachedShot &&
        this.cachedShot.hitsEnemy &&
        Math.abs(wrapAngle(this.cachedShot.angle - ai.angle)) < 0.055 &&
        this.cachedShot.flightTime < 1.15 &&
        (ai.infiniteAmmo || ai.ammo >= 2)
      ) {
        // Barrel is sweeping right across a high-confidence close/medium shot — fire on alignment!
        const verify = this.evaluateShotAngleAllEnemies(ai, enemies, ai.angle, walls, maze, 4, 2.2);
        if (verify && verify.safeForSelf && verify.minTargetDist < TANK_RADIUS + BULLET_RADIUS + 4) {
          shouldFire = true;
          this.fireHoldCooldown = ai.infiniteAmmo ? 0.14 : 0.16;
        }
      }
    }

    // ---------------------------------------------------------
    // 5. Compute desired tactical heading
    // ---------------------------------------------------------
    let desiredVec = { x: 0, y: 0 };
    let aimingMode = false;

    if (activeRusher && activeRusher.dist < 130 && !ai.infiniteAmmo && ai.ammo === 0) {
      desiredVec = this.computeKiteVector(ai, activeRusher, maze);
    } else if (activeRusher && activeRusher.dist < 115 && activeRusher.hasLos && hasAmmo) {
      const interceptAngle = this.computeDirectLeadAngle(ai, activeRusher.enemy, walls);
      const angleErr = Math.abs(wrapAngle(interceptAngle - ai.angle));
      aimingMode = true;
      if (angleErr > 0.11) {
        desiredVec = {
          x: Math.cos(interceptAngle) * 0.52,
          y: Math.sin(interceptAngle) * 0.52,
        };
      } else {
        desiredVec = this.computeKiteVector(ai, activeRusher, maze);
      }
    } else if (this.cachedShot && hasAmmo && !urgentThreat) {
      const aimAngle = this.cachedShot.angle;
      const angleErr = Math.abs(wrapAngle(aimAngle - ai.angle));
      aimingMode = true;
      if (angleErr > 0.04) {
        // Fast neutral-steer alignment toward firing solution
        const mag = angleErr > 0.55 ? 0.76 : angleErr > 0.18 ? 0.36 : 0.16;
        desiredVec = {
          x: Math.cos(aimAngle) * mag,
          y: Math.sin(aimAngle) * mag,
        };
      } else {
        desiredVec = {
          x: Math.cos(aimAngle) * 0.08,
          y: Math.sin(aimAngle) * 0.08,
        };
      }
    } else if (activeRusher && activeRusher.dist < 165) {
      desiredVec = this.computeKiteVector(ai, activeRusher, maze);
    } else {
      desiredVec = this.computeNavigationVector(ai, primaryEnemy, maze);
    }

    // ---------------------------------------------------------
    // 6. Continuous-Swept MPC / DWA Evasive + 2-Stage Weave Rollout
    // ---------------------------------------------------------
    let chosen;
    const needEvasion = predictedBullets.length > 0 && (urgentThreat || highestDanger > 14);
    const needMuzzleJuke = muzzleThreats.length > 0 && !aimingMode;
    const needAntiRushRollout = activeRusher && activeRusher.dist < 150;

    if (needEvasion || needAntiRushRollout || needMuzzleJuke) {
      this.isEvading = needEvasion;
      chosen = this.selectEvasiveControl(
        ai,
        predictedBullets,
        rushers,
        muzzleThreats,
        walls,
        desiredVec,
        maze,
        urgentThreat
      );
    } else if (predictedBullets.length > 0) {
      const directRisk = this.evaluateTrajectoryRisk(
        ai,
        desiredVec.x,
        desiredVec.y,
        predictedBullets,
        rushers,
        muzzleThreats,
        walls
      );
      if (directRisk.hit || directRisk.minClearance < 22) {
        this.isEvading = true;
        chosen = this.selectEvasiveControl(
          ai,
          predictedBullets,
          rushers,
          muzzleThreats,
          walls,
          desiredVec,
          maze,
          true
        );
      } else {
        this.isEvading = false;
        chosen = { jx: desiredVec.x, jy: desiredVec.y };
      }
    } else {
      this.isEvading = false;
      chosen = { jx: desiredVec.x, jy: desiredVec.y };
    }

    if (!urgentThreat && !aimingMode && !needAntiRushRollout && !this.isEvading) {
      chosen.jx = chosen.jx * 0.74 + this.lastControl.jx * 0.26;
      chosen.jy = chosen.jy * 0.74 + this.lastControl.jy * 0.26;
    }

    this.lastControl = { jx: chosen.jx, jy: chosen.jy };
    return { jx: chosen.jx, jy: chosen.jy, fire: shouldFire, evading: this.isEvading };
  }

  computeKiteVector(ai, rusher, maze) {
    const [aiR, aiC] = posToCell(ai.x, ai.y);
    const [rR, rC] = posToCell(rusher.enemy.x, rusher.enemy.y);
    const rusherDistGrid = computeBfsDistances(maze.adj, rR, rC);

    const candidates = [[aiR, aiC], ...maze.adj[aiR][aiC]];
    let bestCell = [aiR, aiC];
    let bestScore = -Infinity;

    for (const [nr, nc] of candidates) {
      const dToRusher = rusherDistGrid[nr][nc];
      const degree = maze.adj[nr][nc].length;
      const center = cellCenter(nr, nc);
      const euclidean = Math.hypot(center.x - rusher.enemy.x, center.y - rusher.enemy.y);

      let sc = dToRusher * 45 + euclidean * 0.4 + degree * 28;
      if (degree <= 1) sc -= 80;
      if (sc > bestScore) {
        bestScore = sc;
        bestCell = [nr, nc];
      }
    }

    const target = cellCenter(bestCell[0], bestCell[1]);
    let vx = target.x - ai.x;
    let vy = target.y - ai.y;
    if (Math.hypot(vx, vy) < 10) {
      vx = rusher.ux * 0.7 - rusher.uy * 0.7;
      vy = rusher.uy * 0.7 + rusher.ux * 0.7;
    }
    const len = Math.hypot(vx, vy) || 1;
    return { x: vx / len, y: vy / len };
  }

  selectEvasiveControl(ai, predictedBullets, rushers, muzzleThreats, walls, desiredVec, maze, allowTwoStage) {
    const candidates = [{ jx: 0, jy: 0 }];

    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      candidates.push({ jx: Math.cos(a), jy: Math.sin(a) });
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      candidates.push({ jx: Math.cos(a) * 0.5, jy: Math.sin(a) * 0.5 });
    }

    const ca = Math.cos(ai.angle);
    const sa = Math.sin(ai.angle);
    candidates.push({ jx: -ca, jy: -sa });
    candidates.push({ jx: -ca * 0.65, jy: -sa * 0.65 });

    const topThreatCount = Math.min(2, predictedBullets.length);
    for (let k = 0; k < topThreatCount; k++) {
      const pb = predictedBullets[k];
      const px = -pb.threatDirY;
      const py = pb.threatDirX;
      candidates.push({ jx: px, jy: py });
      candidates.push({ jx: -px, jy: -py });
    }

    candidates.push({ jx: desiredVec.x, jy: desiredVec.y });
    candidates.push({ jx: this.lastControl.jx, jy: this.lastControl.jy });

    let bestScore = -Infinity;
    let bestCand = { jx: 0, jy: 0 };
    let bestEval = null;
    const scoredFirstStage = [];

    for (let c = 0; c < candidates.length; c++) {
      const cand = candidates[c];
      const evalRes = this.evaluateTrajectoryRisk(
        ai,
        cand.jx,
        cand.jy,
        predictedBullets,
        rushers,
        muzzleThreats,
        walls
      );
      const score = this._scoreEval(evalRes, cand, desiredVec, maze, predictedBullets.length);

      if (score > bestScore) {
        bestScore = score;
        bestCand = cand;
        bestEval = evalRes;
      }
      if (allowTwoStage) {
        scoredFirstStage.push({ cand, evalRes, score });
      }
    }

    if (allowTwoStage && bestEval && (bestEval.hit || bestEval.minClearance < 7) && predictedBullets.length > 0) {
      scoredFirstStage.sort((a, b) => b.score - a.score);
      const topSeeds = scoredFirstStage.slice(0, 6);
      const phase2Dirs = [{ jx: 0, jy: 0 }];
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        phase2Dirs.push({ jx: Math.cos(a), jy: Math.sin(a) });
      }
      if (predictedBullets.length > 0) {
        const pb0 = predictedBullets[0];
        phase2Dirs.push({ jx: -pb0.threatDirY, jy: pb0.threatDirX });
        phase2Dirs.push({ jx: pb0.threatDirY, jy: -pb0.threatDirX });
      }

      for (let s = 0; s < topSeeds.length; s++) {
        const c1 = topSeeds[s].cand;
        for (let d = 0; d < phase2Dirs.length; d++) {
          const c2 = phase2Dirs[d];
          const eval2 = this.evaluateTwoStageRisk(
            ai,
            c1.jx,
            c1.jy,
            c2.jx,
            c2.jy,
            predictedBullets,
            rushers,
            muzzleThreats,
            walls
          );
          const sc2 = this._scoreEval(eval2, c1, desiredVec, maze, predictedBullets.length) - 18;
          if (sc2 > bestScore) {
            bestScore = sc2;
            bestCand = c1;
          }
        }
      }
    }

    return bestCand;
  }

  _scoreEval(evalRes, cand, desiredVec, maze, bulletCount) {
    let score = 0;
    if (evalRes.hit) {
      score -= 120000 - evalRes.earliestHitTime * 16000;
    } else {
      score += Math.min(evalRes.minClearance, 80) * 24;
      if (evalRes.minClearance > 14) score += 180;
    }

    score -= evalRes.dangerIntegral * 420;
    score -= evalRes.rushPenalty;
    score -= evalRes.muzzlePenalty;

    const [endR, endC] = posToCell(evalRes.endX, evalRes.endY);
    const cellDegree = maze.adj[endR][endC].length;
    score += cellDegree * (bulletCount >= 2 ? 38 : 26);
    if (cellDegree <= 1 && bulletCount >= 1) score -= 110;

    const centerDist = Math.hypot(
      evalRes.endX - cellCenter(endR, endC).x,
      evalRes.endY - cellCenter(endR, endC).y
    );
    score -= centerDist * 0.32;

    const dotDes = cand.jx * desiredVec.x + cand.jy * desiredVec.y;
    score += dotDes * 30;

    const dotPrev = cand.jx * this.lastControl.jx + cand.jy * this.lastControl.jy;
    score += dotPrev * 14;

    return score;
  }

  _cloneSim(ai) {
    return {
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
  }

  evaluateTrajectoryRisk(ai, jx, jy, predictedBullets, rushers, muzzleThreats, walls) {
    return this._runRollout(ai, jx, jy, jx, jy, 16, 16, predictedBullets, rushers, muzzleThreats, walls);
  }

  evaluateTwoStageRisk(ai, jx1, jy1, jx2, jy2, predictedBullets, rushers, muzzleThreats, walls) {
    return this._runRollout(ai, jx1, jy1, jx2, jy2, 5, 16, predictedBullets, rushers, muzzleThreats, walls);
  }

  _runRollout(ai, jx1, jy1, jx2, jy2, switchStep, totalSteps, predictedBullets, rushers, muzzleThreats, walls) {
    const sim = this._cloneSim(ai);
    const stepDt = 0.045;
    const hitRadius = TANK_RADIUS + BULLET_RADIUS + 3.2;

    let hit = false;
    let earliestHitTime = Infinity;
    let minClearance = Infinity;
    let dangerIntegral = 0;
    let rushPenalty = 0;
    let muzzlePenalty = 0;

    for (let s = 1; s <= totalSteps; s++) {
      const prevX = sim.x;
      const prevY = sim.y;
      const t0 = (s - 1) * stepDt;
      const t1 = s * stepDt;
      const jx = s <= switchStep ? jx1 : jx2;
      const jy = s <= switchStep ? jy1 : jy2;

      stepTankPhysics(sim, jx, jy, stepDt, walls);

      for (let b = 0; b < predictedBullets.length; b++) {
        const pb = predictedBullets[b];
        if (t1 < pb.safeUntil) continue;
        const p0 = samplePathAtTime(pb.segs, t0);
        const p1 = samplePathAtTime(pb.segs, t1);
        if (!p0 && !p1) continue;

        let dist;
        if (p0 && p1) {
          dist = sweptPointsMinDist(prevX, prevY, sim.x, sim.y, p0.x, p0.y, p1.x, p1.y);
        } else {
          const pt = p1 || p0;
          dist = Math.hypot(sim.x - pt.x, sim.y - pt.y);
        }

        const clearance = dist - hitRadius;
        if (clearance < minClearance) minClearance = clearance;
        if (clearance <= 0) {
          hit = true;
          if (t1 < earliestHitTime) earliestHitTime = t1;
        } else if (clearance < 40) {
          const proximity = (40 - clearance) / 40;
          dangerIntegral += (proximity * proximity) / (t1 + 0.18);
        }
      }

      for (let r = 0; r < rushers.length; r++) {
        const re = rushers[r].enemy;
        const predRx = Math.max(TANK_RADIUS, Math.min(ARENA_WIDTH - TANK_RADIUS, re.x + re.vx * t1 * 0.75));
        const predRy = Math.max(TANK_RADIUS, Math.min(ARENA_HEIGHT - TANK_RADIUS, re.y + re.vy * t1 * 0.75));
        const rDist = Math.hypot(sim.x - predRx, sim.y - predRy);
        const safeSep = TANK_RADIUS * 4.2;
        if (rDist < safeSep) {
          rushPenalty += ((safeSep - rDist) / safeSep) * 105;
        }
      }

      if (s === 4 || s === 8 || s === 12) {
        for (let m = 0; m < muzzleThreats.length; m++) {
          const mt = muzzleThreats[m];
          const relX = sim.x - mt.x;
          const relY = sim.y - mt.y;
          const along = relX * mt.dirX + relY * mt.dirY;
          if (along > 0 && along < mt.dist + 80) {
            const perp = Math.abs(relX * mt.dirY - relY * mt.dirX);
            if (perp < TANK_RADIUS + 18) {
              muzzlePenalty += ((TANK_RADIUS + 18 - perp) / (TANK_RADIUS + 18)) * 95;
            }
          }
        }
      }
    }

    for (let b = 0; b < predictedBullets.length; b++) {
      const pb = predictedBullets[b];
      for (let t = 0.85; t <= 1.75; t += 0.15) {
        if (t < pb.safeUntil) continue;
        const pt = samplePathAtTime(pb.segs, t);
        if (!pt) continue;
        const clearance = Math.hypot(sim.x - pt.x, sim.y - pt.y) - hitRadius;
        if (clearance < 28) {
          const proximity = Math.max(0, 28 - clearance) / 28;
          dangerIntegral += (proximity * proximity * 0.55) / (t + 0.28);
        }
      }
    }

    return {
      hit,
      earliestHitTime,
      minClearance,
      dangerIntegral,
      rushPenalty,
      muzzlePenalty,
      endX: sim.x,
      endY: sim.y,
    };
  }

  /**
   * Upgraded Shooting Solver (v4):
   * - Direct wall-clamped lead shots on all enemies
   * - Exact specular wall-mirror 1-bounce bank shots off nearby walls
   * - 144-ray (2.5-deg) 360-degree multi-bounce scan (up to 6 bounces)
   * - 0.22-deg ultra-fine local refinement around top 6 promising corridors
   */
  findBestShot(ai, enemies, primaryEnemy, walls, maze) {
    let best = null;
    const promising = [];

    // 1. Direct lead shots on all enemies
    for (let eIdx = 0; eIdx < enemies.length; eIdx++) {
      const directAngle = this.computeDirectLeadAngle(ai, enemies[eIdx], walls);
      const res = this.evaluateShotAngleAllEnemies(ai, enemies, directAngle, walls, maze, 3, 3.0);
      if (res && res.safeForSelf) {
        if (res.hitsEnemy && (!best || res.score > best.score)) best = res;
        if (res.minTargetDist < TANK_RADIUS * 2.5) promising.push(res);
      }
    }

    // 2. Exact specular wall-mirror 1-bounce bank shots toward primary target
    const mirrorAngles = this.computeMirrorBankAngles(ai, primaryEnemy, walls);
    for (let m = 0; m < mirrorAngles.length; m++) {
      const res = this.evaluateShotAngleAllEnemies(ai, enemies, mirrorAngles[m], walls, maze, 5, 3.6);
      if (res && res.safeForSelf) {
        if (res.hitsEnemy && (!best || res.score > best.score)) best = res;
        if (res.minTargetDist < TANK_RADIUS * 2.6) promising.push(res);
      }
    }

    // 3. 144-ray 360-degree multi-bounce scan (every 2.5 degrees)
    const numRays = 144;
    for (let i = 0; i < numRays; i++) {
      const angle = -Math.PI + (i / numRays) * Math.PI * 2;
      const res = this.evaluateShotAngleAllEnemies(ai, enemies, angle, walls, maze, 6, 4.2);
      if (res && res.safeForSelf && res.minTargetDist < TANK_RADIUS * 2.6) {
        promising.push(res);
      }
    }

    promising.sort((a, b) => a.minTargetDist - b.minTargetDist);
    const topK = promising.slice(0, 6);

    // 4. Ultra-fine local search (±1.55 deg in 0.22 deg steps)
    for (let k = 0; k < topK.length; k++) {
      const baseAngle = topK[k].angle;
      for (let step = -7; step <= 7; step++) {
        const testAngle = wrapAngle(baseAngle + step * 0.00385); // ~0.22 deg
        const res = this.evaluateShotAngleAllEnemies(ai, enemies, testAngle, walls, maze, 6, 4.2);
        if (res && res.hitsEnemy && res.safeForSelf) {
          if (!best || res.score > best.score) {
            best = res;
          }
        }
      }
    }

    return best;
  }

  /**
   * Computes exact 1-bounce specular reflection angles off nearby vertical/horizontal wall faces
   * toward `target`'s lead position — catches narrow doorway bank shots that uniform rays can straddle.
   */
  computeMirrorBankAngles(ai, target, walls) {
    const angles = [];
    const dist = Math.hypot(target.x - ai.x, target.y - ai.y);
    const estT = Math.min(1.4, (dist * 1.25) / BULLET_SPEED);
    const tx = Math.max(TANK_RADIUS, Math.min(ARENA_WIDTH - TANK_RADIUS, target.x + target.vx * estT * 0.72));
    const ty = Math.max(TANK_RADIUS, Math.min(ARENA_HEIGHT - TANK_RADIUS, target.y + target.vy * estT * 0.72));

    const minX = Math.min(ai.x, tx) - 120;
    const maxX = Math.max(ai.x, tx) + 120;
    const minY = Math.min(ai.y, ty) - 120;
    const maxY = Math.max(ai.y, ty) + 120;

    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      if (w.x + w.w < minX || w.x > maxX || w.y + w.h < minY || w.y > maxY) continue;

      if (w.w > w.h) {
        // Horizontal wall: mirror across top or bottom face
        const faceY = ai.y < w.y + w.h * 0.5 ? w.y - BULLET_RADIUS : w.y + w.h + BULLET_RADIUS;
        const my = 2 * faceY - ty;
        angles.push(Math.atan2(my - ai.y, tx - ai.x));
      } else {
        // Vertical wall: mirror across left or right face
        const faceX = ai.x < w.x + w.w * 0.5 ? w.x - BULLET_RADIUS : w.x + w.w + BULLET_RADIUS;
        const mx = 2 * faceX - tx;
        angles.push(Math.atan2(ty - ai.y, mx - ai.x));
      }
      if (angles.length >= 12) break;
    }
    return angles;
  }

  /**
   * Wall-aware iterative direct lead solver: stops target prediction at walls so the AI
   * never leads an enemy "through" a solid corridor wall.
   */
  computeDirectLeadAngle(ai, target, walls) {
    let px = target.x;
    let py = target.y;
    const spd = Math.hypot(target.vx, target.vy);
    for (let iter = 0; iter < 4; iter++) {
      const dist = Math.hypot(px - ai.x, py - ai.y);
      const t = Math.min(1.6, dist / BULLET_SPEED);
      if (spd > 5) {
        const ux = target.vx / spd;
        const uy = target.vy / spd;
        const travel = spd * t * 0.9;
        const wallHit = raycastWalls(target.x, target.y, ux, uy, travel, walls, TANK_RADIUS);
        const clampedTravel = wallHit ? Math.max(0, wallHit.t - 2) : travel;
        px = target.x + ux * clampedTravel;
        py = target.y + uy * clampedTravel;
      } else {
        px = target.x;
        py = target.y;
      }
    }
    return Math.atan2(py - ai.y, px - ai.x);
  }

  evaluateShotAngleAllEnemies(ai, enemies, angle, walls, maze, maxBounces = 5, maxTime = 3.8) {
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
    let hitBonus = 0;
    let targetLowHp = false;
    let targetReloading = false;

    const hitThresh = TANK_RADIUS + BULLET_RADIUS - 1.2;

    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i];
      const segDur = Math.max(1e-5, seg.t1 - seg.t0);

      // Moving-self safety check: evaluate bullet segment against AI's own predicted motion
      if (seg.t1 > BULLET_SELF_GRACE && seg.t0 < 2.2) {
        const aiX0 = Math.max(TANK_RADIUS, Math.min(ARENA_WIDTH - TANK_RADIUS, ai.x + ai.vx * seg.t0 * 0.65));
        const aiY0 = Math.max(TANK_RADIUS, Math.min(ARENA_HEIGHT - TANK_RADIUS, ai.y + ai.vy * seg.t0 * 0.65));
        const aiX1 = Math.max(TANK_RADIUS, Math.min(ARENA_WIDTH - TANK_RADIUS, ai.x + ai.vx * seg.t1 * 0.65));
        const aiY1 = Math.max(TANK_RADIUS, Math.min(ARENA_HEIGHT - TANK_RADIUS, ai.y + ai.vy * seg.t1 * 0.65));
        const selfDist = Math.min(
          pointToSegmentDist(ai.x, ai.y, seg.x0, seg.y0, seg.x1, seg.y1),
          sweptPointsMinDist(aiX0, aiY0, aiX1, aiY1, seg.x0, seg.y0, seg.x1, seg.y1)
        );
        if (selfDist < TANK_RADIUS + BULLET_RADIUS + 4.5) {
          safeForSelf = false;
        }
      }

      // Exact continuous swept closest-approach against every enemy's predicted trajectory on [t0, t1]
      const leadFactor0 = Math.min(0.92, Math.exp(-seg.t0 * 0.34));
      const leadFactor1 = Math.min(0.92, Math.exp(-seg.t1 * 0.34));

      for (let eIdx = 0; eIdx < enemies.length; eIdx++) {
        const enemy = enemies[eIdx];
        const ex0 = Math.max(TANK_RADIUS, Math.min(ARENA_WIDTH - TANK_RADIUS, enemy.x + enemy.vx * seg.t0 * leadFactor0));
        const ey0 = Math.max(TANK_RADIUS, Math.min(ARENA_HEIGHT - TANK_RADIUS, enemy.y + enemy.vy * seg.t0 * leadFactor0));
        const ex1 = Math.max(TANK_RADIUS, Math.min(ARENA_WIDTH - TANK_RADIUS, enemy.x + enemy.vx * seg.t1 * leadFactor1));
        const ey1 = Math.max(TANK_RADIUS, Math.min(ARENA_HEIGHT - TANK_RADIUS, enemy.y + enemy.vy * seg.t1 * leadFactor1));

        const { dist: d, u } = sweptPointsClosest(ex0, ey0, ex1, ey1, seg.x0, seg.y0, seg.x1, seg.y1);
        if (d < minTargetDist) minTargetDist = d;

        if (d <= hitThresh) {
          const tHit = seg.t0 + u * segDur;
          if (tHit < hitTime) {
            hitTime = tHit;
            hitBounces = seg.bounceIndex;
            hitsEnemy = true;
            targetLowHp = enemy.hp === 1;
            targetReloading = !enemy.infiniteAmmo && enemy.ammo === 0;
            let bonus = 0;
            if (targetLowHp) bonus += 150;
            if (targetReloading) bonus += 95;
            if (maze) {
              const [er, ec] = posToCell(enemy.x, enemy.y);
              if (maze.adj[er][ec].length <= 1) bonus += 110; // enemy trapped in dead end!
            }
            hitBonus = bonus;
          }
        }
      }
      if (hitsEnemy) break;
    }

    if (!safeForSelf) {
      return { angle, hitsEnemy: false, safeForSelf: false, minTargetDist: Infinity, score: -Infinity };
    }

    const turnTime = Math.abs(wrapAngle(angle - ai.angle)) / 4.8;
    const score = hitsEnemy
      ? 1100 + hitBonus - hitTime * 230 - hitBounces * 70 - turnTime * 115 - minTargetDist * 10
      : -minTargetDist;

    return {
      angle,
      hitsEnemy,
      safeForSelf,
      minTargetDist,
      flightTime: hitTime,
      bounces: hitBounces,
      targetLowHp,
      targetReloading,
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

function sweptPointsClosest(ax0, ay0, ax1, ay1, bx0, by0, bx1, by1) {
  const rx0 = ax0 - bx0;
  const ry0 = ay0 - by0;
  const dvx = (ax1 - ax0) - (bx1 - bx0);
  const dvy = (ay1 - ay0) - (by1 - by0);
  const denom = dvx * dvx + dvy * dvy;
  let u = 0;
  if (denom > 1e-8) {
    u = -(rx0 * dvx + ry0 * dvy) / denom;
    if (u < 0) u = 0;
    else if (u > 1) u = 1;
  }
  return {
    dist: Math.hypot(rx0 + dvx * u, ry0 + dvy * u),
    u,
  };
}

function sweptPointsMinDist(ax0, ay0, ax1, ay1, bx0, by0, bx1, by1) {
  return sweptPointsClosest(ax0, ay0, ax1, ay1, bx0, by0, bx1, by1).dist;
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
