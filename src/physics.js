import {
  ARENA_WIDTH,
  ARENA_HEIGHT,
  TANK_RADIUS,
  TANK_MAX_SPEED,
  TANK_ACCEL,
  TANK_BRAKE,
  TANK_MAX_TURN_RATE,
  TANK_TURN_ACCEL,
  TANK_LATERAL_GRIP,
  TANK_RECOIL_SPEED,
  TANK_MUZZLE_LENGTH,
  TANK_MAX_HP,
  MAX_AMMO,
  RELOAD_TIME,
  BULLET_SPEED,
  BULLET_RADIUS,
  BULLET_LIFETIME,
  BULLET_TRAIL_MAX,
} from './constants.js';

export function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function createTank(id, x, y, angle) {
  return {
    id,
    x,
    y,
    angle,
    vx: 0,
    vy: 0,
    forwardSpeed: 0,
    lateralSpeed: 0,
    angularVel: 0,
    leftTrackPos: 0,
    rightTrackPos: 0,
    hp: TANK_MAX_HP,
    ammo: MAX_AMMO,
    reloadTimer: 0, // counts 0 -> RELOAD_TIME whenever ammo < MAX_AMMO
    recoilVisual: 0, // barrel kickback visual
    hitFlash: 0,
    shotsFired: 0,
    treadAccum: 0,
  };
}

/**
 * Resolves circle vs AABB collisions with smooth wall sliding.
 * Returns true if any wall contact occurred.
 */
export function resolveCircleWalls(pos, radius, walls) {
  let hit = false;
  // Two relaxation passes handle concave maze corners cleanly
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      const closestX = Math.max(w.x, Math.min(pos.x, w.x + w.w));
      const closestY = Math.max(w.y, Math.min(pos.y, w.y + w.h));
      const dx = pos.x - closestX;
      const dy = pos.y - closestY;
      const distSq = dx * dx + dy * dy;

      if (distSq < radius * radius) {
        hit = true;
        if (distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          const overlap = radius - dist;
          pos.x += (dx / dist) * overlap;
          pos.y += (dy / dist) * overlap;
        } else {
          // Center inside AABB fallback: push out along shallowest axis
          const leftPen = pos.x - w.x;
          const rightPen = w.x + w.w - pos.x;
          const topPen = pos.y - w.y;
          const botPen = w.y + w.h - pos.y;
          const minPen = Math.min(leftPen, rightPen, topPen, botPen);
          if (minPen === leftPen) pos.x = w.x - radius;
          else if (minPen === rightPen) pos.x = w.x + w.w + radius;
          else if (minPen === topPen) pos.y = w.y - radius;
          else pos.y = w.y + w.h + radius;
        }
      }
    }
  }
  pos.x = Math.max(radius, Math.min(ARENA_WIDTH - radius, pos.x));
  pos.y = Math.max(radius, Math.min(ARENA_HEIGHT - radius, pos.y));
  return hit;
}

/**
 * Shared tracked-vehicle physics step.
 * Both Player and AI pass ONLY (jx, jy) in [-1, 1] (magnitude clamped to 1).
 * Uses realistic differential-drive inertia, track turning torque, neutral-steer pivot,
 * lateral grip damping, and wall-sliding collision.
 */
