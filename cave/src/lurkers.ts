// Lurkers: four-legged creatures of the dark, black, with glowing red eyes. They never set foot on lit ground
// (LIGHT_TO_WORK_IN, the light people work in). They come up to the edge of the light, lurk there a while and
// withdraw again. Where a light has gone out they eat the potatoes in the stockpiles left in the dark, and gnaw at
// whatever else was built there until it falls, and an exploration party whose lantern has gone out in the dark is
// theirs. Nothing fights them: light is the only defence, and once the
// ground under one is lit, it runs for the dark, across the light if it has to. Those too far from any light to sense it roam the dark on their own, and
// one that wanders close enough comes to look.
//
// Packs of them stalk and strike caravans travelling in the dark, and newcomers walking in or out (see the Caravans
// section below).
//
// In the settlements and cities of the dwarves live brutes, a bigger kind that does twice the harm, but keeps to its
// site: it never sets foot outside it, not even after prey (see Brutes below).
//
// They walk by flow fields shared by all of them (see paths.js): toward the edge of the light, toward the
// buildings left in the dark, and, while there is a reason, back to the dark for one caught in the light, to a party
// whose lantern went out, and out from the camps' light, where newcomers are safe. They are worked out again every
// couple of seconds, as the light moves.

import { world, MAP, FLOOR, GOODS, keyOf, tileOf, footprint, walkable, rebuildOccupancy, redrawObject } from './world.ts';
import { lightAt, placeLitAt, LIGHT_TO_WORK_IN } from './light.ts';
import { walkingDistances, downhill } from './paths.ts';
import { rehome, newcomerTaken } from './newcomers.ts';
import { isDen, doorstep } from './ruins.ts';
import type { Ruin } from './ruins.ts';
import type { TileKey, BuildingType } from './world.ts';
import type { CostField, TileStep } from './paths.ts';
import type { Party } from './parties.ts';
import { protagonistLost, strikeProtagonist } from './protagonist.ts';
import type { Protagonist } from './protagonist.ts';
import type { Caravan } from './caravans.ts';
import type { Newcomer } from './newcomers.ts';

export type LurkerState = 'approach' | 'den' | 'feed' | 'flee' | 'hunt' | 'lurk' | 'nest' | 'raid' | 'rest' | 'roam' | 'stalk' | 'strike' | 'withdraw';
export interface Lurker {
  i: number; j: number; fromI: number; fromJ: number;
  // The tile it is stepping to, or null
  next: [number, number] | null;
  facing: number; state: LurkerState; until: number; withdrawing: number;
  prey: TileKey | null; nextBite: number; roaming: number; heading: [number, number]; phase: number;
  calmUntil?: number;
  // The ruin it rests in, while its state is 'den' (ruins.ts): it is inside, and its eyes show in a window
  den?: number;
  // A brute's site of ruins, which it never leaves (an index into world.ruinSites); ordinary lurkers have none
  home?: number;
}

// ---------- Brutes ----------
//
// The medium and large sites (settlements and cities, not outposts) each have a few brutes: lurkers half as big
// again, which gnaw buildings down and eat potatoes twice as fast and strike a caravan twice as hard. They don't
// leave their site, not to hunt, raid, stalk or flee: at its edge they stop and wait. So a city is dangerous ground,
// but a camp outside it is safe from them. Two to a settlement, three to a city.
const BRUTES_IN: Record<number, number> = { 19: 2, 31: 3 };
export const isBrute = (lurker: Lurker): boolean => lurker.home !== undefined;
const harmOf = (lurker: Lurker): number => (isBrute(lurker) ? 2 : 1);
// Whether (i, j) is ground a lurker may go: anywhere for most, its own site (and the tile round it, where the site
// was cut a little wider) for a brute
export function mayGo(lurker: Lurker, i: number, j: number): boolean {
  if (lurker.home === undefined) return true;
  const site = world.ruinSites[lurker.home];
  return i >= site.i - 1 && j >= site.j - 1 && i <= site.i + site.size && j <= site.j + site.size;
}
// A step, or null where it would take a brute out of its site
const within = (lurker: Lurker, step: TileStep | null): TileStep | null => (step && mayGo(lurker, step[0], step[1]) ? step : null);
// Someone the lurkers stalk and strike on the way through the dark: a caravan, or a newcomer walking in or out
export type Traveller = Caravan | Newcomer;

