// The protagonist: the one the player steers, alone at the start of a game, with a lantern (December 2026). They
// carry the story: only they meet people and lead them. They walk through the dark and the light like a party, their
// lantern burns down in the dark and fills again in a fire's or vent's light, and they are hard to kill: lurkers
// that catch them with their lantern out strike them and run off, and their health comes back in the light. Their
// death ends the game. They don't gather, carry or build (see "A protagonist" in CLAUDE.md).
//
// The opening, placed from the seed when a game starts: not far from the start a dead man lies in the dark, his
// lantern gone out, and his donkey stands beside him with the supplies. Further on, three survivors huddle round a
// fire that has all but gone out. The donkey follows the protagonist once found; at the survivors' fire a scene
// plays (main.ts), and the three join the protagonist as a party that walks with them (`follows`), which founds the
// first camp as any party does.

import { world, walkable, newLooks, keyOf, seededRandom, MAP, WALL } from './world.ts';
import { inPlaceLight, partyStrength } from './light.ts';
import { findPath, waypoints, walkingDistances } from './paths.ts';
import { PARTY_LIGHT_SECONDS, PARTY_REFILLS, PARTY_SPEED, newParty } from './parties.ts';
import type { Looks } from './world.ts';
import type { Waypoint } from './paths.ts';
import type { Party } from './parties.ts';

export interface Protagonist {
  i: number; j: number; fromI: number; fromJ: number; path: Waypoint[];
  // The lantern, 1 full to 0 out, as a party's
  light: number;
  // 1 whole to 0 dead
  health: number;
  facing: number; phase: number;
  // No lurker strikes again before this (cave time)
  safeUntil: number;
}

// Walking alone, a little faster than a party with its donkey; with followers, at their pace, so they keep up
export const PROTAGONIST_SPEED = 0.0008;
// In the dark with the lantern out they still walk, slowly, feeling their way: a lurker on the hunt is faster
const GROPES = 0.4;
// A lurker's strike, and how long the others leave them alone after one: four strikes kill, and between them there is
// time to reach the light
export const PROTAGONIST_STRUCK = 0.25, STRUCK_GAP = 15000;
// Health comes back in a fire's or vent's light, from nothing to whole in two minutes
const HEALS_SECONDS = 120;

export function newProtagonist(i: number, j: number): Protagonist {
  return { i: i + 0.5, j: j + 0.5, fromI: i + 0.5, fromJ: j + 0.5, path: [], light: 1, health: 1, facing: 1, phase: 0, safeUntil: 0 };
}

// The party that walks with the protagonist: the donkey once found, and the survivors once they join
export const follower = (): Party | null => world.parties.find(party => party.follows) ?? null;

// Send the protagonist to tile (i, j). Returns false where there is no way.
export function sendProtagonist(i: number, j: number): boolean {
  const hero = world.protagonist;
  if (!hero || !walkable(i, j)) return false;
  const tiles = findPath(Math.floor(hero.i), Math.floor(hero.j), (a, b) => a === i && b === j, i, j);
  if (!tiles) return false;
  hero.path = waypoints(hero.i, hero.j, tiles);
  if (hero.path.length) hero.path[hero.path.length - 1] = { i: i + 0.5, j: j + 0.5 };
  else hero.path.push({ i: i + 0.5, j: j + 0.5 });
  return true;
}

// Walk along a path at `speed` tiles a millisecond for `delta` milliseconds, facing the way it goes on screen
function walk(walker: { i: number; j: number; path: Waypoint[]; facing: number }, distance: number): void {
  while (walker.path.length) {
    const target = walker.path[0], di = target.i - walker.i, dj = target.j - walker.j, left = Math.hypot(di, dj);
    if (Math.abs(di - dj) > 0.01) walker.facing = di - dj > 0 ? 1 : -1;
    if (left > distance) { walker.i += di / left * distance; walker.j += dj / left * distance; return; }
    walker.i = target.i; walker.j = target.j; distance -= left;
    walker.path.shift();
  }
}

