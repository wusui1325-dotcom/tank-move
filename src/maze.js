import {
  ARENA_WIDTH,
  ARENA_HEIGHT,
  MAZE_COLS,
  MAZE_ROWS,
  CELL_SIZE,
  WALL_THICKNESS,
} from './constants.js';

/**
 * Generates a dense 6x8 (3:4) braided labyrinth with many interior walls.
 * Every cell is guaranteed reachable, with controlled braiding (~20% dead-end/wall openings)
 * to create rich ricochet corridors and tactical flanking loops while preserving a true maze feel.
 */
export function generateMaze() {
  const cols = MAZE_COLS;
  const rows = MAZE_ROWS;

  // hWalls[r][c]: horizontal wall along top edge of cell (r, c), r in 0..rows, c in 0..cols-1
  const hWalls = Array.from({ length: rows + 1 }, () => Array(cols).fill(true));
  // vWalls[r][c]: vertical wall along left edge of cell (r, c), r in 0..rows-1, c in 0..cols
  const vWalls = Array.from({ length: rows }, () => Array(cols + 1).fill(true));

  // 1. Randomized DFS spanning tree (perfect maze)
  const visited = Array.from({ length: rows }, () => Array(cols).fill(false));
  const stack = [];
  const startR = Math.floor(Math.random() * rows);
  const startC = Math.floor(Math.random() * cols);
  visited[startR][startC] = true;
  stack.push([startR, startC]);

  const dirs = [
    [-1, 0, 'N'],
    [1, 0, 'S'],
    [0, -1, 'W'],
    [0, 1, 'E'],
  ];

  while (stack.length > 0) {
    const [r, c] = stack[stack.length - 1];
    const neighbors = [];
    for (const [dr, dc, d] of dirs) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && !visited[nr][nc]) {
        neighbors.push([nr, nc, d]);
      }
    }
    if (neighbors.length === 0) {
      stack.pop();
      continue;
    }
    const [nr, nc, d] = neighbors[Math.floor(Math.random() * neighbors.length)];
    if (d === 'N') hWalls[r][c] = false;
    else if (d === 'S') hWalls[r + 1][c] = false;
    else if (d === 'W') vWalls[r][c] = false;
    else if (d === 'E') vWalls[r][c + 1] = false;

    visited[nr][nc] = true;
    stack.push([nr, nc]);
  }

  // 2. Selective braiding: open some dead ends and a few interior walls
  // Keep ~78% of interior maze walls intact so it feels dense like a labyrinth!
  const openWallBetween = (r, c, d) => {
    if (d === 'N' && r > 0) hWalls[r][c] = false;
    if (d === 'S' && r < rows - 1) hWalls[r + 1][c] = false;
    if (d === 'W' && c > 0) vWalls[r][c] = false;
    if (d === 'E' && c < cols - 1) vWalls[r][c + 1] = false;
  };

  const countClosedWalls = (r, c) => {
    let closed = 0;
    if (hWalls[r][c]) closed++;
    if (hWalls[r + 1][c]) closed++;
    if (vWalls[r][c]) closed++;
    if (vWalls[r][c + 1]) closed++;
    return closed;
  };

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (countClosedWalls(r, c) === 3 && Math.random() < 0.42) {
        const candidates = [];
        if (r > 0 && hWalls[r][c]) candidates.push('N');
        if (r < rows - 1 && hWalls[r + 1][c]) candidates.push('S');
        if (c > 0 && vWalls[r][c]) candidates.push('W');
        if (c < cols - 1 && vWalls[r][c + 1]) candidates.push('E');
        if (candidates.length > 0) {
          openWallBetween(r, c, candidates[Math.floor(Math.random() * candidates.length)]);
        }
      }
    }
  }

  // Convert walls into merged AABB rectangles for clean rendering & fast collision
  const halfT = WALL_THICKNESS / 2;
  const walls = [];

  // Outer perimeter walls (4 solid bars)
  walls.push({ x: 0, y: 0, w: ARENA_WIDTH, h: WALL_THICKNESS, outer: true });
  walls.push({ x: 0, y: ARENA_HEIGHT - WALL_THICKNESS, w: ARENA_WIDTH, h: WALL_THICKNESS, outer: true });
  walls.push({ x: 0, y: 0, w: WALL_THICKNESS, h: ARENA_HEIGHT, outer: true });
  walls.push({ x: ARENA_WIDTH - WALL_THICKNESS, y: 0, w: WALL_THICKNESS, h: ARENA_HEIGHT, outer: true });

  // Merge contiguous interior horizontal walls
  for (let r = 1; r < rows; r++) {
    let c = 0;
    while (c < cols) {
      if (!hWalls[r][c]) {
        c++;
        continue;
      }
      const startC = c;
      while (c < cols && hWalls[r][c]) c++;
      const x1 = startC * CELL_SIZE - halfT;
      const x2 = c * CELL_SIZE + halfT;
      const y1 = r * CELL_SIZE - halfT;
      walls.push({
        x: Math.max(0, x1),
        y: y1,
        w: Math.min(ARENA_WIDTH, x2) - Math.max(0, x1),
        h: WALL_THICKNESS,
        outer: false,
      });
    }
  }

  // Merge contiguous interior vertical walls
  for (let c = 1; c < cols; c++) {
    let r = 0;
    while (r < rows) {
      if (!vWalls[r][c]) {
        r++;
        continue;
      }
      const startR = r;
      while (r < rows && vWalls[r][c]) r++;
      const y1 = startR * CELL_SIZE - halfT;
      const y2 = r * CELL_SIZE + halfT;
      const x1 = c * CELL_SIZE - halfT;
      walls.push({
        x: x1,
        y: Math.max(0, y1),
        w: WALL_THICKNESS,
        h: Math.min(ARENA_HEIGHT, y2) - Math.max(0, y1),
        outer: false,
      });
    }
  }

  // Build adjacency list for fast BFS pathfinding
  const adj = Array.from({ length: rows }, () => Array.from({ length: cols }, () => []));
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (r > 0 && !hWalls[r][c]) adj[r][c].push([r - 1, c]);
      if (r < rows - 1 && !hWalls[r + 1][c]) adj[r][c].push([r + 1, c]);
      if (c > 0 && !vWalls[r][c]) adj[r][c].push([r, c - 1]);
      if (c < cols - 1 && !vWalls[r][c + 1]) adj[r][c].push([r, c + 1]);
    }
  }

  // Choose well-separated spawns: Player in bottom 2 rows, AI in top 2 rows
  const playerCell = [rows - 1 - Math.floor(Math.random() * 2), Math.floor(Math.random() * cols)];
  const distGrid = computeBfsDistances(adj, playerCell[0], playerCell[1]);

  let bestAiCell = [0, Math.floor(cols / 2)];
  let bestScore = -1;
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < cols; c++) {
      const d = distGrid[r][c];
      const degreeBonus = adj[r][c].length * 0.4;
      const sc = d + degreeBonus + Math.random() * 1.2;
      if (sc > bestScore) {
        bestScore = sc;
        bestAiCell = [r, c];
      }
    }
  }

  return {
    cols,
    rows,
    cellSize: CELL_SIZE,
    hWalls,
    vWalls,
    walls,
    adj,
    playerSpawn: cellCenter(playerCell[0], playerCell[1]),
    aiSpawn: cellCenter(bestAiCell[0], bestAiCell[1]),
  };
}

