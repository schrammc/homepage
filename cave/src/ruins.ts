// Ruined dwarven settlements: what is left of the dwarves' outposts, towns and cities, laid over the cave from the
// seed. Each cave has one kind (several outposts, one or two settlements, or one or two cities), far from the start,
// as the story tells of a people that fell. Paved streets of hexagonal stones, houses of dark slate with hexagonal
// windows and doors, most of them without their roofs or down to their foundations, columns standing and fallen, and
// in the cities a ring wall with a gate and a great hall. The lurkers rest in the houses that still stand
// (lurkers.ts) and look out of their windows.
//
// Buildings are rock to every rule: their tiles are WALL with heights of their own, so nobody walks through them,
// tall walls cast shadows, explored.ts sees them with the ground in front, and the static layer remembers which tile
// drew each pixel. The larger ones whose roofs have gone can be entered (`enterable`): their walls stay rock, but the
// floor inside them and the tile of their door are floor, so anyone walks in through the door, and the walls still
// keep the light out. Skeletons, splintered wood and other leavings lie about the streets and in the houses
// (`world.debris`), only for the eye. Columns are stalagmites to the rules (in world.spires) and drawn as columns. Paving is floor.
// Nothing here is saved: it all follows from the seed.

import { world, MAP, WALL, FLOOR, WATER, keyOf, hash, seededRandom, growFissure } from './world.ts';
import type { TileKey, Random } from './world.ts';

export type RuinKind = 'house' | 'tower' | 'hall' | 'wall';
export type RuinState = 'intact' | 'roofless' | 'shell';
export type RuinStyle = 'none' | 'outposts' | 'settlements' | 'cities';
// A building of the ruins over its rectangle of tiles. `door` is the tile whose face shows the door, `doorSide` the
// face it is on: 'i' for the face toward +i, 'j' for the one toward +j (only those two are ever seen).
export interface Ruin {
  kind: RuinKind; state: RuinState;
  i: number; j: number; length: number; depth: number;
  door: TileKey | null; doorSide: 'i' | 'j';
}
// Paving codes in world.paving
export const PAVED = 1, PAVED_DRUM = 2, RUBBLE = 3;
// What stands on a column's tile: a column whole or broken, or a statue of a dwarf, its head gone, or only its plinth
// and feet where it toppled
export type ColumnKind = 'standing' | 'broken' | 'statue' | 'toppled';
// The city's gate: an arch over the opening in the wall, from tile (i, j) `width` tiles along j, drawn by its last tile
export interface Gate { i: number; j: number; width: number }
// What lies about the ruins, in world.debris: a skeleton (with a helmet now and then), scattered bones, splintered
// planks, a staved-in barrel, a cart wheel, a merlon fallen off the city's wall
export type DebrisKind = 'skeleton' | 'helmeted' | 'bones' | 'planks' | 'barrel' | 'wheel' | 'merlon';
// Whether a tile is a stretch of the city's wall that has fallen to a stump
const brokenWallAt = (i: number, j: number): boolean => {
  const index = world.ruinAt.get(keyOf(i, j));
  return index !== undefined && world.ruins[index].kind === 'wall' && world.ruins[index].state === 'shell';
};
const SIDES: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
// How likely each is on a floor tile of a site, in the open and inside a building: more wood inside, where the roof
// came down, and a little more of the dead, who hid there
const DEBRIS_CHANCES: { kind: DebrisKind; street: number; inside: number }[] = [
  { kind: 'skeleton', street: 0.006, inside: 0.03 },
  { kind: 'helmeted', street: 0.004, inside: 0.012 },
  { kind: 'bones', street: 0.01, inside: 0.03 },
  { kind: 'planks', street: 0.02, inside: 0.1 },
  { kind: 'barrel', street: 0.008, inside: 0.03 },
  { kind: 'wheel', street: 0.006, inside: 0 },
];

// How a cave's ruins are chosen: outposts on about half the caves, settlements on a third, cities on the rest
const STYLE_CHANCES: [RuinStyle, number][] = [['outposts', 0.5], ['settlements', 0.35], ['cities', 0.15]];
const SITES: Record<Exclude<RuinStyle, 'none'>, { size: number; count: [number, number]; floor: number }> = {
  outposts: { size: 11, count: [3, 5], floor: 0.55 },
  settlements: { size: 19, count: [1, 2], floor: 0.42 },
  // Two at most, and more often one
  cities: { size: 31, count: [1, 2], floor: 0.32 },
};
const AWAY_FROM_START = 26;   // tiles from the first fire to a site's nearest edge
const SITES_APART = 14;       // tiles between two sites' edges
// The states of a house: very few still stand whole
const HOUSE_STATES: [RuinState, number][] = [['intact', 0.08], ['roofless', 0.52], ['shell', 0.4]];
const TOWER_STATES: [RuinState, number][] = [['intact', 0.15], ['roofless', 0.6], ['shell', 0.25]];

