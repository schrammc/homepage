// A settlement's range: where its people go to work, which is where its light is. The ground lit enough to work in
// that its people can walk to from its fires, and what stands right beside that ground. Everything that asks whether
// something is within a settlement's reach asks here: work, stockpiles, fields, eating, building, and the outline
// shown while building, which is exactly the rule.

import { world, MAP, WALL, keyOf, tileOf, walkable } from './world.ts';
import type { Footprint, TileKey } from './world.ts';
import { placeLitAt, placeLitVersion, FIRE_BEYOND_LIGHT } from './light.ts';

// The range is a flood over the light: from the settlement's fires (which may be out: a fire is fed from beside it,
// in another fire's light) to every walkable tile lit LIGHT_TO_WORK_IN that can be reached from them without
// stepping into the dark, in eight directions but never squeezing diagonally between two blocked tiles, as people
// walk; plus the tiles right beside those that aren't rock, where fires, stockpiles, tents and fields stand, worked
// from beside. A magma vent's light counts too, as long as it joins the settlement's own: a forge at a vent belongs to
// the camp whose light reaches the vent's glow. Lanterns don't (`placeLitAt`): a caravan or party passing through
// doesn't carry the camp's reach out with it. No light, no range: a camp whose fires are all out has only the tiles
// beside them.
//
// Ranges of different settlements can't run into each other (see tooCloseToAnother); where they would touch anyway,
// they still don't merge: each settlement keeps its own objects and people.

// Scratch arrays for the flood, stamped with a flood number so they never need clearing
const stamp = new Int32Array(MAP * MAP), queue = new Int32Array(MAP * MAP);
let flood = 0;
const STEP_I = [-1, 1, 0, 0, -1, -1, 1, 1], STEP_J = [0, 0, -1, 1, -1, 1, -1, 1];

const workable = (i: number, j: number): boolean => walkable(i, j) && placeLitAt(i, j);

// The lit ground reached from the start tiles (which may be blocked, like a fire pit), and with it the tiles beside
// it: { lit (the lit ground, for placing a fire), tiles (with what stands beside) }
interface LitGround { lit: Set<TileKey>; tiles: Set<TileKey> }
function floodLight(starts: TileKey[]): LitGround {
  flood++;
  let head = 0, tail = 0;
  const lit = new Set<TileKey>(), tiles = new Set<TileKey>();
  for (const key of starts) { if (stamp[key] !== flood) { stamp[key] = flood; queue[tail++] = key; } }
  while (head < tail) {
    const key = queue[head++], i = Math.floor(key / MAP), j = key % MAP;
    if (workable(i, j)) lit.add(key);
    for (let n = 0; n < 8; n++) {
      const a = STEP_I[n], b = STEP_J[n], ni = i + a, nj = j + b, next = key + a * MAP + b;
      if (ni < 0 || nj < 0 || ni >= MAP || nj >= MAP || stamp[next] === flood || !workable(ni, nj)) continue;
      if (a && b && (!workable(i + a, j) || !workable(i, j + b))) continue;
      stamp[next] = flood; queue[tail++] = next;
    }
  }
  for (const key of starts) tiles.add(key);
  for (const key of lit) {
    tiles.add(key);
    const i = Math.floor(key / MAP), j = key % MAP;
    for (let n = 0; n < 8; n++) {
      const ni = i + STEP_I[n], nj = j + STEP_J[n];
      if (ni >= 0 && nj >= 0 && ni < MAP && nj < MAP && world.tiles[ni][nj] !== WALL) tiles.add(keyOf(ni, nj));
    }
  }
  return { lit, tiles };
}

// A settlement's range, { lit, tiles, tents }, kept until the objects change or the edge of the lit ground moves
// anywhere. The light changes every step while a fire below half its fuel shrinks; the edge of the ground lit enough
// to work in, less often. A flood costs a few hundredths of a millisecond, so all of them are simply done again.
// Looking only at changes near each camp saved nothing: a camp's own shrinking fire moves its edge nearly every step.
export interface Range extends LitGround { tents: TileKey[] }
// Keyed by settlement; undefined for objects that belong to none (the first fire of a new cave)
const rangeCache = new Map<number | undefined, Range>();
let rangesFor = '';

export const settlementOf = (key: TileKey): number | undefined => world.objects.get(key)?.settlement;

