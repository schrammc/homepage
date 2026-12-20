// What happens on its own: fires burn down, grass, mushrooms and crops grow in the light, and tents eat from
// the stockpiles. The people, who come out of lit tents and work, are in people.js; how far they go, in range.js.
//
// The simulation advances in fixed steps of STEP milliseconds, whatever the display's
// frame rate, so rules and their numbers behave the same on every machine and a game
// can be paused, sped up or replayed. The renderer interpolates between steps.

import { world, MAP, FLOOR, TENT_LENGTH, TENT_DEPTH, FIRE_BURNS_SECONDS, BRAZIER_BURNS_SECONDS, PILE_SIZE, PILE_HOLDS, CROPS, hash, keyOf, tileOf, walkable, roomFor, rebuildOccupancy, redrawObject, newFire, newPile, newTent, newSettlementId, newLooks, BEDS_PER_TENT } from './world.ts';
import { lightAt, lit, litToBuild, fireStrength, fieldLight, GRASS_GROWS_ABOVE, GRASS_DIES_BELOW, SHORE_FUNGUS_DIES_ABOVE, LIGHT_TO_WORK_IN } from './light.ts';
import { footprintInRange, tooCloseToAnother } from './range.ts';
import { updatePeople, updateWorks, doorSpots } from './people.ts';
import { updateLurkers } from './lurkers.ts';
import { updateParties, PARTY_SUPPLIES } from './parties.ts';
import { updateProtagonist, updateOpening } from './protagonist.ts';
import { updateCaravans } from './caravans.ts';
import { updateNewcomers, leaveOne } from './newcomers.ts';
import { updateBlackdamp, smothering } from './blackdamp.ts';
import type { TileKey, Footprint, Patch, Pile, Campground, Resident } from './world.ts';
import type { Party } from './parties.ts';

export const STEP = 100;               // milliseconds: ten steps a second
const GRASS_EVERY = 10;                // steps: grass grows once a second
// On barren ground (not soil): the share of tiles grass grows on at all, and how far (0.3 stays in the first stage)
const BARREN_GRASS = 0.4, BARREN_GRASS_AT_MOST = 0.3;

// One step of the simulation. Returns the keys of tiles whose look changed, for the renderer to repaint.
export function step(): TileKey[] {
  world.time += STEP;
  burnFires(STEP / 1000);
  updateOpening(STEP);
  updateProtagonist(STEP);
  updateParties(STEP);
  updateCaravans(STEP);
  updatePeople(STEP);
  updateNewcomers(STEP);
  updateWorks(STEP);
  updateLurkers(STEP);
  updateBlackdamp();
  updateMushrooms(STEP / 1000);
  updateFields(STEP / 1000);
  feedTents();
  if (Math.round(world.time / STEP) % GRASS_EVERY !== 0) return [];
  growShoreFungus(STEP * GRASS_EVERY / 1000);
  return growGrass(STEP * GRASS_EVERY / 1000);
}

// ---------- Fires burn down ----------

// Braziers burn coal the same way, only slower. Under blackdamp both burn faster, up to four times in the thickest
// (`smothering`), and can go out.
function burnFires(seconds: number) {
  for (const [key, object] of world.objects) {
    if ((object.type !== 'fire' && object.type !== 'brazier') || object.fuel <= 0) continue;
    const before = fireStrength(object.fuel);
    const burns = seconds * smothering(...tileOf(key)) / (object.type === 'brazier' ? BRAZIER_BURNS_SECONDS : FIRE_BURNS_SECONDS);
    object.fuel = Math.max(0, object.fuel - burns);
    if (fireStrength(object.fuel) !== before) world.lightChanges++;  // the light has moved
  }
}

// ---------- Grass: grows slowly in the light, dies in the dark ----------