const pick = <T>(random: Random, chances: [T, number][]): T => {
  let roll = random();
  for (const [value, chance] of chances) { if (roll < chance) return value; roll -= chance; }
  return chances[chances.length - 1][0];
};
const between = (random: Random, [low, high]: [number, number]): number => low + Math.floor(random() * (high - low + 1));

// A site being laid out: what each of its tiles is meant to be, in local coordinates
const FREE = 0, STREET = 1, BUILT = 2, GAP = 3;
interface Site { i: number; j: number; size: number; plan: Uint8Array; random: Random }
const at = (site: Site, a: number, b: number): number => (a < 0 || b < 0 || a >= site.size || b >= site.size ? GAP : site.plan[a * site.size + b]);

export function generateRuins(start: [number, number]): void {
  world.ruins = [];
  world.ruinAt = new Map();
  world.paving = new Uint8Array(MAP * MAP);
  world.columns = new Map();
  world.debris = new Map();
  world.ruinSites = [];
  world.stairs = new Map();
  world.gates = new Map();
  world.pits = new Set();
  const random = seededRandom(world.seed ^ 0xD3A7F);
  const style = pick(random, STYLE_CHANCES);
  world.ruinStyle = 'none';
  if (style === 'none') return;
  const { size, count, floor } = SITES[style];
  const wanted = Math.max(1, Math.round(between(random, count) * (style === 'outposts' ? MAP * MAP / (168 * 168) : 1)));
  const placed: Site[] = [];
  for (let made = 0; made < wanted; made++) {
    for (let tries = 0; tries < 1500; tries++) {
      const i = 4 + Math.floor(random() * (MAP - 8 - size)), j = 4 + Math.floor(random() * (MAP - 8 - size));
      if (!siteFits(i, j, size, floor, start, placed)) continue;
      const site: Site = { i, j, size, plan: new Uint8Array(size * size), random };
      clearSite(site);
      if (style === 'outposts') layOutpost(site);
      if (style === 'settlements') laySettlement(site);
      if (style === 'cities') layCity(site);
      placed.push(site);
      world.ruinSites.push({ i, j, size });
      break;
    }
  }
  if (placed.length) world.ruinStyle = style;
  world.ruins.forEach((ruin, index) => {
    for (let a = 0; a < ruin.length; a++) for (let b = 0; b < ruin.depth; b++) world.ruinAt.set(keyOf(ruin.i + a, ruin.j + b), index);
  });
  for (const site of placed) cutNaturalWalls(site);
  for (const site of placed) strewDebris(site);
}

// The city's sealed pit lies on the corner between four tiles, kept by the frontmost (world.pits): whether (i, j) is
// one of them, where nothing else may lie
const underPit = (i: number, j: number): boolean => [[0, 0], [1, 0], [0, 1], [1, 1]].some(([a, b]) => world.pits.has(keyOf(i + a, j + b)));

// Whether a rift over these tiles would cut the ground round it in two, shutting a building's door or a street off:
// the open floor near it counted in pieces, without and with the rift
function splits(rift: TileKey[]): boolean {
  const is = rift.map(key => Math.floor(key / MAP)), js = rift.map(key => key % MAP), reach = 10;
  const i0 = Math.max(0, Math.min(...is) - reach), i1 = Math.min(MAP - 1, Math.max(...is) + reach);
  const j0 = Math.max(0, Math.min(...js) - reach), j1 = Math.min(MAP - 1, Math.max(...js) + reach);
  const pieces = (without: Set<TileKey>): number => {
    const seen = new Set<TileKey>();
    let count = 0;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const key = keyOf(i, j);
      if (seen.has(key) || !open(i, j, without)) continue;
      count++;
      const stack = [key]; seen.add(key);
      while (stack.length) {
        const at = stack.pop()!, a = Math.floor(at / MAP), b = at % MAP;
        for (const [da, db] of SIDES) {
          const na = a + da, nb = b + db, next = keyOf(na, nb);
          if (na < i0 || nb < j0 || na > i1 || nb > j1 || seen.has(next) || !open(na, nb, without)) continue;
          seen.add(next); stack.push(next);
        }
      }
    }
    return count;
  };
  const open = (i: number, j: number, without: Set<TileKey>) => world.tiles[i][j] === FLOOR && !world.spires.has(keyOf(i, j)) && !world.rifts.has(keyOf(i, j)) && !without.has(keyOf(i, j));
  return pieces(new Set(rift)) > pieces(new Set());
}

