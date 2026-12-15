// Shared fair constants — Player and AI use 100% identical parameters.

export const ARENA_WIDTH = 600;
export const ARENA_HEIGHT = 800; // Exact 3:4 vertical rectangle

export const MAZE_COLS = 6;
export const MAZE_ROWS = 8; // Exact 3:4 cell grid
export const CELL_SIZE = ARENA_WIDTH / MAZE_COLS; // 100
export const WALL_THICKNESS = 12;

// Tank parameters (strictly shared by Player and AI)
export const TANK_RADIUS = 16;
export const TANK_MAX_SPEED = 165; // units / sec
export const TANK_ACCEL = 540; // units / sec^2
export const TANK_BRAKE = 680; // units / sec^2
export const TANK_MAX_TURN_RATE = 4.7; // rad / sec
export const TANK_TURN_ACCEL = 32; // rad / sec^2
export const TANK_LATERAL_GRIP = 13.5; // lateral slip damping
export const TANK_RECOIL_SPEED = 26; // slight kickback when firing
export const TANK_MUZZLE_LENGTH = 23;

// Combat & Ammo rules (strictly shared by Player and AI)
export const TANK_MAX_HP = 3;
export const MAX_AMMO = 3;
export const RELOAD_TIME = 5.0; // seconds to refill full 3-shell magazine once < 3

// Projectile rules
export const BULLET_SPEED = TANK_MAX_SPEED * 1.3; // Exactly 30% faster than tank max speed (214.5)
export const BULLET_RADIUS = 4.2;
export const BULLET_LIFETIME = 10.0; // seconds
export const BULLET_SELF_GRACE = 0.18; // seconds before own shell can damage shooter
export const BULLET_TRAIL_MAX = 24;

export const MIN_AI_VS_COUNT = 1;
export const MAX_AI_VS_COUNT = 6;
export const MIN_AI_BRAWL_COUNT = 2;
export const MAX_AI_BRAWL_COUNT = 6;

// Pure modern palette (no cyberpunk, no neon)
export const COLORS = {
  floor: '#FAF9F6',
  gridLine: 'rgba(24, 26, 31, 0.045)',
  wallFill: '#22262E',
  wallTop: '#323844',
  wallShadow: 'rgba(15, 23, 42, 0.14)',
  treadMark: 'rgba(24, 26, 31, 0.075)',
  player: {
    name: 'YOU',
    body: '#2563EB',
    bodyDark: '#1D4ED8',
    turret: '#1E40AF',
    accent: '#DBEAFE',
    bullet: '#1D4ED8',
  },
  aiPalettes: [
    { name: 'AI-1', body: '#DC2626', bodyDark: '#B91C1C', turret: '#991B1B', accent: '#FEE2E2', bullet: '#B91C1C' },
    { name: 'AI-2', body: '#D97706', bodyDark: '#B45309', turret: '#92400E', accent: '#FEF3C7', bullet: '#B45309' },
    { name: 'AI-3', body: '#059669', bodyDark: '#047857', turret: '#065F46', accent: '#D1FAE5', bullet: '#047857' },
    { name: 'AI-4', body: '#7C3AED', bodyDark: '#6D28D9', turret: '#5B21B6', accent: '#EDE9FE', bullet: '#6D28D9' },
    { name: 'AI-5', body: '#0D9488', bodyDark: '#0F766E', turret: '#115E59', accent: '#CCFBF1', bullet: '#0F766E' },
    { name: 'AI-6', body: '#E11D48', bodyDark: '#BE123C', turret: '#9F1239', accent: '#FFE4E6', bullet: '#BE123C' },
  ],
  trackDark: '#1E242B',
  trackGroove: '#343D49',
  spark: '#475569',
};
