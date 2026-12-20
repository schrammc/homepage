// Newcomers: people come in from the dark to a camp that has a free bed and food to spare, and leave it again when
// the food runs out or their tent is taken down with no other bed free. A camp grows by food and room, not by
// building people: a campground is three beds, nothing more.
//
// Someone coming appears in the dark, COMES_FROM steps out from the camp's light (in the unknown where it can), with a
// small lantern (NEWCOMER_LIGHT in light.js), and walks to the free bed, which is kept for them meanwhile. Someone leaving walks out into the dark
// the same way and is gone. On the way either can be taken by lurkers (lurkers.js treats them like caravans, with a
// one strike enough), which on a walk this short is rare.

import { world, tileOf, walkable, newLooks, bedsOf, food, footprint } from './world.js?v=ASSET_VERSION';
import { lightAt, lit, LIGHT_TO_WORK_IN } from './light.js?v=ASSET_VERSION';
import { settlementRangeTiles } from './range.js?v=ASSET_VERSION';
import { findPath, waypoints, walkingDistances } from './paths.js?v=ASSET_VERSION';
import { doorSpots } from './people.js?v=ASSET_VERSION';

const NEWCOMER_SPEED = 0.0007;          // tiles per millisecond: a little slower than a worker, carrying their things
const COMES_FROM = [20, 30];            // steps from the camp's light
// Food to spare: a newcomer sets out only while the camp's stockpiles hold this many potatoes for each of its people,
// the newcomer counted. A person eats one every three minutes, so it is food for six minutes, and a full stockpile (15)
// is enough for seven people. (At 3 a head one stockpile held a camp at four.)
export const FOOD_PER_HEAD = 2;
// Seconds between one newcomer setting out for a camp and the next
const COMES_EVERY = [60, 120];
const UNSEEN = 128;                     // below this much seen, a tile counts as unknown (explored.js fades over 0–255)

const between = ([low, high]) => (low + world.random() * (high - low)) * 1000;

// The settlements with a campground
const settlements = () => [...new Set([...world.objects.values()].filter(object => object.type === 'tent').map(object => object.settlement))];

const doorOf = key => doorSpots(...tileOf(key), world.objects.get(key)?.turned).find(([a, b]) => walkable(a, b)) ?? null;

// The free beds in the settlement's campgrounds, other than `except`'s, each with a door to walk in by: [{ key, bed,
// door }], one per campground. A newcomer comes only to a lit one; someone whose tent went takes any.
function freeBeds(settlement, except = null, needsLight = true) {
  const found = [];
  for (const [key, object] of world.objects) {
    if (object.type !== 'tent' || object.settlement !== settlement || key === except) continue;
    const [i, j] = tileOf(key), [length, depth] = footprint(object);
    if (needsLight && !lit({ i, j, length, depth })) continue;
    const bed = object.beds.indexOf(null), door = doorOf(key);
    if (bed >= 0 && door) found.push({ key, bed, door });
  }
  return found;
}


// A tile in the dark COMES_FROM steps out from the settlement's light, in the unknown where there is one, or null
function darkSpot(settlement) {
  const range = [...settlementRangeTiles(settlement)];
  if (!range.length) return null;
  const { cost, reached } = walkingDistances(range, COMES_FROM[1]);
  const spots = reached.filter(key => cost[key] >= COMES_FROM[0] && lightAt(...tileOf(key)) < LIGHT_TO_WORK_IN);
  const unknown = spots.filter(key => world.seen[key] < UNSEEN);
  const from = unknown.length ? unknown : spots;
  return from.length ? tileOf(from[Math.floor(world.random() * from.length)]) : null;
}

// A path for a newcomer from where they stand to tile (i, j), through the dark or the light; false where there is none
function walkTo(newcomer, i, j) {
  const tiles = findPath(Math.floor(newcomer.i), Math.floor(newcomer.j), (a, b) => a === i && b === j, i, j);
  if (!tiles) return false;
  newcomer.path = waypoints(newcomer.i, newcomer.j, tiles);
  newcomer.path.push({ i: i + 0.5, j: j + 0.5 });
  return true;
}