// One fissure opens in the ruins at the start, through the paving of a street, where the dark came up into the
// dwarves' own city. From random numbers of its own, after the other fissures, so nothing else in the cave moves;
// the stones it broke are gone from the paving, and what lay there.
export function crackTheRuins(firstSurge: number): void {
  const random = seededRandom(world.seed ^ 0x5EA1), cityRuins = world.ruins.filter(ruin => ruin.kind !== 'wall');
  if (!cityRuins.length) return;
  for (let tries = 0; tries < 200; tries++) {
    const near = cityRuins[Math.floor(random() * cityRuins.length)];
    const i = near.i - 3 + Math.floor(random() * (near.length + 6)), j = near.j - 3 + Math.floor(random() * (near.depth + 6));
    if (world.fissures.some(other => other.tiles.some(key => Math.hypot(i - Math.floor(key / MAP), j - key % MAP) < 12))) continue;
    const fissure = growFissure(random, i, j, firstSurge, true);
    if (!fissure || fissure.tiles.some(key => underPit(Math.floor(key / MAP), key % MAP)) || splits(fissure.tiles)) continue;
    world.fissures.push(fissure);
    for (const key of fissure.tiles) { world.paving[key] = 0; world.debris.delete(key); }
    return;
  }
}

// The leavings of a people that fell, from hashes alone, so nothing else here moves: on open floor of the site and
// inside its buildings, never on a column, a fallen drum or a door's tile, where they would be in the way of the eye
function strewDebris(site: Site): void {
  const seed = world.seed;
  for (let ti = site.i - 1; ti <= site.i + site.size; ti++) for (let tj = site.j - 1; tj <= site.j + site.size; tj++) {
    const key = keyOf(ti, tj);
    if (world.tiles[ti]?.[tj] !== FLOOR || world.spires.has(key) || world.paving[key] === PAVED_DRUM || world.stairs.has(key)) continue;
    const ruin = world.ruinAt.get(key);
    if (ruin !== undefined && world.ruins[ruin].door === key) continue;
    if (underPit(ti, tj)) continue;
    // At the foot of a fallen stretch of wall, the merlons that came down with it
    if (SIDES.some(([a, b]) => brokenWallAt(ti + a, tj + b)) && hash(ti, tj, seed + 6610) < 0.45) { world.debris.set(key, 'merlon'); continue; }
    let roll = hash(ti, tj, seed + 6600);
    for (const { kind, street, inside } of DEBRIS_CHANCES) {
      const chance = ruin === undefined ? street : inside;
      if (roll < chance) { world.debris.set(key, kind); break; }
      roll -= chance;
    }
  }
}

function siteFits(i: number, j: number, size: number, floorShare: number, start: [number, number], placed: Site[]): boolean {
  const nearestI = Math.max(i, Math.min(start[0], i + size - 1)), nearestJ = Math.max(j, Math.min(start[1], j + size - 1));
  if (Math.hypot(nearestI - start[0], nearestJ - start[1]) < AWAY_FROM_START) return false;
  for (const other of placed) {
    const gapI = Math.max(other.i - (i + size), i - (other.i + other.size)), gapJ = Math.max(other.j - (j + size), j - (other.j + other.size));
    if (Math.max(gapI, gapJ) < SITES_APART) return false;
  }
  let floor = 0;
  for (let a = -2; a < size + 2; a++) for (let b = -2; b < size + 2; b++) {
    const ti = i + a, tj = j + b, key = keyOf(ti, tj);
    if (world.tiles[ti][tj] === WATER || world.soil[key]) return false;
    if (a >= 0 && b >= 0 && a < size && b < size && world.tiles[ti][tj] === FLOOR) floor++;
  }
  return floor / (size * size) >= floorShare;
}

// The site becomes open floor, a little past its edge where noise says, so it isn't a square cut into the rock;
// nothing that grew there stays
function clearSite(site: Site): void {
  const { i, j, size } = site;
  for (let a = -2; a < size + 2; a++) for (let b = -2; b < size + 2; b++) {
    const ti = i + a, tj = j + b;
    const outside = Math.max(-a, a - size + 1, -b, b - size + 1, 0);
    if (outside > 0 && hash(ti, tj, world.seed + 6100) > 0.62 - outside * 0.22) continue;
    if (ti < 3 || tj < 3 || ti >= MAP - 3 || tj >= MAP - 3) continue;
    world.tiles[ti][tj] = FLOOR;
    world.heights[ti][tj] = 0;
    world.spires.delete(keyOf(ti, tj));
  }
  const inside = (ti: number, tj: number) => world.tiles[ti][tj] === FLOOR && ti >= i - 2 && tj >= j - 2 && ti < i + size + 2 && tj < j + size + 2;
  world.fungus = world.fungus.filter(patch => !inside(patch.i, patch.j));
  for (const key of [...world.mushroomTiles]) if (inside(Math.floor(key / MAP), key % MAP)) world.mushroomTiles.delete(key);
}

