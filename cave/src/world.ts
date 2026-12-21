// The cave itself: the tiles, what grows and stands on them, and the people.
// No drawing and no input here. Everything that changes during a game lives in `world`,
// so the other modules share one state rather than a dozen loose variables.

import type { Person } from './people.ts';
import type { Lurker } from './lurkers.ts';
import type { Party } from './parties.ts';
import type { Protagonist, Opening } from './protagonist.ts';
import type { Caravan } from './caravans.ts';
import type { Newcomer } from './newcomers.ts';
import type { Ruin, RuinStyle, DebrisKind, ColumnKind, Gate } from './ruins.ts';
import { generateRuins, crackTheRuins } from './ruins.ts';

export const MAP = 168;
export const WALL = 1, FLOOR = 0, WATER = 2;
export const TENT_LENGTH = 3, TENT_DEPTH = 2;  // tiles along i and along j
export const FIRE_BURNS_SECONDS = 240;         // from full to out, unless someone feeds it
// An iron brazier burns coal, and only coal: half an hour from full to out, and a coal fills a fifth of it, so one
// takes about 0.17 coal a minute and a coal mine (about 0.55 a minute with the walking) keeps three burning. At 8
// minutes one brazier took all a mine gave.
export const BRAZIER_BURNS_SECONDS = 1800;
// A stockpile covers 2 x 2 tiles and holds 15 of one kind of goods, the kind the player chose for it
export const PILE_SIZE = 2, PILE_HOLDS = 15;
// What a stockpile can hold. Until December 2026 there were woodpiles for stalks and larders for potatoes; one
// building with a choice keeps the build tools from growing by one for every new kind of goods.
// Iron and coal come from mines, swords and tools from forges (December 2026). Coal burns in braziers, which cost
// tools to build; swords have no use yet.
export const GOODS = ['stalks', 'potatoes', 'coal', 'iron', 'swords', 'tools'] as const;
export type Goods = typeof GOODS[number];
export type GoodsCounts = Record<Goods, number>;
// Fields cover 2 x 2 tiles as well
export const FIELD_SIZE = 2;
// A trading post covers 2 x 2 tiles, one to a settlement, with its caravan (caravans.js)
export const POST_SIZE = 2;
// A mine stands beside a vein of iron ore or a seam of coal and digs what it stands by. A forge stands anywhere in the
// light and burns a coal for each piece it makes; over a magma vent it is an anvil by the trench and burns nothing
// (December 2026; until then it could only stand over a vent, and iron and coal were of no use to most camps). Each
// 2 x 2 (people.js has their work).
export const MINE_SIZE = 2, FORGE_SIZE = 2;
export const MINE_HOLDS = 10;          // iron or coal waiting at a mine to be carried to a stockpile, at most
export const FORGE_HOLDS_IRON = 6;     // iron a forge keeps at hand
export const FORGE_HOLDS = 6;          // swords and tools waiting at a forge, together, at most
export const FORGE_HOLDS_COAL = 4;     // coal a forge without a vent keeps at hand
export const COAL_PER_PIECE = 1;       // what such a forge burns for each piece
export const FORGE_MAKES = ['tools', 'swords'] as const;
export type ForgeMakes = typeof FORGE_MAKES[number];
export type MineYields = 'iron' | 'coal';
export const IRON_PER_PIECE = 2;       // iron for one sword or one set of tools

// What can grow on a field: seconds from planting to ripe in the light, and what one harvest gives.
// Only potatoes for now; a field is planted with its `crop`, so other crops can follow.
export const CROPS = { potato: { growSeconds: 120, harvest: 4 } };
export type Crop = keyof typeof CROPS;

// Its state can be read and set again, so a saved game goes on drawing the same numbers
export interface SeededRandom {
  (): number;
  state: () => number;
  restore: (saved: number) => void;
}
export type Random = () => number;
export function seededRandom(seed: number): SeededRandom {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return Object.assign(next, { state: () => state, restore: (saved: number) => { state = saved >>> 0; } });
}

