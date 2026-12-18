// What happens on its own: fires burn down, grass, mushrooms and crops grow in the light, tents eat
// from the larders, and people come out of lit tents, harvest ripe stalks to feed the fires near their
// tent, plant and dig up the fields, wander in the light and go home when it gets dark.
//
// The simulation advances in fixed steps of STEP milliseconds, whatever the display's
// frame rate, so rules and their numbers behave the same on every machine and a game
// can be paused, sped up or replayed. The renderer interpolates between steps.

import { world, MAP, FLOOR, WALL, TENT_LENGTH, TENT_DEPTH, FIRE_BURNS_SECONDS, PILE_SIZE, PILE_HOLDS, FIELD_SIZE, LARDER_SIZE, LARDER_HOLDS, CROPS, hash, keyOf, tileOf, walkable, roomFor, rebuildOccupancy, redrawObject, newPile, newLarder, newTent, fires } from './world.js?v=ASSET_VERSION';
import { lightAt, lit, litToBuild, fireStrength } from './light.js?v=ASSET_VERSION';
import { findPath, waypoints } from './paths.js?v=ASSET_VERSION';

export const STEP = 100;               // milliseconds: ten steps a second
const GRASS_EVERY = 10;                // steps: grass grows once a second

// One step of the simulation. Returns the keys of tiles whose look changed, for the renderer to repaint.
export function step() {
  world.time += STEP;
  burnFires(STEP / 1000);
  updatePeople(STEP);
  updateMushrooms(STEP / 1000);
  updateFields(STEP / 1000);
  feedTents();
  return Math.round(world.time / STEP) % GRASS_EVERY === 0 ? growGrass(STEP * GRASS_EVERY / 1000) : [];
}

// ---------- Fires burn down ----------

function burnFires(seconds) {
  for (const object of world.objects.values()) {
    if (object.type !== 'fire' || object.fuel <= 0) continue;
    const before = fireStrength(object.fuel);
    object.fuel = Math.max(0, object.fuel - seconds / FIRE_BURNS_SECONDS);
    if (fireStrength(object.fuel) !== before) world.lightChanges++;  // the light has moved
  }
}

// ---------- Grass: grows slowly in the light, dies in the dark ----------

const GRASS_GROWS_ABOVE = 0.35, GRASS_DIES_BELOW = 0.15;

// Returns the keys of tiles whose visible stage changed, in order, for the renderer to repaint
function growGrass(seconds) {
  const changed = [];
  const { tiles, spires, mushroomTiles, occupied, grass, grassStage, seed } = world;
  for (let i = 1; i < MAP - 1; i++) for (let j = 1; j < MAP - 1; j++) {
    const key = keyOf(i, j);
    // Mushroom beds stay clear of grass, so their stalks stand out
    if (tiles[i][j] !== FLOOR || spires.has(key) || mushroomTiles.has(key)) continue;
    const light = lightAt(i, j);
    let amount = grass[key];
    if (occupied.has(key) || light < GRASS_DIES_BELOW) amount -= 0.04 * seconds;
    else if (light >= GRASS_GROWS_ABOVE) amount += 0.008 * (0.6 + 0.8 * hash(i, j, seed + 77)) * Math.min(light, 1) * seconds;
    amount = Math.max(0, Math.min(1, amount));
    grass[key] = amount;
    const stage = amount < 0.1 ? 0 : 1 + Math.min(3, Math.floor((amount - 0.1) / 0.9 * 4));
    if (stage !== grassStage[key]) { grassStage[key] = stage; changed.push(key); }
  }
  return changed;
}

// ---------- Mushrooms: glow in the dark, turn green and grow stalks in the light ----------

// The same thresholds as grass. Between them a patch keeps what it is doing, so it doesn't
// flicker back and forth at the edge of the light.
const MUSHROOMS_TURN_ABOVE = GRASS_GROWS_ABOVE, MUSHROOMS_REVERT_BELOW = GRASS_DIES_BELOW;
const TURNING_SECONDS = 2, STALKS_GROW_SECONDS = 90, STALKS_WITHER_SECONDS = 15;

// Each bed grows at its own pace, from 0.75 to 1.25, fixed by where it is
const paceOf = patch => 0.75 + 0.5 * hash(patch.i, patch.j, world.seed + 78);