export function cellCenter(r, c) {
  return {
    x: (c + 0.5) * CELL_SIZE,
    y: (r + 0.5) * CELL_SIZE,
  };
}

export function posToCell(x, y) {
  const c = Math.max(0, Math.min(MAZE_COLS - 1, Math.floor(x / CELL_SIZE)));
  const r = Math.max(0, Math.min(MAZE_ROWS - 1, Math.floor(y / CELL_SIZE)));
  return [r, c];
}

export function computeBfsDistances(adj, startR, startC) {
  const dist = Array.from({ length: MAZE_ROWS }, () => Array(MAZE_COLS).fill(999));
  const queue = [[startR, startC]];
  dist[startR][startC] = 0;
  let head = 0;
  while (head < queue.length) {
    const [r, c] = queue[head++];
    const nd = dist[r][c] + 1;
    for (const [nr, nc] of adj[r][c]) {
      if (nd < dist[nr][nc]) {
        dist[nr][nc] = nd;
        queue.push([nr, nc]);
      }
    }
  }
  return dist;
}

export function findShortestPath(adj, startR, startC, goalR, goalC) {
  if (startR === goalR && startC === goalC) return [[startR, startC]];
  const parent = Array.from({ length: MAZE_ROWS }, () => Array(MAZE_COLS).fill(null));
  const visited = Array.from({ length: MAZE_ROWS }, () => Array(MAZE_COLS).fill(false));
  const queue = [[startR, startC]];
  visited[startR][startC] = true;
  let head = 0;

  while (head < queue.length) {
    const [r, c] = queue[head++];
    if (r === goalR && c === goalC) break;
    for (const [nr, nc] of adj[r][c]) {
      if (!visited[nr][nc]) {
        visited[nr][nc] = true;
        parent[nr][nc] = [r, c];
        queue.push([nr, nc]);
      }
    }
  }

  if (!visited[goalR][goalC]) return [[startR, startC]];
  const path = [];
  let cur = [goalR, goalC];
  while (cur) {
    path.push(cur);
    cur = parent[cur[0]][cur[1]];
  }
  path.reverse();
  return path;
}
