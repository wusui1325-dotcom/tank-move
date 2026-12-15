import {
  ARENA_WIDTH,
  ARENA_HEIGHT,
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
} from './constants.js?v=20261216a';
import { generateMaze, pickSpawnPoints } from './maze.js?v=20261216a';
import {
  createTank,
  stepTankPhysics,
  tryFireTank,
  stepBullet,
} from './physics.js?v=20261216a';
import { TankAI } from './ai.js?v=20261216a';
import { SoundEngine } from './audio.js?v=20261216a';
import { ArenaRenderer } from './renderer.js?v=20261216a';
import { InputController } from './input.js?v=20261216a';
import {
  getSavedPlayerName,
  savePlayerName,
  fetchLeaderboard,
  submitMatchResult,
} from './leaderboard.js?v=20261216a';
import { HighlightRecorder } from './highlights.js?v=20261216a';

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
const btnOverlayHl = document.getElementById('btn-overlay-hl');
const btnOverlayLb = document.getElementById('btn-overlay-lb');

// Focus View & Dodge Toast
const focusPill = document.getElementById('focus-pill');
const focusDot = document.getElementById('focus-dot');
const focusText = document.getElementById('focus-text');
const btnFocusExit = document.getElementById('btn-focus-exit');
const dodgeToast = document.getElementById('dodge-toast');

// Highlights Modal
const highlightsModal = document.getElementById('highlights-modal');
const btnHighlights = document.getElementById('btn-highlights');
const btnHudHighlights = document.getElementById('btn-hud-highlights');
const tabHlAll = document.getElementById('tab-hl-all');
const tabHlDodge = document.getElementById('tab-hl-dodge');
const tabHlShot = document.getElementById('tab-hl-shot');
const tabHlTactical = document.getElementById('tab-hl-tactical');
const hlFilterTabs = document.getElementById('hl-filter-tabs');
const hlCountBadge = document.getElementById('hl-count-badge');
const btnCloseHl = document.getElementById('btn-close-hl');
const btnClearHl = document.getElementById('btn-clear-hl');
const hlList = document.getElementById('hl-list');
const hlPlayer = document.getElementById('hl-player');
const hlReplayCanvas = document.getElementById('hl-replay-canvas');
const hlPlayerMeta = document.getElementById('hl-player-meta');
const btnHlBack = document.getElementById('btn-hl-back');
const btnHlSlow = document.getElementById('btn-hl-slow');
const btnHlDlVideo = document.getElementById('btn-hl-dl-video');
const btnHlDlGrid = document.getElementById('btn-hl-dl-grid');
const btnHlDlPng = document.getElementById('btn-hl-dl-png');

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

let dodgeToastTimer = null;
let activeHlFilter = 'all';

function showHighlightToast(info) {
  dodgeToast.textContent = `${info.tankLabel} ${info.badge}${info.detail ? ' · ' + info.detail : ''}`;
  dodgeToast.classList.remove('hidden');
  if (dodgeToastTimer) clearTimeout(dodgeToastTimer);
  dodgeToastTimer = setTimeout(() => {
    dodgeToast.classList.add('hidden');
  }, 1600);
}

const recorder = new HighlightRecorder(renderer, {
  onHighlightToast: (info) => {
    showHighlightToast(info);
    if (config.mode === 'brawl' && state.autoDirector && info.tankId) {
      const target = state.tanks.find((t) => t.id === info.tankId && t.hp > 0);
      if (target) {
        state.focusTankId = target.id;
        state.focusSecondaryId = info.secondaryId || null;
        state.focusZoom = info.secondaryId ? 1.62 : 1.9;
        state.directorReason = info.badge || '高光瞬間';
        state.directorHoldTimer = 2.5;
        lastRosterHtml = '';
      }
    }
  },
  onHighlightSaved: () => {
    syncHighlightBadge();
    if (!highlightsModal.classList.contains('hidden') && hlPlayer.classList.contains('hidden')) {
      renderHighlightsList();
    }
  },
});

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
  aiEvading: new Map(),
  bullets: [],
  particles: [],
  treadMarks: [],
  roundTime: 0,
  shake: 0,
  prevPlayerAmmo: MAX_AMMO,
  focusTankId: null,
  focusSecondaryId: null,
  focusZoom: 1.85,
  directorReason: '高能追蹤',
  focusDeadTimer: 0,
  focusNextKillerId: null,
  autoDirector: false,
  directorHoldTimer: 0,
  directorScanTimer: 0,
};