const OPEN_TILES_PER_LURKER = 300, FEWEST = 3;
const STARTS_AT_LEAST = 10;            // steps into the dark from the edge of the light, at the start
// Tiles per millisecond: a slow prowl toward the light, a little quicker away from it and toward prey
const APPROACH_SPEED = 0.0005, WITHDRAW_SPEED = 0.0008, RAID_SPEED = 0.0007, ROAM_SPEED = 0.0004;
// Caught in the light: a run, so the player sees them scatter when a new fire flares up
const FLEE_SPEED = 0.002;
// After a party whose lantern is out: the nearest few come, quickly, from however far away
const HUNT_SPEED = 0.001, HUNTERS = 3;

// Caravans in the dark. Lurkers within STALKS_WITHIN steps of one follow it at the edge of its lantern; once PACK of
// them are within PACK_CLOSE tiles they rush in together. The first to reach it strikes: the caravan loses a third
// of its health (three strikes and it is gone) and 30 % of the goods it set out with, and the pack runs off and leaves
// caravans alone for CALM_SECONDS. A caravan isn't struck again within STRUCK_GAP of the last time, and never in the
// light of a camp or vent. So a short trip through the dark is rarely touched, and a long one runs a real risk.
const STALKS_WITHIN = 14, PACK = 3, PACK_CLOSE = 6;
const STALK_SPEED = 0.00135, STRIKE_SPEED = 0.0016;
export const STRIKE_HARM = 0.34, STRIKE_TAKES = 0.3;
const STRIKES_WITHIN = 0.8, STRIKE_GIVES_UP = 8000, STRUCK_GAP = 20000, CALM_SECONDS = [60, 120];
// In the dark, or in no more light than a lantern's: where a caravan can be struck, and where a striking lurker may run
const unsheltered = (i: number, j: number): boolean => walkable(i, j) && !placeLitAt(i, j);
const travelling = (caravan: Caravan): boolean => caravan.state !== 'home' && unsheltered(Math.floor(caravan.i), Math.floor(caravan.j));
// Newcomers walking in from the dark or out into it (newcomers.js) are struck the same way, but it takes a pack of
// four, and one strike takes them. (With two, lurkers waiting at a camp's edge took about one newcomer in three.)
const NEWCOMER_PACK = 4;
const isNewcomer = (traveller: Traveller): traveller is Newcomer => {
  const newcomers: readonly Traveller[] = world.newcomers;
  return newcomers.includes(traveller);
};
// Close to a camp they are left alone: lurkers rest about this far out from the light after lurking at its edge, and
// within it they took most newcomers they took
const NEWCOMERS_SAFE_WITHIN = 10;
const exposed = (walker: Newcomer): boolean => {
  const i = Math.floor(walker.i), j = Math.floor(walker.j);
  return unsheltered(i, j) && !(nearCamp !== null && nearCamp[keyOf(i, j)] <= NEWCOMERS_SAFE_WITHIN);
};
const travellers = (): Traveller[] => [...world.caravans.filter(travelling), ...world.newcomers.filter(exposed)];
const LURK_SECONDS = [10, 25], REST_SECONDS = [15, 45];
// Roaming: a few steps in about the same direction, then a pause
const ROAM_STEPS = [3, 8], ROAM_REST_SECONDS = [6, 20];
const WITHDRAW_STEPS = 8;
// How far a lurker comes for a building in the dark, in steps: on a large cave not every lurker in it comes at once
const SCENTS_PREY_WITHIN = 25;
// How close, in tiles, a hunting lurker has to come to a lost party to take it
const CATCHES_WITHIN = 0.8;
const EATS_EVERY = 4000;               // milliseconds per potato, per lurker
// Seconds one lurker takes to bring a building down; two take half as long
const TOUGHNESS: Record<BuildingType, number> = { tent: 180, fire: 120, pile: 90, field: 60, post: 120, mine: 150, forge: 180, brazier: 150 };
// The dwarves' houses (ruins.ts): the ruins are the lurkers' territory. One resting within DEN_REACH steps of a house
// in the dark goes in four times in five and stays a while, looking out of the windows; two to a house at most, three
// to a tower, four to a hall (`denHolds`). Some start the game inside, over and above the rest, two in a hall, but no
// more than MOST_IN_DENS: a city has about twenty houses, and a cave with two cities would otherwise be half as full
// again. Until December 2026 they came from 12 steps, one time in two, for 40-120 s, and at most 10 started inside.
const DEN_REACH = 20, DEN_SECONDS = [60, 180], GOES_IN = 0.8, STARTS_IN_DEN = 0.6, MOST_IN_DENS = 16;
const denHolds = (ruin: Ruin): number => (ruin.kind === 'hall' ? 4 : ruin.kind === 'tower' ? 3 : 2);
const FIELDS_EVERY = 2000;             // milliseconds of game time between new flow fields