// Natural walls around a site: those that now stand in front of floor or of a ruin are cut down, as everywhere
function cutNaturalWalls(site: Site): void {
  const { tiles, heights, seed } = world;
  const open = (ti: number, tj: number) => tiles[ti]?.[tj] !== undefined && (tiles[ti][tj] !== WALL || world.ruinAt.has(keyOf(ti, tj)));
  for (let ti = site.i - 4; ti < site.i + site.size + 4; ti++) for (let tj = site.j - 4; tj < site.j + site.size + 4; tj++) {
    if (tiles[ti]?.[tj] !== WALL || world.ruinAt.has(keyOf(ti, tj))) continue;
    const hidesFloor = [[-1, 0], [0, -1], [-1, -1]].some(([a, b]) => open(ti + a, tj + b));
    heights[ti][tj] = hidesFloor ? 4 + Math.floor(hash(ti, tj, seed + 1) * 4) : 30 + Math.floor(hash(ti, tj, seed + 2) * 22);
  }
}

// ---------- Laying out ----------

function pave(site: Site, a: number, b: number, code = PAVED): void {
  if (a < 0 || b < 0 || a >= site.size || b >= site.size) return;
  const key = keyOf(site.i + a, site.j + b);
  if (world.tiles[site.i + a][site.j + b] !== FLOOR) return;
  world.paving[key] = code;
}

// Whether a building of length x depth fits at (a, b) with a free tile all round (a street may be that tile)
function roomAt(site: Site, a: number, b: number, length: number, depth: number, margin = 1): boolean {
  for (let x = -margin; x < length + margin; x++) for (let y = -margin; y < depth + margin; y++) {
    const here = at(site, a + x, b + y), inside = x >= 0 && y >= 0 && x < length && y < depth;
    if (inside ? here !== FREE : here === BUILT) return false;
  }
  return true;
}

function build(site: Site, kind: RuinKind, a: number, b: number, length: number, depth: number, state: RuinState, doorToward?: 'i' | 'j'): Ruin {
  const random = site.random, i = site.i + a, j = site.j + b;
  for (let x = 0; x < length; x++) for (let y = 0; y < depth; y++) site.plan[(a + x) * site.size + b + y] = BUILT;
  // The door on a face that is seen, toward the street where it can be; a hall's in the middle of its façade
  const doorSide = doorToward ?? (random() < 0.5 ? 'i' : 'j');
  const along = doorSide === 'i' ? depth : length;
  const offset = kind === 'hall' ? Math.floor(along / 2) : along > 2 ? 1 + Math.floor(random() * (along - 2)) : Math.floor(random() * along);
  const door = kind === 'wall' ? null : doorSide === 'i' ? keyOf(i + length - 1, j + offset) : keyOf(i + offset, j + depth - 1);
  const ruin: Ruin = { kind, state, i, j, length, depth, door, doorSide };
  world.ruins.push(ruin);
  raise(ruin);
  // The great hall's nave: two rows of columns inside, which stand in the way like any column
  if (kind === 'hall') {
    for (let x = 1; x < length - 1; x += 2) for (const y of [1, depth - 2]) {
      const key = keyOf(i + x, j + y);
      world.columns.set(key, hash(i + x, j + y, world.seed + 6740) < 0.4 ? 'standing' : 'broken');
      world.spires.add(key);
    }
    // Wide steps up to its door, three tiles across, where the ground before it is open
    if (door !== null) {
      const [di, dj] = [Math.floor(door / MAP), door % MAP];
      for (let k = -1; k <= 1; k++) {
        const [si, sj] = doorSide === 'i' ? [di + 1, dj + k] : [di + k, dj + 1];
        const sa = si - site.i, sb = sj - site.j;
        if (world.tiles[si]?.[sj] !== FLOOR || at(site, sa, sb) === BUILT) continue;
        world.stairs.set(keyOf(si, sj), doorSide);
        if (sa >= 0 && sb >= 0 && sa < site.size && sb < site.size) site.plan[sa * site.size + sb] = STREET;
      }
    }
  }
  return ruin;
}

// How tall a building stands where it stands whole, all of one height along its length. The dwarves built big: a
// person is 7 pixels, a house more than three times that, the city's wall four times, a tower and the great hall
// seven or eight, so the ruins loom over anyone who walks among them. The settlements' smaller hall stands between.
export function fullHeight(ruin: Ruin): number {
  const { i, j, kind } = ruin, seed = world.seed;
  if (kind === 'tower') return 50 + Math.floor(hash(i, j, seed + 6200) * 9);
  if (kind === 'hall') return ruin.length >= 6 ? 58 + Math.floor(hash(i, j, seed + 6201) * 5) : 40 + Math.floor(hash(i, j, seed + 6202) * 5);
  if (kind === 'wall') return 30;
  return 24 + Math.floor(hash(i, j, seed + 6203) * 5);
}