export function hash(a: number, b: number, salt = 0): number {
  let h = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(salt | 0, 362437);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ---------- Types ----------

// A tile's key, i * MAP + j: how tiles are named in sets, maps and flat arrays
export type TileKey = number;
export type Tile = typeof WALL | typeof FLOOR | typeof WATER;
// A rectangle of tiles, from its corner (i, j), `length` along i and `depth` along j
export interface Footprint { i: number; j: number; length: number; depth: number }

// What someone looks like; nothing else about them is kept
export interface Looks { hair: string; skin: string; shirt: string }
// Who holds a bed: their looks, and whether they are still on the way in from the dark
export interface Resident extends Looks { arriving?: boolean }

// What every building has: the settlement it belongs to (none for the first fire of a new cave, until a camp is
// founded around it) and how far the lurkers have gnawed it down, 0 to 1
interface BuildingBase { settlement?: number; gnawed?: number }
export interface Fire extends BuildingBase { type: 'fire'; phase: number; fuel: number }
export interface Brazier extends BuildingBase { type: 'brazier'; phase: number; fuel: number }
export interface Pile extends BuildingBase, GoodsCounts { type: 'pile'; holds: Goods }
export interface Field extends BuildingBase { type: 'field'; crop: Crop; planted: boolean; growth: number; stage: number }
export interface Post extends BuildingBase { type: 'post' }
export interface Mine extends BuildingBase { type: 'mine'; yields: MineYields; iron: number; coal: number; progress: number }
// `vent`: built over a magma vent, whose heat is its fire; otherwise it burns `coal`
export interface Forge extends BuildingBase { type: 'forge'; makes: ForgeMakes; iron: number; coal: number; vent: boolean; swords: number; tools: number; progress: number }
export interface Campground extends BuildingBase {
  type: 'tent'; variant: number; turned: boolean; nextSpawn: number; nextMeal: number; hungrySince: number | null;
  beds: (Resident | null)[];
}
export type Building = Fire | Brazier | Pile | Field | Post | Mine | Forge | Campground;
export type BuildingType = Building['type'];

// A mushroom bed: where its dots stand within the tile, how green it is and how far its stalks have grown (0 to 1)
export interface Patch { i: number; j: number; dots: [number, number][]; green: number; stalks: number }
// A shore tile the red horns grow on, and where each horn stands within it
export interface ShoreCap { i: number; j: number; size: number; flip: boolean; from: number }
export interface ShoreTile { i: number; j: number; key: TileKey; caps: ShoreCap[] }
export interface Fissure { id: number; lines: [number, number][][]; tiles: TileKey[]; surge: { start: number; push: number } }

export type Tally = Record<'harvested' | 'burned' | 'wasted' | 'stored' | 'fetched' | 'carriedInside' | 'dug' | 'eaten'
  | 'came' | 'left' | 'newcomersTaken' | 'peopleLost' | 'lurkersAte' | 'destroyed' | 'partiesLost' | 'traded' | 'mined'
  | 'smithed' | 'coalMined' | 'coalBurned' | 'caravanStrikes' | 'caravansLost' | 'lurkersTook', number>;
const newTally = (): Tally => ({ harvested: 0, burned: 0, wasted: 0, stored: 0, fetched: 0, carriedInside: 0, dug: 0, eaten: 0, came: 0, left: 0, newcomersTaken: 0, peopleLost: 0, lurkersAte: 0, destroyed: 0, partiesLost: 0, traded: 0, mined: 0, smithed: 0, coalMined: 0, coalBurned: 0, caravanStrikes: 0, caravansLost: 0, lurkersTook: 0 });

// Something that happened since the sound and the hints last looked: a building brought down, a surge, a rift, a
// caravan struck or resting, someone coming, leaving or taken
export interface Fallen {
  type: BuildingType | 'surge' | 'rift' | 'rest' | 'newcomer' | 'struck' | 'caravan' | 'left' | 'came';
  i: number; j: number;
  settlement?: number; post?: TileKey; why?: string; taken?: number; leaving?: boolean; fires?: number;
}

export interface World {
  seed: number;
  tiles: Tile[][];
  heights: number[][];
  spires: Set<TileKey>;
  fungus: Patch[];
  mushroomTiles: Set<TileKey>;
  shoreTiles: ShoreTile[];
  shoreFungus: Float32Array;
  lurkers: Lurker[] | null;
  objects: Map<TileKey, Building>;
  occupied: Map<TileKey, TileKey>;
  blocked: Uint8Array;
  grass: Float32Array;
  grassStage: Uint8Array;
  soil: Uint8Array;
  vents: Set<TileKey>;
  ore: Set<TileKey>;
  coal: Set<TileKey>;
  fissures: Fissure[];
  rifts: Set<TileKey>;
  damp: Float32Array;
  nextRift: number;
  nextFissure: number;
  seen: Uint8Array;
  ruins: Ruin[];
  ruinAt: Map<TileKey, number>;
  paving: Uint8Array;
  columns: Map<TileKey, ColumnKind>;
  debris: Map<TileKey, DebrisKind>;
  stairs: Map<TileKey, 'i' | 'j'>;
  gates: Map<TileKey, Gate>;
  pits: Set<TileKey>;
  ruinStyle: RuinStyle;
  // Where each site of ruins lies, its corner and size, for the brutes that keep to theirs (lurkers.ts)
  ruinSites: { i: number; j: number; size: number }[];
  objectChanges: number;
  lightChanges: number;
  redraw: Footprint[];
  fallen: Fallen[];
  people: Person[];
  parties: Party[];
  protagonist: Protagonist | null;
  opening: Opening | null;
  caravans: Caravan[];
  newcomers: Newcomer[];
  newcomerDue: Record<number, number>;
  names: Record<number, string>;
  time: number;
  tally: Tally;
  random: Random;
}

export const world: World = {
  seed: 0,
  tiles: [],      // tiles[i][j]: WALL, FLOOR or WATER
  heights: [],    // heights[i][j]: how tall a wall stands, in pixels
  spires: new Set(),     // keys of tiles with a stalagmite
  // Mushroom patches: { i, j, dots, green, stalks }. They glow in the dark; in the light they turn
  // green (0 to 1) and grow stalks (0 to 1, 1 is ripe), which will one day feed the fires.
  fungus: [],
  mushroomTiles: new Set(),  // keys of the tiles with a patch: no grass grows there
  // Shore fungus: small red horns on floor beside the ponds. `shoreTiles` lists the tiles it can grow on, with where
  // its caps stand (from the seed); `shoreFungus` holds how far it has grown on each tile, 0 to 1 (it changes)
  shoreTiles: [],
  shoreFungus: new Float32Array(0),
  // The creatures of the dark (lurkers.js), placed when the simulation first runs, as they start in the dark
  lurkers: null,
  // Objects are stored by their anchor tile (the one farthest back); occupied maps every tile they cover to that anchor
  objects: new Map(),
  occupied: new Map(),
  // 1 for every tile nobody can step on (rock, water, a stalagmite, an object other than a field), 0 for open floor
  // and fields: rebuilt with
  // the occupancy, as the paths ask about tiles hundreds of thousands of times
  blocked: new Uint8Array(0),
  // Grass on every floor tile: an amount from 0 to 1 that grows in the light and dies in the dark,
  // and the visible stage (0 to 4) it was last drawn at
  grass: new Float32Array(0),
  grassStage: new Uint8Array(0),
  // 1 for every floor tile of soil, where fields grow (from the seed, like the rock)
  soil: new Uint8Array(0),
  // Keys of the floor tiles with a magma vent: a crack of molten rock that glows for ever, lighting the ground
  // around it like a fire that needs no fuel. Nobody walks or builds on one. From the seed.
  vents: new Set(),
  // Keys of the wall tiles with a vein of iron ore in them: tall rock beside the floor, in a few clusters. From
  // the seed. A mine beside one digs iron.
  ore: new Set(),
  // Keys of the wall tiles with a seam of coal, the same way. A mine beside one digs coal.
  coal: new Set(),
  // Rifts in the floor that breathe blackdamp (blackdamp.js): { id, lines, tiles, surge }, `lines` polylines through
  // the tile centres for the picture, `tiles` the keys of the floor tiles they cross, `surge.start` when its next
  // surge begins to gather. The first few follow from the seed; more open as the game goes on, so they are saved.
  fissures: [],
  // The keys of every fissure's tiles: nobody walks or builds there (worked out from `fissures`)
  rifts: new Set(),
  // How thick the blackdamp lies on each tile, 0 to 1: it drowns the light (light.js) and smothers fires
  damp: new Float32Array(0),
  // When the next fissure opens, in cave time; and the number the next one gets
  nextRift: 0,
  nextFissure: 0,
  // How much of each tile the player has seen, 0 to 255 (explored.js)
  seen: new Uint8Array(0),
  // The dwarves' ruins (ruins.ts), from the seed: the buildings, which building each of their tiles belongs to, the
  // paving on each tile (0 none, or PAVED, PAVED_DRUM, RUBBLE), the columns (also in spires, so they block), what lies
  // about (only for the eye) and which kind of ruins this cave has
  ruins: [],
  ruinAt: new Map(),
  paving: new Uint8Array(0),
  columns: new Map(),
  debris: new Map(),
  // Steps up to a hall's door, by the way they face; the city's gates, by the tile that draws each
  stairs: new Map(),
  gates: new Map(),
  // The sealed pit before a city's great hall, by the tile whose back corner is its middle
  pits: new Set(),
  ruinStyle: 'none',
  ruinSites: [],
  // Counters that derived things check to know when to update: objectChanges counts changes to which objects
  // stand where (ranges, paths), lightChanges anything that moves the light (a fire built, removed, burning
  // down or fed). Kept apart because the light changes nearly every step while fires burn low, and a tent's
  // range, which only needs the objects, is too dear to work out that often.
  objectChanges: 0,
  lightChanges: 0,
  // Footprints ({ i, j, length, depth }) whose look in the static layer changed (a stockpile's stock, an object
  // built or removed), for the renderer to redraw
  redraw: [],
  // Buildings the lurkers brought down since the sound last looked ({ type, i, j }), for the crash it plays
  fallen: [],
  people: [],
  // Exploration parties (parties.js): a donkey, three people and a lantern, steered through the dark to found a
  // settlement. Not objects: they walk, and stand on nothing.
  parties: [],
  // The one the player steers (protagonist.ts), and the opening laid out round their start; null on the start
  // screen's cave and in the checks that start from a camp
  protagonist: null,
  opening: null,
  // Caravans (caravans.js): two people, a donkey and a lantern, one to each trading post, fetching food from other
  // settlements. Not objects either.
  caravans: [],
  // People walking in from the dark to a free bed, or out into it, each with a small lantern (newcomers.js)
  newcomers: [],
  // When each settlement may next take in a newcomer, by its number
  newcomerDue: {},
  // Each settlement's name, by its number, given when a party founds it; its trading post goes by it too
  names: {},
  time: 0,          // milliseconds of simulation so far
  // Where the stalks went, for the balance check: harvested, burned in fires, wasted (fed to a fire past full),
  // stored in and fetched from stockpiles, carried inside a tent by someone going home; and the food:
  // potatoes dug and eaten; people who came in from the dark, who left, who were taken on the way, who were lost with a
  // tent; potatoes the lurkers ate, buildings they brought down and parties they took
  tally: newTally(),
  // The simulation's own random numbers, seeded with the cave, so the same cave and the
  // same actions at the same ticks play out the same way
  random: Math.random,
};

export const keyOf = (i: number, j: number): TileKey => i * MAP + j;

// A fire with a full load of fuel, from 0 (out) to 1 (full)
export const newFire = (): Fire => ({ type: 'fire', phase: Math.random() * 100, fuel: 1 });
// An empty stockpile for `holds` (stalks or potatoes). It keeps a count of each kind: normally only the one it
// holds, but after the player switches it to another kind, what it held before stays until workers have cleared it.
// A count of nothing for every kind of goods
export const noGoods = (): GoodsCounts => ({ stalks: 0, potatoes: 0, coal: 0, iron: 0, swords: 0, tools: 0 });
export const newPile = (holds: Goods = 'stalks'): Pile => ({ type: 'pile', holds, ...noGoods() });
// Whether a stockpile takes goods of a kind: it holds that kind, and nothing of another kind is left in it
export const accepts = (object: Building, kind: Goods): object is Pile => object.type === 'pile' && object.holds === kind && GOODS.every(other => other === kind || !object[other]);
// The room in a stockpile for goods of a kind: none unless it takes them
export const roomIn = (object: Building, kind: Goods): number => (accepts(object, kind) ? PILE_HOLDS - object[kind] : 0);
// Goods of another kind than the pile holds, waiting to be cleared out, or null
export const toClear = (object: Building): Goods | null => (object.type === 'pile' ? GOODS.find(kind => kind !== object.holds && object[kind] > 0) ?? null : null);
// A field, bare until a worker plants it: `growth` runs from 0 (just planted) to 1 (ripe)
export const newField = (): Field => ({ type: 'field', crop: 'potato', planted: false, growth: 0, stage: 0 });
// A trading post: a stall under an awning, home to one caravan (caravans.js)
export const newPost = (): Post => ({ type: 'post' });
// A mine and a forge, empty. `progress` runs from 0 to 1 toward the next piece while the crew is complete. A mine
// `yields` what it stands beside, iron or coal, and keeps a count of it like a stockpile.
export const newMine = (yields: MineYields = 'iron'): Mine => ({ type: 'mine', yields, iron: 0, coal: 0, progress: 0 });
// An iron brazier, full: it comes with its first load of coal, as a fire comes with its first stalks
export const newBrazier = (): Brazier => ({ type: 'brazier', phase: Math.random() * 100, fuel: 1 });
export const newForge = (makes: ForgeMakes = 'tools', vent = false): Forge => ({ type: 'forge', makes, iron: 0, coal: 0, vent, swords: 0, tools: 0, progress: 0 });
// A campground: three small tents, a bed each. `beds` holds who lives in each (their looks), or null for a free one;
// `arriving` marks a newcomer still on the way in from the dark (newcomers.js). Its residents eat from the stockpiles
// near it; `hungrySince` is when it last found none (null while fed).
export const BEDS_PER_TENT = 3;
// A campground stands 3 x 2 tiles, or turned, 2 x 3 (`turned`: the player chooses while placing it)
export const newTent = (variant: number, nextSpawn: number, residents: Resident[] = [], turned = false): Campground => ({
  type: 'tent', variant, turned, nextSpawn, nextMeal: world.time + 60000, hungrySince: null,
  beds: Array.from({ length: BEDS_PER_TENT }, (_, bed) => (residents[bed] ? { ...residents[bed] } : null)),
});
// The three small tents on a campground's 3 x 2 tiles, in tiles from its corner: two on the right, one behind the
// other, with their doors at the +i end, and one along the left with its door at the +j end. Every door faces open
// ground, so the candle in it is never hidden by another tent. Bed k is tent k.
export const CAMP_TENTS = [
  { i: 1.6, j: 0.1, length: 1.32, depth: 0.82, alongJ: false },
  { i: 1.6, j: 1.06, length: 1.32, depth: 0.82, alongJ: false },
  { i: 0.12, j: 0.12, length: 0.9, depth: 1.76, alongJ: true },
];
// A turned campground is the same one mirrored across the diagonal, so its doors still face open ground
const TURNED_CAMP_TENTS = CAMP_TENTS.map(tent => ({ i: tent.j, j: tent.i, length: tent.depth, depth: tent.length, alongJ: !tent.alongJ }));
export const campTentsOf = (campground: Campground) => (campground.turned ? TURNED_CAMP_TENTS : CAMP_TENTS);
// What someone looks like; nothing else about them is kept. From the simulation's random numbers for newcomers (so
// a loaded game goes on the same), from Math.random for the party a player equips.
const hairColors = ['#3b2a22', '#6b4a2a', '#2a2a2e', '#8a6a3a'];
const skinColors = ['#e8b48e', '#c48e6a', '#8a5e44'];
const shirtColors = ['#3b4c5c', '#6a3b36', '#4c5c3b', '#5a4a6a', '#7a6a3a', '#2e5a5c', '#7a4a5e', '#8a5a2e'];
export const newLooks = (random: Random = world.random): Looks => {
  const pick = (list: string[]) => list[Math.floor(random() * list.length)];
  return { hair: pick(hairColors), skin: pick(skinColors), shirt: pick(shirtColors) };
};
// A settlement's beds: how many there are, how many are taken by people who live there, and by people on the way in
export function bedsOf(settlement: number) {
  let beds = 0, settled = 0, arriving = 0;
  for (const object of world.objects.values()) {
    if (object.type !== 'tent' || object.settlement !== settlement) continue;
    for (const resident of object.beds) { beds++; if (resident?.arriving) arriving++; else if (resident) settled++; }
  }
  return { beds, settled, arriving };
}
export const tileOf = (key: TileKey): [number, number] => [Math.floor(key / MAP), key % MAP];

// What building costs, in stalks taken from the stockpiles. Removing gives nothing back.
export const COSTS = { fire: 2, tent: 4, pile: 0, field: 2, party: 20, post: 6, mine: 8, forge: 12, brazier: 4 };
// What costs potatoes as well, taken from the stockpiles: an exploration party's provisions
export const FOOD_COSTS = { party: 10 };
// What costs tools as well: an iron brazier, the iron chain's reward
export const TOOL_COSTS = { brazier: 2 };

// ---------- Settlements ----------
//
// Every object belongs to a settlement (`object.settlement`, a number). Settlements stay apart: each has its own
// stock (its stockpiles), its people work within its own range (range.js), and its tents eat from its
// own stockpiles. A new settlement is founded, never grown into: building takes the settlement whose range covers
// the spot (see settlementCovering in range.js).
// A settlement's name; one founded without a party (the checks' starting bases) goes by its number
export const campName = (settlement: number): string => world.names[settlement] ?? `Camp ${settlement}`;

// A name for a new camp, offered when a party founds it: two parts, a thing of the cave and a word for a small place
// (a nook, a dell, a croft), never one that sounds like a town. Not one already taken. Math.random, not the
// simulation's numbers: naming is the player's, and the seeded game plays the same whatever is offered.
const NAME_STARTS = ['Moss', 'Ember', 'Glim', 'Fern', 'Ash', 'Bramble', 'Thistle', 'Wick', 'Cinder', 'Dusk', 'Lichen',
  'Root', 'Mole', 'Glow', 'Pebble', 'Tallow', 'Flint', 'Murk', 'Drip', 'Hob', 'Nettle', 'Toad', 'Candle', 'Spore',
  'Soot', 'Rush', 'Gloam', 'Burr', 'Mire', 'Lantern'];
const NAME_ENDS = ['nook', 'dell', 'cot', 'hollow', 'hearth', 'stead', 'end', 'bottom', 'combe', 'dingle', 'holt',
  'croft', 'hole', 'knap', 'fold', 'den'];
export const NAME_LONGEST = 14;
export function suggestName() {
  const taken = new Set(Object.values(world.names).map(name => name.toLowerCase()));
  const pickOne = (list: string[]) => list[Math.floor(Math.random() * list.length)];
  for (let tries = 0; tries < 100; tries++) {
    const name = pickOne(NAME_STARTS) + pickOne(NAME_ENDS);
    if (name.length <= NAME_LONGEST && !taken.has(name.toLowerCase())) return name;
  }
  return `Camp ${Object.keys(world.names).length + 1}`;
}

export const newSettlementId = () => {
  let highest = 0;
  for (const object of world.objects.values()) highest = Math.max(highest, object.settlement ?? 0);
  return highest + 1;
};

// The stalks in a settlement's stockpiles: what it has to build with
export const stock = (settlement: number): number => {
  let stalks = 0;
  for (const object of world.objects.values()) if (object.type === 'pile' && object.settlement === settlement) stalks += object.stalks;
  return stalks;
};

// The potatoes in a settlement's stockpiles
export const food = (settlement: number): number => {
  let potatoes = 0;
  for (const object of world.objects.values()) if (object.type === 'pile' && object.settlement === settlement) potatoes += object.potatoes;
  return potatoes;
};

// The goods of any kind in a settlement's stockpiles (tools, for a brazier)
export const goodsIn = (settlement: number, kind: Goods): number => {
  let count = 0;
  for (const object of world.objects.values()) if (object.type === 'pile' && object.settlement === settlement) count += object[kind];
  return count;
};

// Take stalks for building at (i, j) from a settlement's stockpiles, the nearest first (and those that are being cleared of them before
// all others); or potatoes (an exploration party takes provisions)
// Piles that no longer hold the kind (switched to another) give first: they are to be cleared anyway
export function pay(amount: number, i: number, j: number, settlement: number, kind: Goods = 'stalks') {
  const stores = [...world.objects].filter((entry): entry is [TileKey, Pile] => entry[1].type === 'pile' && entry[1].settlement === settlement && entry[1][kind] > 0)
    .map(([key, store]) => { const [si, sj] = tileOf(key); return { key, store, distance: Math.hypot(si - i, sj - j) + (store.holds === kind ? 0 : -1000) }; })
    .sort((a, b) => a.distance - b.distance);
  for (const { key, store } of stores) {
    if (amount === 0) break;
    const taken = Math.min(amount, store[kind]);
    store[kind] -= taken; amount -= taken;
    redrawObject(key);
  }
}

const SIZES: Partial<Record<BuildingType, [number, number]>> = { tent: [TENT_LENGTH, TENT_DEPTH], pile: [PILE_SIZE, PILE_SIZE], field: [FIELD_SIZE, FIELD_SIZE], post: [POST_SIZE, POST_SIZE], mine: [MINE_SIZE, MINE_SIZE], forge: [FORGE_SIZE, FORGE_SIZE] };
export const footprint = (object: { type: BuildingType; turned?: boolean }): [number, number] => (object.type === 'tent' && object.turned ? [TENT_DEPTH, TENT_LENGTH] : SIZES[object.type] ?? [1, 1]);

// Ask the renderer to redraw the tiles under an object, after something about its look changed
export function redrawObject(key: TileKey) {
  const object = world.objects.get(key);
  if (!object) return;
  const [i, j] = tileOf(key), [length, depth] = footprint(object);
  world.redraw.push({ i, j, length, depth });
}

// Call after every change to which objects stand where. Also tells the light that it is out of date, as a fire
// may have come or gone. (A fire's fuel changes the light without moving anything: that bumps lightChanges alone.)
export function rebuildOccupancy() {
  world.objectChanges++;
  world.lightChanges++;
  world.occupied = new Map();
  for (const [key, object] of world.objects) {
    const [length, depth] = footprint(object);
    const [i, j] = tileOf(key);
    for (let a = 0; a < length; a++) for (let b = 0; b < depth; b++) world.occupied.set(keyOf(i + a, j + b), key);
  }
  // A field is dug soil, not a wall: anyone may walk across it (people, lurkers, parties) and a settlement's range reaches
  // over it. Nothing can be built on it (roomFor reads the occupancy). Until December 2026 fields blocked like
  // anything built, and on the small soil patches a few fields side by side cut the range behind them off.
  world.blocked = new Uint8Array(MAP * MAP);
  for (let i = 0; i < MAP; i++) for (let j = 0; j < MAP; j++) {
    const key = keyOf(i, j), anchor = world.occupied.get(key);
    const builtOn = anchor !== undefined && world.objects.get(anchor)?.type !== 'field';
    if (world.tiles[i][j] !== FLOOR || world.spires.has(key) || world.vents.has(key) || world.rifts.has(key) || builtOn) world.blocked[key] = 1;
  }
}

// Every fire pit and brazier: what gives a settlement its light and has to be fed. `kind` tells them apart (a fire
// takes stalks, a brazier coal, and a brazier lights further)
export interface FireSpot { key: TileKey; i: number; j: number; kind: 'fire' | 'brazier'; phase: number; fuel: number; settlement: number | undefined }
export function fires(): FireSpot[] {
  const list: FireSpot[] = [];
  for (const [key, object] of world.objects) {
    if (object.type === 'fire' || object.type === 'brazier') {
      const [i, j] = tileOf(key);
      list.push({ key, i, j, kind: object.type, phase: object.phase, fuel: object.fuel, settlement: object.settlement });
    }
  }
  return list;
}

export const walkable = (i: number, j: number): boolean => i >= 0 && j >= 0 && i < MAP && j < MAP && world.blocked[i * MAP + j] === 0;

// Open floor under every tile of a footprint. A forge may stand over a vent; nothing else may.
export function roomFor(target: Footprint, overVent = false): boolean {
  for (let a = 0; a < target.length; a++) for (let b = 0; b < target.depth; b++) {
    const i = target.i + a, j = target.j + b;
    if (i < 0 || j < 0 || i >= MAP || j >= MAP) return false;
    const key = keyOf(i, j);
    if (world.tiles[i][j] !== FLOOR || world.spires.has(key) || (world.vents?.has(key) && !overVent) || world.rifts?.has(key) || world.occupied.has(key)) return false;
    // Nothing is built in a ruin's doorway: it is the way in, and its wall is drawn over it
    const ruin = world.ruinAt.get(key);
    if (ruin !== undefined && world.ruins[ruin].door === key) return false;
  }
  return true;
}

// The vent under a footprint, or null
export function ventUnder(target: Footprint): TileKey | null {
  for (let a = 0; a < target.length; a++) for (let b = 0; b < target.depth; b++) {
    const key = keyOf(target.i + a, target.j + b);
    if (world.vents?.has(key)) return key;
  }
  return null;
}

// What a footprint stands right beside, for a mine: 'iron' for a wall tile with ore next to one of its sides, 'coal'
// for one with coal, or null. Iron first where both are (seams keep away from veins, so that is rare).
export function besideVein(target: Footprint): MineYields | null {
  let found: MineYields | null = null;
  for (let a = -1; a <= target.length; a++) for (let b = -1; b <= target.depth; b++) {
    const outside = a < 0 || b < 0 || a >= target.length || b >= target.depth, corner = (a < 0 || a >= target.length) && (b < 0 || b >= target.depth);
    if (!outside || corner) continue;
    const key = keyOf(target.i + a, target.j + b);
    if (world.ore?.has(key)) return 'iron';
    if (world.coal?.has(key)) found = 'coal';
  }
  return found;
}

// A new cave from a seed. Returns the tile of the first fire, for the camera to start on.
export function generate(seed: number): [number, number] {
  world.seed = seed;
  world.time = 0;
  world.names = {};
  world.tally = newTally();
  world.random = seededRandom(seed ^ 0x5EED);
  const random = seededRandom(seed);
  for (let attempt = 0; attempt < 20; attempt++) {
    // Cellular automaton: random rock, smoothed into caverns
    let grid: Tile[][] = Array.from({ length: MAP }, (_, i) => Array.from({ length: MAP }, (_, j) =>
      i < 2 || j < 2 || i >= MAP - 2 || j >= MAP - 2 || random() < 0.46 ? WALL : FLOOR) as Tile[]);
    for (let step = 0; step < 5; step++) {
      grid = grid.map((row, i) => row.map((_, j): Tile => {
        if (i < 2 || j < 2 || i >= MAP - 2 || j >= MAP - 2) return WALL;
        let walls = 0;
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) walls += grid[i + a][j + b] === WALL ? 1 : 0;
        return walls >= 5 ? WALL : FLOOR;
      }));
    }
    // Keep only the largest connected cavern
    const region = new Int32Array(MAP * MAP).fill(-1);
    let best = -1, bestSize = 0, regions = 0;
    for (let i = 0; i < MAP; i++) for (let j = 0; j < MAP; j++) {
      if (grid[i][j] !== FLOOR || region[keyOf(i, j)] >= 0) continue;
      const stack: [number, number][] = [[i, j]]; region[keyOf(i, j)] = regions; let size = 0;
      while (stack.length) {
        const [ci, cj] = stack.pop()!; size++;
        for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ni = ci + a, nj = cj + b;
          if (grid[ni][nj] === FLOOR && region[keyOf(ni, nj)] < 0) { region[keyOf(ni, nj)] = regions; stack.push([ni, nj]); }
        }
      }
      if (size > bestSize) { bestSize = size; best = regions; }
      regions++;
    }
    if (bestSize < MAP * MAP * 0.28) continue;
    for (let i = 0; i < MAP; i++) for (let j = 0; j < MAP; j++) if (region[keyOf(i, j)] !== best) grid[i][j] = WALL;
    world.tiles = grid;
    break;
  }
  const tiles = world.tiles;

  // One or two ponds in open ground for every 56 x 56 tiles (the cave's first size), so they are as common at any size
  const ponds = Math.round((1 + random()) * MAP * MAP / (56 * 56));
  for (let pond = 0; pond < ponds; pond++) {
    for (let tries = 0; tries < 200; tries++) {
      const ci = 4 + Math.floor(random() * (MAP - 8)), cj = 4 + Math.floor(random() * (MAP - 8));
      let open = true;
      for (let a = -3; a <= 3 && open; a++) for (let b = -3; b <= 3; b++) if (tiles[ci + a][cj + b] !== FLOOR) { open = false; break; }
      if (!open) continue;
      const ri = 1.6 + random() * 1.4, rj = 1.4 + random() * 1.2;
      for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) {
        if ((a / ri) ** 2 + (b / rj) ** 2 < 1 + 0.25 * (hash(ci + a, cj + b, seed) - 0.5)) tiles[ci + a][cj + b] = WATER;
      }
      break;
    }
  }

  // Walls behind the floor stand tall; walls in front of it are cut down so you can see in
  world.heights = tiles.map((row, i) => row.map((tile, j) => {
    if (tile !== WALL) return 0;
    const hidesFloor = [[-1, 0], [0, -1], [-1, -1]].some(([a, b]) => tiles[i + a]?.[j + b] !== undefined && tiles[i + a][j + b] !== WALL);
    return hidesFloor ? 4 + Math.floor(hash(i, j, seed + 1) * 4) : 30 + Math.floor(hash(i, j, seed + 2) * 22);
  }));

  // Stalagmites and glowing fungus near the cave walls
  const spires = world.spires = new Set<TileKey>(), fungus: Patch[] = world.fungus = [];
  world.grass = new Float32Array(MAP * MAP); world.grassStage = new Uint8Array(MAP * MAP);
  world.seen = new Uint8Array(MAP * MAP);
  for (let i = 1; i < MAP - 1; i++) for (let j = 1; j < MAP - 1; j++) {
    if (tiles[i][j] !== FLOOR) continue;
    const byWall = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => tiles[i + a][j + b] === WALL);
    if (byWall && hash(i, j, seed + 3) < 0.12) spires.add(keyOf(i, j));
    else if (byWall && hash(i, j, seed + 4) < 0.1) fungus.push({ i, j, dots: Array.from({ length: 3 + Math.floor(hash(i, j, seed + 5) * 3) }, (_, k): [number, number] => [hash(i, k, seed + 6), hash(j, k, seed + 7)]), green: 0, stalks: 0 });
  }
  world.mushroomTiles = new Set(fungus.map(patch => keyOf(patch.i, patch.j)));
  generateSoil(random, seed);

  // Start with one fire in open ground towards the middle, beside mushroom beds, so the first fire can be fed:
  // up to three beds within BEDS_NEAR_START tiles weigh as much as the most open ground. Without them a big cave
  // put its first fire in the middle of a hall, far from the walls where the beds grow, and the base died.
  world.objects = new Map();
  world.people = [];
  world.parties = [];
  world.protagonist = null;
  world.opening = null;
  world.caravans = [];
  world.newcomers = [];
  world.newcomerDue = {};
  world.lurkers = null;
  world.redraw = [];
  world.fallen = [];
  const BEDS_NEAR_START = 4, bedsNear = new Uint8Array(MAP * MAP);
  for (const patch of fungus) {
    for (let a = -BEDS_NEAR_START; a <= BEDS_NEAR_START; a++) for (let b = -BEDS_NEAR_START; b <= BEDS_NEAR_START; b++) {
      const i = patch.i + a, j = patch.j + b;
      if (i >= 0 && j >= 0 && i < MAP && j < MAP && Math.hypot(a, b) <= BEDS_NEAR_START) bedsNear[keyOf(i, j)]++;
    }
  }
  let start: [number, number] = [MAP >> 1, MAP >> 1], bestScore = Infinity;
  for (let i = 3; i < MAP - 3; i++) for (let j = 3; j < MAP - 3; j++) {
    if (tiles[i][j] !== FLOOR || spires.has(keyOf(i, j))) continue;
    let open = 0;
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) open += tiles[i + a][j + b] === FLOOR ? 1 : 0;
    const score = Math.hypot(i - MAP / 2, j - MAP / 2) * 0.25 - open * 0.4 - Math.min(bedsNear[keyOf(i, j)], 3) * 3;
    if (score < bestScore) { bestScore = score; start = [i, j]; }
  }
  dropSoilCrumbs();
  // The ruins from random numbers of their own, before the vents, ore and coal, which keep off them
  generateRuins(start);
  // From random numbers of their own, so the rock, soil and start of every cave stay what they were before vents
  const features = seededRandom(seed ^ 0xF17E);
  generateVents(features, start);
  generateOre(features, start);
  generateCoal(features, start);
  // And the fissures from their own again, so the vents, ore and coal stayed where they were
  generateFissures(seededRandom(seed ^ 0xDA3B), start);
  generateShoreFungus(seed);
  world.objects.set(keyOf(start[0], start[1]), newFire());
  rebuildOccupancy();
  return start;
}

