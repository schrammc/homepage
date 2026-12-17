// Finding the way over the cave floor: A* on the tile grid, in eight directions, never squeezing
// diagonally between two walls. The tile path is then straightened wherever the line is clear,
// so people walk in straight lines across open ground rather than zigzagging from tile to tile.

import { MAP, keyOf, walkable } from './world.js?v=ASSET_VERSION';

const NEIGHBOURS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];

// Octile distance: the exact cost on open ground with diagonal steps
function estimate(i, j, toI, toJ) {
  const di = Math.abs(i - toI), dj = Math.abs(j - toJ);
  return Math.max(di, dj) + (Math.SQRT2 - 1) * Math.min(di, dj);
}

// From the tile (fromI, fromJ) to the nearest tile for which isGoal(i, j) holds, searching toward
// (towardI, towardJ). Without a point to search toward, it searches evenly in all directions, which
// finds the nearest of many goals. Returns the tiles to step on, without the start, or null if there is no way.
// The start may be blocked (someone standing where a tent was just put up); every other tile must be passable,
// which by default means walkable (the simulation also asks for paths that stay in the light).
export function findPath(fromI, fromJ, isGoal, towardI, towardJ, passable = walkable) {
  const start = keyOf(fromI, fromJ);
  const cost = new Map([[start, 0]]), cameFrom = new Map();
  const guess = towardI === undefined ? () => 0 : (i, j) => estimate(i, j, towardI, towardJ);
  const open = [[guess(fromI, fromJ), start]];
  const closed = new Set();
  while (open.length) {
    const [, key] = popSmallest(open);
    if (closed.has(key)) continue;
    closed.add(key);
    const i = Math.floor(key / MAP), j = key % MAP;
    if (isGoal(i, j)) {
      const tiles = [];
      for (let at = key; at !== start; at = cameFrom.get(at)) tiles.push([Math.floor(at / MAP), at % MAP]);
      return tiles.reverse();
    }
    for (const [a, b, stepCost] of NEIGHBOURS) {
      const ni = i + a, nj = j + b;
      if (!passable(ni, nj)) continue;
      if (a && b && (!passable(i + a, j) || !passable(i, j + b))) continue;
      const next = keyOf(ni, nj), newCost = cost.get(key) + stepCost;
      if (closed.has(next) || newCost >= (cost.get(next) ?? Infinity)) continue;
      cost.set(next, newCost);
      cameFrom.set(next, key);
      pushHeap(open, [newCost + guess(ni, nj), next]);
    }
  }
  return null;
}

// Whether someone can walk in a straight line from one point to another without touching a blocked tile
export function lineIsClear(i0, j0, i1, j1, passable = walkable) {
  const steps = Math.ceil(Math.hypot(i1 - i0, j1 - j0) * 4);
  for (let k = 1; k <= steps; k++) {
    if (!passable(Math.floor(i0 + (i1 - i0) * k / steps), Math.floor(j0 + (j1 - j0) * k / steps))) return false;
  }
  return true;
}

// Turn a tile path into points to walk to, from the position (i, j): the centre of each tile, then
// skip every point that can be reached in a straight line from the one before
export function waypoints(i, j, tiles, passable = walkable) {
  const points = tiles.map(([ti, tj]) => ({ i: ti + 0.5, j: tj + 0.5 }));
  const kept = [];
  let from = { i, j };
  for (let k = 0; k < points.length; k++) {
    const next = points[k + 1];
    if (next && lineIsClear(from.i, from.j, next.i, next.j, passable)) continue;
    kept.push(points[k]);
    from = points[k];
  }
  return kept;
}

// ---------- A small binary heap of [priority, value] ----------

function pushHeap(heap, item) {
  heap.push(item);
  let at = heap.length - 1;
  while (at > 0) {
    const parent = (at - 1) >> 1;
    if (heap[parent][0] <= heap[at][0]) break;
    [heap[parent], heap[at]] = [heap[at], heap[parent]];
    at = parent;
  }
}

function popSmallest(heap) {
  const top = heap[0], last = heap.pop();
  if (heap.length) {
    heap[0] = last;
    let at = 0;
    for (;;) {
      const left = at * 2 + 1, right = left + 1;
      let smallest = at;
      if (left < heap.length && heap[left][0] < heap[smallest][0]) smallest = left;
      if (right < heap.length && heap[right][0] < heap[smallest][0]) smallest = right;
      if (smallest === at) break;
      [heap[smallest], heap[at]] = [heap[at], heap[smallest]];
      at = smallest;
    }
  }
  return top;
}
