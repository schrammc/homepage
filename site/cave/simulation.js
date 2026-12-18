// What happens on its own: fires burn down, grass, mushrooms and crops grow in the light, and tents eat from
// the larders. The people, who come out of lit tents and work, are in people.js; how far they go, in range.js.
//
// The simulation advances in fixed steps of STEP milliseconds, whatever the display's
// frame rate, so rules and their numbers behave the same on every machine and a game
// can be paused, sped up or replayed. The renderer interpolates between steps.

import { world, MAP, FLOOR, TENT_LENGTH, TENT_DEPTH, FIRE_BURNS_SECONDS, PILE_SIZE, PILE_HOLDS, LARDER_SIZE, LARDER_HOLDS, CROPS, hash, keyOf, tileOf, walkable, roomFor, rebuildOccupancy, redrawObject, newPile, newLarder, newTent, newSettlementId } from './world.js?v=ASSET_VERSION';
import { lightAt, lit, litToBuild, fireStrength, fieldLight, GRASS_GROWS_ABOVE, GRASS_DIES_BELOW, LIGHT_TO_WORK_IN } from './light.js?v=ASSET_VERSION';
import { footprintInRange } from './range.js?v=ASSET_VERSION';
import { updatePeople, doorSpots } from './people.js?v=ASSET_VERSION';
import { updateLurkers } from './lurkers.js?v=ASSET_VERSION';

export const STEP = 100;               // milliseconds: ten steps a second
const GRASS_EVERY = 10;                // steps: grass grows once a second

// One step of the simulation. Returns the keys of tiles whose look changed, for the renderer to repaint.
export function step() {
  world.time += STEP;
  burnFires(STEP / 1000);
  updatePeople(STEP);
  updateLurkers(STEP);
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
const TURNING_SECONDS = 2, STALKS_GROW_SECONDS = 60, STALKS_WITHER_SECONDS = 15;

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

// The key of the nearest larder of the tent's settlement within its range that has a potato, or null
function larderFor(tentKey) {
  const [ti, tj] = tileOf(tentKey), settlement = world.objects.get(tentKey).settlement;
  let best = null, bestDistance = Infinity;
  for (const [key, object] of world.objects) {
    if (object.type !== 'larder' || object.potatoes === 0 || object.settlement !== settlement) continue;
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
      world.objectChanges++;  // and its walk no longer counts for the settlement's range
    }
  }
}

// ---------- The start ----------

// The starting base: the fire generate() placed, a tent in its light, a half-full woodpile and a full larder
// (food for a quarter of an hour, time enough to build a field), everything else has to be paid for. Each goes where the most tiles around it stay open, so the base doesn't close a
// passage, and about three tiles from the fire.
export function buildStartingBase(fireI, fireJ) {
  // A settlement of its own, the fire's if it has one already
  const fire = world.objects.get(keyOf(fireI, fireJ));
  const settlement = fire.settlement ??= newSettlementId();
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
  // Whether the tent's people can still walk from its door to the fire through the light, with `building` (a
  // footprint about to be placed) in the way too: a door that opens into a pocket closed off by rock, water and
  // the base itself would leave the fire unfed. Within DOOR_TO_FIRE steps, about as far as the base spreads.
  const DOOR_TO_FIRE = 14;
  const covers = (target, i, j) => target && i >= target.i && i < target.i + target.length && j >= target.j && j < target.j + target.depth;
  const doorReachesFire = (tent, building) => {
    const open = (i, j) => walkable(i, j) && !covers(tent, i, j) && !covers(building, i, j) && lightAt(i, j) >= LIGHT_TO_WORK_IN;
    const door = doorSpots(tent.i, tent.j).find(([i, j]) => walkable(i, j) && !covers(building, i, j));
    if (!door || !open(...door)) return false;
    const seen = new Set([keyOf(...door)]);
    let frontier = [door];
    for (let steps = 0; steps <= DOOR_TO_FIRE && frontier.length; steps++) {
      const next = [];
      for (const [i, j] of frontier) {
        if (Math.max(Math.abs(i - fireI), Math.abs(j - fireJ)) === 1) return true;
        for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ni = i + a, nj = j + b;
          if (!seen.has(keyOf(ni, nj)) && open(ni, nj)) { seen.add(keyOf(ni, nj)); next.push([ni, nj]); }
        }
      }
      frontier = next;
    }
    return false;
  };
  // Soil is kept free for fields: anything else goes on it only where nothing else fits
  const soilUnder = target => {
    let tiles = 0;
    for (let a = 0; a < target.length; a++) for (let b = 0; b < target.depth; b++) tiles += world.soil[keyOf(target.i + a, target.j + b)];
    return tiles;
  };
  const place = (length, depth, fits) => {
    let best = null, bestScore = -Infinity;
    for (let i = fireI - 7; i <= fireI + 7; i++) for (let j = fireJ - 7; j <= fireJ + 7; j++) {
      const target = { i, j, length, depth };
      if (!roomFor(target) || !litToBuild(target) || !fits(target) || besideBed(target)) continue;
      const fromFire = Math.hypot(i + (length - 1) / 2 - fireI, j + (depth - 1) / 2 - fireJ);
      const score = openAround(target) - 2 * Math.abs(fromFire - 3) - 20 * soilUnder(target);
      if (score > bestScore) { bestScore = score; best = target; }
    }
    return best;
  };
  const tent = place(TENT_LENGTH, TENT_DEPTH, target => lit(target) && doorReachesFire(target, null));
  if (!tent) return;
  const tentKey = keyOf(tent.i, tent.j);
  world.objects.set(tentKey, { ...newTent(Math.floor(hash(tent.i, tent.j, world.seed) * 4), world.time + 1500), settlement });
  rebuildOccupancy();
  const inRange = target => footprintInRange(tentKey, target.i, target.j, target.length, target.depth) && doorReachesFire(tent, target);
  const pile = place(PILE_SIZE, PILE_SIZE, inRange);
  if (pile) {
    world.objects.set(keyOf(pile.i, pile.j), { ...newPile(), stalks: Math.floor(PILE_HOLDS / 2), settlement });
    rebuildOccupancy();
  }
  const larder = place(LARDER_SIZE, LARDER_SIZE, inRange);
  if (larder) {
    world.objects.set(keyOf(larder.i, larder.j), { ...newLarder(), potatoes: LARDER_HOLDS, settlement });
    rebuildOccupancy();
  }
}
