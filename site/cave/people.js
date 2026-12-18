// The people: up to three per tent, who come out while it is lit, work for the tent and go home in the dark.
// Everyone is a worker for now, with one short priority list (chooseTask): deliver what you carry, harvest
// stalks for the fires, fetch from a stockpile, dig up and plant the fields, harvest for a stockpile, wander.
// Where they may go is the tent's range (range.js).

import { world, TENT_LENGTH, TENT_DEPTH, CROPS, keyOf, tileOf, footprint, walkable, redrawObject, fires, roomIn, toClear } from './world.js?v=ASSET_VERSION';
import { lightAt, lit, fieldLight, LIGHT_TO_WORK_IN, GRASS_GROWS_ABOVE } from './light.js?v=ASSET_VERSION';
import { findPath, waypoints } from './paths.js?v=ASSET_VERSION';
import { inWorkRange, footprintInRange } from './range.js?v=ASSET_VERSION';

// ---------- Coming and going ----------

const PEOPLE_PER_TENT = 3, WALKING_SPEED = 0.0009;  // tiles per millisecond
const hairColors = ['#3b2a22', '#6b4a2a', '#2a2a2e', '#8a6a3a'];
const skinColors = ['#e8b48e', '#c48e6a', '#8a5e44'];
const shirtColors = ['#3b4c5c', '#6a3b36', '#4c5c3b', '#5a4a6a', '#7a6a3a'];
const pick = list => list[Math.floor(world.random() * list.length)];

// The open tile in front of the tent's entrance, or any open tile next to the tent
// Where a tent's people come out, in order of preference: the first of these that is open
export const doorSpots = (i, j) => [[i + TENT_LENGTH, j + 1], [i + TENT_LENGTH, j], [i + 1, j + TENT_DEPTH], [i + 1, j - 1], [i - 1, j]];
function doorOf(anchor) {
  return doorSpots(...tileOf(anchor)).find(([a, b]) => walkable(a, b)) ?? null;
}

// Set someone on the way to the nearest tile where isGoal holds, ending at `end` if given (a point in
// the goal tile) or else in the middle of it. Returns false, and changes nothing, if there is no way.
// Work and wandering keep to the light: a path through the dark would send its walker home halfway.
// The same tiles and threshold as the turn-back rule in updatePeople, so the two never disagree.
// They also keep to the tent's range, where everything they work on is anyway: a search that finds nothing
// then gives up after the range (a few hundred tiles) instead of the whole lit cave.
const inLight = (i, j) => walkable(i, j) && lightAt(i, j) >= LIGHT_TO_WORK_IN;
const atWork = person => (i, j) => inLight(i, j) && inWorkRange(person.tent, i, j);