// How far from the light a lurker senses it, in steps (the lurkers' way to it is worked out that far): one further
// off roams the dark until it happens to come this close. At 40 every lurker in a large cave came for the first fire.
const SEES_LIGHT_WITHIN = 15;

// Ground a lurker may stand on: open floor in the dark, marked once each time the fields are worked out, as
// the fields ask about every tile several times
let darkTiles = new Uint8Array(MAP * MAP);
const dark = (i: number, j: number): boolean => i >= 0 && j >= 0 && i < MAP && j < MAP && darkTiles[i * MAP + j] === 1;

// A building is in the dark when none of its tiles is lit enough for people to work there
function inDark(i: number, j: number, length: number, depth: number): boolean {
  for (let a = 0; a < length; a++) for (let b = 0; b < depth; b++) if (lightAt(i + a, j + b) >= LIGHT_TO_WORK_IN) return false;
  return true;
}

// ---------- The flow fields ----------

let toDen: CostField | null = null, toEdge: CostField | null = null, nearCamp: CostField | null = null, toPrey: CostField | null = null, toDark: CostField | null = null,
  toParty: CostField | null = null, toCaravan: CostField | null = null, preyBeside = new Map<TileKey, TileKey[]>(), fieldsAt = -Infinity,
  fieldsForObjects = -1;

// From lit ground back to the dark, across anything walkable. Only needed while a lurker is caught in the light,
// so it is worked out then, once per set of fields. A caught lurker may stand on an object built over it, so the
// field starts from the dark and spreads over open floor; the lurker's own tile needn't be passable.
const FLEES_AT_MOST = 30;
function fleeField(): CostField {
  if (toDark) return toDark;
  const starts: TileKey[] = [];
  for (let key = 0; key < MAP * MAP; key++) if (darkTiles[key] === 1) starts.push(key);
  toDark = walkingDistances(starts, FLEES_AT_MOST).cost;
  return toDark;
}

function updateFields(): void {
  fieldsAt = world.time; fieldsForObjects = world.objectChanges; toDark = null;
  // Lit floor, and the dark ground lurkers may walk on
  const litFloor = new Uint8Array(MAP * MAP);
  darkTiles = new Uint8Array(MAP * MAP);
  for (let i = 0; i < MAP; i++) for (let j = 0; j < MAP; j++) {
    if (world.tiles[i][j] !== FLOOR) continue;
    const isLit = lightAt(i, j) >= LIGHT_TO_WORK_IN;
    litFloor[i * MAP + j] = isLit ? 1 : 0;
    if (!isLit && walkable(i, j)) darkTiles[i * MAP + j] = 1;
  }
  // The edge: dark tiles next to lit floor
  const edge: TileKey[] = [];
  for (let i = 1; i < MAP - 1; i++) for (let j = 1; j < MAP - 1; j++) {
    const key = i * MAP + j;
    if (darkTiles[key] !== 1) continue;
    if (litFloor[key - MAP - 1] || litFloor[key - MAP] || litFloor[key - MAP + 1] || litFloor[key - 1] || litFloor[key + 1]
      || litFloor[key + MAP - 1] || litFloor[key + MAP] || litFloor[key + MAP + 1]) edge.push(key);
  }
  toEdge = walkingDistances(edge, SEES_LIGHT_WITHIN, dark).cost;
  // Prey: dark tiles beside buildings in the dark, and which buildings each is beside
  preyBeside = new Map();
  for (const [key, object] of world.objects) {
    const [i, j] = tileOf(key), [length, depth] = footprint(object);
    if (!inDark(i, j, length, depth)) continue;
    for (let a = -1; a <= length; a++) for (let b = -1; b <= depth; b++) {
      if (a >= 0 && a < length && b >= 0 && b < depth) continue;
      if (!dark(i + a, j + b)) continue;
      const tile = keyOf(i + a, j + b);
      if (!preyBeside.has(tile)) preyBeside.set(tile, []);
      preyBeside.get(tile)!.push(key);
    }
  }
  toPrey = preyBeside.size ? walkingDistances([...preyBeside.keys()], SCENTS_PREY_WITHIN, dark).cost : null;
  // Steps from a camp's or vent's light, not a lantern's, near which newcomers are safe; only while there are any
  if (world.newcomers.length) {
    const placeLit: TileKey[] = [];
    for (let key = 0; key < MAP * MAP; key++) if (placeLitAt(Math.floor(key / MAP), key % MAP)) placeLit.push(key);
    nearCamp = walkingDistances(placeLit, NEWCOMERS_SAFE_WITHIN).cost;
  } else nearCamp = null;
  // The caravans and newcomers travelling in the dark, for the lurkers to follow; through a lantern's light, not a camp's
  const prey = travellers();
  toCaravan = prey.length ? walkingDistances(prey.map(traveller => keyOf(Math.floor(traveller.i), Math.floor(traveller.j))), STALKS_WITHIN, unsheltered).cost : null;
  // A party with its lantern out, in the dark: the HUNTERS lurkers nearest to it, wherever they are, go for it
  const lost: { i: number; j: number }[] = [...lostParties(), ...lostHero()];
  toParty = lost.length ? walkingDistances(lost.map(party => keyOf(Math.floor(party.i), Math.floor(party.j))), Infinity, dark).cost : null;
  if (toParty && world.lurkers) {
    const field = toParty, costAt = (lurker: Lurker) => field[keyOf(Math.floor(lurker.i), Math.floor(lurker.j))];
    const hunting = world.lurkers.filter(lurker => lurker.state === 'hunt').length;
    // A brute only for a party lost in its own site
    const inReach = (lurker: Lurker) => !isBrute(lurker) || lost.some(party => mayGo(lurker, Math.floor(party.i), Math.floor(party.j)));
    const nearest = world.lurkers.filter(lurker => lurker.state !== 'hunt' && lurker.state !== 'flee' && Number.isFinite(costAt(lurker)) && inReach(lurker))
      .sort((a, b) => costAt(a) - costAt(b)).slice(0, Math.max(0, HUNTERS - hunting));
    for (const lurker of nearest) { lurker.state = 'hunt'; lurker.next = null; lurker.prey = null; }
  }
  // The doorsteps of the houses with room for one more, in the dark
  const doorsteps = world.ruins.flatMap((ruin, index) => (denRoom(index) ? [doorstep(ruin)!] : []));
  toDen = doorsteps.length ? walkingDistances(doorsteps, DEN_REACH, dark).cost : null;
}