// ---------- Shore fungus ----------
//
// It grows on floor beside water, on about two shore tiles in three, from hashes only, so nothing else in the cave
// moved. Its horns stand toward the water. A new cave starts with it grown, as nothing has lit the shores yet.
const SHORE_FUNGUS_ON = 0.65;
function generateShoreFungus(seed: number) {
  const { tiles } = world;
  world.shoreTiles = [];
  world.shoreFungus = new Float32Array(MAP * MAP);
  for (let i = 1; i < MAP - 1; i++) for (let j = 1; j < MAP - 1; j++) {
    const key = keyOf(i, j);
    if (tiles[i][j] !== FLOOR || world.spires.has(key) || world.mushroomTiles.has(key) || world.vents.has(key) || world.rifts.has(key)) continue;
    let towardI = 0, towardJ = 0, beside = false;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (tiles[i + a][j + b] === WATER) { towardI += a; towardJ += b; beside = true; }
    if (!beside) continue;
    if (hash(i, j, seed + 4200) >= SHORE_FUNGUS_ON) continue;
    const length = Math.hypot(towardI, towardJ) || 1;
    const count = 3 + Math.floor(hash(i, j, seed + 4201) * 4);
    // Caps crowd toward the water's edge, each with a size it reaches when the tile is fully grown
    const caps = Array.from({ length: count }, (_, k) => {
      const reach = 0.15 + 0.3 * hash(i, k, seed + 4202);
      return {
        i: Math.min(0.92, Math.max(0.08, 0.5 + towardI / length * reach + (hash(k, j, seed + 4203) - 0.5) * 0.55)),
        j: Math.min(0.92, Math.max(0.08, 0.5 + towardJ / length * reach + (hash(i + k, j, seed + 4204) - 0.5) * 0.55)),
        size: hash(i, j + k, seed + 4205) < 0.35 ? 2 : 1,
        // Which way the horn curls
        flip: hash(i + k, j + k, seed + 4208) < 0.5,
        // Caps come up one after another as the tile grows
        from: k / count,
      };
    });
    world.shoreTiles.push({ i, j, key, caps });
    world.shoreFungus[key] = 0.6 + 0.4 * hash(i, j, seed + 4206);
  }
}