// Returns the keys of tiles whose visible stage changed, in order, for the renderer to repaint
function growGrass(seconds: number): TileKey[] {
  const changed: TileKey[] = [];
  const { tiles, spires, mushroomTiles, occupied, grass, grassStage, soil, seed } = world;
  for (let i = 1; i < MAP - 1; i++) for (let j = 1; j < MAP - 1; j++) {
    const key = keyOf(i, j);
    // Mushroom beds stay clear of grass, so their stalks stand out
    if (tiles[i][j] !== FLOOR || spires.has(key) || mushroomTiles.has(key) || world.vents.has(key) || world.rifts.has(key)) continue;
    const light = lightAt(i, j);
    let amount = grass[key];
    // Barren ground: grass grows five times slower, only on some tiles, and no further than a few tufts (the first
    // stage). Soil grows the full grass, so where things grow can be seen.
    const most = soil[key] ? 1 : hash(i, j, seed + 79) < BARREN_GRASS ? BARREN_GRASS_AT_MOST : 0;
    if (occupied.has(key) || light < GRASS_DIES_BELOW) amount -= 0.04 * seconds;
    else if (light >= GRASS_GROWS_ABOVE) amount += (soil[key] ? 1 : 0.2) * 0.008 * (0.6 + 0.8 * hash(i, j, seed + 77)) * Math.min(light, 1) * seconds;
    amount = Math.max(0, Math.min(most, amount));
    grass[key] = amount;
    const stage = amount < 0.1 ? 0 : 1 + Math.min(3, Math.floor((amount - 0.1) / 0.9 * 4));
    if (stage !== grassStage[key]) { grassStage[key] = stage; changed.push(key); }
  }
  return changed;
}

// ---------- Shore fungus: grows by the water in the dark and the twilight, dies in full light ----------

// Only for the eye, like grass: no rule reads it. It grows back over about three minutes, each tile at its own pace,
// and dies over half a minute in full light, under anything built, or on a rift that opened over it.
const SHORE_FUNGUS_GROWS_SECONDS = 180, SHORE_FUNGUS_DIES_SECONDS = 30;

function growShoreFungus(seconds: number) {
  const { shoreTiles, shoreFungus, occupied, rifts, seed } = world;
  for (const { i, j, key } of shoreTiles) {
    if (occupied.has(key) || rifts.has(key) || lightAt(i, j) > SHORE_FUNGUS_DIES_ABOVE) {
      shoreFungus[key] = Math.max(0, shoreFungus[key] - seconds / SHORE_FUNGUS_DIES_SECONDS);
    } else {
      const pace = 0.7 + 0.6 * hash(i, j, seed + 4207);
      shoreFungus[key] = Math.min(1, shoreFungus[key] + pace * seconds / SHORE_FUNGUS_GROWS_SECONDS);
    }
  }
}

// ---------- Mushrooms: glow in the dark, turn green and grow stalks in the light ----------

// The same thresholds as grass. Between them a patch keeps what it is doing, so it doesn't
// flicker back and forth at the edge of the light.
const MUSHROOMS_TURN_ABOVE = GRASS_GROWS_ABOVE, MUSHROOMS_REVERT_BELOW = GRASS_DIES_BELOW;
const TURNING_SECONDS = 2, STALKS_GROW_SECONDS = 60, STALKS_WITHER_SECONDS = 15;

// Each bed grows at its own pace, from 0.75 to 1.25, fixed by where it is
const paceOf = (patch: Patch): number => 0.75 + 0.5 * hash(patch.i, patch.j, world.seed + 78);

// What a bed gives in the light, in stalks a minute: one stalk per mushroom each time it ripens
export const bedYield = (patch: Patch): number => patch.dots.length * paceOf(patch) * 60 / STALKS_GROW_SECONDS;