// Replay player state
const replay = {
  activeHl: null,
  frameIdx: 0,
  slowMo: true,
  rafId: null,
  lastTs: 0,
  accum: 0,
  camX: ARENA_WIDTH / 2,
  camY: ARENA_HEIGHT / 2,
};

inputPlayerName.value = getSavedPlayerName();

function currentAiCount() {
  return config.mode === 'vs' ? config.aiCountVs : config.aiCountBrawl;
}

function syncHighlightBadge() {
  const n = recorder.highlights.length;
  hlCountBadge.textContent = String(n);
  btnOverlayHl.textContent = n > 0 ? `高光時刻 (${n})` : '高光時刻';
}

function setAutoDirector(enabled) {
  if (config.mode !== 'brawl') {
    state.autoDirector = false;
    return;
  }
  state.autoDirector = !!enabled;
  state.directorHoldTimer = 0;
  state.directorScanTimer = 0;
  if (state.autoDirector) {
    const hot = recorder.findGlobalHotspot(state, state.aiEvading, state.focusTankId);
    if (hot.tankId) {
      state.focusTankId = hot.tankId;
      state.focusSecondaryId = hot.secondaryId || null;
      state.focusZoom = hot.recommendedZoom || 1.85;
      state.directorReason = hot.reason || '高能追蹤';
      state.directorHoldTimer = 1.8;
    }
  } else {
    state.focusSecondaryId = null;
    state.focusZoom = 1.85;
  }
  lastRosterHtml = '';
  syncFocusPill();
  syncHUD();
}

function setFocusTank(tankId) {
  if (config.mode !== 'brawl') {
    state.focusTankId = null;
    state.autoDirector = false;
    focusPill.classList.add('hidden');
    return;
  }
  state.autoDirector = false;
  state.focusSecondaryId = null;
  state.focusZoom = 1.85;
  if (!tankId || state.focusTankId === tankId) {
    state.focusTankId = null;
    state.focusDeadTimer = 0;
    state.focusNextKillerId = null;
  } else {
    const t = state.tanks.find((tk) => tk.id === tankId && tk.hp > 0);
    if (t) {
      state.focusTankId = t.id;
      state.focusDeadTimer = 0;
      state.focusNextKillerId = null;
    }
  }
  lastRosterHtml = '';
  syncFocusPill();
  syncHUD();
}

function syncFocusPill() {
  if (config.mode !== 'brawl' || !state.focusTankId) {
    focusPill.classList.add('hidden');
    return;
  }
  const t = state.tanks.find((tk) => tk.id === state.focusTankId);
  if (!t) {
    focusPill.classList.add('hidden');
    return;
  }
  focusPill.classList.remove('hidden');
  focusDot.style.background = t.palette ? t.palette.body : '#181A1F';
  const dodges = recorder.getDodgeCount(t.id);
  const status = t.hp > 0 ? `${t.hp}HP · 閃避 ${dodges}` : '已擊毀';
  focusText.textContent = state.autoDirector ? `尋光導播 · ${t.label} · ${state.directorReason}` : `焦點 ${t.label} · ${status}`;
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
  if (!isBrawl) {
    state.focusTankId = null;
    state.autoDirector = false;
    renderer.resetCamera();
    focusPill.classList.add('hidden');
  }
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
  state.aiEvading.clear();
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
  state.focusTankId = null;
  state.focusDeadTimer = 0;
  state.focusNextKillerId = null;
  lastRosterHtml = '';
  lastMultiAiHtml = '';

  recorder.resetRound();
  renderer.resetCamera();
  dodgeToast.classList.add('hidden');
  applyControlModeUI();
  syncFocusPill();
  syncHighlightBadge();
  syncHUD();
}

