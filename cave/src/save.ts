// Saving and loading a game: the world turned into plain JSON and back.
//
// The cave itself (rock, wall heights, stalagmites, where the mushroom beds are) follows from the seed, so it isn't
// stored: loading generates the cave from the seed again and then puts back everything that changes while the game
// runs. That is the clock, the simulation's random numbers, the grass, the mushrooms, every object, the people,
// the exploration parties, the protagonist and the opening round their start, the caravans, the newcomers, the lurkers, the fissures (new ones open) and the blackdamp, the tally,
// and what the player has seen of the cave. What is worked out from the state (occupancy, light, ranges, the lurkers' fields,
// the static picture) isn't stored either; it is worked out again after loading.
//
// A loaded game goes on exactly as the saved one would have, step for step (`check.js roundtrip` checks this),
// with one exception: the lurkers' fields are worked out again from the loaded state, where the saved game would
// have kept the old ones until their next time (every 2 s of cave time, see lurkers.js); the same, unless the
// light changed since they were last worked out.
//
// Every save names its format and version, and only a save of this version loads: there is nowhere saves are kept
// yet, so a change to the state raises SAVE_VERSION without steps to bring older saves up to date (until December
// 2026 there were such steps, from version 1 on).

import { world, MAP, seededRandom, generate, rebuildOccupancy, rebuildRifts } from './world.ts';
import { refreshFields } from './lurkers.ts';
import type { TileKey, Building, Tally, Fissure, SeededRandom } from './world.ts';
import type { Person } from './people.ts';
import type { Party } from './parties.ts';
import type { Protagonist, Opening } from './protagonist.ts';
import type { Caravan } from './caravans.ts';
import type { Newcomer } from './newcomers.ts';
import type { Lurker } from './lurkers.ts';

export const SAVE_FORMAT = 'dark-cave';
export const SAVE_VERSION = 20;

// What isn't the world's but is saved with it, such as where the camera looks
export type SaveExtra = Record<string, unknown>;
// A person as saved: their mushroom bed as its place in the list of patches
export type SavedPerson = Omit<Person, 'patch'> & { patch: number | null };
// A saved game, as saveGame gives it and JSON.stringify writes it, in this order
export interface SavedGame {
  format: typeof SAVE_FORMAT;
  version: number;
  savedAt: string;
  map: number;
  seed: number;
  time: number;
  random: number;
  tally: Tally;
  fungus: [number, number][];
  grass: string;
  grassStage: string;
  shoreFungus: number[];
  seen: string;
  objects: [TileKey, Building][];
  people: SavedPerson[];
  parties: Party[];
  protagonist: Protagonist | null;
  opening: Opening | null;
  caravans: Caravan[];
  newcomers: Newcomer[];
  newcomerDue: Record<number, number>;
  names: Record<number, string>;
  lurkers: Lurker[] | null;
  fissures: Fissure[];
  nextRift: number;
  nextFissure: number;
  damp: string;
  extra: SaveExtra;
}
// What loadGame reads before it trusts the rest. The version is compared as it comes, not checked to be a number.
interface SaveHeader { format: unknown; version: number }

// Typed arrays go in as base64 of their bytes: exact, and far shorter than a list of numbers
const toBase64 = (array: Float32Array | Uint8Array): string => {
  const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
  let text = '';
  for (let k = 0; k < bytes.length; k += 0x8000) text += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
  return btoa(text);
};
const fromBase64 = <T>(text: string, Type: new (buffer: ArrayBuffer) => T): T => {
  const bytes = Uint8Array.from(atob(text), letter => letter.charCodeAt(0));
  return new Type(bytes.buffer);
};

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));