export function stepTankPhysics(tank, jx, jy, dt, walls) {
  let mag = Math.hypot(jx, jy);
  if (mag > 1) {
    jx /= mag;
    jy /= mag;
    mag = 1;
  }

  let targetForward = 0;
  let targetAngVel = 0;

  if (mag > 0.08) {
    const desiredAngle = Math.atan2(jy, jx);
    const diff = wrapAngle(desiredAngle - tank.angle);
    const absDiff = Math.abs(diff);

    // Tracked steering torque: proportional to angular error, clamped to max turn rate
    targetAngVel = Math.max(-TANK_MAX_TURN_RATE, Math.min(TANK_MAX_TURN_RATE, diff * 7.2));

    if (absDiff <= 1.92) {
      // Forward drive while curving tracks smoothly (slower while making sharp turns)
      const alignment = Math.max(0.16, Math.cos(diff * 0.82));
      targetForward = mag * TANK_MAX_SPEED * alignment;
    } else {
      // Sharp reversal (>110 deg): neutral-steer pivot turn on treads
      targetForward = 0;
      targetAngVel = Math.sign(diff || 1) * TANK_MAX_TURN_RATE;
    }
  }

  // Apply rotational inertia to tracks
  const angDelta = targetAngVel - tank.angularVel;
  const maxAngStep = TANK_TURN_ACCEL * dt;
  if (Math.abs(angDelta) <= maxAngStep) {
    tank.angularVel = targetAngVel;
  } else {
    tank.angularVel += Math.sign(angDelta) * maxAngStep;
  }
  tank.angle = wrapAngle(tank.angle + tank.angularVel * dt);

  // Project existing world velocity into new hull frame to model track grip & subtle drift
  const fx = Math.cos(tank.angle);
  const fy = Math.sin(tank.angle);
  const rx = -fy;
  const ry = fx;

  let curForward = tank.vx * fx + tank.vy * fy;
  let curLateral = tank.vx * rx + tank.vy * ry;

  // Longitudinal track acceleration / braking
  const fwdDelta = targetForward - curForward;
  const isBraking = Math.abs(targetForward) < Math.abs(curForward) || Math.sign(targetForward) !== Math.sign(curForward);
  const maxFwdStep = (isBraking ? TANK_BRAKE : TANK_ACCEL) * dt;
  if (Math.abs(fwdDelta) <= maxFwdStep) {
    curForward = targetForward;
  } else {
    curForward += Math.sign(fwdDelta) * maxFwdStep;
  }

  // Lateral grip: rubber/steel treads strongly resist sideways sliding, with slight heavy slip
  const lateralDecay = Math.exp(-TANK_LATERAL_GRIP * dt);
  curLateral *= lateralDecay;

  tank.forwardSpeed = curForward;
  tank.lateralSpeed = curLateral;
  tank.vx = fx * curForward + rx * curLateral;
  tank.vy = fy * curForward + ry * curLateral;

  const prevX = tank.x;
  const prevY = tank.y;
  tank.x += tank.vx * dt;
  tank.y += tank.vy * dt;

  const collided = resolveCircleWalls(tank, TANK_RADIUS, walls);
  if (collided && dt > 1e-6) {
    // Update velocity to match actual post-slide displacement (prevents energy buildup into walls)
    const actualVx = (tank.x - prevX) / dt;
    const actualVy = (tank.y - prevY) / dt;
    tank.vx = tank.vx * 0.35 + actualVx * 0.65;
    tank.vy = tank.vy * 0.35 + actualVy * 0.65;
    tank.forwardSpeed = tank.vx * fx + tank.vy * fy;
  }

  // Differential track animation positions
  const halfTrackWidth = 13;
  const leftV = curForward - tank.angularVel * halfTrackWidth;
  const rightV = curForward + tank.angularVel * halfTrackWidth;
  tank.leftTrackPos += leftV * dt;
  tank.rightTrackPos += rightV * dt;

  // Visual timers
  if (tank.recoilVisual > 0) {
    tank.recoilVisual = Math.max(0, tank.recoilVisual - dt * 26);
  }
  if (tank.hitFlash > 0) {
    tank.hitFlash = Math.max(0, tank.hitFlash - dt);
  }

  // Automatic 5-second reload whenever ammo is not full (< 3)
  if (tank.ammo < MAX_AMMO) {
    tank.reloadTimer += dt;
    if (tank.reloadTimer >= RELOAD_TIME) {
      tank.ammo = MAX_AMMO;
      tank.reloadTimer = 0;
    }
  } else {
    tank.reloadTimer = 0;
  }
}

/**
 * Exact ray vs expanded AABB intersection for continuous swept bullet collision.
 * Returns { t, nx, ny } where t is travel distance in [0, maxDist], or null if no hit.
 */
