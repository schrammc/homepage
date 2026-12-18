// A tent's range: where its people go to work. What they reach on foot from the tent, stretched by markers.
// Everything that asks whether something is near a tent asks here: work, woodpiles, fields, larders, eating,
// and the inspect outline, which is exactly the rule.

import { world, MAP, WALL, TENT_LENGTH, TENT_DEPTH, keyOf, tileOf } from './world.js?v=ASSET_VERSION';
import { lightAt, LIGHT_TO_WORK_IN } from './light.js?v=ASSET_VERSION';
import { walkingDistances } from './paths.js?v=ASSET_VERSION';

// The range is what a tent's people reach on foot: every tile within WORK_RANGE of walking from the tent
// (one per step, √2 diagonally, around walls, never squeezing diagonally between two blocked tiles), plus what
// stands right beside those tiles (fires, woodpiles, fields: you work them from beside). Rock cuts the range off
// where a circle would reach through it.
//
// A marker stretches it: a lit marker within a tent's range adds what is within MARKER_RANGE of walking from the
// marker, and so does a lit marker within that. Two hops and no more, so people still belong to a place; light
// and the length of the walk set the rest of the limit.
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

// A tent's range: { tiles, markers (the markers that count for it), walk (what its people reach on foot, without
// markers), near (the markers within that walk, the first hop) }. The walks depend only on where things
// stand, so they are kept until the objects change; which markers count depends on the light as well, but only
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

function rangeOf(tentKey) {
  forgetRangesIfStale();
  let range = rangeCache.get(tentKey);
  if (range) return range;
  const [ti, tj] = tileOf(tentKey);
  const own = [];
  for (let a = 0; a < TENT_LENGTH; a++) for (let b = 0; b < TENT_DEPTH; b++) own.push(keyOf(ti + a, tj + b));
  // A copy: markers add to it, and the walk itself is kept for the next time
  const tiles = new Set(walkFrom(tentKey, WORK_RANGE, own));
  const lit = litMarkers;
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
  range = { tiles, markers, walk: walkFrom(tentKey, WORK_RANGE, own), near };
  rangeCache.set(tentKey, range);
  return range;
}

// The tiles of a tent's range, for the inspect tool to outline: exactly the rule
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

// The tents a marker stretches the range of
export function tentsServedBy(markerKey) {
  const served = [];
  for (const [key, object] of world.objects) {
    if (object.type === 'tent' && !object.abandoned && rangeOf(key).markers.includes(markerKey)) served.push(key);
  }
  return served;
}

// The tents a marker placed at (i, j) would stretch the range of, for placing one: those whose own walk reaches
// it, and those with a marker in their own walk whose reach covers it (the second hop). A marker can only be
// placed in the light, so it would count as lit. Worked out from the walks as they are, though the new marker
// would stand on its tile: placing a marker changes nobody's walk unless it blocks a one-tile passage.
export function tentsAMarkerWouldServe(i, j) {
  const key = keyOf(i, j), served = [];
  for (const [tentKey, object] of world.objects) {
    if (object.type !== 'tent' || object.abandoned) continue;
    const { walk, near } = rangeOf(tentKey);
    if (walk.has(key) || near.some(marker => walkFrom(marker, MARKER_RANGE, [marker]).has(key))) served.push(tentKey);
  }
  return served;
}

// What a single marker adds, for the inspect tool and for placing one
export const markerReach = (i, j) => withinWalk([keyOf(i, j)], MARKER_RANGE);