// ---------- Soil ----------
//
// Fields grow only on soil: a few large plots of dark, crumbly earth in open ground, 4 to 6 on the cave of
// 168 x 168, each room for about 4 to 8 fields, and far apart. One field feeds one tent, so the soil sets how
// big a settlement can grow and where one is worth founding, and finding it is a reason to explore. Until December
// 2026 there were 8 to 14 small patches of one to five fields: a camp could be founded beside almost any of them,
// which made sprawl easy, and there was no room for farming to grow into. Soil is a layer over the floor rather
// than a tile of its own: one walks and builds on it like on any floor. Never on a mushroom bed, a stalagmite or
// right beside water, where the pond's shore is drawn.
const SOIL_PATCHES = [4, 6];
const SOIL_RADII = [[3.0, 3.9], [2.6, 3.4]];   // the oval's two radii, each between these
const SOIL_APART = 32;                         // tiles between the plots' centres, relaxed where it can't be had
const SOIL_FILLS = 0.8;                        // the share of an oval that must be open ground

const soilAllowed = (i: number, j: number): boolean => i > 1 && j > 1 && i < MAP - 2 && j < MAP - 2 && world.tiles[i][j] === FLOOR
  && !world.spires.has(keyOf(i, j)) && !world.mushroomTiles.has(keyOf(i, j))
  && [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]].every(([a, b]) => world.tiles[i + a][j + b] !== WATER);