// Whether the ruin can take one more lurker: a house that still stands, its doorstep open and dark, not full
function denRoom(index: number): boolean {
  const ruin = world.ruins[index];
  if (!isDen(ruin)) return false;
  const step = doorstep(ruin)!;
  if (darkTiles[step] !== 1) return false;
  return (world.lurkers ?? []).filter(lurker => lurker.state === 'den' && lurker.den === index).length < denHolds(ruin);
}
const denAt = (tile: TileKey): number | null => {
  const index = world.ruins.findIndex((ruin, k) => isDen(ruin) && doorstep(ruin) === tile && denRoom(k));
  return index < 0 ? null : index;
};

const lostParties = (): Party[] => world.parties.filter(party => party.light === 0 && dark(Math.floor(party.i), Math.floor(party.j)));
// The protagonist, with their lantern out in the dark and not just struck: hunted like a lost party, but a catch is a
// blow, not the end (protagonist.ts)
const lostHero = (): Protagonist[] => (protagonistLost() && dark(Math.floor(world.protagonist!.i), Math.floor(world.protagonist!.j)) ? [world.protagonist!] : []);

// The neighbouring dark tile furthest from the light, for withdrawing, or null
function awayFromLight(i: number, j: number): TileStep | null {
  const here = toEdge![keyOf(i, j)];
  let best: TileStep | null = null, bestCost = Number.isFinite(here) ? here : -1;
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
    if ((!a && !b) || !dark(i + a, j + b)) continue;
    if (a && b && (!dark(i + a, j) || !dark(i, j + b))) continue;
    const cost = toEdge![keyOf(i + a, j + b)];
    if (Number.isFinite(cost) && cost > bestCost) { best = [i + a, j + b]; bestCost = cost; }
  }
  return best;
}

// ---------- The lurkers ----------

const between = ([low, high]: number[]): number => (low + world.random() * (high - low)) * 1000;