export function raycastWalls(ox, oy, dx, dy, maxDist, walls, padding = BULLET_RADIUS) {
  let bestT = maxDist + 1;
  let bestNx = 0;
  let bestNy = 0;
  let hit = false;

  const invDx = Math.abs(dx) > 1e-9 ? 1 / dx : Infinity;
  const invDy = Math.abs(dy) > 1e-9 ? 1 / dy : Infinity;

  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    const minX = w.x - padding;
    const maxX = w.x + w.w + padding;
    const minY = w.y - padding;
    const maxY = w.y + w.h + padding;

    let tmin, tmax, nx, ny;

    if (invDx === Infinity) {
      if (ox < minX || ox > maxX) continue;
      tmin = -Infinity;
      tmax = Infinity;
      nx = 0;
    } else {
      const tx1 = (minX - ox) * invDx;
      const tx2 = (maxX - ox) * invDx;
      if (tx1 < tx2) {
        tmin = tx1;
        tmax = tx2;
        nx = -1;
      } else {
        tmin = tx2;
        tmax = tx1;
        nx = 1;
      }
    }

    let tymin, tymax, tny;
    if (invDy === Infinity) {
      if (oy < minY || oy > maxY) continue;
      tymin = -Infinity;
      tymax = Infinity;
      tny = 0;
    } else {
      const ty1 = (minY - oy) * invDy;
      const ty2 = (maxY - oy) * invDy;
      if (ty1 < ty2) {
        tymin = ty1;
        tymax = ty2;
        tny = -1;
      } else {
        tymin = ty2;
        tymax = ty1;
        tny = 1;
      }
    }

    if (tmin > tymax || tymin > tmax) continue;

    let enterT;
    let hitNx = 0;
    let hitNy = 0;
    if (tymin > tmin) {
      enterT = tymin;
      hitNx = 0;
      hitNy = tny;
    } else {
      enterT = tmin;
      hitNx = nx;
      hitNy = 0;
    }

    const exitT = Math.min(tmax, tymax);
    if (exitT < 0) continue;

    if (enterT >= -1e-4 && enterT <= maxDist && enterT < bestT) {
      // Only accept hits where ray is moving into the surface
      const dot = dx * hitNx + dy * hitNy;
      if (dot < -1e-6) {
        bestT = Math.max(0, enterT);
        bestNx = hitNx;
        bestNy = hitNy;
        hit = true;
      }
    }
  }

  return hit ? { t: bestT, nx: bestNx, ny: bestNy } : null;
}

/**
 * Fires a pointed shell from tank's current facing direction.
 * No fire-interval cooldown; only requires ammo > 0.
 * Returns the newly created bullet object or null if empty.
 */
export function tryFireTank(tank, walls) {
  if (tank.ammo <= 0 || tank.hp <= 0) return null;

  tank.ammo -= 1;
  tank.shotsFired += 1;
  tank.recoilVisual = 5.5;

  // Apply subtle track recoil along hull axis
  const fx = Math.cos(tank.angle);
  const fy = Math.sin(tank.angle);
  tank.vx -= fx * TANK_RECOIL_SPEED;
  tank.vy -= fy * TANK_RECOIL_SPEED;

  // Compute safe muzzle spawn point; if muzzle intersects a wall, bounce right at the wall surface
  let spawnX = tank.x + fx * TANK_MUZZLE_LENGTH;
  let spawnY = tank.y + fy * TANK_MUZZLE_LENGTH;
  let dirX = fx;
  let dirY = fy;
  let bouncedOnSpawn = false;

  const muzzleHit = raycastWalls(tank.x, tank.y, fx, fy, TANK_MUZZLE_LENGTH, walls, BULLET_RADIUS);
  if (muzzleHit) {
    const safeT = Math.max(0, muzzleHit.t - 0.5);
    spawnX = tank.x + fx * safeT;
    spawnY = tank.y + fy * safeT;
    const dot = dirX * muzzleHit.nx + dirY * muzzleHit.ny;
    dirX = dirX - 2 * dot * muzzleHit.nx;
    dirY = dirY - 2 * dot * muzzleHit.ny;
    const len = Math.hypot(dirX, dirY) || 1;
    dirX /= len;
    dirY /= len;
    bouncedOnSpawn = true;
  }

  return {
    owner: tank.id,
    x: spawnX,
    y: spawnY,
    vx: dirX * BULLET_SPEED,
    vy: dirY * BULLET_SPEED,
    age: 0,
    lifetime: BULLET_LIFETIME,
    bounces: bouncedOnSpawn ? 1 : 0,
    trail: [{ x: spawnX, y: spawnY }],
  };
}

/**
 * Advances a bullet with exact continuous reflection (infinite bounces).
 * Returns array of bounce impact points { x, y, nx, ny } for sparks & audio.
 */