// The tiles of an oval around (ci, cj) with radii ri and rj, its edge roughened by noise fixed to the cave
function ovalTiles(ci: number, cj: number, ri: number, rj: number, seed: number): [number, number][] {
  const tiles: [number, number][] = [], reach = Math.ceil(Math.max(ri, rj)) + 1;
  for (let a = -reach; a <= reach; a++) for (let b = -reach; b <= reach; b++) {
    const i = ci + a, j = cj + b;
    if (i < 0 || j < 0 || i >= MAP || j >= MAP) continue;
    if ((a / ri) ** 2 + (b / rj) ** 2 < 1 + 0.35 * (hash(i, j, seed + 40) - 0.5)) tiles.push([i, j]);
  }
  return tiles;
}
const openShare = (tiles: [number, number][]) => tiles.filter(([i, j]) => soilAllowed(i, j) && !world.soil[keyOf(i, j)]).length / tiles.length;
const laySoil = (tiles: [number, number][]) => { for (const [i, j] of tiles) if (soilAllowed(i, j)) world.soil[keyOf(i, j)] = 1; };

function generateSoil(random: Random, seed: number) {
  world.soil = new Uint8Array(MAP * MAP);
  const patches = Math.round((SOIL_PATCHES[0] + random() * (SOIL_PATCHES[1] - SOIL_PATCHES[0])) * MAP * MAP / (168 * 168));
  const centres: [number, number][] = [];
  for (let patch = 0; patch < patches; patch++) {
    for (let tries = 0; tries < 600; tries++) {
      const ci = 6 + Math.floor(random() * (MAP - 12)), cj = 6 + Math.floor(random() * (MAP - 12));
      const ri = SOIL_RADII[0][0] + random() * (SOIL_RADII[0][1] - SOIL_RADII[0][0]);
      const rj = SOIL_RADII[1][0] + random() * (SOIL_RADII[1][1] - SOIL_RADII[1][0]);
      // Far from the other plots (less so the longer it takes to find a spot), and in open ground
      const apart = SOIL_APART * (1 - tries / 600);
      if (centres.some(([i, j]) => Math.hypot(i - ci, j - cj) < apart)) continue;
      const tiles = ovalTiles(ci, cj, ri, rj, seed);
      if (openShare(tiles) < SOIL_FILLS) continue;
      laySoil(tiles);
      centres.push([ci, cj]);
      break;
    }
  }
}