// Anywhere in the dark, at least STARTS_AT_LEAST steps from the light where possible: spread over the whole cave
function placeLurkers(): void {
  updateFields();
  let open = 0;
  const deep: TileStep[] = [], anyDark: TileStep[] = [];
  for (let i = 0; i < MAP; i++) for (let j = 0; j < MAP; j++) {
    if (!walkable(i, j)) continue;
    open++;
    if (!dark(i, j)) continue;
    anyDark.push([i, j]);
    if (!(toEdge![keyOf(i, j)] < STARTS_AT_LEAST)) deep.push([i, j]);
  }
  const spots = deep.length ? deep : anyDark;
  world.lurkers = [];
  const count = Math.max(FEWEST, Math.round(open / OPEN_TILES_PER_LURKER));
  for (let n = 0; n < count && spots.length; n++) {
    const [i, j] = spots.splice(Math.floor(world.random() * spots.length), 1)[0];
    world.lurkers.push({
      i: i + 0.5, j: j + 0.5, fromI: i + 0.5, fromJ: j + 0.5, next: null, facing: world.random() < 0.5 ? -1 : 1,
      state: 'rest', until: world.time + between(REST_SECONDS), withdrawing: 0, prey: null, nextBite: 0,
      roaming: 0, heading: [0, 0], phase: world.random() * 6000,
    });
  }
  // And some in the dwarves' houses, over and above the rest
  let inDens = 0;
  world.ruins.forEach((ruin, index) => {
    if (inDens >= MOST_IN_DENS || !denRoom(index) || world.random() >= STARTS_IN_DEN) return;
    const [i, j] = tileOf(doorstep(ruin)!);
    for (let k = 0; k < (ruin.kind === 'hall' ? 2 : 1) && inDens < MOST_IN_DENS; k++) {
      inDens++;
      world.lurkers!.push({
        i: i + 0.5, j: j + 0.5, fromI: i + 0.5, fromJ: j + 0.5, next: null, facing: 1,
        state: 'den', den: index, until: world.time + between(DEN_SECONDS), withdrawing: 0, prey: null, nextBite: 0,
        roaming: 0, heading: [0, 0], phase: world.random() * 6000,
      });
    }
  });
  // And the brutes, anywhere in the dark of their site
  world.ruinSites.forEach((site, home) => {
    const ground: TileStep[] = [];
    for (let i = site.i; i < site.i + site.size; i++) for (let j = site.j; j < site.j + site.size; j++) if (dark(i, j)) ground.push([i, j]);
    for (let n = 0; n < (BRUTES_IN[site.size] ?? 0) && ground.length; n++) {
      const [i, j] = ground.splice(Math.floor(world.random() * ground.length), 1)[0];
      world.lurkers!.push({
        i: i + 0.5, j: j + 0.5, fromI: i + 0.5, fromJ: j + 0.5, next: null, facing: world.random() < 0.5 ? -1 : 1,
        state: 'rest', until: world.time + between(REST_SECONDS), withdrawing: 0, prey: null, nextBite: 0,
        roaming: 0, heading: [0, 0], phase: world.random() * 6000, home,
      });
    }
  });
}

// Bring a building down: gone, and everything that stood on it or depended on it with it
function destroy(key: TileKey): void {
  const object = world.objects.get(key)!, [i, j] = tileOf(key), [length, depth] = footprint(object);
  // A campground's people asleep inside are lost with it; anyone still out finds another bed or leaves
  if (object.type === 'tent') rehome(key, true);
  world.objects.delete(key);
  rebuildOccupancy();
  world.redraw.push({ i, j, length, depth });
  world.tally.destroyed++;
  world.fallen.push({ type: object.type, i: i + length / 2, j: j + depth / 2 });
}

// Eat a potato or take a bite out of the building beside the lurker. Returns false once there is nothing left
// to do here: the building is gone or lit again.
function feed(lurker: Lurker, delta: number): boolean {
  const key = lurker.prey;
  if (key === null) return false;
  const object = world.objects.get(key);
  if (!object) return false;
  const [i, j] = tileOf(key), [length, depth] = footprint(object);
  if (!inDark(i, j, length, depth)) return false;
  if (object.type === 'pile' && object.potatoes > 0) {
    if (world.time >= lurker.nextBite) {
      object.potatoes--;
      world.tally.lurkersAte++;
      lurker.nextBite = world.time + EATS_EVERY / harmOf(lurker);
      redrawObject(key);
    }
    return true;
  }
  object.gnawed = (object.gnawed ?? 0) + delta / 1000 / TOUGHNESS[object.type] * harmOf(lurker);
  if (object.gnawed >= 1) { destroy(key); return false; }
  return true;
}

// The building in the dark beside this tile that is still standing, or null
function preyAt(tile: TileKey): TileKey | null {
  return (preyBeside.get(tile) ?? []).find(key => world.objects.has(key)) ?? null;
}

