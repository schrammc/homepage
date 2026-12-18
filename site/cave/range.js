// A settlement's range: where its people go to work. What they reach on foot from its tents, stretched by its
// markers, shared by all its tents. Everything that asks whether something is near a tent asks here: work,
// woodpiles, fields, larders, eating, building, and the inspect outline, which is exactly the rule.

import { world, MAP, WALL, TENT_LENGTH, TENT_DEPTH, keyOf, tileOf } from './world.js?v=ASSET_VERSION';
import { lightAt, LIGHT_TO_WORK_IN } from './light.js?v=ASSET_VERSION';
import { walkingDistances } from './paths.js?v=ASSET_VERSION';

// The range is what a tent's people reach on foot: every tile within WORK_RANGE of walking from the tent
// (one per step, √2 diagonally, around walls and objects but across fields, never squeezing diagonally between
// two blocked tiles), plus what
// stands right beside those tiles (fires, woodpiles, fields: you work them from beside). Rock cuts the range off
// where a circle would reach through it.
//
// A marker stretches it: a lit marker of the settlement within its range adds what is within MARKER_RANGE of
// walking from the marker, and so does a lit marker within that. Two hops and no more, so people still belong to
// a place; light and the length of the walk set the rest of the limit.
//
// The tents of a settlement share one range: the walks of all its tents that haven't been abandoned, together,
// stretched by its markers. So anyone in a settlement works anywhere in it, and a settlement without a living
// tent has no range at all.
export const WORK_RANGE = 8;      // steps from the tent's own tiles
export const MARKER_RANGE = 5;    // steps from a marker
export const MARKER_HOPS = 2;

// Tiles within `budget` steps of the start tiles (which may be blocked, like the tent itself), and the tiles
// beside them that aren't rock
function withinWalk(starts, budget) {
  const { reached } = walkingDistances(starts, budget);
  const tiles = new Set(reached);
  for (const key of reached) {
    const [i, j] = tileOf(key);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const ni = i + a, nj = j + b;
      if (ni >= 0 && nj >= 0 && ni < MAP && nj < MAP && world.tiles[ni][nj] !== WALL) tiles.add(keyOf(ni, nj));
    }
  }
  return tiles;
}

// A settlement's range: { tiles, markers (the markers that count for it), walk (what its people reach on foot,
// without markers), near (the markers within that walk, the first hop), tents }. The walks depend only on where
// things stand, so they are kept until the objects change; which markers count depends on the light as well, but only
// on whether each is lit, so a fire burning down doesn't throw the ranges away unless a marker goes dark.
const walks = new Map(), rangeCache = new Map();
let walksFor = -1, litMarkers = [], litMarkersFor = -1;

function forgetRangesIfStale() {
  if (walksFor !== world.objectChanges) { walks.clear(); rangeCache.clear(); walksFor = world.objectChanges; }
  if (litMarkersFor === world.lightChanges) return;
  litMarkersFor = world.lightChanges;
  const lit = [];
  for (const [key, object] of world.objects) if (object.type === 'marker' && lightAt(...tileOf(key)) >= LIGHT_TO_WORK_IN) lit.push(key);
  if (lit.join() !== litMarkers.join()) rangeCache.clear();
  litMarkers = lit;
}

// withinWalk from a tent's own tiles or from a marker, kept until the objects change
function walkFrom(key, budget, starts) {
  const cacheKey = `${key} ${budget}`;
  let tiles = walks.get(cacheKey);
  if (!tiles) { tiles = withinWalk(starts, budget); walks.set(cacheKey, tiles); }
  return tiles;
}

const tentWalk = tentKey => {
  const [ti, tj] = tileOf(tentKey), own = [];
  for (let a = 0; a < TENT_LENGTH; a++) for (let b = 0; b < TENT_DEPTH; b++) own.push(keyOf(ti + a, tj + b));
  return walkFrom(tentKey, WORK_RANGE, own);
};

export const settlementOf = key => world.objects.get(key)?.settlement;

function settlementTents(settlement) {
  const tents = [];
  for (const [key, object] of world.objects) if (object.type === 'tent' && !object.abandoned && object.settlement === settlement) tents.push(key);
  return tents;
}