// The game as a plain object, ready for JSON.stringify. `extra` is for what isn't the world's but belongs with
// it, such as where the camera looks; loadGame hands it back.
export function saveGame(extra: SaveExtra = {}): SavedGame {
  const patchIndex = new Map(world.fungus.map((patch, index) => [patch, index]));
  return {
    format: SAVE_FORMAT,
    version: SAVE_VERSION,
    savedAt: new Date().toISOString(),
    map: MAP,
    seed: world.seed,
    time: world.time,
    // Seeded since the cave was generated (a game can only be saved after that)
    random: (world.random as SeededRandom).state(),
    tally: { ...world.tally },
    // Only what changes; where each patch is and how it looks follow from the seed
    fungus: world.fungus.map(patch => [patch.green, patch.stalks]),
    grass: toBase64(world.grass),
    grassStage: toBase64(world.grassStage),
    // Only the shore tiles, in their order (a few hundred numbers, where the whole grid would add 150 KB)
    shoreFungus: world.shoreTiles.map(tile => world.shoreFungus[tile.key]),
    seen: toBase64(world.seen),
    // In the order they were added: the simulation goes through them in that order
    objects: [...world.objects].map(([key, object]) => [key, copy(object)]),
    // A person's mushroom bed is a reference to the patch; stored as its place in the list
    people: world.people.map(person => ({ ...copy({ ...person, patch: null }), patch: person.patch ? patchIndex.get(person.patch)! : null })),
    parties: copy(world.parties),
    protagonist: copy(world.protagonist),
    opening: copy(world.opening),
    caravans: copy(world.caravans),
    newcomers: copy(world.newcomers),
    newcomerDue: copy(world.newcomerDue),
    names: copy(world.names),
    lurkers: world.lurkers ? copy(world.lurkers) : null,
    // The fissures, as new ones open; and the blackdamp on every tile
    fissures: copy(world.fissures),
    nextRift: world.nextRift,
    nextFissure: world.nextFissure,
    damp: toBase64(world.damp),
    extra: copy(extra),
  };
}

// Puts a saved game back, from what saveGame gave (after JSON.parse). Throws, leaving the world as it was, if
// the save isn't one, is of another version than this game, or was made for a cave of another size. Returns its `extra`.
export function loadGame(saved: unknown): SaveExtra {
  const header = saved as SaveHeader | null | undefined;
  if (!header || header.format !== SAVE_FORMAT) throw new Error('This is not a saved game.');
  if (header.version > SAVE_VERSION) throw new Error('This game was saved by a newer version.');
  if (header.version < SAVE_VERSION) throw new Error('This game was saved by an older version, which this one can\'t read.');
  const data = saved as SavedGame;
  if (data.map !== MAP) throw new Error(`This game was saved on a cave of ${data.map} tiles, not ${MAP}.`);
  // Read everything before touching the world, so a broken save fails without leaving half a game
  const grass = fromBase64(data.grass, Float32Array), grassStage = fromBase64(data.grassStage, Uint8Array);
  if (grass.length !== MAP * MAP || grassStage.length !== MAP * MAP) throw new Error('The saved grass does not fit the cave.');
  const seen = data.seen ? fromBase64(data.seen, Uint8Array) : new Uint8Array(MAP * MAP);
  if (seen.length !== MAP * MAP) throw new Error('What was seen of the cave does not fit it.');
  const damp = fromBase64(data.damp, Float32Array);
  if (damp.length !== MAP * MAP) throw new Error('The saved blackdamp does not fit the cave.');

  generate(data.seed);
  if (data.fungus.length !== world.fungus.length) throw new Error('The saved mushroom beds do not fit the cave.');
  if (data.shoreFungus.length !== world.shoreTiles.length) throw new Error('The saved shore fungus does not fit the cave.');
  world.time = data.time;
  const random = seededRandom(0);
  world.random = random;
  random.restore(data.random);
  world.tally = { ...world.tally, ...data.tally };
  data.fungus.forEach(([green, stalks], index) => Object.assign(world.fungus[index], { green, stalks }));
  world.grass = grass;
  world.grassStage = grassStage;
  data.shoreFungus.forEach((growth, index) => { world.shoreFungus[world.shoreTiles[index].key] = growth; });
  world.seen = seen;
  world.objects = new Map(data.objects.map(([key, object]) => [key, copy(object)]));
  world.people = data.people.map(person => ({ ...copy(person), patch: person.patch === null ? null : world.fungus[person.patch] }));
  world.parties = copy(data.parties);
  world.protagonist = copy(data.protagonist);
  world.opening = copy(data.opening);
  world.caravans = copy(data.caravans);
  world.newcomers = copy(data.newcomers);
  world.newcomerDue = copy(data.newcomerDue);
  world.names = copy(data.names);
  world.lurkers = data.lurkers ? copy(data.lurkers) : null;
  world.fissures = copy(data.fissures);
  world.nextRift = data.nextRift;
  world.nextFissure = data.nextFissure;
  world.damp = damp;
  rebuildRifts();
  world.redraw = []; world.fallen = [];
  // Counts up rather than back to the saved numbers: everything cached for the game before must be thrown away
  rebuildOccupancy();
  refreshFields();
  return data.extra ?? {};
}