function moveToward(lurker: Lurker, distance: number): void {
  const ti = lurker.next![0] + 0.5, tj = lurker.next![1] + 0.5;
  const di = ti - lurker.i, dj = tj - lurker.j, left = Math.hypot(di, dj);
  // Facing where it goes on screen, which runs along i - j
  if (Math.abs(di - dj) > 0.01) lurker.facing = di - dj > 0 ? 1 : -1;
  if (left <= distance) { lurker.i = ti; lurker.j = tj; lurker.next = null; return; }
  lurker.i += di / left * distance; lurker.j += dj / left * distance;
}

// The next tile of a roam: a dark neighbour, most likely the one straight ahead, never back the way it came
function roamStep(lurker: Lurker, i: number, j: number): TileStep | null {
  const [hi, hj] = lurker.heading, options: [number, number, number][] = [];
  let total = 0;
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
    if ((!a && !b) || !dark(i + a, j + b) || !mayGo(lurker, i + a, j + b)) continue;
    if (a && b && (!dark(i + a, j) || !dark(i, j + b))) continue;
    const along = a * hi + b * hj;
    if ((hi || hj) && along < 0) continue;
    const weight = a === hi && b === hj ? 6 : along > 0 ? 2 : 1;
    options.push([a, b, weight]); total += weight;
  }
  let pick = world.random() * total;
  for (const [a, b, weight] of options) {
    pick -= weight;
    if (pick < 0) { lurker.heading = [a, b]; return [i + a, j + b]; }
  }
  lurker.heading = [0, 0];  // a dead end: any way next time
  return null;
}

