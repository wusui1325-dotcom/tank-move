import {
  TANK_RADIUS,
  BULLET_RADIUS,
  BULLET_SELF_GRACE,
  MAX_AMMO,
  RELOAD_TIME,
  COLORS,
} from './constants.js';
import { generateMaze } from './maze.js';
import {
  createTank,
  stepTankPhysics,
  tryFireTank,
  stepBullet,
} from './physics.js';
import { TankAI } from './ai.js';
import { SoundEngine } from './audio.js';
import { ArenaRenderer } from './renderer.js';
import { InputController } from './input.js';

const RING_CIRCUMFERENCE = 2 * Math.PI * 54; // matches SVG r="54"

// DOM references
const canvas = document.getElementById('game-canvas');
const overlay = document.getElementById('overlay');
const overlayEyebrow = document.getElementById('overlay-eyebrow');
const overlayTitle = document.getElementById('overlay-title');
const overlayDesc = document.getElementById('overlay-desc');
const overlayStats = document.getElementById('overlay-stats');
const statTime = document.getElementById('stat-time');
const statShots = document.getElementById('stat-shots');
const btnPrimary = document.getElementById('btn-primary');
const btnSecondary = document.getElementById('btn-secondary');

const helpModal = document.getElementById('help-modal');
const btnHelp = document.getElementById('btn-help');
const btnCloseHelp = document.getElementById('btn-close-help');
const btnNewMaze = document.getElementById('btn-new-maze');
const btnSound = document.getElementById('btn-sound');
const iconSoundOn = document.getElementById('icon-sound-on');
const iconSoundOff = document.getElementById('icon-sound-off');

const scorePlayerEl = document.getElementById('score-player');
const scoreAiEl = document.getElementById('score-ai');
const playerHpEl = document.getElementById('player-hp');
const aiHpEl = document.getElementById('ai-hp');
const playerAmmoEl = document.getElementById('player-ammo');
const aiAmmoEl = document.getElementById('ai-ammo');
const playerReloadBar = document.getElementById('player-reload-bar');
const aiReloadBar = document.getElementById('ai-reload-bar');
const fireBtn = document.getElementById('btn-fire');
const fireRingProgress = document.getElementById('fire-ring-progress');
const fireAmmoText = document.getElementById('fire-ammo-text');

const renderer = new ArenaRenderer(canvas);
const sound = new SoundEngine();
const aiBrain = new TankAI();

const scores = { player: 0, ai: 0 };

const state = {
  phase: 'title', // 'title' | 'playing' | 'gameover'
  maze: generateMaze(),
  player: null,
  ai: null,
  bullets: [],
  particles: [],
  treadMarks: [],
  roundTime: 0,
  shake: 0,
  prevPlayerAmmo: MAX_AMMO,
};

function setupRound(keepSameMaze = false) {
  if (!keepSameMaze) {
    state.maze = generateMaze();
  }
  const pSpawn = state.maze.playerSpawn;
  const aSpawn = state.maze.aiSpawn;

  // Player faces up (-PI/2), AI faces down (+PI/2)
  state.player = createTank('player', pSpawn.x, pSpawn.y, -Math.PI / 2);
  state.ai = createTank('ai', aSpawn.x, aSpawn.y, Math.PI / 2);
  state.bullets = [];
  state.particles = [];
  state.treadMarks = [];
  state.roundTime = 0;
  state.shake = 0;
  state.prevPlayerAmmo = MAX_AMMO;
  aiBrain.reset();
  syncHUD();
}

function startMatch(keepSameMaze = false) {
  sound.unlock();
  setupRound(keepSameMaze);
  state.phase = 'playing';
  overlay.classList.add('hidden');
  helpModal.classList.add('hidden');
}

function spawnParticles(x, y, color, count, speedMin, speedMax, size = 4) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const spd = speedMin + Math.random() * (speedMax - speedMin);
    state.particles.push({
      x,
      y,
      vx: Math.cos(a) * spd,
      vy: Math.sin(a) * spd,
      size: size * (0.7 + Math.random() * 0.6),
      color,
      life: 0.25 + Math.random() * 0.25,
      maxLife: 0.5,
      rot: Math.random() * Math.PI,
      shape: 'rect',
    });
  }
}

function spawnRing(x, y, color, size = 18) {
  state.particles.push({
    x,
    y,
    vx: 0,
    vy: 0,
    size,
    color,
    life: 0.28,
    maxLife: 0.28,
    shape: 'ring',
  });
}

function handlePlayerFire() {
  if (state.phase !== 'playing' || !helpModal.classList.contains('hidden')) return;
  const bullet = tryFireTank(state.player, state.maze.walls);
  if (bullet) {
    state.bullets.push(bullet);
    sound.playFire(true);
    spawnParticles(bullet.x, bullet.y, COLORS.player.body, 4, 30, 80, 3);
  }
}