// The four walls of a building, by the edge they stand on: the back ones (toward -i and -j, seen from inside once the
// roof has gone) and the front ones (toward +i and +j, the façades). An 'i' wall runs along j, a 'j' wall along i.
export type WallSide = 'back-i' | 'back-j' | 'front-i' | 'front-j';
export const WALL_SIDES: WallSide[] = ['back-j', 'back-i', 'front-j', 'front-i'];
// Walls without a roof on them are drawn this thick, in tiles: thin walls round a floor, not blocks
export const WALL_THICKNESS = 0.3;
// The walls' tops are worked out in quarters of a tile
export const WALL_STEP = 0.25;
export const wallLength = (ruin: Ruin, side: WallSide): number => (side.endsWith('i') ? ruin.depth : ruin.length);
// Where along its façade the door is, in tiles from the wall's start, or null if it isn't on this wall
function doorAlong(ruin: Ruin, side: WallSide): number | null {
  if (ruin.door === null || side !== `front-${ruin.doorSide}`) return null;
  return ruin.doorSide === 'i' ? ruin.door % MAP - ruin.j + 0.5 : Math.floor(ruin.door / MAP) - ruin.i + 0.5;
}

// How high a wall still stands at `along` tiles from its start. Whole, it is the building's full height all along.
// Without its roof it keeps nearly that, a little broken along the top, the corners standing highest, and on most
// walls one stretch fallen in, down to a third of its height or less: more often at the front, so one can look in,
// never where the door is. Of the foundations a knee-high course is left.
export function wallTop(ruin: Ruin, side: WallSide, along: number): number {
  const full = fullHeight(ruin), seed = world.seed, length = wallLength(ruin, side);
  if (ruin.state === 'intact' || ruin.kind === 'wall') return full;
  const wall = WALL_SIDES.indexOf(side), step = Math.floor(along / WALL_STEP);
  const middle = (step + 0.5) * WALL_STEP;
  const rough = hash(ruin.i * 4 + wall, ruin.j * 64 + step, seed + 6220);
  if (ruin.state === 'shell') return 4 + Math.floor(rough * 4);
  if (middle < 0.5 || middle > length - 0.5) return full + 1;
  let top = full - 3 + rough * 4;
  const front = side.startsWith('front');
  if (length >= 2 && hash(ruin.i + wall, ruin.j, seed + 6221) < (front ? 0.8 : 0.45)) {
    const centre = 0.8 + hash(ruin.i, ruin.j + wall, seed + 6222) * Math.max(0, length - 1.6);
    const reach = 0.7 + hash(ruin.i + wall, ruin.j + 1, seed + 6223) * 1.1;
    const door = doorAlong(ruin, side);
    if (door === null || Math.abs(centre - door) > reach + 0.6) {
      const drop = full * (0.45 + 0.35 * hash(ruin.i + 2, ruin.j + wall, seed + 6224));
      top -= drop * Math.max(0, 1 - Math.abs(middle - centre) / reach) * 1.4;
    }
  }
  return Math.max(3, Math.min(full, Math.round(top)));
}

// Whether a building can be walked into: a house, tower or hall without its roof, with floor inside its walls (3 x 3
// and more). The small houses stay closed, as do those still roofed.
export const enterable = (ruin: Ruin): boolean =>
  ruin.kind !== 'wall' && ruin.state !== 'intact' && ruin.door !== null && ruin.length >= 3 && ruin.depth >= 3;
// Whether a tile of a building is floor to the rules: inside the walls of one that can be entered, or its door
export function openInside(ruin: Ruin, a: number, b: number): boolean {
  if (!enterable(ruin)) return false;
  if (keyOf(ruin.i + a, ruin.j + b) === ruin.door) return true;
  return a > 0 && b > 0 && a < ruin.length - 1 && b < ruin.depth - 1;
}

// The tiles of a building become rock: as high as the walls on them stand (for the shadows and the see-through), the
// floor inside a building without its roof low; inside one that can be entered, and at its door, floor
function raise(ruin: Ruin): void {
  const { i, j, length, depth } = ruin;
  for (let a = 0; a < length; a++) for (let b = 0; b < depth; b++) {
    const key = keyOf(i + a, j + b);
    if (openInside(ruin, a, b)) {
      world.tiles[i + a][j + b] = FLOOR;
      world.heights[i + a][j + b] = 0;
      world.spires.delete(key);
      continue;
    }
    let height = ruin.state === 'intact' || ruin.kind === 'wall' ? fullHeight(ruin) : 2;
    if (ruin.state !== 'intact' && ruin.kind !== 'wall') {
      for (const side of WALL_SIDES) {
        const onIt = side === 'back-i' ? a === 0 : side === 'back-j' ? b === 0 : side === 'front-i' ? a === length - 1 : b === depth - 1;
        if (!onIt) continue;
        const from = side.endsWith('i') ? b : a;
        for (let along = from; along < from + 1; along += WALL_STEP) height = Math.max(height, wallTop(ruin, side, along));
      }
    }
    if (ruin.kind === 'wall' && ruin.state === 'shell') height = 5 + Math.floor(hash(i, j, world.seed + 6210) * 4);
    world.tiles[i + a][j + b] = WALL;
    world.heights[i + a][j + b] = height;
    world.spires.delete(key);
  }
}

