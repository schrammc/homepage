// Saving and loading a game: the world turned into plain JSON and back.
//
// The cave itself (rock, wall heights, stalagmites, where the mushroom beds are) follows from the seed, so it isn't
// stored: loading generates the cave from the seed again and then puts back everything that changes while the game
// runs. That is the clock, the simulation's random numbers, the grass, the mushrooms, every object, the people,
// the exploration parties, the caravans, the lurkers, the tally, and what the player has seen of the cave. What is worked out from the state (occupancy, light, ranges, the lurkers' fields,
// the static picture) isn't stored either; it is worked out again after loading.
//
// A loaded game goes on exactly as the saved one would have, step for step (`check.js roundtrip` checks this),
// with one exception: the lurkers' fields are worked out again from the loaded state, where the saved game would
// have kept the old ones until their next time (every 2 s of cave time, see lurkers.js); the same, unless the
// light changed since they were last worked out.
//
// Every save names its format and version. A change to the state that old saves can't simply be read into
// raises SAVE_VERSION and adds a step to `upgrades` that turns a save of the version before into the new one.

import { world, MAP, seededRandom, generate, rebuildOccupancy } from './world.js?v=ASSET_VERSION';
import { refreshFields } from './lurkers.js?v=ASSET_VERSION';

export const SAVE_FORMAT = 'dark-cave';
export const SAVE_VERSION = 11;

// upgrades[n] turns a save of version n into one of version n + 1
const upgrades = {
  // Version 2 remembers what the player has seen (explored.js). A save from before has none: what is lit now is
  // seen again as soon as the game is drawn, what was seen before and is dark now is unknown again.
  1: data => ({ ...data, version: 2, seen: null }),
  // Version 3 has settlements: every object names its own. Before, there was only one.
  2: data => ({ ...data, version: 3, objects: data.objects.map(([key, object]) => [key, { ...object, settlement: object.settlement ?? 1 }]) }),
  // Version 4 has exploration parties (parties.js). There were none before.
  3: data => ({ ...data, version: 4, parties: [] }),
  // Version 5 has trading posts and their caravans (caravans.js). There were none before.
  4: data => ({ ...data, version: 5, caravans: [] }),
  // Version 6 names trading posts and gives caravans routes set by hand, with two kinds of goods on the donkey.
  // A caravan from before fetched potatoes on its own; it keeps what it carried, and waits for a route.
  5: data => ({
    ...data, version: 6,
    objects: data.objects.map(([key, object]) => [key, object.type === 'post' ? { ...object, name: object.name ?? `Camp ${object.settlement} post` } : object]),
    caravans: data.caravans.map(({ carrying, target, ...caravan }) => ({
      ...caravan, route: { to: null, there: null, back: null }, trip: caravan.state === 'out' ? { to: target, there: null, back: 'potatoes' } : null,
      cargo: { stalks: 0, potatoes: carrying ?? 0 },
    })),
  }),
  // Version 7 has one stockpile that holds the kind of goods the player chooses, instead of woodpiles for stalks
  // and larders for potatoes
  6: data => ({
    ...data, version: 7,
    objects: data.objects.map(([key, object]) => {
      if (object.type === 'pile') return [key, { ...object, holds: 'stalks', potatoes: 0 }];
      if (object.type === 'larder') return [key, { ...object, type: 'pile', holds: 'potatoes', stalks: 0 }];
      return [key, object];
    }),
  }),
  // Version 8 has iron, swords and tools, which a stockpile and a caravan's donkey count as well (and mines and
  // forges, new objects)
  7: data => ({
    ...data, version: 8,
    objects: data.objects.map(([key, object]) => [key, object.type === 'pile' ? { iron: 0, swords: 0, tools: 0, ...object } : object]),
    caravans: data.caravans.map(caravan => ({ ...caravan, cargo: { iron: 0, swords: 0, tools: 0, ...caravan.cargo } })),
  }),
  // Version 9 has no markers: a settlement's range is its light. Markers from before are taken away.
  8: data => ({ ...data, version: 9, objects: data.objects.filter(([, object]) => object.type !== 'marker') }),
  // Version 10 has coal, in stockpiles, on caravans and from mines (a mine from before digs iron), and braziers. The
  // tally counts coal; it also gains what version 8 forgot to add to it, the iron mined and pieces smithed.
  9: data => ({
    ...data, version: 10,
    objects: data.objects.map(([key, object]) => [key, object.type === 'pile' ? { coal: 0, ...object }
      : object.type === 'mine' ? { yields: 'iron', coal: 0, ...object } : object]),
    caravans: data.caravans.map(caravan => ({ ...caravan, cargo: { coal: 0, ...caravan.cargo } })),
    tally: { mined: 0, smithed: 0, coalMined: 0, coalBurned: 0, ...data.tally },
  }),
  // Version 11: lurkers strike caravans in the dark. A caravan has health and remembers what it set out with.
  10: data => ({
    ...data, version: 11,
    caravans: data.caravans.map(caravan => ({ health: 1, setOutWith: { ...caravan.cargo }, safeUntil: 0, ...caravan })),
    tally: { caravanStrikes: 0, caravansLost: 0, lurkersTook: 0, ...data.tally },
  }),
};