function updateLurker(lurker: Lurker, delta: number): void {
  const ti = Math.floor(lurker.i), tj = Math.floor(lurker.j), tile = keyOf(ti, tj);
  // Caught by the light: run for the dark at once, whatever it was doing. (Withdrawing only steps from dark tile to
  // dark tile, which deep in a new fire's light there are none of: it used to stand there for good.)
  // Rushing a caravan, it braves the lantern's light, but not a camp's.
  const caughtBy = lurker.state === 'strike' ? placeLitAt(ti, tj) : lightAt(ti, tj) >= LIGHT_TO_WORK_IN;
  if (lurker.state !== 'flee' && caughtBy) { lurker.state = 'flee'; lurker.next = null; }
  // A building in the dark within reach draws it, unless it is already at one
  if (!['feed', 'raid', 'hunt', 'strike'].includes(lurker.state) && toPrey && Number.isFinite(toPrey[tile])) { lurker.state = 'raid'; lurker.next = null; }
  // A caravan travelling in the dark nearby: it follows, unless it is still calm after the last one
  if (['rest', 'roam', 'lurk', 'approach', 'withdraw', 'den', 'nest'].includes(lurker.state) && toCaravan && Number.isFinite(toCaravan[tile])
    && world.time >= (lurker.calmUntil ?? 0)) { lurker.state = 'stalk'; lurker.next = null; }

  if (lurker.next) {
    const speeds: Partial<Record<LurkerState, number>> = { approach: APPROACH_SPEED, raid: RAID_SPEED, roam: ROAM_SPEED, flee: FLEE_SPEED, hunt: HUNT_SPEED, stalk: STALK_SPEED, strike: STRIKE_SPEED };
    const speed = speeds[lurker.state] ?? WITHDRAW_SPEED;
    moveToward(lurker, speed * delta);
    return;
  }
  if (lurker.state === 'flee') {
    // Back in the dark: on a few steps further from the light, as after lurking
    if (dark(ti, tj)) { lurker.state = 'withdraw'; lurker.withdrawing = WITHDRAW_STEPS; return; }
    // With nowhere to run (the dark more than FLEES_AT_MOST away, or walled in by what was built) it tries again
    // every step, until the light goes or the fields change
    lurker.next = within(lurker, downhill(fleeField(), ti, tj));
  } else if (lurker.state === 'approach') {
    lurker.next = within(lurker, downhill(toEdge!, ti, tj, dark));
    if (!lurker.next) { lurker.state = 'lurk'; lurker.until = world.time + between(LURK_SECONDS); }
  } else if (lurker.state === 'raid') {
    if (!toPrey || !Number.isFinite(toPrey[tile])) { lurker.state = 'rest'; lurker.until = world.time; return; }
    lurker.next = within(lurker, downhill(toPrey, ti, tj, dark));
    if (!lurker.next) {
      lurker.prey = preyAt(tile);
      lurker.state = lurker.prey === null ? 'rest' : 'feed';
      lurker.until = world.time;
    }
  } else if (lurker.state === 'hunt') {
    // The lost party nearest to it: caught once it is that close, and gone. The protagonist is struck instead, and
    // every hunter runs off.
    let party: Party | Protagonist | null = null, distance = Infinity;
    for (const lost of [...lostParties(), ...lostHero()]) {
      const away = Math.hypot(lost.i - lurker.i, lost.j - lurker.j);
      if (away < distance) { party = lost; distance = away; }
    }
    if (!party || !toParty || !Number.isFinite(toParty[tile])) { lurker.state = 'rest'; lurker.until = world.time; return; }
    if (distance < CATCHES_WITHIN && party === world.protagonist) {
      if (strikeProtagonist()) for (const hunter of world.lurkers!) if (hunter.state === 'hunt') runOff(hunter);
      return;
    }
    if (distance < CATCHES_WITHIN && 'people' in party) {
      world.parties.splice(world.parties.indexOf(party), 1);
      world.tally.partiesLost++;
      lurker.state = 'rest'; lurker.until = world.time + between(REST_SECONDS);
      return;
    }
    lurker.next = within(lurker, downhill(toParty, ti, tj, dark) ?? [Math.floor(party.i), Math.floor(party.j)]);
    // A brute at the edge of its site lets it go
    if (!lurker.next) { lurker.state = 'rest'; lurker.until = world.time + between(REST_SECONDS); }
  } else if (lurker.state === 'stalk') {
    // Up to the edge of the lantern's light and along with it; the pack gathers there (see gatherPacks)
    if (!toCaravan || !Number.isFinite(toCaravan[tile])) { lurker.state = 'rest'; lurker.until = world.time + between(ROAM_REST_SECONDS); return; }
    lurker.next = within(lurker, downhill(toCaravan, ti, tj, dark));
  } else if (lurker.state === 'strike') {
    const caravan = nearestCaravan(lurker);
    if (!caravan || world.time >= lurker.until) { runOff(lurker); return; }
    const distance = Math.hypot(caravan.i - lurker.i, caravan.j - lurker.j);
    if (distance < STRIKES_WITHIN) { strike(caravan, lurker); return; }
    // The last stretch straight at it, the rest by the field (which may not exist yet: a newcomer or caravan can come
    // out into the dark between two workings-out of the fields)
    const straight: TileStep = [Math.floor(caravan.i), Math.floor(caravan.j)];
    lurker.next = within(lurker, distance < 2 || !toCaravan ? straight : downhill(toCaravan, ti, tj, unsheltered) ?? straight);
  } else if (lurker.state === 'feed') {
    if (!feed(lurker, delta)) { lurker.prey = null; lurker.state = 'rest'; lurker.until = world.time + 1000; }
  } else if (lurker.state === 'withdraw') {
    lurker.next = lurker.withdrawing-- > 0 ? within(lurker, awayFromLight(ti, tj)) : null;
    if (!lurker.next) { lurker.state = 'rest'; lurker.until = world.time + between(REST_SECONDS); }
  } else if (lurker.state === 'nest') {
    // To the nearest house with room; on its doorstep, inside, if there is still room
    if (!toDen || !Number.isFinite(toDen[tile])) { lurker.state = 'rest'; lurker.until = world.time + between(ROAM_REST_SECONDS); return; }
    lurker.next = within(lurker, downhill(toDen, ti, tj, dark));
    if (!lurker.next) {
      const den = denAt(tile);
      if (den === null) { lurker.state = 'rest'; lurker.until = world.time + between(ROAM_REST_SECONDS); return; }
      lurker.state = 'den'; lurker.den = den; lurker.until = world.time + between(DEN_SECONDS);
    }
  } else if (lurker.state === 'den') {
    // Out again after a while, and off on its way
    if (world.time >= lurker.until) { lurker.state = 'roam'; delete lurker.den; lurker.roaming = Math.round(between(ROAM_STEPS) / 1000); }
  } else if (lurker.state === 'roam') {
    lurker.next = lurker.roaming-- > 0 ? roamStep(lurker, ti, tj) : null;
    if (!lurker.next) { lurker.state = 'rest'; lurker.until = world.time + between(ROAM_REST_SECONDS); }
  } else if (world.time >= lurker.until) {
    // Done lurking: back into the dark. Done resting: up to the light again if it senses it, else roam on.
    if (lurker.state === 'lurk') { lurker.state = 'withdraw'; lurker.withdrawing = WITHDRAW_STEPS; }
    else if (toDen && Number.isFinite(toDen[tile]) && world.random() < GOES_IN) lurker.state = 'nest';
    else if (Number.isFinite(toEdge![tile])) lurker.state = 'approach';
    else { lurker.state = 'roam'; lurker.roaming = Math.round(between(ROAM_STEPS) / 1000); }
  }
}