// Each step: the lantern burns or fills, health comes back in the light, the protagonist walks on, and the party
// that follows them keeps close. The light follows them tile by tile, as a party's.
export function updateProtagonist(delta: number): void {
  const hero = world.protagonist;
  if (!hero || hero.health <= 0) return;
  hero.fromI = hero.i; hero.fromJ = hero.j;
  const before = partyStrength(hero), burns = delta / 1000 / PARTY_LIGHT_SECONDS;
  const inLight = inPlaceLight(Math.floor(hero.i), Math.floor(hero.j));
  hero.light = inLight ? Math.min(1, hero.light + burns * PARTY_REFILLS) : Math.max(0, hero.light - burns);
  if (inLight) hero.health = Math.min(1, hero.health + delta / 1000 / HEALS_SECONDS);
  if (partyStrength(hero) !== before) world.lightChanges++;
  const tileI = Math.floor(hero.i), tileJ = Math.floor(hero.j);
  const party = follower();
  const speed = (party ? PARTY_SPEED : PROTAGONIST_SPEED) * (hero.light > 0 || inLight ? 1 : GROPES);
  walk(hero, speed * delta);
  if (Math.floor(hero.i) !== tileI || Math.floor(hero.j) !== tileJ) world.lightChanges++;
  if (party) keepUp(party, hero);
}

// The following party walks to the protagonist whenever they are more than a tile and a half away, and shares their
// lantern: it has none of its own (the dead man's went out, the survivors' oil is gone), so it is lit while theirs is
const KEEPS_WITHIN = 1.5;
function keepUp(party: Party, hero: Protagonist): void {
  party.light = hero.light;
  const away = Math.hypot(party.i - hero.i, party.j - hero.j);
  if (away <= KEEPS_WITHIN) { party.path = []; return; }
  const goalI = Math.floor(hero.i), goalJ = Math.floor(hero.j);
  const goal = party.path[party.path.length - 1];
  if (goal && Math.floor(goal.i) === goalI && Math.floor(goal.j) === goalJ) return;
  const tiles = findPath(Math.floor(party.i), Math.floor(party.j), (a, b) => a === goalI && b === goalJ, goalI, goalJ);
  if (tiles) party.path = waypoints(party.i, party.j, tiles);
}

// A lurker reaches the protagonist with their lantern out: a blow, and the pack runs off. Returns whether it landed.
export function strikeProtagonist(): boolean {
  const hero = world.protagonist;
  if (!hero || world.time < hero.safeUntil) return false;
  hero.health = Math.max(0, hero.health - PROTAGONIST_STRUCK);
  hero.safeUntil = world.time + STRUCK_GAP;
  hero.path = hero.health > 0 ? hero.path : [];
  world.fallen.push({ type: 'struck', i: hero.i, j: hero.j, why: hero.health > 0 ? 'protagonist' : 'protagonist-dead' });
  return true;
}

// Whether the protagonist is dark and lost to the lurkers: lantern out, outside a fire's or vent's light
export const protagonistLost = (): boolean => {
  const hero = world.protagonist;
  return !!hero && hero.health > 0 && hero.light <= 0 && world.time >= hero.safeUntil;
};

// ---------- The opening ----------

export type OpeningStage = 'alone' | 'donkey' | 'joined';
export interface Opening {
  stage: OpeningStage;
  // Where the dead man lies, for ever, and where his donkey waits until it is found
  dead: { i: number; j: number }; donkey: { i: number; j: number }; deadLooks: Looks;
  // The survivors' fire: its tile, and how much fuel it has (held low until the scene, then it dies out)
  fire: { i: number; j: number }; fuel: number;
  // The three survivors round it, until they join, and where each stands
  survivors: Looks[]; spots: { i: number; j: number }[];
  // Whether the survivors have said that Yarrick went out with the donkey (once, if the protagonist comes without it)
  asked: boolean;
}

// The survivors' fire burns this low until the scene: a few tiles of light, the lurkers close round it
export const OPENING_FIRE_FUEL = 0.16;
// After the scene it goes out over this long
const OPENING_FIRE_DIES_SECONDS = 45;
// How far the protagonist is from the dead man, and from the survivors' fire, in steps of walking
const DEAD_AT = [8, 12], FIRE_AT = [22, 32];
// How close the protagonist comes for the donkey to be found, and for the survivors to see them
export const FINDS_WITHIN = 1.8, MEETS_WITHIN = 2.6;

