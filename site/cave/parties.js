// Exploration parties: a donkey carrying provisions, three people and a lantern. A settlement equips one (20 stalks
// and 10 potatoes), and the player walks it through the dark and founds a new settlement where it stands: a fire,
// a tent and two stockpiles, stocked with what the party carried (simulation.js, foundCamp). The game starts
// with one.
//
// The party is an exception to the rule that the player only lays down infrastructure and assigns roles: it is
// steered by hand. It is the way to start a settlement apart from the others, as settlements never grow into
// each other (see Settlements in CLAUDE.md).
//
// Its lantern burns for PARTY_LIGHT_SECONDS in the dark. In the light of a fire or a vent it burns nothing and fills
// up again, twice as fast as it burns (December 2026), so a party can rest at a camp or a vent between stretches of
// dark. Once it is out the party stops where it is, and in the dark the lurkers come for it (lurkers.js): a party
// that hasn't found its place or a light by then is lost. One whose lantern went out in the light lights it again.

import { world, walkable } from './world.js?v=ASSET_VERSION';
import { partyStrength, inPlaceLight } from './light.js?v=ASSET_VERSION';
import { findPath, waypoints } from './paths.js?v=ASSET_VERSION';

export const PARTY_LIGHT_SECONDS = 240;  // as long as a fire burns
export const PARTY_REFILLS = 2;          // how many times faster than it burns the lantern fills in the light
export const PARTY_SPEED = 0.0006;             // tiles per millisecond: a donkey's pace, slower than a lurker on the hunt
// What the party carries into its new settlement: 14 stalks for one stockpile and 10 potatoes for the other. The
// other 6 of the 20 stalks it costs are the tent (4) and the fire (2).
export const PARTY_SUPPLIES = { stalks: 14, potatoes: 10 };

const hairColors = ['#3b2a22', '#6b4a2a', '#2a2a2e', '#8a6a3a'];
const skinColors = ['#e8b48e', '#c48e6a', '#8a5e44'];
const shirtColors = ['#3b4c5c', '#6a3b36', '#4c5c3b', '#5a4a6a', '#7a6a3a'];
const pick = list => list[Math.floor(Math.random() * list.length)];

// A party standing in the middle of tile (i, j), its lantern full. Its looks don't matter to the rules, so they
// come from Math.random, like a tent's, and the simulation's own random numbers stay the same.
export function newParty(i, j) {
  return {
    i: i + 0.5, j: j + 0.5, fromI: i + 0.5, fromJ: j + 0.5, path: [], light: 1, facing: 1, phase: Math.random() * 100,
    people: Array.from({ length: 3 }, () => ({ hair: pick(hairColors), skin: pick(skinColors), shirt: pick(shirtColors) })),
  };
}

// Send a party to tile (i, j), through the dark or the light, around rock, water and whatever is built. Returns
// false where it can't go: its lantern is out, or there is no way.
export function sendParty(party, i, j) {
  if (party.light <= 0 || !walkable(i, j)) return false;
  const fromI = Math.floor(party.i), fromJ = Math.floor(party.j);
  const tiles = findPath(fromI, fromJ, (a, b) => a === i && b === j, i, j);
  if (!tiles) return false;
  party.path = waypoints(party.i, party.j, tiles);
  if (party.path.length) party.path[party.path.length - 1] = { i: i + 0.5, j: j + 0.5 };
  else party.path.push({ i: i + 0.5, j: j + 0.5 });
  return true;
}

// The lantern burns down in the dark and fills up in a fire's or vent's light, and the party walks on along its path
// while it has light. The light follows the party tile by tile: the rules' light (lightAt) is worked out again each
// time it enters another tile.
export function updateParties(delta) {
  for (const party of world.parties) {
    party.fromI = party.i; party.fromJ = party.j;
    const before = partyStrength(party), burns = delta / 1000 / PARTY_LIGHT_SECONDS;
    if (inPlaceLight(Math.floor(party.i), Math.floor(party.j))) party.light = Math.min(1, party.light + burns * PARTY_REFILLS);
    else party.light = Math.max(0, party.light - burns);
    if (partyStrength(party) !== before) world.lightChanges++;
    // Without light it goes nowhere: it huddles where it is and waits
    if (party.light === 0) party.path = [];
    if (!party.path.length) continue;
    const tileI = Math.floor(party.i), tileJ = Math.floor(party.j);
    let distance = PARTY_SPEED * delta;
    while (party.path.length) {
      const target = party.path[0], di = target.i - party.i, dj = target.j - party.j, left = Math.hypot(di, dj);
      // Facing where it goes on screen, which runs along i - j
      if (Math.abs(di - dj) > 0.01) party.facing = di - dj > 0 ? 1 : -1;
      if (left > distance) { party.i += di / left * distance; party.j += dj / left * distance; break; }
      party.i = target.i; party.j = target.j; distance -= left;
      party.path.shift();
    }
    if (Math.floor(party.i) !== tileI || Math.floor(party.j) !== tileJ) world.lightChanges++;
  }
}

// The party on tile (i, j) or right beside it, the nearest, or null: the sprite is small, so a click near it counts
export function partyAt(i, j) {
  let best = null, bestDistance = 1.3;
  for (const party of world.parties) {
    const distance = Math.hypot(party.i - (i + 0.5), party.j - (j + 0.5));
    if (distance < bestDistance) { best = party; bestDistance = distance; }
  }
  return best;
}
