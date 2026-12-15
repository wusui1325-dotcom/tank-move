import {
  TANK_RADIUS,
  BULLET_RADIUS,
  BULLET_SELF_GRACE,
  MAX_AMMO,
  RELOAD_TIME,
  MIN_AI_VS_COUNT,
  MAX_AI_VS_COUNT,
  MIN_AI_BRAWL_COUNT,
  MAX_AI_BRAWL_COUNT,
  COLORS,
} from './constants.js?v=20261215c';
import { generateMaze, pickSpawnPoints } from './maze.js?v=20261215c';
import {
  createTank,
  stepTankPhysics,
  tryFireTank,
  stepBullet,
} from './physics.js?v=20261215c';
import { TankAI } from './ai.js?v=20261215c';
import { SoundEngine } from './audio.js?v=20261215c';
import { ArenaRenderer } from './renderer.js?v=20261215c';
import { InputController } from './input.js?v=20261215c';
import {
  getSavedPlayerName,
  savePlayerName,
  fetchLeaderboard,
  submitMatchResult,
} from './leaderboard.js?v=20261215c';

const RING_CIRCUMFERENCE = 2 * Math.PI * 54;
const MAX_LIVE_BULLETS = 40;
let lastMultiAiHtml = '';
let lastRosterHtml = '';

// DOM references
const canvas = document.getElementById('game-canvas');
const playArea = document.getElementById('play-area');
const overlay = document.getElementById('overlay');
const overlayEyebrow = document.getElementById('overlay-eyebrow');
const overlayTitle = document.getElementById('overlay-title');
const overlayDesc = document.getElementById('overlay-desc');
const overlayStats = document.getElementById('overlay-stats');
const statTime = document.getElementById('stat-time');
const statDetailLabel = document.getElementById('stat-detail-label');
const statShots = document.getElementById('stat-shots');
const btnPrimary = document.getElementById('btn-primary');
const btnSecondary = document.getElementById('btn-secondary');
const btnOverlayLb = document.getElementById('btn-overlay-lb');

// Config controls
const tabModeVs = document.getElementById('tab-mode-vs');
const tabModeBrawl = document.getElementById('tab-mode-brawl');
const btnAiDec = document.getElementById('btn-ai-dec');
const btnAiInc = document.getElementById('btn-ai-inc');
const valAiCount = document.getElementById('val-ai-count');
const rowPlayerInf = document.getElementById('row-player-inf');
const togglePlayerInf = document.getElementById('toggle-player-inf');
const toggleAiInf = document.getElementById('toggle-ai-inf');

// HUD & Modals
const btnConfig = document.getElementById('btn-config');
const btnLeaderboard = document.getElementById('btn-leaderboard');
const btnNewMaze = document.getElementById('btn-new-maze');
const btnSound = document.getElementById('btn-sound');
const iconSoundOn = document.getElementById('icon-sound-on');
const iconSoundOff = document.getElementById('icon-sound-off');
const btnHelp = document.getElementById('btn-help');
const helpModal = document.getElementById('help-modal');
const btnCloseHelp = document.getElementById('btn-close-help');

// Leaderboard modal
const lbModal = document.getElementById('lb-modal');
const btnCloseLb = document.getElementById('btn-close-lb');
const inputPlayerName = document.getElementById('input-player-name');
const btnSaveName = document.getElementById('btn-save-name');
const tabLbStandard = document.getElementById('tab-lb-standard');
const tabLbInfinite = document.getElementById('tab-lb-infinite');
const lbListWrap = document.getElementById('lb-list-wrap');
const lbSourceNote = document.getElementById('lb-source-note');

// HUD Side Elements
const hudLeftLabel = document.getElementById('hud-left-label');
const hudLeftDot = document.getElementById('hud-left-dot');
const scorePlayerEl = document.getElementById('score-player');
const scoreAiEl = document.getElementById('score-ai');
const playerHpEl = document.getElementById('player-hp');
const playerAmmoBlock = document.getElementById('player-ammo-block');
const playerAmmoEl = document.getElementById('player-ammo');
const playerInfBadge = document.getElementById('player-inf-badge');
const playerReloadTrack = document.getElementById('player-reload-track');
const playerReloadBar = document.getElementById('player-reload-bar');