function column(site: Site, a: number, b: number, standing?: boolean, statue = false): void {
  if (at(site, a, b) === BUILT || a < 0 || b < 0 || a >= site.size || b >= site.size) return;
  const ti = site.i + a, tj = site.j + b, key = keyOf(ti, tj);
  if (world.tiles[ti][tj] !== FLOOR) return;
  const whole = standing ?? site.random() < 0.55;
  world.columns.set(key, statue ? (whole ? 'statue' : 'toppled') : whole ? 'standing' : 'broken');
  world.spires.add(key);
  site.plan[a * site.size + b] = BUILT;
}

// Fallen drums and rubble scattered over a site: decoration, walked over like any floor
function scatter(site: Site, share: number): void {
  for (let a = 0; a < site.size; a++) for (let b = 0; b < site.size; b++) {
    if (at(site, a, b) === BUILT) continue;
    const key = keyOf(site.i + a, site.j + b);
    if (world.tiles[site.i + a][site.j + b] !== FLOOR) continue;
    const roll = hash(site.i + a, site.j + b, world.seed + 6300);
    if (roll < share * 0.3 && world.paving[key] === PAVED) world.paving[key] = PAVED_DRUM;
    else if (roll < share && !world.paving[key]) world.paving[key] = RUBBLE;
  }
}

function houseSize(random: Random, largest: number): [number, number] {
  const length = 2 + Math.floor(random() * (largest - 1)), depth = 2 + Math.floor(random() * (largest - 1));
  // Never 2 x 2: a hut, not a house
  return length === 2 && depth === 2 ? [3, 2] : [length, depth];
}

function placeHouses(site: Site, count: number, largest: number, from: number, to: number, doorToward: (a: number, b: number, length: number, depth: number) => 'i' | 'j'): number {
  let made = 0;
  for (let tries = 0; tries < count * 60 && made < count; tries++) {
    const [length, depth] = houseSize(site.random, largest);
    const a = from + Math.floor(site.random() * (to - from - length + 1)), b = from + Math.floor(site.random() * (to - from - depth + 1));
    if (!roomAt(site, a, b, length, depth)) continue;
    build(site, 'house', a, b, length, depth, pick(site.random, HOUSE_STATES), doorToward(a, b, length, depth));
    made++;
  }
  return made;
}

// An outpost: a watchtower and a house or two around a patch of paving, a few columns
function layOutpost(site: Site): void {
  const { size, random } = site, middle = (size - 1) / 2;
  for (let a = 0; a < size; a++) for (let b = 0; b < size; b++) {
    const reach = Math.hypot(a - middle, b - middle) + (hash(site.i + a, site.j + b, world.seed + 6400) - 0.5) * 2;
    if (reach < 3.6) pave(site, a, b);
  }
  const towerSize = random() < 0.6 ? 2 : 3, corner = Math.floor(random() * 4);
  const ta = corner & 1 ? size - 2 - towerSize : 1, tb = corner & 2 ? size - 2 - towerSize : 1;
  build(site, 'tower', ta, tb, towerSize, towerSize, pick(random, TOWER_STATES));
  const toward = (a: number, b: number, length: number, depth: number): 'i' | 'j' => (Math.abs(a + length - middle) < Math.abs(b + depth - middle) ? 'i' : 'j');
  placeHouses(site, 1 + Math.floor(random() * 2), 3, 1, size - 1, toward);
  for (let k = 0, tries = 0; k < 2 + Math.floor(random() * 3) && tries < 40; tries++) {
    const a = 2 + Math.floor(random() * (size - 4)), b = 2 + Math.floor(random() * (size - 4));
    if (!world.paving[keyOf(site.i + a, site.j + b)] || !roomAt(site, a, b, 1, 1)) continue;
    column(site, a, b);
    k++;
  }
  scatter(site, 0.08);
}

