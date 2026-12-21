// The people: the residents of the campgrounds (three beds each, see newcomers.js for how they come and go), who come
// out while their tent is lit, work for their camp and go home in the dark. Inside they aren't simulated; their bed
// keeps who they are.
// Everyone is a worker for now, with one short priority list (chooseTask): deliver what you carry, harvest
// stalks for the fires, fetch stalks or coal from a stockpile for the fires and braziers, dig up and plant the fields,
// carry iron, coal and wares, work in a mine or forge crew, harvest for a stockpile, wander.
// Where they may go is their settlement's range, its light (range.js).

import { world, TENT_LENGTH, TENT_DEPTH, CROPS, keyOf, tileOf, footprint, walkable, redrawObject, fires, roomIn, toClear, MINE_HOLDS, FORGE_HOLDS, FORGE_HOLDS_IRON, FORGE_HOLDS_COAL, COAL_PER_PIECE, FORGE_MAKES, IRON_PER_PIECE } from './world.ts';
import { lightAt, lit, fieldLight, LIGHT_TO_WORK_IN, GRASS_GROWS_ABOVE } from './light.ts';
import { findPath, waypoints } from './paths.ts';
import { inWorkRange, footprintInRange } from './range.ts';
import type { Looks, TileKey, Goods, Patch, Building, BuildingType, Footprint, FireSpot, Field, Pile, Mine, Forge, MineYields, ForgeMakes } from './world.ts';
import type { Waypoint, Passable } from './paths.ts';

export type Task = 'home' | 'wander' | 'feed' | 'feeding' | 'harvest' | 'harvesting' | 'store' | 'storing' | 'fetch'
  | 'fetching' | 'stoke' | 'stoking' | 'clear' | 'clearing' | 'dig' | 'digging' | 'plant' | 'planting' | 'haul'
  | 'hauling' | 'supply' | 'supplying' | 'bring' | 'bringing' | 'crew' | 'manning' | 'return' | 'returning';
// A resident out of their tent: where they are and are going, what they are doing and what they carry
export interface Person extends Looks {
  tent: TileKey; bed: number;
  i: number; j: number; fromI: number; fromJ: number; path: Waypoint[];
  task: Task | null; wait: number;
  carrying: number; load: Goods | null;
  patch?: Patch | null; fire?: TileKey | null; store: TileKey | null; field: TileKey | null; station: TileKey | null;
  // Where the goods they hold came from, to take them back there if they can go nowhere else
  from: TileKey | null;
  stuck: { kind: Goods | null; until: number } | null;
}

// ---------- Coming and going ----------

const WALKING_SPEED = 0.0009;  // tiles per millisecond

// The open tile in front of the tent's entrance, or any open tile next to the tent
// Where a tent's people come out, in order of preference: the first of these that is open
// (a turned campground's, mirrored across the diagonal like its tents)
const DOOR_OFFSETS: [number, number][] = [[TENT_LENGTH, 1], [TENT_LENGTH, 0], [1, TENT_DEPTH], [1, -1], [-1, 0]];
export const doorSpots = (i: number, j: number, turned = false): [number, number][] => DOOR_OFFSETS.map(([a, b]) => (turned ? [i + b, j + a] : [i + a, j + b]));
function doorOf(anchor: TileKey): [number, number] | null {
  // Only a campground is turned; anything else (or nothing) has its doors the plain way round, as with no `turned`
  const object = world.objects.get(anchor);
  return doorSpots(...tileOf(anchor), object?.type === 'tent' ? object.turned : undefined).find(([a, b]) => walkable(a, b)) ?? null;
}

// Set someone on the way to the nearest tile where isGoal holds, ending at `end` if given (a point in
// the goal tile) or else in the middle of it. Returns false, and changes nothing, if there is no way.
// Work and wandering keep to the light: a path through the dark would send its walker home halfway.
// The same tiles and threshold as the turn-back rule in updatePeople, so the two never disagree.
// They also keep to their settlement's range, where everything they work on is anyway: a search that finds nothing
// then gives up after the range (a few hundred tiles) instead of the whole lit cave.
const inLight = (i: number, j: number): boolean => walkable(i, j) && lightAt(i, j) >= LIGHT_TO_WORK_IN;
const atWork = (person: Person): Passable => (i, j) => inLight(i, j) && inWorkRange(person.tent, i, j);