// Typed arrays go in as base64 of their bytes: exact, and far shorter than a list of numbers
const toBase64 = array => {
  const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
  let text = '';
  for (let k = 0; k < bytes.length; k += 0x8000) text += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
  return btoa(text);
};
const fromBase64 = (text, Type) => {
  const bytes = Uint8Array.from(atob(text), letter => letter.charCodeAt(0));
  return new Type(bytes.buffer);
};

const copy = value => JSON.parse(JSON.stringify(value));

// The game as a plain object, ready for JSON.stringify. `extra` is for what isn't the world's but belongs with
// it, such as where the camera looks; loadGame hands it back.
export function saveGame(extra = {}) {
  const patchIndex = new Map(world.fungus.map((patch, index) => [patch, index]));
  return {
    format: SAVE_FORMAT,
    version: SAVE_VERSION,
    savedAt: new Date().toISOString(),
    map: MAP,
    seed: world.seed,
    time: world.time,
    random: world.random.state(),
    tally: { ...world.tally },
    // Only what changes; where each patch is and how it looks follow from the seed
    fungus: world.fungus.map(patch => [patch.green, patch.stalks]),
    grass: toBase64(world.grass),
    grassStage: toBase64(world.grassStage),
    seen: toBase64(world.seen),
    // In the order they were added: the simulation goes through them in that order
    objects: [...world.objects].map(([key, object]) => [key, copy(object)]),
    // A person's mushroom bed is a reference to the patch; stored as its place in the list
    people: world.people.map(person => ({ ...copy({ ...person, patch: null }), patch: person.patch ? patchIndex.get(person.patch) : null })),
    parties: copy(world.parties),
    caravans: copy(world.caravans),
    lurkers: world.lurkers ? copy(world.lurkers) : null,
    extra: copy(extra),
  };
}

// Puts a saved game back, from what saveGame gave (after JSON.parse). Throws, leaving the world as it was, if
// the save isn't one, is newer than this game, or was made for a cave of another size. Returns its `extra`.
export function loadGame(saved) {
  if (!saved || saved.format !== SAVE_FORMAT) throw new Error('This is not a saved game.');
  if (saved.version > SAVE_VERSION) throw new Error('This game was saved by a newer version.');
  let data = saved;
  for (let version = data.version; version < SAVE_VERSION; version++) data = upgrades[version](data);
  if (data.map !== MAP) throw new Error(`This game was saved on a cave of ${data.map} tiles, not ${MAP}.`);
  // Read everything before touching the world, so a broken save fails without leaving half a game
  const grass = fromBase64(data.grass, Float32Array), grassStage = fromBase64(data.grassStage, Uint8Array);
  if (grass.length !== MAP * MAP || grassStage.length !== MAP * MAP) throw new Error('The saved grass does not fit the cave.');
  const seen = data.seen ? fromBase64(data.seen, Uint8Array) : new Uint8Array(MAP * MAP);
  if (seen.length !== MAP * MAP) throw new Error('What was seen of the cave does not fit it.');

  generate(data.seed);
  if (data.fungus.length !== world.fungus.length) throw new Error('The saved mushroom beds do not fit the cave.');
  world.time = data.time;
  world.random = seededRandom(0);
  world.random.restore(data.random);
  world.tally = { ...world.tally, ...data.tally };
  data.fungus.forEach(([green, stalks], index) => Object.assign(world.fungus[index], { green, stalks }));
  world.grass = grass;
  world.grassStage = grassStage;
  world.seen = seen;
  world.objects = new Map(data.objects.map(([key, object]) => [key, copy(object)]));
  world.people = data.people.map(person => ({ ...copy(person), patch: person.patch === null ? null : world.fungus[person.patch] }));
  world.parties = copy(data.parties);
  world.caravans = copy(data.caravans);
  world.lurkers = data.lurkers ? copy(data.lurkers) : null;
  world.redraw = []; world.fallen = [];
  // Counts up rather than back to the saved numbers: everything cached for the game before must be thrown away
  rebuildOccupancy();
  refreshFields();
  return data.extra ?? {};
}