// A settlement: two streets crossing at a plaza with a column at each corner, houses along them
function laySettlement(site: Site): void {
  const { size, random } = site, middle = Math.floor(size / 2);
  for (let k = 1; k < size - 1; k++) for (const across of [middle - 1, middle]) {
    for (const [a, b] of [[k, across], [across, k]]) { site.plan[a * size + b] = STREET; pave(site, a, b); }
  }
  for (let a = middle - 2; a <= middle + 1; a++) for (let b = middle - 2; b <= middle + 1; b++) { site.plan[a * size + b] = STREET; pave(site, a, b); }
  // A smaller hall behind the plaza, facing it across a free row, roofless like the great one
  const hallSize = 5, hallFrom = middle - 2 - hallSize - 1;
  if (roomAt(site, hallFrom, hallFrom, hallSize, hallSize)) build(site, 'hall', hallFrom, hallFrom, hallSize, hallSize, 'roofless', random() < 0.5 ? 'i' : 'j');
  for (const [a, b] of [[middle - 3, middle - 3], [middle - 3, middle + 2], [middle + 2, middle - 3], [middle + 2, middle + 2]]) column(site, a, b, random() < 0.7);
  // A statue in the middle of the plaza, where the streets cross
  column(site, middle - 1, middle - 1, random() < 0.75, true);
  // Doors toward the street where that face is seen, else on the side street
  const toward = (a: number, b: number, length: number, depth: number): 'i' | 'j' => {
    const streetAlongI = a + length <= middle - 1, streetAlongJ = b + depth <= middle - 1;
    if (streetAlongI && !streetAlongJ) return 'i';
    if (streetAlongJ && !streetAlongI) return 'j';
    return random() < 0.5 ? 'i' : 'j';
  };
  const before = world.ruins.length;
  placeHouses(site, 6 + Math.floor(random() * 5), 4, 1, size - 1, toward);
  // A path of paving to the street from each door
  for (const ruin of world.ruins.slice(before)) {
    if (ruin.door === null) continue;
    const di = Math.floor(ruin.door / MAP) - site.i + (ruin.doorSide === 'i' ? 1 : 0), dj = ruin.door % MAP - site.j + (ruin.doorSide === 'j' ? 1 : 0);
    if (at(site, di, dj) !== BUILT && di >= 0 && dj >= 0 && di < size && dj < size) pave(site, di, dj);
  }
  scatter(site, 0.1);
}

// A city: a ring wall with a gate between two towers, an avenue from the gate to a great hall with columns along it,
// streets crossing it and houses in the blocks between
function layCity(site: Site): void {
  const { size, random } = site, middle = Math.floor(size / 2), wall = 2, inner = size - 1 - wall;
  // The avenue from the gate on the +i side to the hall, and cross streets every seven tiles
  for (let a = wall + 1; a < inner; a++) for (const b of [middle - 1, middle]) { site.plan[a * size + b] = STREET; pave(site, a, b); }
  for (const street of [middle - 7, middle + 7]) {
    for (let k = wall + 1; k < inner; k++) for (const across of [street, street + 1]) {
      for (const [a, b] of [[across, k], [k, across]]) { site.plan[a * size + b] = STREET; pave(site, a, b); }
    }
  }
  // The great hall in the middle, its door toward the avenue, a plaza and columns before it
  const hallLength = 6, hallDepth = 6, hallA = middle - 5, hallB = middle - 3;
  for (let a = hallA - 1; a <= hallA + hallLength + 3; a++) for (let b = hallB - 1; b <= hallB + hallDepth; b++) { site.plan[a * size + b] = FREE; pave(site, a, b); }
  build(site, 'hall', hallA, hallB, hallLength, hallDepth, 'roofless', 'i');
  // A sealed pit on the avenue before the hall's steps, on the corner between its four tiles
  const pitA = hallA + hallLength + 2;
  for (const [a, b] of [[pitA - 1, middle - 1], [pitA - 1, middle], [pitA, middle - 1], [pitA, middle]]) pave(site, a, b, PAVED);
  world.pits.add(keyOf(site.i + pitA, site.j + middle));
  // A row of statues of dwarves either side of the avenue, from the hall's steps to the gate, their heads gone
  for (let a = hallA + hallLength + 2; a < inner - 2; a += 3) for (const b of [middle - 3, middle + 2]) column(site, a, b, random() < 0.75, true);
  // The ring wall with its gate in the middle of the +i side
  const gate = (a: number, b: number) => a === inner && (b === middle - 1 || b === middle);
  const towerAt = (a: number, b: number) => site.plan[a * size + b] === BUILT;
  for (const [ta, tb] of [[inner - 1, middle - 3], [inner - 1, middle + 1]]) {
    for (let x = 0; x < 2; x++) for (let y = 0; y < 2; y++) site.plan[(ta + x) * size + tb + y] = FREE;
    build(site, 'tower', ta, tb, 2, 2, random() < 0.3 ? 'intact' : 'roofless');
  }
  for (let k = wall; k <= inner; k++) for (const [a, b] of [[wall, k], [inner, k], [k, wall], [k, inner]]) {
    if (gate(a, b) || towerAt(a, b)) continue;
    const roll = hash(site.i + a, site.j + b, world.seed + 6500);
    if (roll < 0.07) { pave(site, a, b, RUBBLE); site.plan[a * size + b] = GAP; continue; }  // fallen right down
    build(site, 'wall', a, b, 1, 1, roll < 0.25 ? 'shell' : 'intact');
  }
  for (let k = inner - 1; k <= inner + 1; k++) for (const b of [middle - 1, middle]) pave(site, k, b);
  // The arch over the gate, taller than the wall beside it, drawn by the gate's frontmost tile
  world.gates.set(keyOf(site.i + inner, site.j + middle), { i: site.i + inner, j: site.j + middle - 1, width: 2 });
  // Corner towers, where they still stand
  for (const [ca, cb] of [[wall, wall], [wall, inner - 1], [inner - 1, wall], [inner - 1, inner - 1]]) {
    if (random() < 0.4) continue;
    world.ruins = world.ruins.filter(ruin => !(ruin.kind === 'wall' && ruin.i >= site.i + ca && ruin.i <= site.i + ca + 1 && ruin.j >= site.j + cb && ruin.j <= site.j + cb + 1));
    for (let x = 0; x < 2; x++) for (let y = 0; y < 2; y++) {
      const ti = site.i + ca + x, tj = site.j + cb + y;
      world.tiles[ti][tj] = FLOOR; world.paving[keyOf(ti, tj)] = 0; site.plan[(ca + x) * size + cb + y] = FREE;
    }
    build(site, 'tower', ca, cb, 2, 2, pick(random, TOWER_STATES));
  }
  const toward = (a: number, b: number, length: number, depth: number): 'i' | 'j' =>
    at(site, a + length, b) === STREET ? 'i' : at(site, a, b + depth) === STREET ? 'j' : random() < 0.5 ? 'i' : 'j';
  placeHouses(site, 14 + Math.floor(random() * 6), 5, wall + 2, inner - 1, toward);
  // Rubble at the foot of every stretch of the wall that has fallen
  for (let a = 0; a < size; a++) for (let b = 0; b < size; b++) {
    const ti = site.i + a, tj = site.j + b, key = keyOf(ti, tj);
    if (at(site, a, b) === BUILT || world.paving[key] || world.tiles[ti][tj] !== FLOOR) continue;
    if (SIDES.some(([x, y]) => brokenWallAt(ti + x, tj + y)) && hash(ti, tj, world.seed + 6510) < 0.6) world.paving[key] = RUBBLE;
  }
  scatter(site, 0.1);
}