// What a bed gives in the light, in stalks a minute: one stalk per mushroom each time it ripens
export const bedYield = patch => patch.dots.length * paceOf(patch) * 60 / STALKS_GROW_SECONDS;

function updateMushrooms(seconds) {
  for (const patch of world.fungus) {
    const light = lightAt(patch.i, patch.j);
    if (world.occupied.has(keyOf(patch.i, patch.j)) || light < MUSHROOMS_REVERT_BELOW) {
      patch.green = Math.max(0, patch.green - seconds / TURNING_SECONDS);
      patch.stalks = Math.max(0, patch.stalks - seconds / STALKS_WITHER_SECONDS);
    } else if (light >= MUSHROOMS_TURN_ABOVE) {
      patch.green = Math.min(1, patch.green + seconds / TURNING_SECONDS);
      // Stalks only start once the patch has turned, each patch at its own pace
      if (patch.green === 1) patch.stalks = Math.min(1, patch.stalks + paceOf(patch) * seconds / STALKS_GROW_SECONDS);
    }
  }
}

// ---------- Fields: a planted crop grows in the light and withers in the dark ----------

// The same thresholds as grass and mushrooms. A crop left in the dark withers back over half a minute, and
// once it is gone the field is bare again and has to be replanted.
const CROP_WITHERS_SECONDS = 30;

// The light on a field: the mean of its tiles
export function fieldLight(i, j) {
  let light = 0;
  for (let a = 0; a < FIELD_SIZE; a++) for (let b = 0; b < FIELD_SIZE; b++) light += lightAt(i + a, j + b);
  return light / (FIELD_SIZE * FIELD_SIZE);
}

function updateFields(seconds) {
  for (const [key, field] of world.objects) {
    if (field.type !== 'field' || !field.planted) continue;
    const light = fieldLight(...tileOf(key));
    if (light >= GRASS_GROWS_ABOVE) field.growth = Math.min(1, field.growth + seconds / CROPS[field.crop].growSeconds);
    else if (light < GRASS_DIES_BELOW) {
      field.growth -= seconds / CROP_WITHERS_SECONDS;
      if (field.growth <= 0) { field.planted = false; field.growth = 0; }
    }
  }
}

// ---------- Eating: every tent eats a potato a minute from a larder near it ----------

export const EAT_EVERY = 60000;      // milliseconds between meals
// How long a tent goes on without food before its people give up and leave for good: long enough to see it
// coming and build a field, as trouble should build slowly
export const STARVES_AFTER = 180000;

// The key of the nearest larder within the tent's range that has a potato, or null
function larderFor(tentKey) {
  const [ti, tj] = tileOf(tentKey);
  let best = null, bestDistance = Infinity;
  for (const [key, object] of world.objects) {
    if (object.type !== 'larder' || object.potatoes === 0) continue;
    const [i, j] = tileOf(key), ci = i + LARDER_SIZE / 2 - 0.5, cj = j + LARDER_SIZE / 2 - 0.5;
    const distance = Math.hypot(ci - ti, cj - tj);
    if (footprintInRange(tentKey, i, j, LARDER_SIZE, LARDER_SIZE) && distance < bestDistance) { best = key; bestDistance = distance; }
  }
  return best;
}

function feedTents() {
  for (const [key, tent] of world.objects) {
    if (tent.type !== 'tent' || tent.abandoned || world.time < tent.nextMeal) continue;
    const larder = larderFor(key);
    if (larder !== null) {
      world.objects.get(larder).potatoes--;
      world.tally.eaten++;
      tent.nextMeal = world.time + EAT_EVERY;
      tent.hungrySince = null;
      redrawObject(larder);  // the larder is drawn into the static layer
      continue;
    }
    // Hungry: try again every step, and give up after a while
    tent.hungrySince ??= world.time;
    if (world.time - tent.hungrySince >= STARVES_AFTER) {
      tent.abandoned = true;
      world.tally.abandoned++;
      redrawObject(key);  // an abandoned tent is drawn faded
    }
  }
}

// ---------- People: up to three per tent, out in the light, back inside when it gets dark ----------