// Lay the opening out from tile (i, j), where the protagonist starts: the survivors' fire on open floor 22-32 steps
// away, the dead man and his donkey on the way there, 8-12 steps out. From random numbers of their own, so nothing
// else in the cave moves. Returns null where the cave has no such place (then the game starts without one).
export function placeOpening(i: number, j: number): Opening | null {
  const random = seededRandom(world.seed ^ 0x0BE1);
  const { cost } = walkingDistances([keyOf(i, j)], FIRE_AT[1] + 1);
  const open = (a: number, b: number) => {
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) {
      const key = keyOf(a + x, b + y);
      if (!walkable(a + x, b + y) || world.soil[key] || world.paving[key] || world.mushroomTiles.has(key) || world.spires.has(key)) return false;
    }
    return true;
  };
  const candidates: [number, number][] = [];
  for (let key = 0; key < cost.length; key++) {
    if (!(cost[key] >= FIRE_AT[0] && cost[key] <= FIRE_AT[1])) continue;
    const a = Math.floor(key / MAP), b = key % MAP;
    if (open(a, b) && world.tiles[a][b] !== WALL) candidates.push([a, b]);
  }
  if (!candidates.length) return null;
  const [fireI, fireJ] = candidates[Math.floor(random() * candidates.length)];
  const way = findPath(i, j, (a, b) => a === fireI && b === fireJ, fireI, fireJ);
  if (!way || way.length < DEAD_AT[1] + 2) return null;
  const deadAt = DEAD_AT[0] + Math.floor(random() * (DEAD_AT[1] - DEAD_AT[0] + 1));
  const [deadI, deadJ] = way[deadAt - 1], [donkeyI, donkeyJ] = way[deadAt];
  // The three stand and sit round the fire, a little apart, each on open floor
  const around: [number, number][] = [[1.1, 0.2], [-0.2, 1.1], [-0.9, -0.6], [0.8, -0.9], [-1, 0.7]];
  const spots = around.filter(([a, b]) => walkable(Math.floor(fireI + 0.5 + a), Math.floor(fireJ + 0.5 + b))).slice(0, 3)
    .map(([a, b]) => ({ i: fireI + 0.5 + a, j: fireJ + 0.5 + b }));
  while (spots.length < 3) spots.push({ i: fireI + 0.5 + 0.6 * spots.length, j: fireJ + 1.2 });
  return {
    stage: 'alone', dead: { i: deadI, j: deadJ }, donkey: { i: donkeyI, j: donkeyJ },
    fire: { i: fireI, j: fireJ }, fuel: OPENING_FIRE_FUEL,
    survivors: Array.from({ length: 3 }, () => newLooks(random)), spots, deadLooks: newLooks(random),
    asked: false,
  };
}

// What the opening does on its own each step: the survivors' fire holds until they join, then dies out
export function updateOpening(delta: number): void {
  const opening = world.opening;
  if (!opening) return;
  const before = opening.fuel;
  if (opening.stage !== 'joined') opening.fuel = OPENING_FIRE_FUEL;
  else opening.fuel = Math.max(0, opening.fuel - delta / 1000 / OPENING_FIRE_DIES_SECONDS * OPENING_FIRE_FUEL);
  if (opening.fuel !== before) world.lightChanges++;
}

// The protagonist has come to the dead man: the donkey follows them from now on
export function findDonkey(): void {
  const opening = world.opening!;
  const donkey = newParty(opening.donkey.i, opening.donkey.j, []);
  donkey.follows = true;
  donkey.light = world.protagonist!.light;
  world.parties.push(donkey);
  opening.stage = 'donkey';
  world.lightChanges++;
}

// After the scene: the three survivors join the party with the donkey
export function survivorsJoin(): void {
  const opening = world.opening!;
  follower()!.people = opening.survivors;
  opening.survivors = [];
  opening.stage = 'joined';
}

// How far the protagonist is from a point, in tiles
export const protagonistFrom = (i: number, j: number): number => {
  const hero = world.protagonist;
  return hero ? Math.hypot(hero.i - i, hero.j - j) : Infinity;
};