const input = new InputController({
  joystickZone: document.getElementById('joystick-zone'),
  joystickBase: document.getElementById('joystick-base'),
  joystickKnob: document.getElementById('joystick-knob'),
  joystickHint: document.getElementById('joystick-hint'),
  fireButton: fireBtn,
  onFire: handlePlayerFire,
  onReset: () => startMatch(false),
  onInteract: () => sound.unlock(),
});

// UI Button Bindings
btnPrimary.addEventListener('click', () => startMatch(false));
btnSecondary.addEventListener('click', () => startMatch(true));
btnNewMaze.addEventListener('click', () => startMatch(false));

btnSound.addEventListener('click', () => {
  sound.unlock();
  const next = !sound.enabled;
  sound.setEnabled(next);
  btnSound.setAttribute('aria-pressed', String(next));
  iconSoundOn.classList.toggle('hidden', !next);
  iconSoundOff.classList.toggle('hidden', next);
});

btnHelp.addEventListener('click', () => {
  helpModal.classList.remove('hidden');
});

btnCloseHelp.addEventListener('click', () => {
  helpModal.classList.add('hidden');
});

window.addEventListener('resize', () => renderer.resize());

function updateTreadMarks(tank, dt) {
  const speed = Math.hypot(tank.vx, tank.vy);
  tank.treadAccum += (speed + Math.abs(tank.angularVel) * 14) * dt;
  if (tank.treadAccum >= 13) {
    tank.treadAccum = 0;
    state.treadMarks.push({
      x: tank.x,
      y: tank.y,
      angle: tank.angle,
      life: 4.5,
      maxLife: 4.5,
    });
    if (state.treadMarks.length > 140) {
      state.treadMarks.shift();
    }
  }
}

function finishRound(winner) {
  state.phase = 'gameover';
  if (winner === 'player') {
    scores.player += 1;
    overlayEyebrow.textContent = 'VICTORY';
    overlayTitle.textContent = '你擊毀了演算法 AI';
    overlayDesc.textContent = '精準的彈道與走位壓制了 AI 的閃避空間。';
    sound.playRoundEnd(true);
  } else {
    scores.ai += 1;
    overlayEyebrow.textContent = 'DEFEAT';
    overlayTitle.textContent = 'AI 贏得了本局';
    overlayDesc.textContent = 'AI 透過反彈計算與履帶身法取得了勝利，試著用多角度封鎖它。';
    sound.playRoundEnd(false);
  }

  scorePlayerEl.textContent = String(scores.player);
  scoreAiEl.textContent = String(scores.ai);

  statTime.textContent = `${state.roundTime.toFixed(1)}s`;
  statShots.textContent = `${state.player.shotsFired} / ${state.ai.shotsFired}`;
  overlayStats.classList.remove('hidden');
  btnPrimary.textContent = '新迷宮下一局';
  btnSecondary.classList.remove('hidden');
  overlay.classList.remove('hidden');
}