function startMatch(keepSameMaze = false) {
  sound.unlock();
  setupRound(keepSameMaze);
  state.phase = 'playing';
  overlay.classList.add('hidden');
  helpModal.classList.add('hidden');
  lbModal.classList.add('hidden');
  closeHighlightsModal();
}

function openConfigOverlay() {
  state.phase = 'title';
  overlayEyebrow.textContent = 'TANK MOVE';
  overlayTitle.textContent = '對戰設定';
  overlayDesc.textContent = '選擇模式、AI 數量與雙方無限子彈開關';
  overlayStats.classList.add('hidden');
  btnPrimary.textContent = '開始對戰';
  btnSecondary.classList.add('hidden');
  btnOverlayHl.classList.toggle('hidden', recorder.highlights.length === 0);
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

function isAnyModalOpen() {
  return (
    !helpModal.classList.contains('hidden') ||
    !lbModal.classList.contains('hidden') ||
    !highlightsModal.classList.contains('hidden')
  );
}

function handlePlayerFire() {
  if (state.phase !== 'playing' || !state.player || isAnyModalOpen()) {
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

// Direct tap/click on canvas in AI Brawl mode to lock Focus View onto an AI tank
canvas.addEventListener('pointerdown', (e) => {
  if (config.mode !== 'brawl' || state.phase !== 'playing' || isAnyModalOpen()) return;
  const pt = renderer.clientToArena(e.clientX, e.clientY);
  let nearest = null;
  let bestDist = 44;
  for (let i = 0; i < state.tanks.length; i++) {
    const t = state.tanks[i];
    if (t.hp <= 0) continue;
    const d = Math.hypot(t.x - pt.x, t.y - pt.y);
    if (d < bestDist) {
      bestDist = d;
      nearest = t;
    }
  }
  if (nearest) {
    setFocusTank(nearest.id);
  }
});

// Spectator Roster click delegation for Focus View
spectatorRoster.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-focus-id]');
  if (!btn) return;
  const id = btn.getAttribute('data-focus-id');
  if (id === 'ALL') {
    setFocusTank(null);
  } else if (id === 'AUTO') {
    setAutoDirector(!state.autoDirector);
  } else {
    setFocusTank(id);
  }
});

btnFocusExit.addEventListener('click', () => setFocusTank(null));

// Highlights Modal & Replay Player
function openHighlightsModal() {
  stopReplayLoop();
  hlPlayer.classList.add('hidden');
  hlFilterTabs.classList.remove('hidden');
  hlList.classList.remove('hidden');
  renderHighlightsList();
  highlightsModal.classList.remove('hidden');
}

function closeHighlightsModal() {
  stopReplayLoop();
  highlightsModal.classList.add('hidden');
}

function renderHighlightsList() {
  tabHlAll.classList.toggle('active', activeHlFilter === 'all');
  tabHlDodge.classList.toggle('active', activeHlFilter === 'dodge');
  tabHlShot.classList.toggle('active', activeHlFilter === 'shot');
  tabHlTactical.classList.toggle('active', activeHlFilter === 'tactical');

  const items = recorder.highlights.filter((hl) =>
    activeHlFilter === 'all' ? true : hl.category === activeHlFilter
  );
  if (!items.length) {
    hlList.innerHTML = '<div class="lb-empty">尚無符合條件的高光紀錄，對戰中會自動捕捉極限擦彈、身法急閃、多段反彈神狙與殘血反殺！</div>';
    return;
  }

  hlList.innerHTML = items
    .map(
      (hl) => `
      <div class="hl-item" data-hl-id="${hl.id}">
        <img class="hl-thumb" src="${hl.thumbnailUrl}" alt="${escapeHtml(hl.tankLabel)} 高光" data-action="play" data-hl-id="${hl.id}" />
        <div class="hl-info">
          <div class="hl-title-row">
            <span class="dot" style="background:${hl.tankColor}"></span>
            <span class="hl-tank-name">${escapeHtml(hl.tankLabel)}</span>
            <span class="hl-tag">${escapeHtml(hl.badge)}</span>
          </div>
          <div class="hl-meta">${hl.roundTime.toFixed(1)}s · ${escapeHtml(hl.detailText)} · ${hl.duration.toFixed(1)}s</div>
          <div class="hl-actions">
            <button type="button" class="btn-mini" data-action="play" data-hl-id="${hl.id}">重播</button>
            <button type="button" class="btn-mini btn-mini-dark" data-action="dl-video" data-hl-id="${hl.id}">下載影片</button>
            <button type="button" class="btn-mini" data-action="dl-grid" data-hl-id="${hl.id}">4格圖</button>
            <button type="button" class="btn-mini" data-action="dl-png" data-hl-id="${hl.id}">存圖</button>
          </div>
        </div>
      </div>
    `
    )
    .join('');
}

