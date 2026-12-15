const LOCAL_KEY = 'tank_move_leaderboard_v1';
const NAME_KEY = 'tank_move_player_name_v1';

export function getSavedPlayerName() {
  try {
    return localStorage.getItem(NAME_KEY) || 'Commander';
  } catch {
    return 'Commander';
  }
}

export function savePlayerName(name) {
  const clean = (name || '').trim().slice(0, 16) || 'Commander';
  try {
    localStorage.setItem(NAME_KEY, clean);
  } catch {
    // ignore storage errors
  }
  return clean;
}

function readLocalBoard() {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    if (!raw) return { standard: [], infinite: [] };
    const parsed = JSON.parse(raw);
    return {
      standard: Array.isArray(parsed.standard) ? parsed.standard : [],
      infinite: Array.isArray(parsed.infinite) ? parsed.infinite : [],
    };
  } catch {
    return { standard: [], infinite: [] };
  }
}

function writeLocalBoard(data) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(data));
  } catch {
    // ignore
  }
}

function mergeEntry(list, payload) {
  const name = (payload.name || 'Commander').trim().slice(0, 16) || 'Commander';
  const existing = list.find((e) => e.name.toLowerCase() === name.toLowerCase());
  const won = Boolean(payload.won);
  const pointsEarned = won
    ? Math.round(100 * payload.aiCount + payload.hpLeft * 25 + Math.max(0, 45 - payload.duration) * 2)
    : Math.round(payload.kills * 20);

  if (existing) {
    existing.name = name;
    existing.score += pointsEarned;
    existing.matches += 1;
    if (won) {
      existing.wins += 1;
      existing.streak = (existing.streak || 0) + 1;
      if (!existing.bestTime || payload.duration < existing.bestTime) {
        existing.bestTime = Number(payload.duration.toFixed(1));
      }
      if (payload.aiCount > (existing.maxAi || 0)) {
        existing.maxAi = payload.aiCount;
      }
    } else {
      existing.streak = 0;
    }
    existing.kills += payload.kills;
    existing.updatedAt = Date.now();
  } else {
    list.push({
      name,
      score: pointsEarned,
      wins: won ? 1 : 0,
      matches: 1,
      kills: payload.kills,
      streak: won ? 1 : 0,
      bestTime: won ? Number(payload.duration.toFixed(1)) : null,
      maxAi: won ? payload.aiCount : 0,
      updatedAt: Date.now(),
    });
  }

  list.sort((a, b) => b.score - a.score || b.wins - a.wins || (a.bestTime || 9999) - (b.bestTime || 9999));
  return list.slice(0, 30);
}

/**
 * Fetches leaderboard entries from Cloudflare Worker API (/api/leaderboard)
 * with seamless localStorage fallback.
 */
export async function fetchLeaderboard(mode = 'standard') {
  const local = readLocalBoard();
  try {
    const resp = await fetch(`/api/leaderboard?mode=${encodeURIComponent(mode)}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (resp.ok) {
      const json = await resp.json();
      if (Array.isArray(json.entries)) {
        local[mode] = json.entries;
        writeLocalBoard(local);
        return { entries: json.entries, source: 'global' };
      }
    }
  } catch {
    // fallback to local
  }
  return { entries: local[mode] || [], source: 'local' };
}

/**
 * Submits match result to both localStorage and Cloudflare Worker API.
 */
export async function submitMatchResult({ name, mode, won, aiCount, hpLeft, kills, duration }) {
  const cleanName = savePlayerName(name);
  const payload = {
    name: cleanName,
    mode: mode === 'infinite' ? 'infinite' : 'standard',
    won: Boolean(won),
    aiCount: Number(aiCount) || 1,
    hpLeft: Number(hpLeft) || 0,
    kills: Number(kills) || 0,
    duration: Number(duration) || 0,
  };

  // Always update local cache first
  const local = readLocalBoard();
  local[payload.mode] = mergeEntry(local[payload.mode] || [], payload);
  writeLocalBoard(local);

  try {
    const resp = await fetch('/api/leaderboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (resp.ok) {
      const json = await resp.json();
      if (Array.isArray(json.entries)) {
        local[payload.mode] = json.entries;
        writeLocalBoard(local);
        return { entries: json.entries, source: 'global' };
      }
    }
  } catch {
    // offline or local fallback
  }
  return { entries: local[payload.mode], source: 'local' };
}