export function stepBullet(bullet, dt, walls) {
  bullet.age += dt;
  const bounces = [];
  let remainingDist = BULLET_SPEED * dt;

  let guard = 0;
  while (remainingDist > 1e-4 && guard < 8) {
    guard++;
    const speed = Math.hypot(bullet.vx, bullet.vy) || BULLET_SPEED;
    const dx = bullet.vx / speed;
    const dy = bullet.vy / speed;

    const hit = raycastWalls(bullet.x, bullet.y, dx, dy, remainingDist, walls, BULLET_RADIUS);
    if (!hit) {
      bullet.x += dx * remainingDist;
      bullet.y += dy * remainingDist;
      remainingDist = 0;
    } else {
      const travel = Math.max(0, hit.t - 0.15);
      bullet.x += dx * travel;
      bullet.y += dy * travel;

      // Reflect velocity
      const dot = bullet.vx * hit.nx + bullet.vy * hit.ny;
      bullet.vx -= 2 * dot * hit.nx;
      bullet.vy -= 2 * dot * hit.ny;

      // Normalize strictly to BULLET_SPEED to prevent float drift across infinite bounces
      const newSpeed = Math.hypot(bullet.vx, bullet.vy) || 1;
      bullet.vx = (bullet.vx / newSpeed) * BULLET_SPEED;
      bullet.vy = (bullet.vy / newSpeed) * BULLET_SPEED;

      bullet.bounces += 1;
      bounces.push({ x: bullet.x, y: bullet.y, nx: hit.nx, ny: hit.ny });
      bullet.trail.push({ x: bullet.x, y: bullet.y });

      remainingDist = Math.max(0, remainingDist - hit.t);
    }
  }

  // Record trail
  const last = bullet.trail[bullet.trail.length - 1];
  if (!last || Math.hypot(bullet.x - last.x, bullet.y - last.y) > 4.5) {
    bullet.trail.push({ x: bullet.x, y: bullet.y });
    if (bullet.trail.length > BULLET_TRAIL_MAX) {
      bullet.trail.shift();
    }
  }

  return bounces;
}

/**
 * Predicts exact piecewise linear multi-bounce trajectory of a bullet.
 * Returns array of segments: { x0, y0, x1, y1, t0, t1, dx, dy, bounceIndex }
 */
export function simulateBulletPath(ox, oy, vx, vy, maxTime, walls, maxBounces = 7) {
  const segments = [];
  let x = ox;
  let y = oy;
  const speed = Math.hypot(vx, vy) || BULLET_SPEED;
  let dx = vx / speed;
  let dy = vy / speed;

  let t = 0;
  let remainingDist = maxTime * speed;
  let bounceCount = 0;

  while (remainingDist > 1e-3 && bounceCount <= maxBounces) {
    const hit = raycastWalls(x, y, dx, dy, remainingDist, walls, BULLET_RADIUS);
    if (!hit) {
      const nx = x + dx * remainingDist;
      const ny = y + dy * remainingDist;
      const dtSeg = remainingDist / speed;
      segments.push({
        x0: x,
        y0: y,
        x1: nx,
        y1: ny,
        t0: t,
        t1: t + dtSeg,
        dx,
        dy,
        bounceIndex: bounceCount,
      });
      break;
    } else {
      const travel = Math.max(0, hit.t - 0.15);
      const nx = x + dx * travel;
      const ny = y + dy * travel;
      const dtSeg = hit.t / speed;
      if (dtSeg > 1e-5) {
        segments.push({
          x0: x,
          y0: y,
          x1: nx,
          y1: ny,
          t0: t,
          t1: t + dtSeg,
          dx,
          dy,
          bounceIndex: bounceCount,
        });
      }
      x = nx;
      y = ny;
      t += dtSeg;
      remainingDist = Math.max(0, remainingDist - hit.t);

      const dot = dx * hit.nx + dy * hit.ny;
      dx -= 2 * dot * hit.nx;
      dy -= 2 * dot * hit.ny;
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
      bounceCount++;
    }
  }

  return segments;
}

/**
 * Helper: point at time `queryT` along a predicted segment list, or null if outside range.
 */
export function samplePathAtTime(segments, queryT) {
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (queryT >= s.t0 && queryT <= s.t1) {
      const dur = s.t1 - s.t0;
      const u = dur > 1e-6 ? (queryT - s.t0) / dur : 0;
      return {
        x: s.x0 + (s.x1 - s.x0) * u,
        y: s.y0 + (s.y1 - s.y0) * u,
        dx: s.dx,
        dy: s.dy,
        bounceIndex: s.bounceIndex,
      };
    }
  }
  return null;
}