// ---------- Questions the rest of the game asks ----------

// The floor tile in front of a building's door, where one stands to go in
export function doorstep(ruin: Ruin): TileKey | null {
  if (ruin.door === null) return null;
  return ruin.doorSide === 'i' ? ruin.door + MAP : ruin.door + 1;
}

// A door the dwarves bricked up from the outside, on a third of the buildings that can't be entered and still stand
// whole or nearly: someone shut something in, or out, before the end. Nothing goes in or out of one, the lurkers neither.
export const bricked = (ruin: Ruin): boolean => ruin.door !== null && ruin.kind !== 'wall' && ruin.state !== 'shell' && !enterable(ruin)
  && hash(ruin.i, ruin.j, world.seed + 6800) < 0.35;

// Houses and towers that still stand high enough to hide something inside: where the lurkers make their dens
export const isDen = (ruin: Ruin): boolean => (ruin.kind === 'house' || ruin.kind === 'tower' || ruin.kind === 'hall') && ruin.state !== 'shell' && ruin.door !== null && !bricked(ruin);


// The windows of a building: a row along each façade, one to a tile, where the wall still stands high enough, nothing
// as tall stands in front and the door isn't. Static.ts draws them, render.ts puts eyes in them.
// `z` is the height of the window's middle above the floor, in pixels.
export const WINDOW_HALF_WIDTH = 0.5, WINDOW_HALF_HEIGHT = 3.5;
export interface RuinWindow { i: number; j: number; side: 'i' | 'j'; z: number }
export function ruinWindows(ruin: Ruin): RuinWindow[] {
  const windows: RuinWindow[] = [];
  if (ruin.kind === 'wall' || ruin.state === 'shell') return windows;
  const { tiles, heights } = world, full = fullHeight(ruin);
  // A row of windows at the height of a storey, a second over it in a tower and in the hall
  const rows = [14, 26, 38, 50].filter(z => z + 8 <= full);
  for (const side of ['front-i', 'front-j'] as const) {
    for (let along = 0; along < wallLength(ruin, side); along++) {
      const [i, j] = side === 'front-i' ? [ruin.i + ruin.length - 1, ruin.j + along] : [ruin.i + along, ruin.j + ruin.depth - 1];
      const face = side === 'front-i' ? 'i' : 'j';
      if (keyOf(i, j) === ruin.door && face === ruin.doorSide) continue;
      // The hall's are tall and far apart: one to every other tile
      if (ruin.kind === 'hall' && along % 2 === 0) continue;
      const lowest = Math.min(wallTop(ruin, side, along + 0.3), wallTop(ruin, side, along + 0.5), wallTop(ruin, side, along + 0.7));
      const [ni, nj] = face === 'i' ? [i + 1, j] : [i, j + 1];
      for (const z of rows) {
        if (lowest < z + WINDOW_HALF_HEIGHT + 2) continue;
        if (tiles[ni]?.[nj] === WALL && heights[ni][nj] > z - WINDOW_HALF_HEIGHT) continue;
        windows.push({ i, j, side: face, z });
      }
    }
  }
  return windows;
}