const newcomer = (i, j, looks, settlement) => ({
  i, j, fromI: i, fromJ: j, path: [], ...looks, settlement, tent: null, bed: null, leaving: false, safeUntil: 0, phase: world.random() * 100,
});

// Someone sets out for a free bed of the settlement, the first there is a way to (a door can open into a pocket
// closed off by other buildings), if there is one
function sendNewcomer(settlement) {
  const beds = freeBeds(settlement), spot = beds.length && darkSpot(settlement);
  if (!spot) return false;
  const walker = newcomer(spot[0] + 0.5, spot[1] + 0.5, {}, settlement);
  const bed = beds.find(free => walkTo(walker, ...free.door));
  if (!bed) return false;
  const looks = newLooks();
  Object.assign(walker, looks);
  walker.tent = bed.key; walker.bed = bed.bed;
  world.objects.get(bed.key).beds[bed.bed] = { ...looks, arriving: true };
  world.newcomers.push(walker);
  world.lightChanges++;
  return true;
}

// Someone leaves (`why`: 'hungry', or 'room' when their tent went and no bed was free): their bed is free, and they
// walk out from (i, j) into the dark and are gone
function sendAway(settlement, looks, i, j, why) {
  world.tally.left++;
  world.fallen.push({ type: 'left', settlement, i, j, why });
  const spot = darkSpot(settlement);
  if (!spot) return;
  const walker = newcomer(i, j, { hair: looks.hair, skin: looks.skin, shirt: looks.shirt }, settlement);
  walker.leaving = true;
  if (!walkTo(walker, ...spot)) return;
  world.newcomers.push(walker);
  world.lightChanges++;
}

// Where a resident of bed `bed` in tent `key` is: outside (and taken out of the people), or at the tent's door
function whereIs(key, bed) {
  const person = world.people.find(other => other.tent === key && other.bed === bed);
  if (person) {
    world.people.splice(world.people.indexOf(person), 1);
    return [person.i, person.j];
  }
  const door = doorOf(key) ?? tileOf(key);
  return [door[0] + 0.5, door[1] + 0.5];
}

// One of the tent's residents leaves, the last bed first (the hungry go one at a time, see simulation.js)
export function leaveOne(key) {
  const tent = world.objects.get(key);
  const bed = tent.beds.findLastIndex(resident => resident && !resident.arriving);
  if (bed < 0) return false;
  const looks = tent.beds[bed];
  tent.beds[bed] = null;
  sendAway(tent.settlement, looks, ...whereIs(key, bed), 'hungry');
  return true;
}

// The tent is going (taken down, or brought down by lurkers): its residents move into free beds of their settlement
// first, and leave only if there are none. With `insideLost`, those inside are lost with it instead. Newcomers on
// their way to it turn to another free bed, or back into the dark.
export function rehome(key, insideLost = false) {
  const tent = world.objects.get(key);
  tent.beds.forEach((resident, bed) => {
    if (!resident) return;
    tent.beds[bed] = null;
    const walker = world.newcomers.find(other => other.tent === key && other.bed === bed && !other.leaving);
    const person = world.people.find(other => other.tent === key && other.bed === bed);
    if (insideLost && !walker && !person) { world.tally.peopleLost++; return; }
    const others = freeBeds(tent.settlement, key, false);
    if (walker) {
      const other = others.find(free => walkTo(walker, ...free.door));
      if (other) {
        walker.tent = other.key; walker.bed = other.bed;
        world.objects.get(other.key).beds[other.bed] = resident;
        return;
      }
      world.newcomers.splice(world.newcomers.indexOf(walker), 1);
      sendAway(tent.settlement, resident, walker.i, walker.j, 'room');
      return;
    }
    const other = others[0];
    if (other) {
      world.objects.get(other.key).beds[other.bed] = resident;
      if (person) { person.tent = other.key; person.bed = other.bed; }
      return;
    }
    sendAway(tent.settlement, resident, ...whereIs(key, bed), 'room');
  });
}