const PEOPLE_PER_TENT = 3, WALKING_SPEED = 0.0009;  // tiles per millisecond
const hairColors = ['#3b2a22', '#6b4a2a', '#2a2a2e', '#8a6a3a'];
const skinColors = ['#e8b48e', '#c48e6a', '#8a5e44'];
const shirtColors = ['#3b4c5c', '#6a3b36', '#4c5c3b', '#5a4a6a', '#7a6a3a'];
const pick = list => list[Math.floor(world.random() * list.length)];

// The open tile in front of the tent's entrance, or any open tile next to the tent
function doorOf(anchor) {
  const [i, j] = tileOf(anchor);
  const candidates = [[i + TENT_LENGTH, j + 1], [i + TENT_LENGTH, j], [i + 1, j + TENT_DEPTH], [i + 1, j - 1], [i - 1, j]];
  return candidates.find(([a, b]) => walkable(a, b)) ?? null;
}

// Set someone on the way to the nearest tile where isGoal holds, ending at `end` if given (a point in
// the goal tile) or else in the middle of it. Returns false, and changes nothing, if there is no way.
// Work and wandering keep to the light: a path through the dark would send its walker home halfway.
// The same tiles and threshold as the turn-back rule in updatePeople, so the two never disagree.
const inLight = (i, j) => walkable(i, j) && lightAt(i, j) >= LIGHT_TO_WORK_IN;

function walkTo(person, isGoal, towardI, towardJ, end, passable = inLight) {
  const tiles = findPath(Math.floor(person.i), Math.floor(person.j), isGoal, towardI, towardJ, passable);
  if (!tiles) return false;
  const [goalI, goalJ] = tiles.length ? tiles[tiles.length - 1] : [Math.floor(person.i), Math.floor(person.j)];
  person.path = waypoints(person.i, person.j, tiles, passable);
  const last = end ?? { i: goalI + 0.5, j: goalJ + 0.5 };
  if (person.path.length) person.path[person.path.length - 1] = last; else person.path.push(last);
  return true;
}

function goHome(person) {
  const door = doorOf(person.tent);
  if (!door) return false;
  // Rather a straight line home than standing outside in the dark
  if (!walkTo(person, (i, j) => i === door[0] && j === door[1], door[0], door[1], undefined, walkable)) person.path = [{ i: door[0] + 0.5, j: door[1] + 0.5 }];
  person.task = 'home';
  person.wait = 0;
  return true;
}

// Move along the path. Returns true once the end is reached.
function walkAlong(person, distance) {
  while (person.path.length) {
    const target = person.path[0];
    const di = target.i - person.i, dj = target.j - person.j, left = Math.hypot(di, dj);
    if (left > distance) { person.i += di / left * distance; person.j += dj / left * distance; return false; }
    person.i = target.i; person.j = target.j;
    distance -= left;
    person.path.shift();
  }
  return true;
}

function pathLength(person) {
  let length = 0, from = person;
  for (const point of person.path) { length += Math.hypot(point.i - from.i, point.j - from.j); from = point; }
  return length;
}

// ---------- Work: harvest ripe stalks, carry them to the fires near the tent ----------

// Of a full fire: 10 stalks fill one, which burns 2.5 stalks a minute. An average bed (4 stalks every 90 s)
// gives 2.7 a minute, so one bed keeps one fire alive with a little to spare for building.
export const FUEL_PER_STALK = 0.1;
const FIRE_WANTS_FUEL_BELOW = 0.9;
// A fire at full reach (above half) with a reserve: when every fire near a tent is this well fed, stalks go
// to a woodpile, and only below it are stalks fetched back from one
const WELL_FED = 0.75;
const FETCH_AT_ONCE = 4;          // stalks taken from a woodpile in one go
const HARVEST_MILLISECONDS = 1500, FEED_MILLISECONDS = 800, PILE_MILLISECONDS = 800, FIELD_MILLISECONDS = 2500;
const LIGHT_TO_WORK_IN = 0.2;     // the same as the light below which people go home