function stepSimulation(dt) {
  const walls = state.maze.walls;

  if (state.phase === 'playing' && helpModal.classList.contains('hidden')) {
    state.roundTime += dt;

    // 1. Player input -> shared tracked physics
    const pVec = input.getMoveVector();
    stepTankPhysics(state.player, pVec.x, pVec.y, dt, walls);

    // Reload completion subtle chime for player
    if (state.prevPlayerAmmo < MAX_AMMO && state.player.ammo === MAX_AMMO) {
      sound.playReloadDone();
    }
    state.prevPlayerAmmo = state.player.ammo;

    // 2. AI decision -> exact same shared tracked physics & fire function
    const aiCmd = aiBrain.decide(state.ai, state.player, state.bullets, state.maze, dt);
    stepTankPhysics(state.ai, aiCmd.jx, aiCmd.jy, dt, walls);
    if (aiCmd.fire) {
      const aiBullet = tryFireTank(state.ai, walls);
      if (aiBullet) {
        state.bullets.push(aiBullet);
        sound.playFire(false);
        spawnParticles(aiBullet.x, aiBullet.y, COLORS.ai.body, 4, 30, 80, 3);
      }
    }

    // 3. Tank-vs-Tank physical separation (prevent overlapping)
    const tdx = state.player.x - state.ai.x;
    const tdy = state.player.y - state.ai.y;
    const tdist = Math.hypot(tdx, tdy);
    const minSep = TANK_RADIUS * 2;
    if (tdist > 1e-4 && tdist < minSep) {
      const push = (minSep - tdist) * 0.5;
      const nx = tdx / tdist;
      const ny = tdy / tdist;
      state.player.x += nx * push;
      state.player.y += ny * push;
      state.ai.x -= nx * push;
      state.ai.y -= ny * push;
    }

    // Tread marks
    updateTreadMarks(state.player, dt);
    updateTreadMarks(state.ai, dt);

    // 4. Advance bullets & check hits
    const hitDistSq = (TANK_RADIUS + BULLET_RADIUS) ** 2;
    for (let i = state.bullets.length - 1; i >= 0; i--) {
      const b = state.bullets[i];
      const bounces = stepBullet(b, dt, walls);

      for (let j = 0; j < bounces.length; j++) {
        const bp = bounces[j];
        spawnParticles(bp.x, bp.y, COLORS.spark, 3, 25, 75, 2.5);
        sound.playBounce();
      }

      if (b.age >= b.lifetime) {
        state.bullets.splice(i, 1);
        continue;
      }

      // Check collision with both tanks (strictly fair: bounced shells can hit shooter too)
      let consumed = false;
      const targets = [state.player, state.ai];
      for (let t = 0; t < targets.length; t++) {
        const tank = targets[t];
        if (tank.hp <= 0) continue;
        if (b.owner === tank.id && b.bounces === 0 && b.age < BULLET_SELF_GRACE) {
          continue;
        }
        const dx = b.x - tank.x;
        const dy = b.y - tank.y;
        if (dx * dx + dy * dy <= hitDistSq) {
          tank.hp = Math.max(0, tank.hp - 1);
          tank.hitFlash = 0.16;
          state.shake = Math.min(1, state.shake + 0.55);
          sound.playHit();

          const col = tank.id === 'player' ? COLORS.player.body : COLORS.ai.body;
          spawnParticles(b.x, b.y, col, tank.hp === 0 ? 22 : 10, 50, 190, tank.hp === 0 ? 5.5 : 3.8);
          spawnRing(tank.x, tank.y, col, tank.hp === 0 ? 34 : 20);

          state.bullets.splice(i, 1);
          consumed = true;

          if (tank.hp <= 0) {
            finishRound(tank.id === 'ai' ? 'player' : 'ai');
          }
          break;
        }
      }
      if (consumed) continue;
    }
  }

  // Update visual particles & tread marks even after round ends
  for (let i = state.particles.length - 1; i >= 0; i--) {
    const p = state.particles[i];
    p.life -= dt;
    if (p.life <= 0) {
      state.particles.splice(i, 1);
      continue;
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= 0.92;
    p.vy *= 0.92;
  }

  for (let i = state.treadMarks.length - 1; i >= 0; i--) {
    state.treadMarks[i].life -= dt;
    if (state.treadMarks[i].life <= 0) {
      state.treadMarks.splice(i, 1);
    }
  }

  if (state.shake > 0) {
    state.shake = Math.max(0, state.shake - dt * 3.8);
  }
}

function syncHUD() {
  if (!state.player || !state.ai) return;

  // HP Pips
  const pHpNodes = playerHpEl.children;
  for (let i = 0; i < pHpNodes.length; i++) {
    pHpNodes[i].classList.toggle('active', i < state.player.hp);
  }
  const aHpNodes = aiHpEl.children;
  for (let i = 0; i < aHpNodes.length; i++) {
    aHpNodes[i].classList.toggle('active', i < state.ai.hp);
  }

  // Ammo Pips
  const pAmmoNodes = playerAmmoEl.children;
  for (let i = 0; i < pAmmoNodes.length; i++) {
    pAmmoNodes[i].classList.toggle('filled', i < state.player.ammo);
  }
  const aAmmoNodes = aiAmmoEl.children;
  for (let i = 0; i < aAmmoNodes.length; i++) {
    aAmmoNodes[i].classList.toggle('filled', i < state.ai.ammo);
  }

  // Reload bars (0..1)
  const pProgress = state.player.ammo < MAX_AMMO ? state.player.reloadTimer / RELOAD_TIME : 1;
  const aProgress = state.ai.ammo < MAX_AMMO ? state.ai.reloadTimer / RELOAD_TIME : 1;
  playerReloadBar.style.transform = `scaleX(${pProgress.toFixed(3)})`;
  aiReloadBar.style.transform = `scaleX(${aProgress.toFixed(3)})`;

  // Fire button ring & text
  fireBtn.classList.toggle('empty', state.player.ammo === 0);
  if (state.player.ammo === 0) {
    const rem = Math.max(0, RELOAD_TIME - state.player.reloadTimer);
    fireAmmoText.textContent = `${rem.toFixed(1)}s`;
  } else {
    fireAmmoText.textContent = `${state.player.ammo} / ${MAX_AMMO}`;
  }
  const ringOffset = RING_CIRCUMFERENCE * (1 - pProgress);
  fireRingProgress.style.strokeDashoffset = ringOffset.toFixed(2);
}

// Initialize initial arena behind start card
setupRound(true);

let lastTs = performance.now();
function loop(ts) {
  const rawDt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
  lastTs = ts;

  // Sub-step physics at <= 1/60s for rock-solid collision stability
  const subSteps = rawDt > 0.02 ? 2 : 1;
  const stepDt = rawDt / subSteps;
  for (let s = 0; s < subSteps; s++) {
    stepSimulation(stepDt);
  }

  syncHUD();
  renderer.render(state);
  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);
