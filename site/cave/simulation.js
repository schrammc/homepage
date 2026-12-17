// What happens on its own: grass grows in the light and dies in the dark, and people
// come out of lit tents, wander in the light and go home when it gets dark.
//
// The simulation advances in fixed steps of STEP milliseconds, whatever the display's
// frame rate, so rules and their numbers behave the same on every machine and a game
// can be paused, sped up or replayed. The renderer interpolates between steps.

import { world, MAP, FLOOR, TENT_LENGTH, TENT_DEPTH, FIRE_BURNS_SECONDS, hash, keyOf, tileOf, walkable } from './world.js?v=ASSET_VERSION';
import { lightAt, lit, fireStrength } from './light.js?v=ASSET_VERSION';

export const STEP = 100;               // milliseconds: ten steps a second
const GRASS_EVERY = 10;                // steps: grass grows once a second

// One step of the simulation. Returns the keys of tiles whose look changed, for the renderer to repaint.
export function step() {
  world.time += STEP;
  burnFires(STEP / 1000);
  updatePeople(STEP);
  updateMushrooms(STEP / 1000);
  return Math.round(world.time / STEP) % GRASS_EVERY === 0 ? growGrass(STEP * GRASS_EVERY / 1000) : [];
}

// ---------- Fires burn down ----------

function burnFires(seconds) {
  for (const object of world.objects.values()) {
    if (object.type !== 'fire' || object.fuel <= 0) continue;
    const before = fireStrength(object.fuel);
    object.fuel = Math.max(0, object.fuel - seconds / FIRE_BURNS_SECONDS);
    if (fireStrength(object.fuel) !== before) world.changes++;  // the light has moved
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

function updateMushrooms(seconds) {
  for (const patch of world.fungus) {
    const light = lightAt(patch.i, patch.j);
    if (world.occupied.has(keyOf(patch.i, patch.j)) || light < MUSHROOMS_REVERT_BELOW) {
      patch.green = Math.max(0, patch.green - seconds / TURNING_SECONDS);
      patch.stalks = Math.max(0, patch.stalks - seconds / STALKS_WITHER_SECONDS);
    } else if (light >= MUSHROOMS_TURN_ABOVE) {
      patch.green = Math.min(1, patch.green + seconds / TURNING_SECONDS);
      // Stalks only start once the patch has turned, each patch at its own pace
      const pace = 0.75 + 0.5 * hash(patch.i, patch.j, world.seed + 78);
      if (patch.green === 1) patch.stalks = Math.min(1, patch.stalks + pace * seconds / STALKS_GROW_SECONDS);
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

function clearPath(i0, j0, i1, j1) {
  const steps = Math.ceil(Math.hypot(i1 - i0, j1 - j0) * 3);
  for (let k = 1; k <= steps; k++) {
    if (!walkable(Math.floor(i0 + (i1 - i0) * k / steps), Math.floor(j0 + (j1 - j0) * k / steps))) return false;
  }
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
    if (world.time < object.nextSpawn || world.people.filter(person => person.tent === key).length >= PEOPLE_PER_TENT || !lit(tent)) continue;
    object.nextSpawn = world.time + 8000 + world.random() * 8000;
    const door = doorOf(key);
    if (!door) continue;
    world.people.push({
      tent: key, i: door[0] + 0.5, j: door[1] + 0.5, fromI: door[0] + 0.5, fromJ: door[1] + 0.5,
      target: null, wait: 800 + world.random() * 1500,
      hair: pick(hairColors), skin: pick(skinColors), shirt: pick(shirtColors),
    });
  }
  world.people = world.people.filter(person => {
    if (world.objects.get(person.tent)?.type !== 'tent') return false;  // the tent is gone, and its people with it
    const [ti, tj] = tileOf(person.tent);
    // In the dark, head home and go inside
    if (lightAt(person.i - 0.5, person.j - 0.5) < 0.2 && !person.goingHome) {
      const door = doorOf(person.tent);
      if (!door) return false;
      person.target = { i: door[0] + 0.5, j: door[1] + 0.5 }; person.goingHome = true; person.wait = 0;
    }
    if (person.wait > 0) { person.wait -= delta; return true; }
    if (!person.target) {
      // Wander to a lit, open spot near the tent
      for (let tries = 0; tries < 8; tries++) {
        const i = Math.floor(ti + 1 - 4 + world.random() * 9), j = Math.floor(tj + 0.5 - 4 + world.random() * 9);
        if (!walkable(i, j) || lightAt(i, j) < 0.3 || !clearPath(person.i, person.j, i + 0.5, j + 0.5)) continue;
        person.target = { i: i + 0.2 + world.random() * 0.6, j: j + 0.2 + world.random() * 0.6 };
        break;
      }
      if (!person.target) person.wait = 1500;
      return true;
    }
    const di = person.target.i - person.i, dj = person.target.j - person.j, distance = Math.hypot(di, dj);
    const step = WALKING_SPEED * delta;
    if (distance <= step) {
      person.i = person.target.i; person.j = person.target.j; person.target = null;
      if (person.goingHome) return false;  // inside the tent again
      person.wait = 1500 + world.random() * 4500;
    } else {
      person.i += di / distance * step; person.j += dj / distance * step;
    }
    return true;
  });
}