// A tent's range is what its people reach on foot: every tile within WORK_RANGE of walking from the tent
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
  const cost = new Map(starts.map(key => [key, 0]));
  const queue = starts.map(key => [0, key]);
  while (queue.length) {
    // Small sets: a sorted array is plenty
    queue.sort((p, q) => p[0] - q[0]);
    const [spent, key] = queue.shift();
    if (spent > cost.get(key)) continue;
    const [i, j] = tileOf(key);
    for (const [a, b, step] of [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]]) {
      const ni = i + a, nj = j + b, next = spent + step;
      if (next > budget || !walkable(ni, nj)) continue;
      if (a && b && (!walkable(i + a, j) || !walkable(i, j + b))) continue;
      const nextKey = keyOf(ni, nj);
      if (next >= (cost.get(nextKey) ?? Infinity)) continue;
      cost.set(nextKey, next);
      queue.push([next, nextKey]);
    }
  }
  const tiles = new Set(cost.keys());
  for (const key of cost.keys()) {
    const [i, j] = tileOf(key);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const ni = i + a, nj = j + b;
      if (ni >= 0 && nj >= 0 && ni < MAP && nj < MAP && world.tiles[ni][nj] !== WALL) tiles.add(keyOf(ni, nj));
    }
  }
  return tiles;
}

// A tent's range: { tiles, markers } (the markers that count for it). The walks depend only on where things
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
  let reached = tiles;
  for (let hop = 0; hop < MARKER_HOPS; hop++) {
    const next = new Set();
    for (const marker of lit) {
      if (markers.includes(marker) || !reached.has(marker)) continue;
      markers.push(marker);
      for (const key of walkFrom(marker, MARKER_RANGE, [marker])) next.add(key);
    }
    for (const key of next) tiles.add(key);
    reached = next;
  }
  range = { tiles, markers };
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

// What a single marker adds, for the inspect tool and for placing one
export const markerReach = (i, j) => withinWalk([keyOf(i, j)], MARKER_RANGE);

const nearTent = (person, i, j) => inWorkRange(person.tent, i, j);

// The fires this person looks after, hungriest first
function firesToFeed(person) {
  return fires().filter(fire => fire.fuel < 1 && nearTent(person, fire.i, fire.j)).sort((a, b) => a.fuel - b.fuel);
}

// Whether every fire near the tent burns at full reach with fuel to spare: then stalks go to a woodpile
function allFiresWellFed(person) {
  return fires().every(fire => !nearTent(person, fire.i, fire.j) || fire.fuel >= WELL_FED);
}

// The woodpiles (or larders, or fields: any 2 x 2 `type`) near the tent for which `wanted` holds: { key, i, j, pile }
function pilesNear(person, wanted, type = 'pile') {
  const found = [];
  for (const [key, object] of world.objects) {
    if (object.type !== type || !wanted(object)) continue;
    const [i, j] = tileOf(key);
    // measured from the middle of the pile
    if (footprintInRange(person.tent, i, j, PILE_SIZE, PILE_SIZE)) found.push({ key, i, j, pile: object });
  }
  return found;
}
const larderHasRoom = larder => larder.potatoes < LARDER_HOLDS;

// A lit tile next to any of these footprints ({ i, j } with a size), for walking to
function besideAny(places, size) {
  return (i, j) => lightAt(i, j) >= LIGHT_TO_WORK_IN && places.some(place =>
    i >= place.i - 1 && i <= place.i + size && j >= place.j - 1 && j <= place.j + size
    && !(i >= place.i && i < place.i + size && j >= place.j && j < place.j + size));
}

// Which of these places the end of the path is beside
const placeAtPathEnd = (person, places, size) => {
  const [last] = person.path.slice(-1), i = Math.floor(last.i), j = Math.floor(last.j);
  return places.find(place => besideAny([place], size)(i, j));
};

// Take what you carry somewhere: to the nearest woodpile with room when every fire near the tent is well
// fed, otherwise to the hungriest fire that can be reached in the light. A fire that is out can be fed too,
// from the light of another one: a network of fires holds itself up.
function deliver(person) {
  if (person.load === 'potatoes') {
    const larders = pilesNear(person, larderHasRoom, 'larder');
    if (!larders.length || !walkTo(person, besideAny(larders, LARDER_SIZE))) return false;
    person.task = 'store'; person.pile = placeAtPathEnd(person, larders, LARDER_SIZE).key;
    return true;
  }
  if (allFiresWellFed(person)) {
    const piles = pilesNear(person, pile => pile.stalks < PILE_HOLDS);
    if (piles.length && walkTo(person, besideAny(piles, PILE_SIZE))) {
      person.task = 'store'; person.pile = placeAtPathEnd(person, piles, PILE_SIZE).key;
      return true;
    }
  }
  for (const fire of firesToFeed(person)) {
    if (walkTo(person, besideAny([fire], 1), fire.i, fire.j)) { person.task = 'feed'; person.fire = fire.key; return true; }
  }
  return false;
}