const singleAiHud = document.getElementById('single-ai-hud');
const multiAiHud = document.getElementById('multi-ai-hud');
const multiAiCountEl = document.getElementById('multi-ai-count');
const multiAiDotsEl = document.getElementById('multi-ai-dots');
const aiHpEl = document.getElementById('ai-hp');
const aiAmmoEl = document.getElementById('ai-ammo');
const aiInfBadge = document.getElementById('ai-inf-badge');
const aiReloadTrack = document.getElementById('ai-reload-track');
const aiReloadBar = document.getElementById('ai-reload-bar');

// Bottom Control Zones
const joystickZone = document.getElementById('joystick-zone');
const fireZone = document.getElementById('fire-zone');
const fireBtn = document.getElementById('btn-fire');
const fireRingProgress = document.getElementById('fire-ring-progress');
const fireAmmoText = document.getElementById('fire-ammo-text');
const spectatorZone = document.getElementById('spectator-zone');
const spectatorRoster = document.getElementById('spectator-roster');
const btnSimSpeed = document.getElementById('btn-sim-speed');
const btnBrawlRemaze = document.getElementById('btn-brawl-remaze');
const btnBrawlConfig = document.getElementById('btn-brawl-config');

const renderer = new ArenaRenderer(canvas);
const sound = new SoundEngine();

const config = {
  mode: 'vs', // 'vs' | 'brawl'
  aiCountVs: 1,
  aiCountBrawl: 4,
  playerInfAmmo: false,
  aiInfAmmo: false,
  simSpeed: 1,
};

const scores = { player: 0, ai: 0 };
let activeLbTab = 'standard';

const state = {
  phase: 'title', // 'title' | 'playing' | 'gameover'
  maze: generateMaze(),
  tanks: [],
  player: null,
  aiBrains: new Map(),
  bullets: [],
  particles: [],
  treadMarks: [],
  roundTime: 0,
  shake: 0,
  prevPlayerAmmo: MAX_AMMO,
};

inputPlayerName.value = getSavedPlayerName();

function currentAiCount() {
  return config.mode === 'vs' ? config.aiCountVs : config.aiCountBrawl;
}

function syncConfigUI() {
  tabModeVs.classList.toggle('active', config.mode === 'vs');
  tabModeBrawl.classList.toggle('active', config.mode === 'brawl');
  valAiCount.textContent = String(currentAiCount());
  rowPlayerInf.classList.toggle('hidden', config.mode === 'brawl');
  togglePlayerInf.setAttribute('aria-pressed', String(config.playerInfAmmo));
  toggleAiInf.setAttribute('aria-pressed', String(config.aiInfAmmo));
}

function applyControlModeUI() {
  const isBrawl = config.mode === 'brawl';
  playArea.classList.toggle('brawl-layout', isBrawl);
  joystickZone.classList.toggle('hidden', isBrawl);
  fireZone.classList.toggle('hidden', isBrawl);
  spectatorZone.classList.toggle('hidden', !isBrawl);
  input.setDisabled(isBrawl);
}