function rangeOfSettlement(settlement: number | undefined): Range {
  const now = `${placeLitVersion()} ${world.objectChanges}`;
  if (rangesFor !== now) { rangeCache.clear(); rangesFor = now; }
  let range = rangeCache.get(settlement);
  if (range) return range;
  const fires: TileKey[] = [], tents: TileKey[] = [];
  for (const [key, object] of world.objects) {
    if (object.settlement !== settlement) continue;
    if (object.type === 'fire' || object.type === 'brazier') fires.push(key);
    if (object.type === 'tent') tents.push(key);
  }
  range = tents.length ? { ...floodLight(fires), tents } : { lit: new Set(), tiles: new Set(), tents };
  rangeCache.set(settlement, range);
  return range;
}

const rangeOf = (tentKey: TileKey): Range => rangeOfSettlement(settlementOf(tentKey));

// The settlements that have a range: those with a campground (nobody else would work there)
export function livingSettlements(): number[] {
  const found = new Set<number>();
  // A campground always belongs to a settlement: it is built within one's range or founded with one
  for (const object of world.objects.values()) if (object.type === 'tent') found.add(object.settlement!);
  return [...found];
}

// Whether any of the tiles lies within `within` of the set's tiles
function near(tiles: Set<TileKey>, i: number, j: number, within: number): boolean {
  const reach = Math.ceil(within);
  for (let a = -reach; a <= reach; a++) for (let b = -reach; b <= reach; b++) {
    if (a * a + b * b <= within * within && tiles.has(keyOf(i + a, j + b))) return true;
  }
  return false;
}

// The settlement that a build on this footprint would belong to and be paid by, or null where none reaches: the one
// whose range covers any tile of it, and where two reach, the one with a tent nearest the middle. A fire or brazier may
// stand up to FIRE_BEYOND_LIGHT out from a settlement's lit ground, to push the light into the dark.
export function settlementCovering(target: Footprint, type?: string): number | null {
  let best: number | null = null, bestDistance = Infinity;
  const middleI = target.i + (target.length - 1) / 2, middleJ = target.j + (target.depth - 1) / 2;
  for (const settlement of livingSettlements()) {
    const { lit, tiles, tents } = rangeOfSettlement(settlement);
    let covers = (type === 'fire' || type === 'brazier') && near(lit, target.i, target.j, FIRE_BEYOND_LIGHT);
    for (let a = 0; a < target.length && !covers; a++) for (let b = 0; b < target.depth; b++) if (tiles.has(keyOf(target.i + a, target.j + b))) { covers = true; break; }
    if (!covers) continue;
    for (const tent of tents) {
      const [ti, tj] = tileOf(tent), distance = Math.hypot(ti + 1 - middleI, tj + 0.5 - middleJ);
      if (distance < bestDistance) { bestDistance = distance; best = settlement; }
    }
  }
  return best;
}

// Settlements stay apart: a fire may not stand within APART tiles of another settlement's lit ground, where its own
// light would reach into it (a full fire lights ground enough to work in about 6.4 tiles out, and two fires' edges add
// up). A brazier lights two tiles further, so it keeps two tiles further off (`within`). Returns that other settlement,
// or null. For building a fire or brazier and for founding a camp.
export const APART = 9;
export function tooCloseToAnother(i: number, j: number, settlement: number | null | undefined, within = APART): number | null {
  for (const other of livingSettlements()) {
    if (other !== settlement && near(rangeOfSettlement(other).lit, i, j, within)) return other;
  }
  return null;
}

// The tiles of a settlement's range, for outlining where it can build
export const settlementRangeTiles = (settlement: number | undefined): Set<TileKey> => rangeOfSettlement(settlement).tiles;
// Just its lit ground, without what stands beside it: where a caravan can stop to heal
export const settlementLit = (settlement: number | undefined): Set<TileKey> => rangeOfSettlement(settlement).lit;

// The tiles of a tent's range (its settlement's), for the inspect tool to outline: exactly the rule
export const rangeTiles = (tentKey: TileKey): Set<TileKey> => rangeOf(tentKey).tiles;

// Whether the tile (i, j) (any point in it) is within the range of the settlement of the tent anchored at tentKey
export function inWorkRange(tentKey: TileKey, i: number, j: number): boolean {
  return rangeOf(tentKey).tiles.has(keyOf(Math.floor(i), Math.floor(j)));
}

// Whether any tile of a footprint is within the range: a stockpile reached on one side counts
export function footprintInRange(tentKey: TileKey, i: number, j: number, length: number, depth: number): boolean {
  for (let a = 0; a < length; a++) for (let b = 0; b < depth; b++) if (inWorkRange(tentKey, i + a, j + b)) return true;
  return false;
}