// Go to the nearest ripe, lit bed near the tent that nobody else is already on the way to: for the fires
// when one near the tent wants fuel, otherwise for a woodpile there with room
function harvest(person, forFires) {
  const needed = forFires ? firesToFeed(person).some(fire => fire.fuel < FIRE_WANTS_FUEL_BELOW) : pilesNear(person, pile => pile.stalks < PILE_HOLDS).length;
  if (!needed) return false;
  const taken = new Set(world.people.filter(other => other.task === 'harvest' || other.task === 'harvesting').map(other => other.patch));
  const ripe = new Map();
  for (const patch of world.fungus) {
    if (patch.stalks === 1 && !taken.has(patch) && nearTent(person, patch.i, patch.j) && lightAt(patch.i, patch.j) >= LIGHT_TO_WORK_IN) ripe.set(keyOf(patch.i, patch.j), patch);
  }
  if (!ripe.size || !walkTo(person, (i, j) => ripe.has(keyOf(i, j)))) return false;
  const [last] = person.path.slice(-1);
  person.task = 'harvest';
  person.patch = ripe.get(keyOf(Math.floor(last.i), Math.floor(last.j)));
  return true;
}

// Nothing ripe to harvest, but a fire near the tent has dropped below its reserve: fetch stalks from a woodpile
function fetchFromPile(person) {
  if (allFiresWellFed(person)) return false;
  const piles = pilesNear(person, pile => pile.stalks > 0);
  if (!piles.length || !walkTo(person, besideAny(piles, PILE_SIZE))) return false;
  person.task = 'fetch'; person.pile = placeAtPathEnd(person, piles, PILE_SIZE).key;
  return true;
}

// The fields someone is already on the way to or working on, to plant or to dig
const fieldsTaken = () => new Set(world.people.filter(other => other.field !== undefined && other.field !== null).map(other => other.field));

// A ripe field near the tent, when a larder there has room: dig up the crop and bring it in
function dig(person) {
  if (!pilesNear(person, larderHasRoom, 'larder').length) return false;
  return goToField(person, field => field.planted && field.growth === 1, 'dig');
}

// A bare field near the tent, in light enough for a crop to grow: plant it. The seed potatoes come from
// the last harvest, so planting costs nothing.
function plant(person) {
  return goToField(person, (field, i, j) => !field.planted && fieldLight(i, j) >= GRASS_GROWS_ABOVE, 'plant');
}

function goToField(person, wanted, task) {
  const taken = fieldsTaken();
  const fields = pilesNear(person, field => true, 'field').filter(({ key, i, j, pile }) => !taken.has(key) && wanted(pile, i, j));
  if (!fields.length || !walkTo(person, besideAny(fields, FIELD_SIZE))) return false;
  person.task = task; person.field = placeAtPathEnd(person, fields, FIELD_SIZE).key;
  return true;
}

// The tasks in which someone stands and works for a moment, then finishWork does the work
export const WORKING = new Set(['harvesting', 'feeding', 'storing', 'fetching', 'digging', 'planting']);