function walkTo(person: Person, isGoal: (i: number, j: number) => boolean, towardI?: number, towardJ?: number, end?: Waypoint,
  passable: Passable = atWork(person)): boolean {
  const tiles = findPath(Math.floor(person.i), Math.floor(person.j), isGoal, towardI, towardJ, passable);
  if (!tiles) return false;
  const [goalI, goalJ] = tiles.length ? tiles[tiles.length - 1] : [Math.floor(person.i), Math.floor(person.j)];
  person.path = waypoints(person.i, person.j, tiles, passable);
  const last = end ?? { i: goalI + 0.5, j: goalJ + 0.5 };
  if (person.path.length) person.path[person.path.length - 1] = last; else person.path.push(last);
  return true;
}

function goHome(person: Person): boolean {
  const door = doorOf(person.tent);
  if (!door) return false;
  // Rather a straight line home than standing outside in the dark
  if (!walkTo(person, (i, j) => i === door[0] && j === door[1], door[0], door[1], undefined, walkable)) person.path = [{ i: door[0] + 0.5, j: door[1] + 0.5 }];
  person.task = 'home';
  person.wait = 0;
  return true;
}

// Move along the path. Returns true once the end is reached.
function walkAlong(person: Person, distance: number): boolean {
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

function pathLength(person: Person): number {
  let length = 0, from: Waypoint = person;
  for (const point of person.path) { length += Math.hypot(point.i - from.i, point.j - from.j); from = point; }
  return length;
}

// ---------- Work: harvest ripe stalks, carry them to the fires near the tent ----------

// Of a full fire: 10 stalks fill one, which burns 2.5 stalks a minute. An average bed (4 stalks every 90 s)
// gives 2.7 a minute, so one bed keeps one fire alive with a little to spare for building.
export const FUEL_PER_STALK = 0.1;
// Of a full brazier: 5 coal fill one, which burns about 0.17 coal a minute (BRAZIER_BURNS_SECONDS)
export const FUEL_PER_COAL = 0.2;
// What feeds what: stalks a fire, coal a brazier
type FireKind = FireSpot['kind'];
const FUEL_OF: Record<FireKind, Goods> = { fire: 'stalks', brazier: 'coal' };
const KIND_FED_BY: Partial<Record<Goods, FireKind>> = { stalks: 'fire', coal: 'brazier' };
const fuelPer = (kind: FireKind | undefined): number => (kind === 'brazier' ? FUEL_PER_COAL : FUEL_PER_STALK);
const FIRE_WANTS_FUEL_BELOW = 0.9;
// A fire at full reach (above half) with a reserve: when every fire near a tent is this well fed, stalks go
// to a stockpile, and only below it are stalks fetched back from one
const WELL_FED = 0.75;
const FETCH_AT_ONCE = 4;          // stalks taken from a stockpile in one go, at most
const HARVEST_MILLISECONDS = 1500, FEED_MILLISECONDS = 800, STORE_MILLISECONDS = 800, FIELD_MILLISECONDS = 2500;

const nearTent = (person: Person, i: number, j: number): boolean => inWorkRange(person.tent, i, j);

// Whole stalks that still fit into a fire, or whole coal into a brazier
const roomInFire = (fire: { fuel: number; kind?: FireKind }, kind = fire.kind): number => Math.floor((1 - fire.fuel) / fuelPer(kind) + 1e-9);

const settlementOfPerson = (person: Person): number | undefined => world.objects.get(person.tent)?.settlement;

// The fires of this person's settlement within its range, each with the fuel it will have once the stalks already
// on their way have arrived (`fuel` stays what it has now): those carried to it by someone on the way, and those
// about to be harvested or fetched by others of the settlement, given to the hungriest fires first, as that is
// where they will go. So when one worker is on the way with enough to fill a fire, nobody else sets out for it.
// (Ten workers used to carry stalks to the same low fire at once, and most carried them on elsewhere.)
// The same for the braziers (`kind` 'brazier') and the coal on its way to them.
// A fire (brazier) with the fuel it will have once what is on its way has arrived
interface FireToFeed extends FireSpot { expected: number }
function settlementFires(person: Person, kind: FireKind = 'fire'): FireToFeed[] {
  const settlement = settlementOfPerson(person), per = fuelPer(kind);
  const found = fires().filter(fire => fire.kind === kind && fire.settlement === settlement && nearTent(person, fire.i, fire.j));
  const carried = new Map<TileKey | null | undefined, number>();
  let coming = 0;
  for (const other of world.people) {
    if (other === person || settlementOfPerson(other) !== settlement) continue;
    if ((other.task === 'feed' || other.task === 'feeding') && other.fire !== null) carried.set(other.fire, (carried.get(other.fire) ?? 0) + other.carrying);
    else if (kind === 'fire' && (other.task === 'harvest' || other.task === 'harvesting')) coming += other.patch?.dots.length ?? 0;
    else if (kind === 'fire' && (other.task === 'fetch' || other.task === 'fetching')) coming += FETCH_AT_ONCE;
    else if (kind === 'brazier' && (other.task === 'stoke' || other.task === 'stoking')) coming += FETCH_AT_ONCE;
  }
  const list = found.map(fire => Object.assign(fire, { expected: Math.min(1, fire.fuel + (carried.get(fire.key) ?? 0) * per) }));
  for (const fire of [...list].sort((a, b) => a.expected - b.expected)) {
    const given = Math.min(coming, roomInFire({ fuel: fire.expected }, kind));
    fire.expected += given * per; coming -= given;
  }
  return list;
}

// The fires (or braziers) of this person's settlement within its range that still have room for a stalk (a coal) once
// what is on its way has arrived, hungriest first
function firesToFeed(person: Person, kind: FireKind = 'fire'): FireToFeed[] {
  return settlementFires(person, kind).filter(fire => roomInFire({ fuel: fire.expected }, kind) > 0).sort((a, b) => a.expected - b.expected);
}

// Whether every fire (brazier) of the settlement in range burns at full reach with fuel to spare, counting what is on
// its way: then stalks (coal) go to a stockpile
function allFiresWellFed(person: Person, kind: FireKind = 'fire'): boolean {
  return settlementFires(person, kind).every(fire => fire.expected >= WELL_FED);
}

// The objects of a type (stockpiles, fields) of the person's settlement that its range reaches, any tile
// of them, and for which wanted(object, i, j) holds: { key, i, j, length, depth, object }
type BuildingOf<T extends BuildingType> = Extract<Building, { type: T }>;
export interface Place<B extends Building = Building> extends Footprint { key: TileKey; object: B }
function placesNear<T extends BuildingType>(person: Person, type: T, wanted: (object: BuildingOf<T>, i: number, j: number) => boolean = () => true): Place<BuildingOf<T>>[] {
  const found: Place<BuildingOf<T>>[] = [], settlement = settlementOfPerson(person);
  for (const [key, entry] of world.objects) {
    if (entry.type !== type || entry.settlement !== settlement) continue;
    // Its type is T, checked just above
    const object = entry as BuildingOf<T>;
    const [i, j] = tileOf(key), [length, depth] = footprint(object);
    if (wanted(object, i, j) && footprintInRange(person.tent, i, j, length, depth)) found.push({ key, i, j, length, depth, object });
  }
  return found;
}
// What others are already carrying to a stockpile, or are on the way to take from it: a store that will
// be full (or empty) once they are done isn't one more worker's goal
const BRINGING: (Task | null)[] = ['store', 'storing', 'bring', 'bringing'];
const TAKING: (Task | null)[] = ['fetch', 'fetching', 'stoke', 'stoking', 'clear', 'clearing', 'haul', 'hauling', 'supply', 'supplying'];
// `kind`, if given, counts only what is carried of that kind (a forge takes iron and coal, and wants each apart)
function onTheWay(person: Person, key: TileKey, kind?: Goods): { bringing: number; taking: number } {
  let bringing = 0, taking = 0;
  for (const other of world.people) {
    if (other === person || other.store !== key) continue;
    if (BRINGING.includes(other.task) && (kind === undefined || other.load === kind)) bringing += other.carrying;
    if (TAKING.includes(other.task)) taking += FETCH_AT_ONCE;
  }
  return { bringing, taking };
}
// Room left in a stockpile for goods of a kind once what is carried there has arrived (none if it doesn't take
// them), and what is left of a kind in a pile once those on the way to it have taken theirs
const roomLeft = (person: Person, store: Building, i: number, j: number, kind: Goods): number => roomIn(store, kind) - onTheWay(person, keyOf(i, j)).bringing;
const left = (person: Person, pile: Pile, i: number, j: number, kind: Goods): number => pile[kind] - onTheWay(person, keyOf(i, j)).taking;
const hasRoom = (person: Person, kind: Goods) => (store: Pile, i: number, j: number): boolean => roomLeft(person, store, i, j, kind) > 0;

// How many of what others of the settlement are about to harvest (stalks) or dig up (potatoes) will need a place
function aboutTo(person: Person, tasks: (Task | null)[], amountOf: (other: Person) => number): number {
  const settlement = settlementOfPerson(person);
  let amount = 0;
  for (const other of world.people) if (other !== person && tasks.includes(other.task) && settlementOfPerson(other) === settlement) amount += amountOf(other);
  return amount;
}
// The room left for goods of a kind in the settlement's stockpiles within reach, once what is carried there and
// what others are about to bring in (harvest, dig up or clear out of another pile) has arrived
function storeRoomAfterOthers(person: Person, kind: Goods): number {
  const room = placesNear(person, 'pile').reduce((sum, place) => sum + Math.max(0, roomLeft(person, place.object, place.i, place.j, kind)), 0);
  const coming = (kind === 'stalks' ? aboutTo(person, ['harvest', 'harvesting'], other => other.patch?.dots.length ?? 0)
    : kind === 'potatoes' ? aboutTo(person, ['dig', 'digging'], () => CROPS.potato.harvest) : 0)
    + aboutTo(person, ['clear', 'clearing'], other => { const store = objectAt(other.store); return store && toClear(store) === kind ? FETCH_AT_ONCE : 0; })
    + aboutTo(person, ['haul', 'hauling'], other => { const store = objectAt(other.store); return store && outputOf(store) === kind ? FETCH_AT_ONCE : 0; });
  return room - coming;
}

// A lit tile next to any of these footprints ({ i, j, length, depth }), for walking to
function besideAny(places: Footprint[]): (i: number, j: number) => boolean {
  return (i, j) => lightAt(i, j) >= LIGHT_TO_WORK_IN && places.some(place =>
    i >= place.i - 1 && i <= place.i + place.length && j >= place.j - 1 && j <= place.j + place.depth
    && !(i >= place.i && i < place.i + place.length && j >= place.j && j < place.j + place.depth));
}

// Walk to whichever of these places is nearest, to stand beside it. Returns the key of the one the path ends
// beside, or null if none can be reached.
function walkBeside(person: Person, places: Place[]): TileKey | null {
  if (!places.length || !walkTo(person, besideAny(places))) return null;
  const [last] = person.path.slice(-1), i = Math.floor(last.i), j = Math.floor(last.j);
  // The path ends beside one of them, as that was its goal
  return places.find(place => besideAny([place])(i, j))!.key;
}

// Take what you carry somewhere: stalks to the hungriest fire that can be reached in the light, or to the nearest
// stockpile for stalks with room when every fire in the camp is well fed (or none can be reached); coal the same way
// to the braziers. A fire that is out can be fed too, from the light of another one: a network of fires holds itself up.
function deliver(person: Person): boolean {
  // Only someone carrying something delivers, and whoever carries something has a load
  const load = person.load!;
  // Iron goes to a forge in reach that wants it, before a stockpile
  if (load === 'iron' && bringToForge(person, 'iron')) return true;
  const kind = KIND_FED_BY[load];
  if (kind && !allFiresWellFed(person, kind) && feedFire(person, kind)) return true;
  // Coal to a forge only once the braziers are well fed: light comes before tools
  if (load === 'coal' && bringToForge(person, 'coal')) return true;
  const store = walkBeside(person, placesNear(person, 'pile', hasRoom(person, load)));
  if (store !== null) { person.task = 'store'; person.store = store; return true; }
  return kind ? feedFire(person, kind) : false;
}

// Walk to the hungriest fire (brazier) with room for what is carried, if one can be reached
function feedFire(person: Person, kind: FireKind): boolean {
  for (const fire of firesToFeed(person, kind)) {
    if (walkTo(person, besideAny([{ i: fire.i, j: fire.j, length: 1, depth: 1 }]), fire.i, fire.j)) { person.task = 'feed'; person.fire = fire.key; return true; }
  }
  return false;
}

// Go to the nearest ripe, lit bed near the tent that nobody else is already on the way to: for the fires
// when one near the tent wants fuel, otherwise for a stockpile there with room
function harvest(person: Person, forFires: boolean): boolean {
  const needed = forFires ? firesToFeed(person).some(fire => fire.expected < FIRE_WANTS_FUEL_BELOW) : storeRoomAfterOthers(person, 'stalks') > 0;
  if (!needed) return false;
  const taken = new Set(world.people.filter(other => other.task === 'harvest' || other.task === 'harvesting').map(other => other.patch));
  const ripe = new Map<TileKey, Patch>();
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
function fetchFromPile(person: Person): boolean {
  if (allFiresWellFed(person)) return false;
  const store = walkBeside(person, placesNear(person, 'pile', (pile, i, j) => left(person, pile, i, j, 'stalks') > 0));
  if (store === null) return false;
  person.task = 'fetch'; person.store = store;
  return true;
}

// A brazier in the camp has dropped below its reserve: fetch coal from a stockpile for it
function stoke(person: Person): boolean {
  if (allFiresWellFed(person, 'brazier')) return false;
  const store = walkBeside(person, placesNear(person, 'pile', (pile, i, j) => left(person, pile, i, j, 'coal') > 0));
  if (store === null) return false;
  person.task = 'stoke'; person.store = store;
  return true;
}

// A stockpile switched to another kind still holds goods of the old one: carry them out, a few at a time, as long as
// another pile in reach takes them (the delivery then finds it, like any other load)
function clear(person: Person): boolean {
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
function dig(person: Person): boolean {
  if (storeRoomAfterOthers(person, 'potatoes') <= 0) return false;
  return goToField(person, field => field.planted && field.growth === 1, 'dig');
}

// A bare field near the tent, in light enough for a crop to grow: plant it. The seed potatoes come from
// the last harvest, so planting costs nothing.
function plant(person: Person): boolean {
  return goToField(person, (field, i, j) => !field.planted && fieldLight(i, j) >= GRASS_GROWS_ABOVE, 'plant');
}

function goToField(person: Person, wanted: (field: Field, i: number, j: number) => boolean, task: Task): boolean {
  const taken = fieldsTaken();
  const field = walkBeside(person, placesNear(person, 'field', (object, i, j) => !taken.has(keyOf(i, j)) && wanted(object, i, j)));
  if (field === null) return false;
  person.task = task; person.field = field;
  return true;
}

// ---------- Iron: mines, forges and their crews ----------
//
// A mine digs iron only while its whole crew of three works there, a forge smiths only with its crew of two: a mine
// gives one iron every MINE_MILLISECONDS, a forge turns IRON_PER_PIECE iron into a sword or a set of tools (what it
// makes) every SMITH_MILLISECONDS. A crew member stays for a shift and then chooses again, so the fires still come
// first. Others carry the iron from the mine to a stockpile (or straight to a forge in reach), iron from a stockpile
// (and coal, for a forge without a vent) to a forge, and what the forge made to a stockpile. Coal goes to the braziers
// first: a forge gets it only once they are well fed.
export const MINE_CREW = 3, FORGE_CREW = 2;
export const MINE_MILLISECONDS = 20000, SMITH_MILLISECONDS = 30000;
const SHIFT_MILLISECONDS = 30000;
const crewNeeded = (object: Building): number => (object.type === 'mine' ? MINE_CREW : FORGE_CREW);

// What waits at a mine or forge to be carried away: the kind, or null
export const outputOf = (object: Building): MineYields | ForgeMakes | null => (object.type === 'mine' ? (object[object.yields] > 0 ? object.yields : null)
  : object.type === 'forge' ? FORGE_MAKES.find(kind => object[kind] > 0) ?? null : null);
const made = (forge: Forge): number => FORGE_MAKES.reduce((sum, kind) => sum + forge[kind], 0);

// Whether a mine or forge can go on working: room for what it makes, and for a forge the iron for it
export const canWork = (object: Mine | Forge): boolean => (object.type === 'mine' ? object[object.yields] < MINE_HOLDS
  : made(object) < FORGE_HOLDS && object.iron >= IRON_PER_PIECE && (object.vent || object.coal >= COAL_PER_PIECE));

// Who works at a mine or forge, or is on the way to: its crew
export const crewOf = (key: TileKey): Person[] => world.people.filter(person => person.station === key && (person.task === 'crew' || person.task === 'manning'));

// What a forge takes: iron, and coal unless it stands over a vent
type ForgeTakes = 'iron' | 'coal';
const FORGE_TAKES: readonly ForgeTakes[] = ['iron', 'coal'];
const forgeHolds = (forge: Forge, kind: ForgeTakes): number => (kind === 'iron' ? FORGE_HOLDS_IRON : forge.vent ? 0 : FORGE_HOLDS_COAL);
// The iron (coal) a forge can still take once what is carried to it has arrived
const forgeWants = (person: Person, forge: Forge, i: number, j: number, kind: ForgeTakes): number => forgeHolds(forge, kind) - forge[kind] - onTheWay(person, keyOf(i, j), kind).bringing;
const forgesWanting = (person: Person, kind: ForgeTakes) => placesNear(person, 'forge', (forge, i, j) => forgeWants(person, forge, i, j, kind) > 0);
function bringToForge(person: Person, kind: ForgeTakes): boolean {
  const forge = walkBeside(person, forgesWanting(person, kind));
  if (forge === null) return false;
  person.task = 'bring'; person.store = forge;
  return true;
}

// Somewhere to put goods of a kind: a stockpile with room, for iron or coal a forge that wants it, for coal a brazier
const placeFor = (person: Person, kind: Goods): boolean => storeRoomAfterOthers(person, kind) > 0
  || ((kind === 'iron' || kind === 'coal') && forgesWanting(person, kind).length > 0)
  || (kind === 'coal' && firesToFeed(person, 'brazier').length > 0);

// Goods of a kind this person couldn't deliver a short while ago (a stockpile in range, but no lit way to it):
// left alone for a minute, or they would be hauled out and carried back again and again
const STUCK_MILLISECONDS = 60000;
const stuckWith = (person: Person, kind: Goods): boolean => person.stuck?.kind === kind && world.time < person.stuck.until;

// Carry away what a mine or forge has made, when there is somewhere to put it
// What a mine or forge holds of each kind it makes: each holds only some kinds, and outputOf names only those it holds
type WorksStock = Partial<Record<MineYields | ForgeMakes, number>>;

function haul(person: Person): boolean {
  const station = walkBeside(person, [...placesNear(person, 'mine'), ...placesNear(person, 'forge')].filter(({ object, i, j }) => {
    const kind = outputOf(object), stock: WorksStock = object;
    return kind !== null && stock[kind]! - onTheWay(person, keyOf(i, j)).taking > 0 && placeFor(person, kind) && !stuckWith(person, kind);
  }));
  if (station === null) return false;
  person.task = 'haul'; person.store = station;
  return true;
}

// Fetch iron, or coal, from a stockpile for a forge in reach that wants it. Coal for the braziers is fetched before
// this in the work order (stoke), so the forge gets what they leave.
const supplyKinds = (person: Person): ForgeTakes[] => FORGE_TAKES.filter(kind => forgesWanting(person, kind).length > 0);
function supply(person: Person): boolean {
  for (const kind of supplyKinds(person)) {
    const store = walkBeside(person, placesNear(person, 'pile', (pile, i, j) => left(person, pile, i, j, kind) > 0));
    if (store === null) continue;
    person.task = 'supply'; person.store = store;
    return true;
  }
  return false;
}

// Join the crew of a mine or forge in reach that can work and isn't fully manned, as long as the settlement has
// enough people out to complete it (two would otherwise stand at a mine for ever, waiting for a third)
function crew(person: Person): boolean {
  const settlement = settlementOfPerson(person);
  const out = world.people.filter(other => other.task !== 'home' && settlementOfPerson(other) === settlement).length;
  const station = walkBeside(person, [...placesNear(person, 'mine'), ...placesNear(person, 'forge')]
    .filter(({ key, object }) => canWork(object) && crewOf(key).length < crewNeeded(object) && out >= crewNeeded(object)));
  if (station === null) return false;
  person.task = 'crew'; person.station = station;
  return true;
}

// The crews at work: a mine or forge whose crew is complete, all of them there, and that can work, gets on
export function updateWorks(delta: number) {
  for (const [key, object] of world.objects) {
    if (object.type !== 'mine' && object.type !== 'forge') continue;
    const working = world.people.filter(person => person.station === key && person.task === 'manning').length;
    if (working < crewNeeded(object) || !canWork(object)) continue;
    object.progress += delta / (object.type === 'mine' ? MINE_MILLISECONDS : SMITH_MILLISECONDS);
    if (object.progress < 1) continue;
    object.progress = 0;
    if (object.type === 'mine') { object[object.yields]++; if (object.yields === 'coal') world.tally.coalMined++; else world.tally.mined++; }
    else {
      object.iron -= IRON_PER_PIECE; object[object.makes]++; world.tally.smithed++;
      if (!object.vent) { object.coal -= COAL_PER_PIECE; world.tally.coalBurned += COAL_PER_PIECE; }
    }
    redrawObject(key);
  }
}

// The tasks in which someone stands and works for a moment, then finishWork does the work
export const WORKING = new Set<Task | null>(['harvesting', 'feeding', 'storing', 'fetching', 'stoking', 'clearing', 'digging', 'planting', 'hauling', 'supplying', 'bringing', 'manning', 'returning']);

// Arrived and done waiting: the work itself
// The object at a key a person holds, if any: Map.get gives nothing for a key of null, as for one with no object
const objectAt = (key: TileKey | null | undefined): Building | undefined => (key === null || key === undefined ? undefined : world.objects.get(key));

function finishWork(person: Person) {
  if (person.task === 'harvesting' && person.patch?.stalks === 1) {
    person.carrying = person.patch.dots.length;
    person.load = 'stalks';
    person.patch.stalks = 0;
    world.tally.harvested += person.carrying;
  }
  if (person.task === 'feeding') {
    const fire = objectAt(person.fire);
    if (fire && (fire.type === 'fire' || fire.type === 'brazier') && FUEL_OF[fire.type] === person.load) {
      // Only what fits goes in; the rest stays in the arms for the next delivery, to another fire or a stockpile.
      // (Whole bundles used to go in, and 30-40 % of a surplus was lost overfilling fires.)
      const fits = Math.min(person.carrying, roomInFire(fire, fire.type));
      if (fire.type === 'brazier') world.tally.coalBurned += fits; else world.tally.burned += fits;
      fire.fuel = Math.min(1, fire.fuel + fits * fuelPer(fire.type));
      person.carrying -= fits;
      if (fits) world.lightChanges++;  // the light grows again
    }
  }
  const field = objectAt(person.field);
  if (field?.type === 'field' && person.task === 'digging' && field.planted && field.growth === 1) {
    person.carrying = CROPS[field.crop].harvest;
    person.load = 'potatoes';
    field.planted = false; field.growth = 0;
    world.tally.dug += person.carrying;
  }
  if (field?.type === 'field' && person.task === 'planting' && !field.planted) { field.planted = true; field.growth = 0; }
  // A stockpile is drawn into the static layer, so redrawn when what it holds changes
  const store = objectAt(person.store);
  if (store?.type === 'pile' && person.task === 'storing') {
    // What doesn't fit stays in the arms, for the next delivery (storing follows delivering, which only someone with a load does)
    const kind = person.load!, moved = Math.min(person.carrying, roomIn(store, kind));
    store[kind] += moved;
    person.carrying -= moved;
    if (kind === 'stalks') world.tally.stored += moved;
    redrawObject(person.store!);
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
    redrawObject(person.store!);
  }
  if (store?.type === 'pile' && person.task === 'stoking') {
    // Only what the hungriest brazier can take
    const hungriest = firesToFeed(person, 'brazier')[0];
    const moved = Math.min(store.coal, FETCH_AT_ONCE, hungriest ? roomInFire({ fuel: hungriest.expected }, 'brazier') : 0);
    store.coal -= moved;
    person.carrying += moved;
    if (person.carrying) person.load = 'coal';
    redrawObject(person.store!);
  }
  if (store?.type === 'pile' && person.task === 'clearing') {
    const kind = toClear(store);
    if (kind) {
      const moved = Math.min(store[kind], FETCH_AT_ONCE);
      store[kind] -= moved;
      person.carrying = moved; person.load = kind;
      redrawObject(person.store!);
    }
  }
  if (person.task === 'hauling' && store && (store.type === 'mine' || store.type === 'forge')) {
    const kind = outputOf(store), stock: WorksStock = store;
    if (kind) {
      const moved = Math.min(stock[kind]!, FETCH_AT_ONCE);
      stock[kind]! -= moved;
      person.carrying = moved; person.load = kind; person.from = person.store;
      redrawObject(person.store!);
    }
  }
  if (person.task === 'supplying' && store?.type === 'pile') {
    // What a forge in reach still wants and the pile still has, iron first
    const kind = supplyKinds(person).find(wanted => store[wanted] > 0);
    if (kind) {
      const forge = forgesWanting(person, kind)[0];
      const moved = Math.min(store[kind], FETCH_AT_ONCE, Math.max(1, forge ? forgeWants(person, forge.object, forge.i, forge.j, kind) : FETCH_AT_ONCE));
      store[kind] -= moved;
      person.carrying = moved; person.load = kind; person.from = person.store;
      redrawObject(person.store!);
    }
  }
  if (person.task === 'bringing' && store?.type === 'forge' && (person.load === 'iron' || person.load === 'coal')) {
    const kind = person.load, moved = Math.min(person.carrying, forgeHolds(store, kind) - store[kind]);
    store[kind] += moved;
    person.carrying -= moved;
    redrawObject(person.store!);
  }
  // Carried back to where it came from, whatever that holds now
  if (person.task === 'returning' && store && person.carrying) {
    // Whatever it is, it takes the goods back as a count of their kind (someone carrying something has a load)
    const stock = store as Partial<Record<Goods, number>>, load = person.load!;
    stock[load] = (stock[load] ?? 0) + person.carrying;
    person.carrying = 0;
    redrawObject(person.store!);
  }
  if (!person.carrying) { person.load = null; person.from = null; }
  person.task = null; person.patch = null; person.fire = null; person.store = null; person.field = null; person.station = null;
}

// Something to do, in this order: deliver what you carry; harvest stalks if a fire needs them; fetch from a
// stockpile if a fire needs stalks and nothing is ripe; fetch coal from one if a brazier needs it; dig up a ripe field; plant a bare one; clear a stockpile
// switched to another kind; carry away what a mine or forge made; bring iron (and coal) to a forge; join a mine's or forge's
// crew; harvest stalks for a stockpile with room; or else wander to a lit, open spot near the tent, at most a short walk away.
// The fires come first, as without light nothing else works; then food; the stock of stalks last.
function chooseTask(person: Person) {
  if (person.carrying && deliver(person)) return;
  if (person.carrying && person.load !== 'stalks' && person.load !== 'potatoes' && giveBack(person)) return;
  if (!person.carrying && (harvest(person, true) || fetchFromPile(person) || stoke(person) || dig(person) || plant(person) || clear(person)
    || haul(person) || supply(person) || crew(person) || harvest(person, false))) return;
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

// Goods from a mine, forge or stockpile that can't be delivered anywhere go back where they came from, and that kind
// is left alone for a while; with no way back either, they are put down and lost. Without this, someone holding
// one iron bar took no other work for the rest of the day, not even feeding a dying fire.
function giveBack(person: Person): boolean {
  person.stuck = { kind: person.load, until: world.time + STUCK_MILLISECONDS };
  const source = person.from !== null && person.from !== undefined ? world.objects.get(person.from) : null;
  if (source) {
    // There is a source only where person.from names one
    const [i, j] = tileOf(person.from!), [length, depth] = footprint(source);
    if (walkBeside(person, [{ key: person.from!, i, j, length, depth, object: source }]) !== null) { person.task = 'return'; person.store = person.from; return true; }
  }
  person.carrying = 0; person.load = null; person.from = null;
  return false;
}

// Arrived where the task led. Returns whether the person stays outside.
function arrive(person: Person): boolean {
  if (person.task === 'home') return false;  // inside the tent again
  if (person.task === 'harvest') { person.task = 'harvesting'; person.wait = HARVEST_MILLISECONDS; return true; }
  if (person.task === 'feed') { person.task = 'feeding'; person.wait = FEED_MILLISECONDS; return true; }
  if (person.task === 'store') { person.task = 'storing'; person.wait = STORE_MILLISECONDS; return true; }
  if (person.task === 'fetch') { person.task = 'fetching'; person.wait = STORE_MILLISECONDS; return true; }
  if (person.task === 'stoke') { person.task = 'stoking'; person.wait = STORE_MILLISECONDS; return true; }
  if (person.task === 'clear') { person.task = 'clearing'; person.wait = STORE_MILLISECONDS; return true; }
  if (person.task === 'dig') { person.task = 'digging'; person.wait = FIELD_MILLISECONDS; return true; }
  if (person.task === 'plant') { person.task = 'planting'; person.wait = FIELD_MILLISECONDS; return true; }
  if (person.task === 'haul') { person.task = 'hauling'; person.wait = STORE_MILLISECONDS; return true; }
  if (person.task === 'supply') { person.task = 'supplying'; person.wait = STORE_MILLISECONDS; return true; }
  if (person.task === 'bring') { person.task = 'bringing'; person.wait = STORE_MILLISECONDS; return true; }
  if (person.task === 'crew') { person.task = 'manning'; person.wait = SHIFT_MILLISECONDS; return true; }
  if (person.task === 'return') { person.task = 'returning'; person.wait = STORE_MILLISECONDS; return true; }
  person.task = null;
  person.wait = 1500 + world.random() * 4500;
  return true;
}

export function updatePeople(delta: number) {
  // Where everyone was at the start of this step, for the renderer to interpolate from
  for (const person of world.people) { person.fromI = person.i; person.fromJ = person.j; }
  // Residents come out of lit tents, one at a time
  for (const [key, object] of world.objects) {
    if (object.type !== 'tent' || world.time < object.nextSpawn) continue;
    const [i, j] = tileOf(key), [length, depth] = footprint(object);
    if (!lit({ i, j, length, depth })) continue;
    const bed = object.beds.findIndex((resident, index) => resident && !resident.arriving && !world.people.some(person => person.tent === key && person.bed === index));
    if (bed < 0) continue;
    object.nextSpawn = world.time + 8000 + world.random() * 8000;
    const door = doorOf(key);
    if (!door) continue;
    // findIndex found someone in that bed
    const { hair, skin, shirt } = object.beds[bed]!;
    world.people.push({
      tent: key, bed, i: door[0] + 0.5, j: door[1] + 0.5, fromI: door[0] + 0.5, fromJ: door[1] + 0.5,
      path: [], task: null, wait: 800 + world.random() * 1500, carrying: 0, load: null, store: null, field: null, station: null, from: null, stuck: null,
      hair, skin, shirt,
    });
  }
  const before = world.people;
  world.people = before.filter(person => {
    const tent = world.objects.get(person.tent);
    // Moved out or gone (newcomers.js takes them out of the people when they leave or move); safe to drop
    if (tent?.type !== 'tent' || !tent.beds[person.bed] || tent.beds[person.bed]?.arriving) return false;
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
  // Whoever went inside took what they carried with them (they come out again empty-handed)
  if (world.people.length < before.length) {
    for (const person of before) if (!world.people.includes(person) && person.load === 'stalks') world.tally.carriedInside += person.carrying;
  }
}