async function triggerVideoDownload(hl, btnEl) {
  if (!hl) return;
  const orig = btnEl.textContent;
  btnEl.disabled = true;
  btnEl.textContent = '匯出 0%';
  try {
    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '');
    await recorder.downloadVideo(hl, (p) => {
      btnEl.textContent = `匯出 ${Math.round(p * 100)}%`;
    }, isMobile);
    btnEl.textContent = '已下載';
    setTimeout(() => {
      btnEl.textContent = orig;
      btnEl.disabled = false;
    }, 1200);
  } catch {
    recorder.downloadPng(hl);
    btnEl.textContent = orig;
    btnEl.disabled = false;
  }
}

hlList.addEventListener('click', (e) => {
  const target = e.target.closest('[data-action]');
  if (!target) return;
  const action = target.getAttribute('data-action');
  const hlId = Number(target.getAttribute('data-hl-id'));
  const hl = recorder.highlights.find((item) => item.id === hlId);
  if (!hl) return;

  if (action === 'play') {
    startReplay(hl);
  } else if (action === 'dl-video') {
    triggerVideoDownload(hl, target);
  } else if (action === 'dl-grid') {
    recorder.downloadStoryboardPng(hl);
  } else if (action === 'dl-png') {
    recorder.downloadPng(hl);
  }
});

function startReplay(hl) {
  stopReplayLoop();
  replay.activeHl = hl;
  replay.frameIdx = 0;
  replay.slowMo = true;
  replay.accum = 0;
  replay.lastTs = performance.now();
  btnHlSlow.textContent = '0.5x 慢動作';

  const firstCam = recorder._computeClampedCam(hl.frames[0], hl.tankId, 1.9);
  replay.camX = firstCam.camX;
  replay.camY = firstCam.camY;

  hlPlayerMeta.textContent = `${hl.tankLabel} · ${hl.badge} · ${hl.detailText} (${hl.roundTime.toFixed(1)}s)`;
  hlFilterTabs.classList.add('hidden');
  hlList.classList.add('hidden');
  hlPlayer.classList.remove('hidden');

  const rCtx = hlReplayCanvas.getContext('2d');
  const tick = (ts) => {
    if (!replay.activeHl) return;
    const dt = Math.min(0.05, Math.max(0.001, (ts - replay.lastTs) / 1000));
    replay.lastTs = ts;
    const rate = replay.slowMo ? 0.5 : 1.0;
    replay.accum += dt * rate;
    const frameDur = 1 / 60;
    while (replay.accum >= frameDur) {
      replay.accum -= frameDur;
      replay.frameIdx = (replay.frameIdx + 1) % replay.activeHl.frames.length;
    }

    const f = replay.activeHl.frames[replay.frameIdx];
    const targetCam = recorder._computeClampedCam(f, replay.activeHl.tankId, 1.9, replay.activeHl.secondaryId);
    replay.camX += (targetCam.camX - replay.camX) * 0.22;
    replay.camY += (targetCam.camY - replay.camY) * 0.22;
    const peakDist = Math.abs(replay.frameIdx - replay.activeHl.peakIdx);
    const peakPulse = peakDist <= 10 ? 1 - peakDist / 10 : 0;

    renderer.renderFrameToContext(
      rCtx,
      hlReplayCanvas.width,
      hlReplayCanvas.height,
      { ...f, maze: { walls: replay.activeHl.mazeWalls } },
      {
        camX: replay.camX,
        camY: replay.camY,
        camZoom: targetCam.camZoom,
        focusTankId: replay.activeHl.tankId,
        peakPulse,
        progress: replay.frameIdx / Math.max(1, replay.activeHl.frames.length - 1),
      }
    );

    replay.rafId = requestAnimationFrame(tick);
  };
  replay.rafId = requestAnimationFrame(tick);
}