function setupRound(keepSameMaze = false) {
  if (!keepSameMaze) {
    state.maze = generateMaze();
  }
  const aiCount = currentAiCount();
  const isVs = config.mode === 'vs';
  const totalTanks = (isVs ? 1 : 0) + aiCount;
  const spawns = pickSpawnPoints(state.maze, totalTanks, isVs);

  state.tanks = [];
  state.aiBrains.clear();
  state.player = null;

  let spawnIdx = 0;
  if (isVs) {
    const pSp = spawns[spawnIdx++];
    const pTank = createTank('player', pSp.x, pSp.y, -Math.PI / 2, {
      isPlayer: true,
      label: 'YOU',
      palette: COLORS.player,
      infiniteAmmo: config.playerInfAmmo,
    });
    state.player = pTank;
    state.tanks.push(pTank);
  }

  for (let i = 0; i < aiCount; i++) {
    const aSp = spawns[spawnIdx++];
    const pal = COLORS.aiPalettes[i % COLORS.aiPalettes.length];
    const id = `ai_${i + 1}`;
    const angle = Math.atan2(400 - aSp.y, 300 - aSp.x);
    const aiTank = createTank(id, aSp.x, aSp.y, angle, {
      isPlayer: false,
      label: pal.name,
      palette: pal,
      infiniteAmmo: config.aiInfAmmo,
    });
    state.tanks.push(aiTank);
    state.aiBrains.set(id, new TankAI());
  }

  state.bullets = [];
  state.particles = [];
  state.treadMarks = [];
  state.roundTime = 0;
  state.shake = 0;
  state.prevPlayerAmmo = MAX_AMMO;
  applyControlModeUI();
  syncHUD();
}

function startMatch(keepSameMaze = false) {
  sound.unlock();
  setupRound(keepSameMaze);
  state.phase = 'playing';
  overlay.classList.add('hidden');
  helpModal.classList.add('hidden');
  lbModal.classList.add('hidden');
}

function openConfigOverlay() {
  state.phase = 'title';
  overlayEyebrow.textContent = 'TANK MOVE';
  overlayTitle.textContent = '對戰設定';
  overlayDesc.textContent = '選擇模式、AI 數量與雙方無限子彈開關';
  overlayStats.classList.add('hidden');
  btnPrimary.textContent = '開始對戰';
  btnSecondary.classList.add('hidden');
  syncConfigUI();
  overlay.classList.remove('hidden');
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
  if (state.phase !== 'playing' || !state.player || !helpModal.classList.contains('hidden') || !lbModal.classList.contains('hidden')) {
    return;
  }
  const bullet = tryFireTank(state.player, state.maze.walls);
  if (bullet) {
    state.bullets.push(bullet);
    if (state.bullets.length > MAX_LIVE_BULLETS) state.bullets.shift();
    sound.playFire(true);
    spawnParticles(bullet.x, bullet.y, COLORS.player.body, 4, 30, 80, 3);
  }
}

const input = new InputController({
  joystickZone,
  joystickBase: document.getElementById('joystick-base'),
  joystickKnob: document.getElementById('joystick-knob'),
  joystickHint: document.getElementById('joystick-hint'),
  fireButton: fireBtn,
  onFire: handlePlayerFire,
  onReset: () => startMatch(false),
  onInteract: () => sound.unlock(),
});

// Config Event Listeners
tabModeVs.addEventListener('click', () => {
  config.mode = 'vs';
  syncConfigUI();
});

tabModeBrawl.addEventListener('click', () => {
  config.mode = 'brawl';
  syncConfigUI();
});

btnAiDec.addEventListener('click', () => {
  if (config.mode === 'vs') {
    config.aiCountVs = Math.max(MIN_AI_VS_COUNT, config.aiCountVs - 1);
  } else {
    config.aiCountBrawl = Math.max(MIN_AI_BRAWL_COUNT, config.aiCountBrawl - 1);
  }
  syncConfigUI();
});

btnAiInc.addEventListener('click', () => {
  if (config.mode === 'vs') {
    config.aiCountVs = Math.min(MAX_AI_VS_COUNT, config.aiCountVs + 1);
  } else {
    config.aiCountBrawl = Math.min(MAX_AI_BRAWL_COUNT, config.aiCountBrawl + 1);
  }
  syncConfigUI();
});

togglePlayerInf.addEventListener('click', () => {
  config.playerInfAmmo = !config.playerInfAmmo;
  syncConfigUI();
});

toggleAiInf.addEventListener('click', () => {
  config.aiInfAmmo = !config.aiInfAmmo;
  syncConfigUI();
});