// ---------- Caravans ----------

function nearestCaravan(lurker: Lurker): Traveller | null {
  let nearest: Traveller | null = null, distance = Infinity;
  for (const caravan of travellers()) {
    const away = Math.hypot(caravan.i - lurker.i, caravan.j - lurker.j);
    if (away < distance) { nearest = caravan; distance = away; }
  }
  return nearest;
}

const runOff = (lurker: Lurker): void => {
  lurker.state = 'flee'; lurker.next = null;
  lurker.calmUntil = world.time + between(CALM_SECONDS);
};

// Enough of them close to a caravan in the dark, and it isn't too soon after the last strike: they rush in together
function gatherPacks(): void {
  for (const caravan of travellers()) {
    if (world.time < (caravan.safeUntil ?? 0)) continue;
    const close = world.lurkers!.filter(lurker => lurker.state === 'stalk' && Math.hypot(caravan.i - lurker.i, caravan.j - lurker.j) <= PACK_CLOSE);
    if (close.length < (isNewcomer(caravan) ? NEWCOMER_PACK : PACK)) continue;
    for (const lurker of close) { lurker.state = 'strike'; lurker.next = null; lurker.until = world.time + STRIKE_GIVES_UP; }
    // Held off while this strike is under way; set again once it lands
    caravan.safeUntil = world.time + STRIKE_GIVES_UP;
  }
}

// A strike lands: the caravan is hurt and loses part of what it set out with, twice as much where a brute struck;
// the whole pack runs off
function strike(caravan: Traveller, striker: Lurker): void {
  if (isNewcomer(caravan)) {
    for (const lurker of world.lurkers!) if (lurker.state === 'strike' && Math.hypot(caravan.i - lurker.i, caravan.j - lurker.j) < PACK_CLOSE * 2) runOff(lurker);
    world.fallen.push({ type: 'newcomer', i: caravan.i, j: caravan.j, settlement: caravan.settlement, leaving: caravan.leaving });
    newcomerTaken(caravan);
    return;
  }
  caravan.health = Math.max(0, (caravan.health ?? 1) - STRIKE_HARM * harmOf(striker));
  caravan.safeUntil = world.time + STRUCK_GAP;
  let taken = 0;
  for (const kind of GOODS) {
    const lost = Math.min(caravan.cargo[kind], Math.round((caravan.setOutWith?.[kind] ?? caravan.cargo[kind]) * STRIKE_TAKES * harmOf(striker)));
    caravan.cargo[kind] -= lost; taken += lost;
  }
  world.tally.caravanStrikes++; world.tally.lurkersTook += taken;
  for (const lurker of world.lurkers!) if (lurker.state === 'strike' && Math.hypot(caravan.i - lurker.i, caravan.j - lurker.j) < PACK_CLOSE * 2) runOff(lurker);
  world.fallen.push({ type: caravan.health > 0 ? 'struck' : 'caravan', i: caravan.i, j: caravan.j, post: caravan.post, taken });
  if (caravan.health > 0) return;
  world.caravans.splice(world.caravans.indexOf(caravan), 1);
  world.tally.caravansLost++;
  world.lightChanges++;
}

// The fields are worked out on a clock of cave time (every FIELDS_EVERY, not that long after the last time), so a
// saved game that is loaded again works them out at the same moments as the game it was saved from. Half a second
// past the even seconds, where the grass grows: the two dearest things in a step don't fall on the same one.
export const FIELDS_PHASE = 1500;
const fieldsDue = (time: number): number => Math.floor((time + FIELDS_EVERY - FIELDS_PHASE) / FIELDS_EVERY);

// After loading a game: the fields from the loaded state at once, as of the moment it was saved. Left to the next
// step, they would be worked out from the light one step later, and a caravan's lantern may have moved on by then.
export function refreshFields(): void {
  if (world.lurkers) updateFields();
}

export function updateLurkers(delta: number): void {
  if (!world.lurkers) placeLurkers();
  if (fieldsDue(world.time) !== fieldsDue(fieldsAt) || fieldsForObjects !== world.objectChanges) updateFields();
  for (const lurker of world.lurkers!) {
    lurker.fromI = lurker.i; lurker.fromJ = lurker.j;
    updateLurker(lurker, delta);
  }
  gatherPacks();
}

// The states in which a lurker stands still, for the renderer: still legs, and a bob of the head while feeding
export const standing = (lurker: Lurker): boolean => !lurker.next;