// Whether a field of 2 x 2 fits entirely on soil with its corner at (i, j)
export const fieldOnSoil = (i: number, j: number): boolean => {
  for (let a = 0; a < FIELD_SIZE; a++) for (let b = 0; b < FIELD_SIZE; b++) if (!world.soil[keyOf(i + a, j + b)]) return false;
  return true;
};

// The noise on a plot's edge can leave a tile or two cut off from it: too small for a field, they would only look
// like a plot to be found
const SOIL_CRUMB = 8;
function dropSoilCrumbs() {
  const seen = new Uint8Array(MAP * MAP);
  for (let k = 0; k < MAP * MAP; k++) {
    if (!world.soil[k] || seen[k]) continue;
    const piece = [k], stack = [k];
    seen[k] = 1;
    while (stack.length) {
      const here = stack.pop()!, i = Math.floor(here / MAP), j = here % MAP;
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const next = keyOf(i + a, j + b);
        if (world.soil[next] && !seen[next]) { seen[next] = 1; piece.push(next); stack.push(next); }
      }
    }
    if (piece.length < SOIL_CRUMB) for (const tile of piece) world.soil[tile] = 0;
  }
}

// ---------- Magma vents ----------
//
// One to three per cave of 168 x 168: cracks in open ground where molten rock glows through. A vent lights the
// ground around it for ever, like a fire that needs no fuel (light.js), so the lurkers never come near it. It is a
// strong place for a settlement, but grows nothing by itself. Later the only place for a smithy. Never on soil, a
// mushroom bed or a stalagmite; at least VENT_AWAY_FROM_START from the first fire and VENTS_APART from each other.
const VENTS = [1, 3], VENT_AWAY_FROM_START = 20, VENTS_APART = 30;
function generateVents(random: Random, start: [number, number]) {
  world.vents = new Set();
  const count = Math.max(1, Math.round((VENTS[0] + Math.floor(random() * (VENTS[1] - VENTS[0] + 1))) * MAP * MAP / (168 * 168)));
  const placed: [number, number][] = [];
  for (let vent = 0; vent < count; vent++) {
    for (let tries = 0; tries < 500; tries++) {
      const i = 4 + Math.floor(random() * (MAP - 8)), j = 4 + Math.floor(random() * (MAP - 8));
      if (Math.hypot(i - start[0], j - start[1]) < VENT_AWAY_FROM_START) continue;
      if (placed.some(([pi, pj]) => Math.hypot(i - pi, j - pj) < VENTS_APART)) continue;
      let open = true;
      for (let a = -2; a <= 2 && open; a++) for (let b = -2; b <= 2; b++) {
        const key = keyOf(i + a, j + b);
        if (world.tiles[i + a][j + b] !== FLOOR || world.paving[key] || (Math.abs(a) <= 1 && Math.abs(b) <= 1 && (world.soil[key] || world.spires.has(key) || world.mushroomTiles.has(key)))) { open = false; break; }
      }
      if (!open) continue;
      world.vents.add(keyOf(i, j));
      placed.push([i, j]);
      break;
    }
  }
}

