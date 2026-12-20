// Finding the way over the cave floor: A* on the tile grid, in eight directions, never squeezing
// diagonally between two walls. The tile path is then straightened wherever the line is clear,
// so people walk in straight lines across open ground rather than zigzagging from tile to tile.

import { MAP, keyOf, walkable } from './world.ts';
import type { TileKey } from './world.ts';


// A point on a path, in tiles (fractions are within a tile)
export interface Waypoint { i: number; j: number }
// A tile on the grid, [i, j]
export type TileStep = [number, number];
// Whether a tile may be walked on (walkable by default; some walkers keep to the light or the dark)
export type Passable = (i: number, j: number) => boolean;
// Walking distance per tile key, Infinity where not reached
export type CostField = Float64Array;

const NEIGHBOURS: [number, number, number][] = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
// The same steps as flat arrays, for the loops that visit every tile of the cave
const STEP_I = NEIGHBOURS.map(([a]) => a), STEP_J = NEIGHBOURS.map(([, b]) => b), STEP_COST = NEIGHBOURS.map(([, , cost]) => cost);

// Octile distance: the exact cost on open ground with diagonal steps
function estimate(i: number, j: number, toI: number, toJ: number): number {
  const di = Math.abs(i - toI), dj = Math.abs(j - toJ);
  return Math.max(di, dj) + (Math.SQRT2 - 1) * Math.min(di, dj);
}

// From the tile (fromI, fromJ) to the nearest tile for which isGoal(i, j) holds, searching toward
// (towardI, towardJ). Without a point to search toward, it searches evenly in all directions, which
// finds the nearest of many goals. Returns the tiles to step on, without the start, or null if there is no way.
// The start may be blocked (someone standing where a tent was just put up); every other tile must be passable,
// which by default means walkable (the simulation also asks for paths that stay in the light).
export function findPath(fromI: number, fromJ: number, isGoal: (i: number, j: number) => boolean, towardI?: number, towardJ?: number,
  passable: Passable = walkable): TileStep[] | null {
  // A new search number makes every entry of the scratch arrays from earlier searches stale at once
  search++;
  const start = keyOf(fromI, fromJ);
  const guess = towardI === undefined || towardJ === undefined ? () => 0 : (i: number, j: number) => estimate(i, j, towardI, towardJ);
  const open = newHeap();
  costOf[start] = 0; seenIn[start] = search;
  pushHeap(open, guess(fromI, fromJ), start);
  while (open.keys.length) {
    const key = popSmallest(open);
    if (closedIn[key] === search) continue;
    closedIn[key] = search;
    const i = Math.floor(key / MAP), j = key % MAP;
    if (isGoal(i, j)) {
      const tiles: TileStep[] = [];
      for (let at = key; at !== start; at = cameFrom[at]) tiles.push([Math.floor(at / MAP), at % MAP]);
      return tiles.reverse();
    }
    for (let n = 0; n < 8; n++) {
      const a = STEP_I[n], b = STEP_J[n], ni = i + a, nj = j + b;
      if (!passable(ni, nj)) continue;
      if (a && b && (!passable(i + a, j) || !passable(i, j + b))) continue;
      const next = key + a * MAP + b, newCost = costOf[key] + STEP_COST[n];
      if (closedIn[next] === search || (seenIn[next] === search && newCost >= costOf[next])) continue;
      costOf[next] = newCost; seenIn[next] = search;
      cameFrom[next] = key;
      pushHeap(open, newCost + guess(ni, nj), next);
    }
  }
  return null;
}

// Scratch space for findPath, one entry per tile, reused by every search: an entry counts only if it carries
// the current search's number, so nothing has to be cleared between searches
const costOf = new Float64Array(MAP * MAP), cameFrom = new Int32Array(MAP * MAP);
const seenIn = new Uint32Array(MAP * MAP), closedIn = new Uint32Array(MAP * MAP);
let search = 0;

// Whether someone can walk in a straight line from one point to another without touching a blocked tile
export function lineIsClear(i0: number, j0: number, i1: number, j1: number, passable: Passable = walkable): boolean {
  const steps = Math.ceil(Math.hypot(i1 - i0, j1 - j0) * 4);
  for (let k = 1; k <= steps; k++) {
    if (!passable(Math.floor(i0 + (i1 - i0) * k / steps), Math.floor(j0 + (j1 - j0) * k / steps))) return false;
  }
  return true;
}