function rangeOfSettlement(settlement) {
  forgetRangesIfStale();
  let range = rangeCache.get(settlement);
  if (range) return range;
  const tents = settlementTents(settlement);
  const walk = new Set();
  for (const tent of tents) for (const key of tentWalk(tent)) walk.add(key);
  const tiles = new Set(walk);
  const lit = litMarkers.filter(marker => settlementOf(marker) === settlement);
  const markers = [];
  let reached = tiles, near = null;
  for (let hop = 0; hop < MARKER_HOPS; hop++) {
    const next = new Set();
    for (const marker of lit) {
      if (markers.includes(marker) || !reached.has(marker)) continue;
      markers.push(marker);
      for (const key of walkFrom(marker, MARKER_RANGE, [marker])) next.add(key);
    }
    for (const key of next) tiles.add(key);
    if (hop === 0) near = [...markers];
    reached = next;
  }
  range = { tiles, markers, walk, near, tents };
  rangeCache.set(settlement, range);
  return range;
}

const rangeOf = tentKey => rangeOfSettlement(settlementOf(tentKey));

// The settlements that have a range: those with a tent that hasn't been abandoned
function livingSettlements() {
  const found = new Set();
  for (const object of world.objects.values()) if (object.type === 'tent' && !object.abandoned) found.add(object.settlement);
  return [...found];
}

// The settlement whose range covers any tile of a footprint, which pays for and owns what is built there, or
// null where none reaches. Where two reach, the one with a tent nearest the middle of the footprint.
export function settlementCovering(target) {
  let best = null, bestDistance = Infinity;
  const middleI = target.i + (target.length - 1) / 2, middleJ = target.j + (target.depth - 1) / 2;
  for (const settlement of livingSettlements()) {
    const { tiles, tents } = rangeOfSettlement(settlement);
    let covers = false;
    for (let a = 0; a < target.length && !covers; a++) for (let b = 0; b < target.depth; b++) if (tiles.has(keyOf(target.i + a, target.j + b))) { covers = true; break; }
    if (!covers) continue;
    for (const tent of tents) {
      const [ti, tj] = tileOf(tent), distance = Math.hypot(ti + 1 - middleI, tj + 0.5 - middleJ);
      if (distance < bestDistance) { bestDistance = distance; best = settlement; }
    }
  }
  return best;
}

// Another settlement than `settlement` whose range covers any tile of a footprint, or null: a new settlement may
// not be founded within another's range, so settlements stay apart
export function coveredByAnother(target, settlement) {
  for (const other of livingSettlements()) {
    if (other === settlement) continue;
    const { tiles } = rangeOfSettlement(other);
    for (let a = 0; a < target.length; a++) for (let b = 0; b < target.depth; b++) if (tiles.has(keyOf(target.i + a, target.j + b))) return other;
  }
  return null;
}

// The tiles of a settlement's range, for outlining where it can build
export const settlementRangeTiles = settlement => rangeOfSettlement(settlement).tiles;

// The tiles of a tent's range (its settlement's), for the inspect tool to outline: exactly the rule
export const rangeTiles = tentKey => rangeOf(tentKey).tiles;

// Whether the tile (i, j) (any point in it) is within the working range of the tent anchored at tentKey
export function inWorkRange(tentKey, i, j) {
  return rangeOf(tentKey).tiles.has(keyOf(Math.floor(i), Math.floor(j)));
}

// Whether any tile of a footprint is within the range: a woodpile reached on one side counts
export function footprintInRange(tentKey, i, j, length, depth) {
  for (let a = 0; a < length; a++) for (let b = 0; b < depth; b++) if (inWorkRange(tentKey, i + a, j + b)) return true;
  return false;
}

// The tents a marker stretches the range of: all of its settlement's, if it counts for the settlement
export function tentsServedBy(markerKey) {
  const settlement = settlementOf(markerKey);
  if (settlement === undefined) return [];
  const { markers, tents } = rangeOfSettlement(settlement);
  return markers.includes(markerKey) ? [...tents] : [];
}

// The tents a marker placed at (i, j) would stretch the range of, for placing one: those of the settlement it
// would belong to, if their walks reach it or a marker in their walks covers it (the second hop). A marker can only
// be placed in the light, so it would count as lit. Worked out from the walks as they are, though the new marker
// would stand on its tile: placing a marker changes nobody's walk unless it blocks a one-tile passage.
export function tentsAMarkerWouldServe(i, j) {
  const key = keyOf(i, j), settlement = settlementCovering({ i, j, length: 1, depth: 1 });
  if (settlement === null) return [];
  const { walk, near, tents } = rangeOfSettlement(settlement);
  return walk.has(key) || near.some(marker => walkFrom(marker, MARKER_RANGE, [marker]).has(key)) ? [...tents] : [];
}

// What a single marker adds, for the inspect tool and for placing one
export const markerReach = (i, j) => withinWalk([keyOf(i, j)], MARKER_RANGE);

