// What happens on its own: grass grows in the light and dies in the dark, and people
// come out of lit tents, wander in the light and go home when it gets dark.
//
// The simulation advances in fixed steps of STEP milliseconds, whatever the display's
// frame rate, so rules and their numbers behave the same on every machine and a game
// can be paused, sped up or replayed. The renderer interpolates between steps.

import { world, MAP, FLOOR, TENT_LENGTH, TENT_DEPTH, FIRE_BURNS_SECONDS, hash, keyOf, tileOf, walkable } from './world.js?v=ASSET_VERSION';
import { lightAt, lit, fireStrength } from './light.js?v=ASSET_VERSION';
import { findPath, waypoints } from './paths.js?v=ASSET_VERSION';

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

// Set someone on the way to the nearest tile where isGoal holds, ending at `end` if given (a point in
// the goal tile) or else in the middle of it. Returns false, and changes nothing, if there is no way.
function walkTo(person, isGoal, towardI, towardJ, end) {
  const tiles = findPath(Math.floor(person.i), Math.floor(person.j), isGoal, towardI, towardJ);
  if (!tiles) return false;
  const [goalI, goalJ] = tiles.length ? tiles[tiles.length - 1] : [Math.floor(person.i), Math.floor(person.j)];
  person.path = waypoints(person.i, person.j, tiles);
  const last = end ?? { i: goalI + 0.5, j: goalJ + 0.5 };
  if (person.path.length) person.path[person.path.length - 1] = last; else person.path.push(last);
  return true;
}

function goHome(person) {
  const door = doorOf(person.tent);
  if (!door) return false;
  // Rather a straight line home than standing outside in the dark
  if (!walkTo(person, (i, j) => i === door[0] && j === door[1], door[0], door[1])) person.path = [{ i: door[0] + 0.5, j: door[1] + 0.5 }];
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

// Something to do: for now, wander to a lit, open spot near the tent, at most a short walk away
function chooseTask(person) {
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
    if (world.time < object.nextSpawn || world.people.filter(person => person.tent === key).length >= PEOPLE_PER_TENT || !lit(tent)) continue;
    object.nextSpawn = world.time + 8000 + world.random() * 8000;
    const door = doorOf(key);
    if (!door) continue;
    world.people.push({
      tent: key, i: door[0] + 0.5, j: door[1] + 0.5, fromI: door[0] + 0.5, fromJ: door[1] + 0.5,
      path: [], task: null, wait: 800 + world.random() * 1500,
      hair: pick(hairColors), skin: pick(skinColors), shirt: pick(shirtColors),
    });
  }
  world.people = world.people.filter(person => {
    if (world.objects.get(person.tent)?.type !== 'tent') return false;  // the tent is gone, and its people with it
    // In the dark, head home and go inside
    if (person.task !== 'home' && lightAt(person.i - 0.5, person.j - 0.5) < 0.2 && !goHome(person)) return false;
    if (person.wait > 0) { person.wait -= delta; return true; }
    if (person.path.length) return walkAlong(person, WALKING_SPEED * delta) ? arrive(person) : true;
    chooseTask(person);
    return true;
  });
}