// ---------- Iron ore ----------
//
// Four to seven clusters per cave of 168 x 168, each three to six tall wall tiles in a row along the floor, so a
// vein shows on a face someone can stand in front of. Kept away from the vents, where the smithy will stand, so
// iron has to be carried; and a little away from the first fire, so it is found rather than given.
const ORE_CLUSTERS = [4, 7], ORE_TILES = [3, 6], ORE_AWAY_FROM_VENTS = 40, ORE_AWAY_FROM_START = 12, ORE_HEIGHT = 30;
const NEIGHBOURS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// A wall that shows a face to the floor: tall, with floor in front of it or to its right, where its faces are drawn
const showsAFace = (i: number, j: number): boolean => world.tiles[i][j] === WALL && world.heights[i][j] >= ORE_HEIGHT && !world.ruinAt.has(keyOf(i, j))
  && (world.tiles[i + 1]?.[j] === FLOOR || world.tiles[i][j + 1] === FLOOR);

function generateOre(random: Random, start: [number, number]) {
  world.ore = new Set();
  const scale = MAP * MAP / (168 * 168);
  const clusters = Math.max(1, Math.round((ORE_CLUSTERS[0] + Math.floor(random() * (ORE_CLUSTERS[1] - ORE_CLUSTERS[0] + 1))) * scale));
  const vents = [...world.vents].map(tileOf);
  for (let cluster = 0; cluster < clusters; cluster++) {
    // Far from the vents if that can be had; on a small or crowded cave the distance gives way bit by bit
    for (let tries = 0; tries < 2000; tries++) {
      const awayFromVents = ORE_AWAY_FROM_VENTS * (1 - Math.floor(tries / 500) * 0.25);
      const i = 2 + Math.floor(random() * (MAP - 4)), j = 2 + Math.floor(random() * (MAP - 4));
      if (!showsAFace(i, j) || world.ore.has(keyOf(i, j))) continue;
      if (Math.hypot(i - start[0], j - start[1]) < ORE_AWAY_FROM_START) continue;
      if (vents.some(([vi, vj]) => Math.hypot(i - vi, j - vj) < awayFromVents)) continue;
      // Grow the vein along the face, one neighbouring wall that also shows a face at a time
      const size = ORE_TILES[0] + Math.floor(random() * (ORE_TILES[1] - ORE_TILES[0] + 1)), vein = [[i, j]];
      world.ore.add(keyOf(i, j));
      for (let grow = 0; grow < 60 && vein.length < size; grow++) {
        const [vi, vj] = vein[Math.floor(random() * vein.length)], [a, b] = NEIGHBOURS[Math.floor(random() * 4)];
        if (!showsAFace(vi + a, vj + b) || world.ore.has(keyOf(vi + a, vj + b))) continue;
        world.ore.add(keyOf(vi + a, vj + b));
        vein.push([vi + a, vj + b]);
      }
      break;
    }
  }
}

// ---------- Coal ----------
//
// Seams of coal, like the ore: five to eight clusters per cave of 168 x 168, each three to six tall wall tiles along a
// face to the floor. A little more common than ore and found anywhere (coal is fuel, needed wherever braziers burn),
// but at least 12 tiles from the first fire and 3 from any ore, so a mine stands beside one or the other. From the
// same random numbers as the ore, after it, so nothing else in a cave changed when coal came.
const COAL_CLUSTERS = [5, 8], COAL_TILES = [3, 6], COAL_AWAY_FROM_START = 12, COAL_AWAY_FROM_ORE = 3;