// Turn a tile path into points to walk to, from the position (i, j): the centre of each tile, then
// skip every point that can be reached in a straight line from the one before
export function waypoints(i: number, j: number, tiles: TileStep[], passable: Passable = walkable): Waypoint[] {
  const points: Waypoint[] = tiles.map(([ti, tj]) => ({ i: ti + 0.5, j: tj + 0.5 }));
  const kept: Waypoint[] = [];
  let from: Waypoint = { i, j };
  for (let k = 0; k < points.length; k++) {
    const next = points[k + 1];
    if (next && lineIsClear(from.i, from.j, next.i, next.j, passable)) continue;
    kept.push(points[k]);
    from = points[k];
  }
  return kept;
}

// Walking distances from the start tiles (which may be blocked, like a tent's own tiles) to every passable tile
// within `budget`, by the same steps as findPath. Returns { cost, reached }: the distance per tile key (Infinity
// where not reached) and the keys reached, nearest first.
export interface WalkingDistances { cost: CostField; reached: TileKey[] }
export function walkingDistances(starts: Iterable<TileKey>, budget = Infinity, passable: Passable = walkable): WalkingDistances {
  const cost = new Float64Array(MAP * MAP).fill(Infinity), reached: TileKey[] = [], open = newHeap();
  for (const key of starts) { cost[key] = 0; pushHeap(open, 0, key); }
  while (open.keys.length) {
    const key = popSmallest(open), spent = open.priority;
    if (spent > cost[key]) continue;
    reached.push(key);
    const i = Math.floor(key / MAP), j = key % MAP;
    for (let n = 0; n < 8; n++) {
      const a = STEP_I[n], b = STEP_J[n], next = spent + STEP_COST[n];
      if (next > budget || !passable(i + a, j + b)) continue;
      if (a && b && (!passable(i + a, j) || !passable(i, j + b))) continue;
      const nextKey = key + a * MAP + b;
      if (next >= cost[nextKey]) continue;
      cost[nextKey] = next;
      pushHeap(open, next, nextKey);
    }
  }
  return { cost, reached };
}

// A flow field is walkingDistances from every goal tile at once ("the nearest light", "the nearest person"):
// worked out once, it leads any number of walkers, each just stepping to the neighbour nearest a goal. For the
// creatures to come, which would otherwise each search the whole cave on their own.
// The next tile from (i, j) toward the nearest goal, or null at a goal or where none can be reached.
export function downhill(cost: CostField, i: number, j: number, passable: Passable = walkable): TileStep | null {
  let best: TileStep | null = null, bestCost = cost[keyOf(i, j)] ?? Infinity;
  for (const [a, b] of NEIGHBOURS) {
    const ni = i + a, nj = j + b;
    if (ni < 0 || nj < 0 || ni >= MAP || nj >= MAP || cost[keyOf(ni, nj)] >= bestCost) continue;
    if (a && b && (!passable(i + a, j) || !passable(i, j + b))) continue;
    best = [ni, nj]; bestCost = cost[keyOf(ni, nj)];
  }
  return best;
}

// ---------- A small binary heap of tile keys by priority ----------

// Two parallel arrays rather than a pair per entry: the searches push hundreds of thousands of entries
// `priority` is the priority of the entry popSmallest took last
interface Heap { priorities: number[]; keys: TileKey[]; priority: number }
const newHeap = (): Heap => ({ priorities: [], keys: [], priority: 0 });

function pushHeap(heap: Heap, priority: number, key: TileKey) {
  const { priorities, keys } = heap;
  let at = priorities.length;
  priorities.push(priority); keys.push(key);
  while (at > 0) {
    const parent = (at - 1) >> 1;
    if (priorities[parent] <= priority) break;
    priorities[at] = priorities[parent]; keys[at] = keys[parent];
    at = parent;
  }
  priorities[at] = priority; keys[at] = key;
}

// Take the entry with the smallest priority: returns its key, and leaves its priority in heap.priority
function popSmallest(heap: Heap): TileKey {
  const { priorities, keys } = heap;
  const top = keys[0];
  heap.priority = priorities[0];
  const lastPriority = priorities.pop()!, lastKey = keys.pop()!;
  const size = priorities.length;
  if (size) {
    let at = 0;
    for (;;) {
      const left = at * 2 + 1, right = left + 1;
      let smallest = at, smallestPriority = lastPriority;
      if (left < size && priorities[left] < smallestPriority) { smallest = left; smallestPriority = priorities[left]; }
      if (right < size && priorities[right] < smallestPriority) { smallest = right; smallestPriority = priorities[right]; }
      if (smallest === at) break;
      priorities[at] = priorities[smallest]; keys[at] = keys[smallest];
      at = smallest;
    }
    priorities[at] = lastPriority; keys[at] = lastKey;
  }
  return top;
}