function stopReplayLoop() {
  if (replay.rafId) {
    cancelAnimationFrame(replay.rafId);
    replay.rafId = null;
  }
  replay.activeHl = null;
}

btnHighlights.addEventListener('click', openHighlightsModal);
btnHudHighlights.addEventListener('click', openHighlightsModal);
tabHlAll.addEventListener('click', () => { activeHlFilter = 'all'; renderHighlightsList(); });
tabHlDodge.addEventListener('click', () => { activeHlFilter = 'dodge'; renderHighlightsList(); });
tabHlShot.addEventListener('click', () => { activeHlFilter = 'shot'; renderHighlightsList(); });
tabHlTactical.addEventListener('click', () => { activeHlFilter = 'tactical'; renderHighlightsList(); });
btnOverlayHl.addEventListener('click', openHighlightsModal);
btnCloseHl.addEventListener('click', closeHighlightsModal);
btnClearHl.addEventListener('click', () => {
  stopReplayLoop();
  recorder.clearAllHighlights();
  syncHighlightBadge();
  hlPlayer.classList.add('hidden');
  hlList.classList.remove('hidden');
  renderHighlightsList();
});
btnHlBack.addEventListener('click', () => {
  stopReplayLoop();
  hlPlayer.classList.add('hidden');
  hlFilterTabs.classList.remove('hidden');
  hlList.classList.remove('hidden');
  renderHighlightsList();
});
btnHlSlow.addEventListener('click', () => {
  replay.slowMo = !replay.slowMo;
  btnHlSlow.textContent = replay.slowMo ? '0.5x 慢動作' : '1x 原速';
});
btnHlDlVideo.addEventListener('click', () => triggerVideoDownload(replay.activeHl, btnHlDlVideo));
btnHlDlGrid.addEventListener('click', () => {
  if (replay.activeHl) recorder.downloadStoryboardPng(replay.activeHl);
});
btnHlDlPng.addEventListener('click', () => {
  if (replay.activeHl) recorder.downloadPng(replay.activeHl);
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
  recorder.flushPending(state.maze);
  syncHighlightBadge();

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
      overlayDesc.textContent = 'AI 透過反彈計算與進階躲避身法取得了勝利。';
      sound.playRoundEnd(false);
    }

    const pKills = state.player ? state.player.kills : 0;
    const pShots = state.player ? state.player.shotsFired : 0;
    statDetailLabel.textContent = '擊毀 / 發射';
    statShots.textContent = `${pKills} / ${pShots}`;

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
    btnOverlayHl.classList.toggle('hidden', recorder.highlights.length === 0);
  } else {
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
    btnOverlayHl.classList.remove('hidden');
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
  const pausedByModal = isAnyModalOpen();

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
        state.aiEvading.set(tank.id, !!cmd.evading);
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
          const shooter = b.owner !== tank.id ? state.tanks.find((tk) => tk.id === b.owner) : null;
          const remainingAlive = state.tanks.filter((tk) => tk.hp > 0).length;
          const isFinalKill = tank.hp === 0 && remainingAlive <= 1;
          recorder.notifyBulletImpact(b, tank, shooter, state, isFinalKill);

          const col = tank.palette ? tank.palette.body : COLORS.player.body;
          spawnParticles(b.x, b.y, col, tank.hp === 0 ? 22 : 10, 50, 190, tank.hp === 0 ? 5.5 : 3.8);
          spawnRing(tank.x, tank.y, col, tank.hp === 0 ? 34 : 20);

          if (tank.hp === 0) {
            if (shooter) shooter.kills += 1;
            if (state.focusTankId === tank.id) {
              state.focusDeadTimer = 1.0;
              state.focusNextKillerId = shooter ? shooter.id : null;
            }
          }

          state.bullets.splice(i, 1);
          break;
        }
      }
    }

    // Auto-switch Focus View cleanly if focused AI was destroyed
    if (config.mode === 'brawl' && state.focusTankId && state.focusDeadTimer > 0) {
      state.focusDeadTimer -= dt;
      if (state.focusDeadTimer <= 0) {
        const killer = state.focusNextKillerId
          ? state.tanks.find((t) => t.id === state.focusNextKillerId && t.hp > 0)
          : null;
        const nextAlive = killer || state.tanks.find((t) => t.hp > 0) || null;
        state.focusTankId = nextAlive ? nextAlive.id : null;
        state.directorHoldTimer = 1.6;
        lastRosterHtml = '';
      }
    }

    // Global Highlight Hunter (Auto-Director v2): hysteresis + smart 2-tank duel framing
    if (config.mode === 'brawl' && state.autoDirector && state.focusDeadTimer <= 0) {
      if (state.directorHoldTimer > 0) state.directorHoldTimer -= dt;
      state.directorScanTimer -= dt;
      if (state.directorScanTimer <= 0) {
        state.directorScanTimer = 0.28;
        const hot = recorder.findGlobalHotspot(state, state.aiEvading, state.focusTankId);
        if (hot.tankId) {
          const curAlive = state.tanks.find((t) => t.id === state.focusTankId && t.hp > 0);
          if (!curAlive) {
            state.focusTankId = hot.tankId;
            state.focusSecondaryId = hot.secondaryId || null;
            state.focusZoom = hot.recommendedZoom || 1.85;
            state.directorReason = hot.reason || '高能追蹤';
            state.directorHoldTimer = 1.8;
            lastRosterHtml = '';
          } else if (hot.tankId === state.focusTankId) {
            // Keep updating dynamic duel framing & reason on current target smoothly
            state.focusSecondaryId = hot.secondaryId || null;
            state.focusZoom = hot.recommendedZoom || 1.85;
            if (state.directorHoldTimer <= 0.6) {
              state.directorReason = hot.reason || '高能追蹤';
            }
          } else if (
            state.directorHoldTimer <= 0 &&
            hot.score >= 75 &&
            hot.score > hot.currentScore * 1.32 + 45
          ) {
            state.focusTankId = hot.tankId;
            state.focusSecondaryId = hot.secondaryId || null;
            state.focusZoom = hot.recommendedZoom || 1.85;
            state.directorReason = hot.reason || '高能追蹤';
            state.directorHoldTimer = 2.2;
            lastRosterHtml = '';
          }
        }
      }
    }

    // 4. Record rolling snapshots & auto-detect highlights (dodges + snipes/kills) in both modes
    recorder.recordStep(state, dt, true, state.focusTankId, state.aiEvading);

    // 5. Check round end condition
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
    hudLeftDot.classList.add('hidden');
    hudLeftLabel.textContent = `觀戰 ${state.roundTime.toFixed(1)}s`;
    playerHpEl.classList.add('hidden');
    playerAmmoBlock.classList.add('hidden');
  }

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

  // Interactive Focus Roster (when in Brawl mode)
  if (config.mode === 'brawl') {
    syncFocusPill();
    const overviewBtn = `<button type="button" class="roster-chip ${state.focusTankId === null && !state.autoDirector ? 'focused' : ''}" data-focus-id="ALL">全景</button><button type="button" class="roster-chip ${state.autoDirector ? 'focused' : ''}" data-focus-id="AUTO">全局尋光</button>`;
    const chips = aiTanks
      .map((t) => {
        const isFocused = !state.autoDirector && state.focusTankId === t.id;
        return `
          <button type="button" class="roster-chip ${t.hp <= 0 ? 'dead' : ''} ${isFocused ? 'focused' : ''}" data-focus-id="${t.id}" ${t.hp <= 0 ? 'disabled' : ''}>
            <span class="dot" style="background:${t.palette.body}"></span>
            ${t.label} · ${t.hp}HP
          </button>
        `;
      })
      .join('');
    const nextRosterHtml = overviewBtn + chips;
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
  renderer.render(state, rawDt);
  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);