function updateMushrooms(seconds: number) {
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

function updateFields(seconds: number) {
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

// ---------- Eating: everyone eats a potato every three minutes from a stockpile near their tent ----------

export const EATS_EVERY = 180000;    // milliseconds between one person's meals: a full campground eats one a minute
// How long a campground goes hungry before the first of its people leaves, and then the next, each, one at a time in
// the whole camp: long enough to see it coming and build a field, as trouble should build slowly
export const FIRST_LEAVES_AFTER = 120000, NEXT_LEAVES_AFTER = 90000;

// The key of the nearest stockpile of the tent's settlement within its range that has a potato, or null (a pile
// switched to another kind still feeds the tents while it holds potatoes)
function larderFor(tentKey: TileKey): TileKey | null {
  // Asked only for a campground that stands there
  const [ti, tj] = tileOf(tentKey), settlement = world.objects.get(tentKey)!.settlement;
  let best: TileKey | null = null, bestDistance = Infinity;
  for (const [key, object] of world.objects) {
    if (object.type !== 'pile' || object.potatoes === 0 || object.settlement !== settlement) continue;
    const [i, j] = tileOf(key), ci = i + PILE_SIZE / 2 - 0.5, cj = j + PILE_SIZE / 2 - 0.5;
    const distance = Math.hypot(ci - ti, cj - tj);
    if (footprintInRange(tentKey, i, j, PILE_SIZE, PILE_SIZE) && distance < bestDistance) { best = key; bestDistance = distance; }
  }
  return best;
}

// A campground's meals come as often as its people eat between them: one every three minutes for one, every minute
// for three. Nobody living there, nobody eats (those on their way in eat once they arrive).
export const residentsIn = (tent: Campground): number => tent.beds.filter(resident => resident && !resident.arriving).length;
function feedTents() {
  for (const [key, tent] of world.objects) {
    if (tent.type !== 'tent') continue;
    const residents = residentsIn(tent);
    if (!residents) { tent.hungrySince = null; tent.nextMeal = Math.max(tent.nextMeal, world.time + EATS_EVERY / BEDS_PER_TENT); continue; }
    if (world.time < tent.nextMeal) continue;
    const larder = larderFor(key);
    if (larder !== null) {
      // larderFor finds only stockpiles
      (world.objects.get(larder) as Pile).potatoes--;
      world.tally.eaten++;
      tent.nextMeal = world.time + EATS_EVERY / residents;
      tent.hungrySince = null;
      redrawObject(larder);  // the stockpile is drawn into the static layer
      continue;
    }
    // Hungry: try again every step; after a while the first leaves, then one by one
    tent.hungrySince ??= world.time;
    if (world.time - tent.hungrySince < FIRST_LEAVES_AFTER || !leaveOne(key)) continue;
    // One at a time in the whole camp, however many of its tents go hungry
    for (const other of world.objects.values()) {
      if (other.type === 'tent' && other.settlement === tent.settlement && other.hungrySince !== null) other.hungrySince = Math.max(other.hungrySince, world.time - FIRST_LEAVES_AFTER + NEXT_LEAVES_AFTER);
    }
  }
}

// ---------- The start ----------

// The starting base: the fire generate() placed, a campground in its light with three people living there, a half-full stockpile of stalks and a full one of potatoes
// (food for a quarter of an hour, time enough to build a field), everything else has to be paid for. Each goes where the most tiles around it stay open, so the base doesn't close a
// passage, and about three tiles from the fire. An exploration party founds its camp the same way, with what it
// carried in the two stockpiles (`supplies`). Returns the keys of the tent and the stockpiles of stalks and potatoes (null for
// any that found no room).
export interface StartingBase { tent: TileKey | null; pile: TileKey | null; larder: TileKey | null }
export function buildStartingBase(fireI: number, fireJ: number, supplies: { stalks: number; potatoes: number } = { stalks: Math.floor(PILE_HOLDS / 2), potatoes: PILE_HOLDS },
  residents: Resident[] | null = null): StartingBase {
  // A settlement of its own, the fire's if it has one already (generate() or foundCamp put a fire there)
  const fire = world.objects.get(keyOf(fireI, fireJ))!;
  const settlement = fire.settlement ??= newSettlementId();
  const openAround = (target: Footprint): number => {
    let open = 0;
    for (let i = target.i - 1; i <= target.i + target.length; i++) for (let j = target.j - 1; j <= target.j + target.depth; j++) {
      const inside = i >= target.i && i < target.i + target.length && j >= target.j && j < target.j + target.depth;
      if (!inside && walkable(i, j)) open++;
    }
    return open;
  };
  // Never right next to a mushroom bed: a bed at a wall may have only one open side
  const besideBed = (target: Footprint): boolean => {
    for (let i = target.i - 1; i <= target.i + target.length; i++) for (let j = target.j - 1; j <= target.j + target.depth; j++) {
      if (world.mushroomTiles.has(keyOf(i, j))) return true;
    }
    return false;
  };
  // Whether the tent's people can still walk from its door to the fire through the light, with `building` (a
  // footprint about to be placed) in the way too: a door that opens into a pocket closed off by rock, water and
  // the base itself would leave the fire unfed. Within DOOR_TO_FIRE steps, about as far as the base spreads.
  const DOOR_TO_FIRE = 14;
  const covers = (target: Footprint | null, i: number, j: number) => target && i >= target.i && i < target.i + target.length && j >= target.j && j < target.j + target.depth;
  const doorReachesFire = (tent: Footprint & { turned?: boolean }, building: Footprint | null): boolean => {
    const open = (i: number, j: number): boolean => walkable(i, j) && !covers(tent, i, j) && !covers(building, i, j) && lightAt(i, j) >= LIGHT_TO_WORK_IN;
    const door = doorSpots(tent.i, tent.j, tent.turned).find(([i, j]) => walkable(i, j) && !covers(building, i, j));
    if (!door || !open(...door)) return false;
    const seen = new Set([keyOf(...door)]);
    let frontier: [number, number][] = [door];
    for (let steps = 0; steps <= DOOR_TO_FIRE && frontier.length; steps++) {
      const next: [number, number][] = [];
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
  const soilUnder = (target: Footprint): number => {
    let tiles = 0;
    for (let a = 0; a < target.length; a++) for (let b = 0; b < target.depth; b++) tiles += world.soil[keyOf(target.i + a, target.j + b)];
    return tiles;
  };
  const place = (length: number, depth: number, fits: (target: Footprint) => boolean): Footprint | null => {
    let best: Footprint | null = null, bestScore = -Infinity;
    for (let i = fireI - 7; i <= fireI + 7; i++) for (let j = fireJ - 7; j <= fireJ + 7; j++) {
      const target = { i, j, length, depth };
      if (!roomFor(target) || !litToBuild(target) || !fits(target) || besideBed(target)) continue;
      const fromFire = Math.hypot(i + (length - 1) / 2 - fireI, j + (depth - 1) / 2 - fireJ);
      const score = openAround(target) - 2 * Math.abs(fromFire - 3) - 20 * soilUnder(target);
      if (score > bestScore) { bestScore = score; best = target; }
    }
    return best;
  };
  const built: StartingBase = { tent: null, pile: null, larder: null };
  const tent = place(TENT_LENGTH, TENT_DEPTH, target => lit(target) && doorReachesFire(target, null));
  if (!tent) return built;
  const tentKey = keyOf(tent.i, tent.j);
  world.objects.set(tentKey, { ...newTent(Math.floor(hash(tent.i, tent.j, world.seed) * 4), world.time + 1500, residents ?? Array.from({ length: BEDS_PER_TENT }, () => newLooks())), settlement });
  built.tent = tentKey;
  rebuildOccupancy();
  const inRange = (target: Footprint): boolean => footprintInRange(tentKey, target.i, target.j, target.length, target.depth) && doorReachesFire(tent, target);
  const pile = place(PILE_SIZE, PILE_SIZE, inRange);
  if (pile) {
    built.pile = keyOf(pile.i, pile.j);
    world.objects.set(built.pile, { ...newPile('stalks'), stalks: supplies.stalks, settlement });
    rebuildOccupancy();
  }
  const larder = place(PILE_SIZE, PILE_SIZE, inRange);
  if (larder) {
    built.larder = keyOf(larder.i, larder.j);
    world.objects.set(built.larder, { ...newPile('potatoes'), potatoes: supplies.potatoes, settlement });
    rebuildOccupancy();
  }
  return built;
}

// ---------- Founding a settlement ----------

// Where an exploration party lights its fire: on open floor within two tiles of where it stands, chosen like the
// first fire of the game (open ground, mushroom beds within reach), as close to the party as that allows and off
// the soil, which is for fields
const CAMP_FIRE_WITHIN = 2, BEDS_NEAR_FIRE = 4;
function campFireSpot(partyI: number, partyJ: number): [number, number] | null {
  let best: [number, number] | null = null, bestScore = -Infinity;
  for (let i = partyI - CAMP_FIRE_WITHIN; i <= partyI + CAMP_FIRE_WITHIN; i++) for (let j = partyJ - CAMP_FIRE_WITHIN; j <= partyJ + CAMP_FIRE_WITHIN; j++) {
    if (!roomFor({ i, j, length: 1, depth: 1 }) || world.mushroomTiles.has(keyOf(i, j))) continue;
    let open = 0;
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) open += walkable(i + a, j + b) ? 1 : 0;
    let beds = 0;
    for (const patch of world.fungus) if (Math.hypot(patch.i - i, patch.j - j) <= BEDS_NEAR_FIRE) beds++;
    const score = open * 0.4 + Math.min(beds, 3) * 3 - Math.hypot(i - partyI, j - partyJ) * 1.5 - world.soil[keyOf(i, j)] * 4;
    if (score > bestScore) { bestScore = score; best = [i, j]; }
  }
  return best;
}

// The party founds a settlement of its own where it stands: a fire, a campground where its three people live, a
// stockpile with its 14 stalks and another with its 10 potatoes, placed as the starting base is. The party is gone
// into it. Returns null once done, and names the new settlement on the party (`party.settlement`),
// or why it can't, changing nothing: 'dark' (its lantern is out, and it stands in no other light), 'room' (no room
// for the whole camp in the light), or 'near' and the settlement it would be too close to, as settlements stay
// apart: nothing of the new camp may stand within another settlement's range.
// Why a camp can't be founded
export type CampRefused = { why: 'dark' | 'room' } | { why: 'near'; settlement: number };
export function foundCamp(party: Party & { settlement?: number }): CampRefused | null {
  if (lightAt(party.i - 0.5, party.j - 0.5) < LIGHT_TO_WORK_IN) return { why: 'dark' };
  const spot = campFireSpot(Math.floor(party.i), Math.floor(party.j));
  if (!spot) return { why: 'room' };
  const [fireI, fireJ] = spot, settlement = newSettlementId();
  const near = tooCloseToAnother(fireI, fireJ, settlement);
  if (near !== null) return { why: 'near', settlement: near };
  world.objects.set(keyOf(fireI, fireJ), { ...newFire(), settlement });
  rebuildOccupancy();
  const built = buildStartingBase(fireI, fireJ, PARTY_SUPPLIES, party.people);
  const keys: (TileKey | null)[] = [keyOf(fireI, fireJ), built.tent, built.pile, built.larder];
  const why: CampRefused | null = keys.includes(null) ? { why: 'room' } : null;
  if (why) {
    for (const key of keys) if (key !== null) world.objects.delete(key);
    rebuildOccupancy();
    return why;
  }
  // None is null by now: any that was turned the camp down above
  for (const key of keys) redrawObject(key!);
  world.parties.splice(world.parties.indexOf(party), 1);
  party.settlement = settlement;
  world.lightChanges++;
  return null;
}