// Arrived and done waiting: the work itself
function finishWork(person) {
  if (person.task === 'harvesting' && person.patch.stalks === 1) {
    person.carrying = person.patch.dots.length;
    person.load = 'stalks';
    person.patch.stalks = 0;
    world.tally.harvested += person.carrying;
  }
  if (person.task === 'feeding') {
    const fire = world.objects.get(person.fire);
    if (fire?.type === 'fire') {
      // Whole bundles go in; what doesn't fit is lost
      const fits = Math.min(person.carrying, Math.ceil((1 - fire.fuel) / FUEL_PER_STALK - 1e-9));
      world.tally.burned += fits; world.tally.wasted += person.carrying - fits;
      fire.fuel = Math.min(1, fire.fuel + person.carrying * FUEL_PER_STALK);
      person.carrying = 0;
      world.lightChanges++;  // the light grows again
    }
  }
  const field = world.objects.get(person.field);
  if (field?.type === 'field' && person.task === 'digging' && field.planted && field.growth === 1) {
    person.carrying = CROPS[field.crop].harvest;
    person.load = 'potatoes';
    field.planted = false; field.growth = 0;
    world.tally.dug += person.carrying;
  }
  if (field?.type === 'field' && person.task === 'planting' && !field.planted) { field.planted = true; field.growth = 0; }
  const pile = world.objects.get(person.pile);
  if (pile?.type === 'larder' && person.task === 'storing') {
    const moved = Math.min(person.carrying, LARDER_HOLDS - pile.potatoes);
    pile.potatoes += moved;
    person.carrying -= moved;
    redrawObject(person.pile);
  }
  if (pile?.type === 'pile' && (person.task === 'storing' || person.task === 'fetching')) {
    // What doesn't fit stays in the arms, for the next delivery
    const moved = person.task === 'storing' ? Math.min(person.carrying, PILE_HOLDS - pile.stalks) : -Math.min(pile.stalks, FETCH_AT_ONCE);
    pile.stalks += moved;
    person.carrying -= moved;
    if (moved > 0) world.tally.stored += moved; else world.tally.fetched -= moved;
    if (person.carrying) person.load = 'stalks';
    redrawObject(person.pile);  // the pile is drawn into the static layer
  }
  if (!person.carrying) person.load = null;
  person.task = null; person.patch = null; person.fire = null; person.pile = null; person.field = null;
}

// Something to do, in this order: deliver what you carry; harvest stalks if a fire needs them; fetch from a
// woodpile if a fire needs stalks and nothing is ripe; dig up a ripe field; plant a bare one; harvest stalks
// for a woodpile with room; or else wander to a lit, open spot near the tent, at most a short walk away.
// The fires come first, as without light nothing else works; then food; the woodpile last.
function chooseTask(person) {
  if (person.carrying && deliver(person)) return;
  if (!person.carrying && (harvest(person, true) || fetchFromPile(person) || dig(person) || plant(person) || harvest(person, false))) return;
  const [ti, tj] = tileOf(person.tent);
  for (let tries = 0; tries < 8; tries++) {
    const i = Math.floor(ti + 1 - 4 + world.random() * 9), j = Math.floor(tj + 0.5 - 4 + world.random() * 9);
    if (!walkable(i, j) || lightAt(i, j) < 0.3) continue;
    const end = { i: i + 0.2 + world.random() * 0.6, j: j + 0.2 + world.random() * 0.6 };
    if (walkTo(person, (a, b) => a === i && b === j, i, j, end) && pathLength(person) <= 8) { person.task = 'wander'; return; }
    person.path = [];
  }
  person.wait = 1500;
}

// Arrived where the task led. Returns whether the person stays outside.
function arrive(person) {
  if (person.task === 'home') return false;  // inside the tent again
  if (person.task === 'harvest') { person.task = 'harvesting'; person.wait = HARVEST_MILLISECONDS; return true; }
  if (person.task === 'feed') { person.task = 'feeding'; person.wait = FEED_MILLISECONDS; return true; }
  if (person.task === 'store') { person.task = 'storing'; person.wait = PILE_MILLISECONDS; return true; }
  if (person.task === 'fetch') { person.task = 'fetching'; person.wait = PILE_MILLISECONDS; return true; }
  if (person.task === 'dig') { person.task = 'digging'; person.wait = FIELD_MILLISECONDS; return true; }
  if (person.task === 'plant') { person.task = 'planting'; person.wait = FIELD_MILLISECONDS; return true; }
  person.task = null;
  person.wait = 1500 + world.random() * 4500;
  return true;
}