btnPrimary.addEventListener('click', () => startMatch(false));
btnSecondary.addEventListener('click', () => startMatch(true));
btnNewMaze.addEventListener('click', () => startMatch(false));
btnConfig.addEventListener('click', openConfigOverlay);

btnSimSpeed.addEventListener('click', () => {
  config.simSpeed = config.simSpeed === 1 ? 2 : 1;
  btnSimSpeed.textContent = `${config.simSpeed}x 速度`;
});
btnBrawlRemaze.addEventListener('click', () => startMatch(false));
btnBrawlConfig.addEventListener('click', openConfigOverlay);

btnSound.addEventListener('click', () => {
  sound.unlock();
  const next = !sound.enabled;
  sound.setEnabled(next);
  btnSound.setAttribute('aria-pressed', String(next));
  iconSoundOn.classList.toggle('hidden', !next);
  iconSoundOff.classList.toggle('hidden', next);
});

btnHelp.addEventListener('click', () => helpModal.classList.remove('hidden'));
btnCloseHelp.addEventListener('click', () => helpModal.classList.add('hidden'));

// Leaderboard UI
async function renderLeaderboard(mode) {
  activeLbTab = mode;
  tabLbStandard.classList.toggle('active', mode === 'standard');
  tabLbInfinite.classList.toggle('active', mode === 'infinite');
  lbListWrap.innerHTML = '<div class="lb-empty">載入中...</div>';

  const { entries, source } = await fetchLeaderboard(mode);
  lbSourceNote.textContent = source === 'global'
    ? '已連線至全球排行榜 (Cloudflare KV)'
    : '目前顯示本機排行榜紀錄';

  if (!entries.length) {
    lbListWrap.innerHTML = '<div class="lb-empty">尚無戰績紀錄，快完成一場玩家對戰！</div>';
    return;
  }

  const rows = entries.map((e, idx) => `
    <tr>
      <td class="lb-rank">${idx + 1}</td>
      <td class="lb-name">${escapeHtml(e.name)}</td>
      <td class="lb-score">${e.score}</td>
      <td>${e.wins}/${e.matches}</td>
      <td>${e.kills}</td>
      <td>${e.bestTime ? e.bestTime.toFixed(1) + 's' : '—'}</td>
    </tr>
  `).join('');

  lbListWrap.innerHTML = `
    <table class="lb-table">
      <thead>
        <tr>
          <th>#</th>
          <th>玩家</th>
          <th>積分</th>
          <th>勝/場</th>
          <th>擊毀</th>
          <th>最快</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

function openLeaderboard() {
  const defaultTab = (config.playerInfAmmo || config.aiInfAmmo) ? 'infinite' : 'standard';
  lbModal.classList.remove('hidden');
  renderLeaderboard(defaultTab);
}

btnLeaderboard.addEventListener('click', openLeaderboard);
btnOverlayLb.addEventListener('click', openLeaderboard);
btnCloseLb.addEventListener('click', () => lbModal.classList.add('hidden'));
tabLbStandard.addEventListener('click', () => renderLeaderboard('standard'));
tabLbInfinite.addEventListener('click', () => renderLeaderboard('infinite'));
btnSaveName.addEventListener('click', () => {
  inputPlayerName.value = savePlayerName(inputPlayerName.value);
  btnSaveName.textContent = '已儲存';
  setTimeout(() => { btnSaveName.textContent = '儲存'; }, 1000);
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
    if (state.treadMarks.length > 180) {
      state.treadMarks.shift();
    }
  }
}

function finishRound(result) {
  state.phase = 'gameover';

  if (config.mode === 'vs') {
    const playerWon = result.winner === 'player';
    if (playerWon) {
      scores.player += 1;
      overlayEyebrow.textContent = 'VICTORY';
      overlayTitle.textContent = `你擊敗了 ${currentAiCount()} 台演算法 AI`;
      overlayDesc.textContent = '精準走位與彈道封鎖贏得了勝利。';
      sound.playRoundEnd(true);
    } else {
      scores.ai += 1;
      overlayEyebrow.textContent = 'DEFEAT';
      overlayTitle.textContent = 'AI 贏得了本局';
      overlayDesc.textContent = 'AI 透過反彈計算與反衝鋒身法取得了勝利。';
      sound.playRoundEnd(false);
    }

    const pKills = state.player ? state.player.kills : 0;
    const pShots = state.player ? state.player.shotsFired : 0;
    statDetailLabel.textContent = '擊毀 / 發射';
    statShots.textContent = `${pKills} / ${pShots}`;

    // Submit to leaderboard
    const lbMode = (config.playerInfAmmo || config.aiInfAmmo) ? 'infinite' : 'standard';
    submitMatchResult({
      name: inputPlayerName.value,
      mode: lbMode,
      won: playerWon,
      aiCount: currentAiCount(),
      hpLeft: state.player ? state.player.hp : 0,
      kills: pKills,
      duration: state.roundTime,
    });
  } else {
    // AI Brawl mode
    overlayEyebrow.textContent = 'AI BRAWL RESULT';
    if (result.survivor) {
      overlayTitle.textContent = `${result.survivor.label} 獲勝`;
      overlayDesc.textContent = `${currentAiCount()} 台演算法 AI 混戰結束，${result.survivor.label} 存活至最後。`;
      statDetailLabel.textContent = '勝者擊毀 / 發射';
      statShots.textContent = `${result.survivor.kills} / ${result.survivor.shotsFired}`;
    } else {
      overlayTitle.textContent = '同歸於盡 (平手)';
      overlayDesc.textContent = '最後兩台 AI 同時遭砲彈擊毀。';
      statDetailLabel.textContent = '參戰 AI';
      statShots.textContent = `${currentAiCount()} 台`;
    }
    sound.playRoundEnd(true);
  }

  scorePlayerEl.textContent = String(scores.player);
  scoreAiEl.textContent = String(scores.ai);
  statTime.textContent = `${state.roundTime.toFixed(1)}s`;
  overlayStats.classList.remove('hidden');
  btnPrimary.textContent = '新迷宮下一局';
  btnSecondary.classList.remove('hidden');
  syncConfigUI();
  overlay.classList.remove('hidden');
}

function stepSimulation(dt) {
  const walls = state.maze.walls;
  const pausedByModal = !helpModal.classList.contains('hidden') || !lbModal.classList.contains('hidden');

  if (state.phase === 'playing' && !pausedByModal) {
    state.roundTime += dt;

    // 1. Update all living tanks
    for (let i = 0; i < state.tanks.length; i++) {
      const tank = state.tanks[i];
      if (tank.hp <= 0) continue;

      if (tank.isPlayer) {
        const pVec = input.getMoveVector();
        stepTankPhysics(tank, pVec.x, pVec.y, dt, walls);
        if (!tank.infiniteAmmo && state.prevPlayerAmmo < MAX_AMMO && tank.ammo === MAX_AMMO) {
          sound.playReloadDone();
        }
        state.prevPlayerAmmo = tank.ammo;
      } else {
        const brain = state.aiBrains.get(tank.id);
        const cmd = brain.decide(tank, state.tanks, state.bullets, state.maze, dt);
        stepTankPhysics(tank, cmd.jx, cmd.jy, dt, walls);
        if (cmd.fire) {
          const ab = tryFireTank(tank, walls);
          if (ab) {
            state.bullets.push(ab);
            if (state.bullets.length > MAX_LIVE_BULLETS) state.bullets.shift();
            sound.playFire(false);
            spawnParticles(ab.x, ab.y, tank.palette.body, 4, 30, 80, 3);
          }
        }
      }

      updateTreadMarks(tank, dt);
    }

    // 2. Pairwise tank-vs-tank separation
    const minSep = TANK_RADIUS * 2;
    for (let i = 0; i < state.tanks.length; i++) {
      const a = state.tanks[i];
      if (a.hp <= 0) continue;
      for (let j = i + 1; j < state.tanks.length; j++) {
        const b = state.tanks[j];
        if (b.hp <= 0) continue;
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 1e-4 && dist < minSep) {
          const push = (minSep - dist) * 0.5;
          const nx = dx / dist;
          const ny = dy / dist;
          a.x += nx * push;
          a.y += ny * push;
          b.x -= nx * push;
          b.y -= ny * push;
        }
      }
    }

    // 3. Advance bullets & check hits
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

      for (let t = 0; t < state.tanks.length; t++) {
        const tank = state.tanks[t];
        if (tank.hp <= 0) continue;
        if (b.owner === tank.id && b.bounces === 0 && b.age < BULLET_SELF_GRACE) {
          continue;
        }
        const dx = b.x - tank.x;
        const dy = b.y - tank.y;
        if (dx * dx + dy * dy <= hitDistSq) {
          tank.hp = Math.max(0, tank.hp - 1);
          tank.hitFlash = 0.16;
          state.shake = Math.min(1, state.shake + 0.5);
          sound.playHit();

          const col = tank.palette ? tank.palette.body : COLORS.player.body;
          spawnParticles(b.x, b.y, col, tank.hp === 0 ? 22 : 10, 50, 190, tank.hp === 0 ? 5.5 : 3.8);
          spawnRing(tank.x, tank.y, col, tank.hp === 0 ? 34 : 20);

          if (tank.hp === 0 && b.owner !== tank.id) {
            const shooter = state.tanks.find((tk) => tk.id === b.owner);
            if (shooter) shooter.kills += 1;
          }

          state.bullets.splice(i, 1);
          break;
        }
      }
    }

    // 4. Check round end condition
    if (config.mode === 'vs') {
      const playerAlive = state.player && state.player.hp > 0;
      const aliveAis = state.tanks.filter((t) => !t.isPlayer && t.hp > 0);
      if (!playerAlive) {
        finishRound({ winner: 'ai' });
      } else if (aliveAis.length === 0) {
        finishRound({ winner: 'player' });
      }
    } else {
      const aliveAis = state.tanks.filter((t) => t.hp > 0);
      if (aliveAis.length <= 1) {
        finishRound({ survivor: aliveAis[0] || null });
      }
    }
  }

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
  const aiTanks = state.tanks.filter((t) => !t.isPlayer);

  // Left HUD (Player in VS mode, or Brawl timer in Brawl mode)
  if (config.mode === 'vs' && state.player) {
    hudLeftDot.classList.remove('hidden');
    hudLeftLabel.textContent = 'YOU';
    playerHpEl.classList.remove('hidden');
    playerAmmoBlock.classList.remove('hidden');

    const pHpNodes = playerHpEl.children;
    for (let i = 0; i < pHpNodes.length; i++) {
      pHpNodes[i].classList.toggle('active', i < state.player.hp);
    }

    if (state.player.infiniteAmmo) {
      playerAmmoEl.classList.add('hidden');
      playerReloadTrack.classList.add('hidden');
      playerInfBadge.classList.remove('hidden');
    } else {
      playerAmmoEl.classList.remove('hidden');
      playerReloadTrack.classList.remove('hidden');
      playerInfBadge.classList.add('hidden');

      const pAmmoNodes = playerAmmoEl.children;
      for (let i = 0; i < pAmmoNodes.length; i++) {
        pAmmoNodes[i].classList.toggle('filled', i < state.player.ammo);
      }
      const pProg = state.player.ammo < MAX_AMMO ? state.player.reloadTimer / RELOAD_TIME : 1;
      playerReloadBar.style.transform = `scaleX(${pProg.toFixed(3)})`;
    }

    // Fire button
    const pProgress = state.player.infiniteAmmo
      ? 1
      : state.player.ammo < MAX_AMMO
        ? state.player.reloadTimer / RELOAD_TIME
        : 1;
    fireBtn.classList.toggle('empty', !state.player.infiniteAmmo && state.player.ammo === 0);
    if (state.player.infiniteAmmo) {
      fireAmmoText.textContent = '∞';
    } else if (state.player.ammo === 0) {
      const rem = Math.max(0, RELOAD_TIME - state.player.reloadTimer);
      fireAmmoText.textContent = `${rem.toFixed(1)}s`;
    } else {
      fireAmmoText.textContent = `${state.player.ammo} / ${MAX_AMMO}`;
    }
    fireRingProgress.style.strokeDashoffset = (RING_CIRCUMFERENCE * (1 - pProgress)).toFixed(2);
  } else {
    // Brawl left HUD
    hudLeftDot.classList.add('hidden');
    hudLeftLabel.textContent = `觀戰 ${state.roundTime.toFixed(1)}s`;
    playerHpEl.classList.add('hidden');
    playerAmmoBlock.classList.add('hidden');
  }

  // Right HUD (Single AI vs Multi AI)
  if (aiTanks.length === 1) {
    const ai = aiTanks[0];
    singleAiHud.classList.remove('hidden');
    multiAiHud.classList.add('hidden');
    const aHpNodes = aiHpEl.children;
    for (let i = 0; i < aHpNodes.length; i++) {
      aHpNodes[i].classList.toggle('active', i < ai.hp);
    }
    if (ai.infiniteAmmo) {
      aiAmmoEl.classList.add('hidden');
      aiReloadTrack.classList.add('hidden');
      aiInfBadge.classList.remove('hidden');
    } else {
      aiAmmoEl.classList.remove('hidden');
      aiReloadTrack.classList.remove('hidden');
      aiInfBadge.classList.add('hidden');
      const aAmmoNodes = aiAmmoEl.children;
      for (let i = 0; i < aAmmoNodes.length; i++) {
        aAmmoNodes[i].classList.toggle('filled', i < ai.ammo);
      }
      const aProg = ai.ammo < MAX_AMMO ? ai.reloadTimer / RELOAD_TIME : 1;
      aiReloadBar.style.transform = `scaleX(${aProg.toFixed(3)})`;
    }
  } else {
    singleAiHud.classList.add('hidden');
    multiAiHud.classList.remove('hidden');
    const aliveCount = aiTanks.filter((t) => t.hp > 0).length;
    multiAiCountEl.textContent = `存活 ${aliveCount} / ${aiTanks.length}`;
    const nextMultiHtml = aiTanks
      .map((t) => `<span class="mini-tank-dot ${t.hp <= 0 ? 'dead' : ''}" style="background:${t.palette.body}"></span>`)
      .join('');
    if (nextMultiHtml !== lastMultiAiHtml) {
      lastMultiAiHtml = nextMultiHtml;
      multiAiDotsEl.innerHTML = nextMultiHtml;
    }
  }

  // Spectator Roster (when in Brawl mode)
  if (config.mode === 'brawl') {
    const nextRosterHtml = aiTanks
      .map((t) => `
        <span class="roster-chip ${t.hp <= 0 ? 'dead' : ''}">
          <span class="dot" style="background:${t.palette.body}"></span>
          ${t.label} · ${t.hp}HP
        </span>
      `)
      .join('');
    if (nextRosterHtml !== lastRosterHtml) {
      lastRosterHtml = nextRosterHtml;
      spectatorRoster.innerHTML = nextRosterHtml;
    }
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Initial setup
syncConfigUI();
setupRound(true);

let lastTs = performance.now();
function loop(ts) {
  const rawDt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
  lastTs = ts;

  const speedMult = config.mode === 'brawl' ? config.simSpeed : 1;
  const effectiveDt = rawDt * speedMult;
  const subSteps = effectiveDt > 0.025 ? (speedMult === 2 ? 3 : 2) : 1;
  const stepDt = effectiveDt / subSteps;

  for (let s = 0; s < subSteps; s++) {
    stepSimulation(stepDt);
  }

  syncHUD();
  renderer.render(state);
  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);