function generateCoal(random: Random, start: [number, number]) {
  world.coal = new Set();
  const scale = MAP * MAP / (168 * 168);
  const clusters = Math.max(1, Math.round((COAL_CLUSTERS[0] + Math.floor(random() * (COAL_CLUSTERS[1] - COAL_CLUSTERS[0] + 1))) * scale));
  const nearOre = (i: number, j: number) => {
    for (let a = -COAL_AWAY_FROM_ORE; a <= COAL_AWAY_FROM_ORE; a++) for (let b = -COAL_AWAY_FROM_ORE; b <= COAL_AWAY_FROM_ORE; b++) {
      if (world.ore.has(keyOf(i + a, j + b))) return true;
    }
    return false;
  };
  const free = (i: number, j: number) => showsAFace(i, j) && !world.coal.has(keyOf(i, j)) && !nearOre(i, j);
  for (let cluster = 0; cluster < clusters; cluster++) {
    for (let tries = 0; tries < 2000; tries++) {
      const i = 2 + Math.floor(random() * (MAP - 4)), j = 2 + Math.floor(random() * (MAP - 4));
      if (!free(i, j) || Math.hypot(i - start[0], j - start[1]) < COAL_AWAY_FROM_START) continue;
      const size = COAL_TILES[0] + Math.floor(random() * (COAL_TILES[1] - COAL_TILES[0] + 1)), seam = [[i, j]];
      world.coal.add(keyOf(i, j));
      for (let grow = 0; grow < 60 && seam.length < size; grow++) {
        const [si, sj] = seam[Math.floor(random() * seam.length)], [a, b] = NEIGHBOURS[Math.floor(random() * 4)];
        if (!free(si + a, sj + b)) continue;
        world.coal.add(keyOf(si + a, sj + b));
        seam.push([si + a, sj + b]);
      }
      break;
    }
  }
}

// ---------- Fissures ----------
//
// Rifts in the floor, several tiles long, jagged and branching, where blackdamp breathes out of the rock
// (blackdamp.js). Three to five per cave of 168 x 168 at the start, far from the first fire and from each other; more
// open in the dark as the game goes on (`growFissure` with the simulation's random numbers). Never on soil, a mushroom
// bed, a stalagmite, a vent or anything built; nobody walks or builds on one.
const FISSURES = [3, 5], FISSURE_AWAY_FROM_START = 30, FISSURES_APART = 24, FISSURE_TILES = [4, 9];
// The first surge of each, and the first new fissure, in minutes of cave time
const FIRST_SURGE_MINUTES = [3, 9], FIRST_RIFT_MINUTES = [10, 15];
const STEPS_8 = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

// Through paving too, for the one that opens in the ruins (crackTheRuins), but never on a monument
export const riftAllowed = (i: number, j: number, throughPaving = false): boolean => i > 2 && j > 2 && i < MAP - 3 && j < MAP - 3 && world.tiles[i][j] === FLOOR
  && !world.soil[keyOf(i, j)] && (throughPaving ? !world.stairs.has(keyOf(i, j)) && !world.gates.has(keyOf(i, j)) : !world.paving[keyOf(i, j)]) && !world.ruinAt.has(keyOf(i, j)) && !world.spires.has(keyOf(i, j)) && !world.mushroomTiles.has(keyOf(i, j))
  && !world.vents.has(keyOf(i, j)) && !world.rifts.has(keyOf(i, j)) && !world.occupied?.has(keyOf(i, j));

// A fissure from (i, j): a jagged line that keeps roughly to one direction, four to nine tiles, and a branch or two
// off it. Each point a little off its tile's centre, so the line doesn't look laid on the grid. Null where there isn't
// room for at least four tiles.
export function growFissure(random: Random, i: number, j: number, firstSurge: number, throughPaving = false): Fissure | null {
  if (!riftAllowed(i, j, throughPaving)) return null;
  const taken = new Set([keyOf(i, j)]);
  const allowed = (a: number, b: number) => riftAllowed(a, b, throughPaving) && !taken.has(keyOf(a, b));
  const point = (a: number, b: number): [number, number] => [a + 0.5 + (random() - 0.5) * 0.5, b + 0.5 + (random() - 0.5) * 0.5];
  const walk = (fromI: number, fromJ: number, heading: number, length: number) => {
    const line: [number, number][] = [];
    let a = fromI, b = fromJ;
    for (let k = 0; k < length; k++) {
      // Mostly straight on, sometimes a step aside, never back
      const turn = random() < 0.55 ? 0 : random() < 0.5 ? 1 : -1;
      let moved = false;
      for (const tryTurn of [turn, -turn, 0]) {
        const [da, db] = STEPS_8[(heading + tryTurn + 8) % 8];
        if (!allowed(a + da, b + db)) continue;
        a += da; b += db; heading = (heading + tryTurn + 8) % 8; moved = true;
        break;
      }
      if (!moved) break;
      taken.add(keyOf(a, b));
      line.push([a, b]);
    }
    return line;
  };
  const length = FISSURE_TILES[0] + Math.floor(random() * (FISSURE_TILES[1] - FISSURE_TILES[0] + 1));
  const heading = Math.floor(random() * 8);
  // Both ways from the first tile, so it lies in the middle of the rift
  const ahead = walk(i, j, heading, Math.ceil((length - 1) / 2)), behind = walk(i, j, (heading + 4) % 8, Math.floor((length - 1) / 2));
  const main = [...behind.reverse(), [i, j], ...ahead];
  if (main.length < FISSURE_TILES[0]) return null;
  const lines = [main.map(([a, b]) => point(a, b))];
  const branches = random() < 0.4 ? 2 : 1;
  for (let branch = 0; branch < branches; branch++) {
    const at = 1 + Math.floor(random() * (main.length - 2)), [bi, bj] = main[at];
    const side = (heading + (random() < 0.5 ? 2 : 6) + (random() < 0.5 ? 1 : 0)) % 8;
    const arm = walk(bi, bj, side, 2 + Math.floor(random() * 2));
    if (arm.length) lines.push([lines[0][at], ...arm.map(([a, b]) => point(a, b))]);
  }
  const round = (value: number) => Math.round(value * 100) / 100;
  return {
    id: world.nextFissure++,
    lines: lines.map(line => line.map(([a, b]): [number, number] => [round(a), round(b)])),
    tiles: [...taken],
    surge: { start: firstSurge, push: 0 },
  };
}

// The set of every fissure's tiles, after fissures came or were loaded
export function rebuildRifts() {
  world.rifts = new Set(world.fissures.flatMap(fissure => fissure.tiles));
}

function generateFissures(random: Random, start: [number, number]) {
  world.fissures = [];
  world.rifts = new Set();
  world.occupied = new Map();  // nothing is built yet, whatever the last game had
  world.damp = new Float32Array(MAP * MAP);
  world.nextFissure = 1;
  const minutes = ([low, high]: number[]) => (low + random() * (high - low)) * 60000;
  world.nextRift = minutes(FIRST_RIFT_MINUTES);
  const count = Math.max(1, Math.round((FISSURES[0] + Math.floor(random() * (FISSURES[1] - FISSURES[0] + 1))) * MAP * MAP / (168 * 168)));
  const vents = [...world.vents].map(tileOf);
  for (let made = 0; made < count; made++) {
    for (let tries = 0; tries < 400; tries++) {
      const i = 4 + Math.floor(random() * (MAP - 8)), j = 4 + Math.floor(random() * (MAP - 8));
      if (Math.hypot(i - start[0], j - start[1]) < FISSURE_AWAY_FROM_START) continue;
      if (vents.some(([vi, vj]) => Math.hypot(i - vi, j - vj) < 8)) continue;
      if (world.fissures.some(other => other.tiles.some(key => Math.hypot(i - Math.floor(key / MAP), j - key % MAP) < FISSURES_APART))) continue;
      const fissure = growFissure(random, i, j, minutes(FIRST_SURGE_MINUTES));
      if (!fissure) continue;
      world.fissures.push(fissure);
      rebuildRifts();
      break;
    }
  }
  crackTheRuins(minutes(FIRST_SURGE_MINUTES));
  rebuildRifts();
}