// Three residents of the settlement set out with an exploration party: their looks, or null if it hasn't three
export function takeResidents(settlement, count) {
  if (bedsOf(settlement).settled < count) return null;
  const taken = [];
  for (const [key, object] of world.objects) {
    if (object.type !== 'tent' || object.settlement !== settlement) continue;
    for (let bed = object.beds.length - 1; bed >= 0 && taken.length < count; bed--) {
      const resident = object.beds[bed];
      if (!resident || resident.arriving) continue;
      object.beds[bed] = null;
      whereIs(key, bed);
      taken.push({ hair: resident.hair, skin: resident.skin, shirt: resident.shirt });
    }
  }
  return taken;
}

// Once a step: newcomers walk on; a settlement with a free bed and food to spare takes in the next when it is due
export function updateNewcomers(delta) {
  for (const walker of [...world.newcomers]) {
    walker.fromI = walker.i; walker.fromJ = walker.j;
    const tileI = Math.floor(walker.i), tileJ = Math.floor(walker.j);
    let distance = NEWCOMER_SPEED * delta;
    while (walker.path.length) {
      const target = walker.path[0], di = target.i - walker.i, dj = target.j - walker.j, left = Math.hypot(di, dj);
      if (left > distance) { walker.i += di / left * distance; walker.j += dj / left * distance; break; }
      walker.i = target.i; walker.j = target.j; distance -= left;
      walker.path.shift();
    }
    if (Math.floor(walker.i) !== tileI || Math.floor(walker.j) !== tileJ) world.lightChanges++;
    if (walker.path.length) continue;
    // Arrived: out in the dark and gone, or home in the bed kept for them
    world.newcomers.splice(world.newcomers.indexOf(walker), 1);
    world.lightChanges++;
    if (walker.leaving) continue;
    const resident = world.objects.get(walker.tent)?.beds[walker.bed];
    if (resident?.arriving) {
      delete resident.arriving;
      world.tally.came++;
      world.fallen.push({ type: 'came', settlement: walker.settlement, i: walker.i, j: walker.j });
    }
  }
  for (const settlement of settlements()) {
    const due = world.newcomerDue[settlement];
    if (due === undefined) { world.newcomerDue[settlement] = world.time + between(COMES_EVERY); continue; }
    if (world.time < due || world.newcomers.some(walker => walker.settlement === settlement && !walker.leaving)) continue;
    const { settled, arriving } = bedsOf(settlement);
    // Not yet: look again in a few seconds rather than every step
    if (food(settlement) < FOOD_PER_HEAD * (settled + arriving + 1) || !sendNewcomer(settlement)) { world.newcomerDue[settlement] = world.time + 5000; continue; }
    world.newcomerDue[settlement] = world.time + between(COMES_EVERY);
  }
}

// A newcomer taken by lurkers on the way: the bed kept for them is free again
export function newcomerTaken(walker) {
  world.newcomers.splice(world.newcomers.indexOf(walker), 1);
  world.tally.newcomersTaken++;
  world.lightChanges++;
  const tent = walker.leaving ? null : world.objects.get(walker.tent);
  if (tent?.beds[walker.bed]?.arriving) tent.beds[walker.bed] = null;
}

// Whether the game can still go on: someone lives in a camp or is on the way to one, a party is out, or a camp could
// still take someone in (a free lit bed and food to spare: nobody eats in an empty camp, so it waits for the
// next newcomer until its light goes out or the lurkers eat its potatoes). Caravans don't count: they bring nobody.
export function anyoneLeft() {
  if (world.parties.length || world.newcomers.some(walker => !walker.leaving)) return true;
  return settlements().some(settlement => {
    const { settled, arriving } = bedsOf(settlement);
    return settled + arriving > 0 || (food(settlement) >= FOOD_PER_HEAD && freeBeds(settlement).length > 0);
  });
}