function walkTo(person, isGoal, towardI, towardJ, end, passable = atWork(person)) {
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
// to a stockpile, and only below it are stalks fetched back from one
const WELL_FED = 0.75;
const FETCH_AT_ONCE = 4;          // stalks taken from a stockpile in one go, at most
const HARVEST_MILLISECONDS = 1500, FEED_MILLISECONDS = 800, STORE_MILLISECONDS = 800, FIELD_MILLISECONDS = 2500;

const nearTent = (person, i, j) => inWorkRange(person.tent, i, j);

// Whole stalks that still fit into a fire
const roomInFire = fire => Math.floor((1 - fire.fuel) / FUEL_PER_STALK + 1e-9);

const settlementOfPerson = person => world.objects.get(person.tent)?.settlement;

// The fires of this person's settlement within its range, each with the fuel it will have once the stalks already
// on their way have arrived (`fuel` stays what it has now): those carried to it by someone on the way, and those
// about to be harvested or fetched by others of the settlement, given to the hungriest fires first, as that is
// where they will go. So when one worker is on the way with enough to fill a fire, nobody else sets out for it.
// (Ten workers used to carry stalks to the same low fire at once, and most carried them on elsewhere.)
function settlementFires(person) {
  const settlement = settlementOfPerson(person);
  const list = fires().filter(fire => fire.settlement === settlement && nearTent(person, fire.i, fire.j));
  const carried = new Map();
  let coming = 0;
  for (const other of world.people) {
    if (other === person || settlementOfPerson(other) !== settlement) continue;
    if ((other.task === 'feed' || other.task === 'feeding') && other.fire !== null) carried.set(other.fire, (carried.get(other.fire) ?? 0) + other.carrying);
    else if (other.task === 'harvest' || other.task === 'harvesting') coming += other.patch?.dots.length ?? 0;
    else if (other.task === 'fetch' || other.task === 'fetching') coming += FETCH_AT_ONCE;
  }
  for (const fire of list) fire.expected = Math.min(1, fire.fuel + (carried.get(fire.key) ?? 0) * FUEL_PER_STALK);
  for (const fire of [...list].sort((a, b) => a.expected - b.expected)) {
    const given = Math.min(coming, roomInFire({ fuel: fire.expected }));
    fire.expected += given * FUEL_PER_STALK; coming -= given;
  }
  return list;
}

// The fires of this person's settlement within its range that still have room for a stalk once what is on its way
// has arrived, hungriest first
function firesToFeed(person) {
  return settlementFires(person).filter(fire => roomInFire({ fuel: fire.expected }) > 0).sort((a, b) => a.expected - b.expected);
}

// Whether every fire of the settlement in range burns at full reach with fuel to spare, counting what is on its way:
// then stalks go to a stockpile
function allFiresWellFed(person) {
  return settlementFires(person).every(fire => fire.expected >= WELL_FED);
}

// The objects of a type (stockpiles, fields) of the person's settlement that its range reaches, any tile
// of them, and for which wanted(object, i, j) holds: { key, i, j, length, depth, object }
function placesNear(person, type, wanted = () => true) {
  const found = [], settlement = settlementOfPerson(person);
  for (const [key, object] of world.objects) {
    if (object.type !== type || object.settlement !== settlement) continue;
    const [i, j] = tileOf(key), [length, depth] = footprint(object);
    if (wanted(object, i, j) && footprintInRange(person.tent, i, j, length, depth)) found.push({ key, i, j, length, depth, object });
  }
  return found;
}
// What others are already carrying to a stockpile, or are on the way to take from it: a store that will
// be full (or empty) once they are done isn't one more worker's goal
function onTheWay(person, key) {
  let bringing = 0, taking = 0;
  for (const other of world.people) {
    if (other === person || other.store !== key) continue;
    if (other.task === 'store' || other.task === 'storing') bringing += other.carrying;
    if (other.task === 'fetch' || other.task === 'fetching' || other.task === 'clear' || other.task === 'clearing') taking += FETCH_AT_ONCE;
  }
  return { bringing, taking };
}
// Room left in a stockpile for goods of a kind once what is carried there has arrived (none if it doesn't take
// them), and what is left of a kind in a pile once those on the way to it have taken theirs
const roomLeft = (person, store, i, j, kind) => roomIn(store, kind) - onTheWay(person, keyOf(i, j)).bringing;
const left = (person, pile, i, j, kind) => pile[kind] - onTheWay(person, keyOf(i, j)).taking;
const hasRoom = (person, kind) => (store, i, j) => roomLeft(person, store, i, j, kind) > 0;

// How many of what others of the settlement are about to harvest (stalks) or dig up (potatoes) will need a place
function aboutTo(person, tasks, amountOf) {
  const settlement = settlementOfPerson(person);
  let amount = 0;
  for (const other of world.people) if (other !== person && tasks.includes(other.task) && settlementOfPerson(other) === settlement) amount += amountOf(other);
  return amount;
}
// The room left for goods of a kind in the settlement's stockpiles within reach, once what is carried there and
// what others are about to bring in (harvest, dig up or clear out of another pile) has arrived
function storeRoomAfterOthers(person, kind) {
  const room = placesNear(person, 'pile').reduce((sum, place) => sum + Math.max(0, roomLeft(person, place.object, place.i, place.j, kind)), 0);
  const coming = (kind === 'stalks' ? aboutTo(person, ['harvest', 'harvesting'], other => other.patch?.dots.length ?? 0)
    : aboutTo(person, ['dig', 'digging'], () => CROPS.potato.harvest))
    + aboutTo(person, ['clear', 'clearing'], other => (toClear(world.objects.get(other.store) ?? {}) === kind ? FETCH_AT_ONCE : 0));
  return room - coming;
}

// A lit tile next to any of these footprints ({ i, j, length, depth }), for walking to
function besideAny(places) {
  return (i, j) => lightAt(i, j) >= LIGHT_TO_WORK_IN && places.some(place =>
    i >= place.i - 1 && i <= place.i + place.length && j >= place.j - 1 && j <= place.j + place.depth
    && !(i >= place.i && i < place.i + place.length && j >= place.j && j < place.j + place.depth));
}

// Walk to whichever of these places is nearest, to stand beside it. Returns the key of the one the path ends
// beside, or null if none can be reached.
function walkBeside(person, places) {
  if (!places.length || !walkTo(person, besideAny(places))) return null;
  const [last] = person.path.slice(-1), i = Math.floor(last.i), j = Math.floor(last.j);
  return places.find(place => besideAny([place])(i, j)).key;
}

// Take what you carry somewhere: to the nearest stockpile for stalks with room when every fire near the tent is well
// fed, otherwise to the hungriest fire that can be reached in the light. A fire that is out can be fed too,
// from the light of another one: a network of fires holds itself up.
function deliver(person) {
  const store = person.load === 'potatoes' ? walkBeside(person, placesNear(person, 'pile', hasRoom(person, 'potatoes')))
    : allFiresWellFed(person) ? walkBeside(person, placesNear(person, 'pile', hasRoom(person, 'stalks'))) : null;
  if (store !== null) { person.task = 'store'; person.store = store; return true; }
  if (person.load === 'potatoes') return false;
  for (const fire of firesToFeed(person)) {
    if (walkTo(person, besideAny([{ i: fire.i, j: fire.j, length: 1, depth: 1 }]), fire.i, fire.j)) { person.task = 'feed'; person.fire = fire.key; return true; }
  }
  return false;
}

// Go to the nearest ripe, lit bed near the tent that nobody else is already on the way to: for the fires
// when one near the tent wants fuel, otherwise for a stockpile there with room
function harvest(person, forFires) {
  const needed = forFires ? firesToFeed(person).some(fire => fire.expected < FIRE_WANTS_FUEL_BELOW) : storeRoomAfterOthers(person, 'stalks') > 0;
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

// Nothing ripe to harvest, but a fire near the tent has dropped below its reserve: fetch stalks from a stockpile
function fetchFromPile(person) {
  if (allFiresWellFed(person)) return false;
  const store = walkBeside(person, placesNear(person, 'pile', (pile, i, j) => left(person, pile, i, j, 'stalks') > 0));
  if (store === null) return false;
  person.task = 'fetch'; person.store = store;
  return true;
}

// A stockpile switched to another kind still holds goods of the old one: carry them out, a few at a time, as long as
// another pile in reach takes them (the delivery then finds it, like any other load)
function clear(person) {
  const store = walkBeside(person, placesNear(person, 'pile', (pile, i, j) => {
    const kind = toClear(pile);
    return kind !== null && left(person, pile, i, j, kind) > 0 && storeRoomAfterOthers(person, kind) > 0;
  }));
  if (store === null) return false;
  person.task = 'clear'; person.store = store;
  return true;
}

// The fields someone is already on the way to or working on, to plant or to dig
const fieldsTaken = () => new Set(world.people.filter(other => other.field !== undefined && other.field !== null).map(other => other.field));

// A ripe field near the tent, when a stockpile for potatoes there has room: dig up the crop and bring it in
function dig(person) {
  if (storeRoomAfterOthers(person, 'potatoes') <= 0) return false;
  return goToField(person, field => field.planted && field.growth === 1, 'dig');
}

// A bare field near the tent, in light enough for a crop to grow: plant it. The seed potatoes come from
// the last harvest, so planting costs nothing.
function plant(person) {
  return goToField(person, (field, i, j) => !field.planted && fieldLight(i, j) >= GRASS_GROWS_ABOVE, 'plant');
}

function goToField(person, wanted, task) {
  const taken = fieldsTaken();
  const field = walkBeside(person, placesNear(person, 'field', (object, i, j) => !taken.has(keyOf(i, j)) && wanted(object, i, j)));
  if (field === null) return false;
  person.task = task; person.field = field;
  return true;
}

// The tasks in which someone stands and works for a moment, then finishWork does the work
export const WORKING = new Set(['harvesting', 'feeding', 'storing', 'fetching', 'clearing', 'digging', 'planting']);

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
      // Only what fits goes in; the rest stays in the arms for the next delivery, to another fire or a stockpile.
      // (Whole bundles used to go in, and 30-40 % of a surplus was lost overfilling fires.)
      const fits = Math.min(person.carrying, roomInFire(fire));
      world.tally.burned += fits;
      fire.fuel = Math.min(1, fire.fuel + fits * FUEL_PER_STALK);
      person.carrying -= fits;
      if (fits) world.lightChanges++;  // the light grows again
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
  // A stockpile is drawn into the static layer, so redrawn when what it holds changes
  const store = world.objects.get(person.store);
  if (store?.type === 'pile' && person.task === 'storing') {
    // What doesn't fit stays in the arms, for the next delivery
    const kind = person.load, moved = Math.min(person.carrying, roomIn(store, kind));
    store[kind] += moved;
    person.carrying -= moved;
    if (kind === 'stalks') world.tally.stored += moved;
    redrawObject(person.store);
  }
  if (store?.type === 'pile' && person.task === 'fetching') {
    // Fetching takes only what the hungriest fire can take, or the rest would be carried back again
    const hungriest = firesToFeed(person)[0];
    const wanted = Math.min(FETCH_AT_ONCE, hungriest ? roomInFire({ fuel: hungriest.expected }) : 0);
    const moved = Math.min(store.stalks, wanted);
    store.stalks -= moved;
    person.carrying += moved;
    world.tally.fetched += moved;
    if (person.carrying) person.load = 'stalks';
    redrawObject(person.store);
  }
  if (store?.type === 'pile' && person.task === 'clearing') {
    const kind = toClear(store);
    if (kind) {
      const moved = Math.min(store[kind], FETCH_AT_ONCE);
      store[kind] -= moved;
      person.carrying = moved; person.load = kind;
      redrawObject(person.store);
    }
  }
  if (!person.carrying) person.load = null;
  person.task = null; person.patch = null; person.fire = null; person.store = null; person.field = null;
}

// Something to do, in this order: deliver what you carry; harvest stalks if a fire needs them; fetch from a
// stockpile if a fire needs stalks and nothing is ripe; dig up a ripe field; plant a bare one; harvest stalks
// for a stockpile with room; or else wander to a lit, open spot near the tent, at most a short walk away.
// The fires come first, as without light nothing else works; then food; the stock of stalks last.
function chooseTask(person) {
  if (person.carrying && deliver(person)) return;
  if (!person.carrying && (harvest(person, true) || fetchFromPile(person) || dig(person) || plant(person) || clear(person) || harvest(person, false))) return;
  const [ti, tj] = tileOf(person.tent);
  for (let tries = 0; tries < 8; tries++) {
    const i = Math.floor(ti + 1 - 4 + world.random() * 9), j = Math.floor(tj + 0.5 - 4 + world.random() * 9);
    // Not to stand about on a field: people walk across one, they don't loiter in the crop
    if (!walkable(i, j) || world.occupied.has(keyOf(i, j)) || lightAt(i, j) < 0.3) continue;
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
  if (person.task === 'store') { person.task = 'storing'; person.wait = STORE_MILLISECONDS; return true; }
  if (person.task === 'fetch') { person.task = 'fetching'; person.wait = STORE_MILLISECONDS; return true; }
  if (person.task === 'clear') { person.task = 'clearing'; person.wait = STORE_MILLISECONDS; return true; }
  if (person.task === 'dig') { person.task = 'digging'; person.wait = FIELD_MILLISECONDS; return true; }
  if (person.task === 'plant') { person.task = 'planting'; person.wait = FIELD_MILLISECONDS; return true; }
  person.task = null;
  person.wait = 1500 + world.random() * 4500;
  return true;
}

export function updatePeople(delta) {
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
      path: [], task: null, wait: 800 + world.random() * 1500, carrying: 0, load: null, store: null, field: null,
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