function updatePeople(delta) {
  // Where everyone was at the start of this step, for the renderer to interpolate from
  for (const person of world.people) { person.fromI = person.i; person.fromJ = person.j; }
  // New people come out of lit tents, one at a time
  for (const [key, object] of world.objects) {
    if (object.type !== 'tent') continue;
    const [i, j] = tileOf(key);
    const tent = { i, j, length: TENT_LENGTH, depth: TENT_DEPTH };
    if (object.abandoned || world.time < object.nextSpawn || world.people.filter(person => person.tent === key).length >= PEOPLE_PER_TENT || !lit(tent)) continue;
    object.nextSpawn = world.time + 8000 + world.random() * 8000;
    const door = doorOf(key);
    if (!door) continue;
    world.people.push({
      tent: key, i: door[0] + 0.5, j: door[1] + 0.5, fromI: door[0] + 0.5, fromJ: door[1] + 0.5,
      path: [], task: null, wait: 800 + world.random() * 1500, carrying: 0, load: null, field: null,
      hair: pick(hairColors), skin: pick(skinColors), shirt: pick(shirtColors),
    });
  }
  const before = world.people;
  world.people = before.filter(person => {
    const tent = world.objects.get(person.tent);
    if (tent?.type !== 'tent') return false;  // the tent is gone, and its people with it
    // Their tent is abandoned: everyone goes in and nobody comes out again
    if (tent.abandoned && person.task !== 'home' && !goHome(person)) return false;
    // In the dark, head home and go inside
    if (person.task !== 'home' && lightAt(Math.floor(person.i), Math.floor(person.j)) < LIGHT_TO_WORK_IN && !goHome(person)) return false;
    if (person.wait > 0) {
      person.wait -= delta;
      if (person.wait <= 0 && WORKING.has(person.task)) finishWork(person);
      return true;
    }
    if (person.path.length) return walkAlong(person, WALKING_SPEED * delta) ? arrive(person) : true;
    chooseTask(person);
    return true;
  });
  // Whoever went inside took what they carried with them (until residents stay, plan step 3)
  if (world.people.length < before.length) {
    for (const person of before) if (!world.people.includes(person) && person.load === 'stalks') world.tally.carriedInside += person.carrying;
  }
}

// ---------- The start ----------

// The starting base: the fire generate() placed, a tent in its light, a half-full woodpile and a full larder
// (food for a quarter of an hour, time enough to build a field), everything else has to be paid for. Each goes where the most tiles around it stay open, so the base doesn't close a
// passage, and about three tiles from the fire.
export function buildStartingBase(fireI, fireJ) {
  const openAround = target => {
    let open = 0;
    for (let i = target.i - 1; i <= target.i + target.length; i++) for (let j = target.j - 1; j <= target.j + target.depth; j++) {
      const inside = i >= target.i && i < target.i + target.length && j >= target.j && j < target.j + target.depth;
      if (!inside && walkable(i, j)) open++;
    }
    return open;
  };
  // Never right next to a mushroom bed: a bed at a wall may have only one open side
  const besideBed = target => {
    for (let i = target.i - 1; i <= target.i + target.length; i++) for (let j = target.j - 1; j <= target.j + target.depth; j++) {
      if (world.mushroomTiles.has(keyOf(i, j))) return true;
    }
    return false;
  };
  const place = (length, depth, fits) => {
    let best = null, bestScore = -Infinity;
    for (let i = fireI - 7; i <= fireI + 7; i++) for (let j = fireJ - 7; j <= fireJ + 7; j++) {
      const target = { i, j, length, depth };
      if (!roomFor(target) || !litToBuild(target) || !fits(target) || besideBed(target)) continue;
      const fromFire = Math.hypot(i + (length - 1) / 2 - fireI, j + (depth - 1) / 2 - fireJ);
      const score = openAround(target) - 2 * Math.abs(fromFire - 3);
      if (score > bestScore) { bestScore = score; best = target; }
    }
    return best;
  };
  const tent = place(TENT_LENGTH, TENT_DEPTH, lit);
  if (!tent) return;
  const tentKey = keyOf(tent.i, tent.j);
  world.objects.set(tentKey, newTent(Math.floor(hash(tent.i, tent.j, world.seed) * 4), world.time + 1500));
  rebuildOccupancy();
  const inRange = target => footprintInRange(tentKey, target.i, target.j, target.length, target.depth);
  const pile = place(PILE_SIZE, PILE_SIZE, inRange);
  if (pile) {
    world.objects.set(keyOf(pile.i, pile.j), { ...newPile(), stalks: Math.floor(PILE_HOLDS / 2) });
    rebuildOccupancy();
  }
  const larder = place(LARDER_SIZE, LARDER_SIZE, inRange);
  if (larder) {
    world.objects.set(keyOf(larder.i, larder.j), { ...newLarder(), potatoes: LARDER_HOLDS });
    rebuildOccupancy();
  }
}
