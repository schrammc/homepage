// Light: one field in world (tile) coordinates, read by the game's rules and by the renderer.
//
// The rules (where tents may stand, where grass grows, where people feel safe, where the
// lurkers may go) read a steady value per tile, recomputed only when the objects change.
// The renderer reads a finer grid, four samples per tile, with the fires' flicker,
// recomputed every frame and sampled per pixel. Both come from the same falloff, so what
// the player sees is what the rules decide. Rock casts shadows into both: a fire lights a point only if
// the straight line from the fire to it doesn't cross tall rock; in shadow it gets a little bounced light (IN_SHADOW).

import { world, MAP, WALL, FIELD_SIZE, fires, keyOf } from './world.ts';
import type { Footprint } from './world.ts';
import type { Party } from './parties.ts';

export const LIGHT_RADIUS_TILES = 4.5;

// What the rules need, in units of this light. People work only where it is LIGHT_TO_WORK_IN or more and go home
// below it; grass, mushrooms and crops grow from GRASS_GROWS_ABOVE and die back below GRASS_DIES_BELOW, and hold
// in between, so nothing flickers back and forth at the edge of the light.
export const LIGHT_TO_WORK_IN = 0.2;
export const GRASS_GROWS_ABOVE = 0.35, GRASS_DIES_BELOW = 0.15;
// Shore fungus is the other way round: it grows in the dark and in twilight and dies only in full light, about four
// tiles from a fire's middle (the ground 0.2 reaches about 6.4 tiles out, a tent's 0.45 about 4.7)
export const SHORE_FUNGUS_DIES_ABOVE = 0.6;
export const TENT_NEEDS_LIGHT = 0.45;
// Past this squared, radius-relative distance a fire's light is too faint to matter (about 1.5 %)
const CUTOFF = 8;

// How far a fire's light reaches, as a share of the full radius. A fire keeps its full light while it has more
// than half its fuel, then shrinks steadily: the player sees trouble coming for a minute or two. Out at 0.
export const fireStrength = (fuel: number): number => fuel <= 0 ? 0 : Math.min(1, 0.2 + 1.6 * fuel);

// The exploration party's lantern (parties.js): a smaller light than a fire's, which dims like one as it burns down
// (`party.light`, 1 full to 0 out). At 0.6 of a fire's radius it lights the ground around the party enough to keep
// the lurkers about four tiles off, and grows nothing much.
export const PARTY_LIGHT = 0.6;
// A newcomer's lantern: smaller still
export const NEWCOMER_LIGHT = 0.3;
export const partyStrength = (party: Pick<Party, 'light'>): number => PARTY_LIGHT * fireStrength(party.light);
// A magma vent glows steadily, a little less far than a fire, and never goes out
export const VENT_LIGHT = 0.8;
// An iron brazier burning coal lights ground enough to work in two tiles further than a fire: a fire's light falls to
// that (0.2) at √2 of its radius, about 6.4 tiles, so a brazier's radius is that much larger (1.31 of a fire's, 8.4
// tiles out). It shrinks with its fuel as a fire does.
export const BRAZIER_LIGHT = (LIGHT_RADIUS_TILES * Math.SQRT2 + 2) / (LIGHT_RADIUS_TILES * Math.SQRT2);

// Blackdamp (blackdamp.js) drowns light: on a tile where it lies at density d (0 to 1), DAMP_SWALLOWS × d of the
// summed light is gone, for the rules and the picture alike. Subtracted rather than scaled, so more fires, closer
// together, hold it back: under thick damp a lone fire still lights its middle, but its edge, and a tent's 0.45, are gone.
export const DAMP_SWALLOWS = 0.75;
// A lantern fails in it: it gives nothing where the damp is this thick, and less on the way there
const LANTERN_FAILS_AT = 0.4;
const lanternLeft = (i: number, j: number): number => Math.max(0, 1 - (world.damp?.[keyOf(Math.floor(i), Math.floor(j))] ?? 0) / LANTERN_FAILS_AT);

// How much a fire lights a point at squared distance `distance2`, in units of its radius squared
const contribution = (distance2: number): number => distance2 < CUTOFF ? 1 / (1 + distance2 * distance2) : 0;

// The flames burn a little above the ground (see lightSources)
const FLAME_LIFT = 1 / 3;

// ---------- Shadows ----------

// Rock cut down so the floor behind it can be seen (4–7 px) is lower than the flames and casts no shadow;
// rock from this height up does (walls standing at full height are 30 px and more)
const CASTS_SHADOW_FROM = 20;
// A shadow isn't black: light bounces off the rock around it. A share small enough that nothing grows or
// gets built in it (BUILD_NEEDS_LIGHT 0.2 and more is needed for that), so the rules still see the dark.
const IN_SHADOW = 0.15;
const sightFactor = [IN_SHADOW, 1];

// Whether light from the point (fromI, fromJ) reaches the point (toI, toJ): the straight line between them
// crosses no tall rock before it enters the tile it ends in. So the side of a rock facing the fire is lit,
// and everything behind it is in its shadow. Checked eight times per tile along the line.
function reaches(fromI: number, fromJ: number, toI: number, toJ: number): boolean {
  const endI = Math.floor(toI), endJ = Math.floor(toJ);
  const steps = Math.ceil(Math.hypot(toI - fromI, toJ - fromJ) * 8);
  for (let k = 1; k < steps; k++) {
    const i = Math.floor(fromI + (toI - fromI) * k / steps), j = Math.floor(fromJ + (toJ - fromJ) * k / steps);
    if (i === endI && j === endJ) return true;
    if (i < 0 || j < 0 || i >= MAP || j >= MAP) return false;
    if (world.tiles[i][j] === WALL && world.heights[i][j] >= CASTS_SHADOW_FROM) return false;
  }
  return true;
}

// The farthest a fire's light reaches, flicker included, in tiles; and a brazier's. Each light's sight is worked out
// over its own reach, so a brazier's larger square doesn't make every fire and every step of a party dearer.
const MAX_REACH = Math.ceil(Math.sqrt(CUTOFF) * LIGHT_RADIUS_TILES * 1.06);
const BRAZIER_REACH = Math.ceil(Math.sqrt(CUTOFF) * LIGHT_RADIUS_TILES * BRAZIER_LIGHT * 1.06);

// What a fire at a spot can see, for the rules (one value per tile) and for the picture (one per sample),
// over a square of its reach around it. Walls never change, so this is worked out once per spot, reach and cave.
interface Sight { tiles: Uint8Array; tileSize: number; samples: Uint8Array; sampleSize: number; u0: number; v0: number; reach: number }
const sightCache = new Map<string, Sight>();
function sightFrom(fire: { i: number; j: number; reach?: number }): Sight {
  const reach = fire.reach ?? MAX_REACH;
  const cacheKey = `${world.seed} ${keyOf(fire.i, fire.j)} ${reach}`;
  let sight = sightCache.get(cacheKey);
  if (sight) return sight;
  const fromI = fire.i + 0.5, fromJ = fire.j + 0.5;
  const tileSize = 2 * reach + 1, tiles = new Uint8Array(tileSize * tileSize);
  for (let a = 0; a < tileSize; a++) for (let b = 0; b < tileSize; b++) {
    const i = fire.i - reach + a, j = fire.j - reach + b;
    tiles[a * tileSize + b] = reaches(fromI, fromJ, i + 0.5, j + 0.5) ? 1 : 0;
  }
  const u0 = (fire.i - reach + MARGIN) * SAMPLES, v0 = (fire.j - reach + MARGIN) * SAMPLES;
  const sampleSize = tileSize * SAMPLES, samples = new Uint8Array(sampleSize * sampleSize);
  for (let a = 0; a < sampleSize; a++) for (let b = 0; b < sampleSize; b++) {
    const i = (u0 + a) / SAMPLES - MARGIN, j = (v0 + b) / SAMPLES - MARGIN;
    if ((i - fromI) ** 2 + (j - fromJ) ** 2 > reach * reach) continue;
    samples[a * sampleSize + b] = reaches(fromI, fromJ, i, j) ? 1 : 0;
  }
  sight = { tiles, tileSize, samples, sampleSize, u0, v0, reach };
  sightCache.set(cacheKey, sight);
  return sight;
}

// Everything that gives light: the fires and braziers, the parties', caravans' and newcomers' lanterns and the vents. Each with its tile (for what it can see), its
// radius, its flicker's phase and where its light centres for the picture: the flames burn a little above the
// ground, so their light centres slightly behind the fire's tile; a party walks anywhere, and its lantern is held up.
interface LightSource {
  i: number; j: number; radius: number; phase: number; reach?: number; centreI: number; centreJ: number;
  place?: boolean; vent?: boolean;
  // A light the player's eyes don't reach from afar: it shows nothing of the unknown (a vent's, the survivors' fire)
  unseen?: boolean;
}
function lightSources(): LightSource[] {
  const sources: LightSource[] = fires().map(fire => ({
    i: fire.i, j: fire.j, radius: LIGHT_RADIUS_TILES * fireStrength(fire.fuel) * (fire.kind === 'brazier' ? BRAZIER_LIGHT : 1), phase: fire.phase,
    reach: fire.kind === 'brazier' ? BRAZIER_REACH : MAX_REACH,
    centreI: fire.i + 0.5 - FLAME_LIFT, centreJ: fire.j + 0.5 - FLAME_LIFT, place: true,
  }));
  // The protagonist's lantern: a party's (protagonist.ts)
  const hero = world.protagonist;
  if (hero && hero.health > 0) {
    const radius = LIGHT_RADIUS_TILES * partyStrength(hero) * lanternLeft(hero.i, hero.j);
    if (radius > 0) sources.push({ i: Math.floor(hero.i), j: Math.floor(hero.j), radius, phase: hero.phase, centreI: hero.i - FLAME_LIFT, centreJ: hero.j - FLAME_LIFT });
  }
  // The survivors' fire at the start of a game, all but out: a place's light, so the lurkers keep off it and a
  // lantern fills there, but it doesn't reveal the cave around it until the player's own light comes near
  const opening = world.opening;
  if (opening && opening.fuel > 0) {
    const { i, j } = opening.fire;
    sources.push({ i, j, radius: LIGHT_RADIUS_TILES * fireStrength(opening.fuel), phase: 37, centreI: i + 0.5 - FLAME_LIFT, centreJ: j + 0.5 - FLAME_LIFT, place: true, unseen: true });
  }
  for (const party of world.parties ?? []) {
    // The party that follows the protagonist has no lantern of its own
    if (party.follows) continue;
    const radius = LIGHT_RADIUS_TILES * partyStrength(party) * lanternLeft(party.i, party.j);
    if (radius > 0) sources.push({ i: Math.floor(party.i), j: Math.floor(party.j), radius, phase: party.phase, centreI: party.i - FLAME_LIFT, centreJ: party.j - FLAME_LIFT });
  }
  // A caravan's lantern, while it travels: as bright as a party's with a full lantern, and it never burns down
  for (const caravan of world.caravans ?? []) {
    if (caravan.light > 0) sources.push({ i: Math.floor(caravan.i), j: Math.floor(caravan.j), radius: LIGHT_RADIUS_TILES * PARTY_LIGHT * lanternLeft(caravan.i, caravan.j), phase: caravan.phase, centreI: caravan.i - FLAME_LIFT, centreJ: caravan.j - FLAME_LIFT });
  }
  // A newcomer's small lantern, walking in from the dark or out into it (newcomers.js; 0.3 of a fire's radius)
  for (const walker of world.newcomers ?? []) {
    sources.push({ i: Math.floor(walker.i), j: Math.floor(walker.j), radius: LIGHT_RADIUS_TILES * NEWCOMER_LIGHT * lanternLeft(walker.i, walker.j), phase: walker.phase, centreI: walker.i - FLAME_LIFT, centreJ: walker.j - FLAME_LIFT });
  }
  for (const key of world.vents ?? []) {
    const i = Math.floor(key / MAP), j = key % MAP;
    sources.push({ i, j, radius: LIGHT_RADIUS_TILES * VENT_LIGHT, phase: (i * 7 + j * 13) % 100, centreI: i + 0.5, centreJ: j + 0.5, vent: true, place: true });
  }
  return sources;
}

// A test for whether tile (i, j) is lit 0.2 or more by the player's own light, not a vent's: what the player has seen
// (explored.js). Without shadows, which only matters at the edge of a fire's light behind rock. The sources are
// gathered once, for all the tiles one update asks about.
export function litByThePlayer(): (i: number, j: number) => boolean {
  const all = lightSources(), vents = all.filter(source => source.vent || source.unseen), sources = all.filter(source => !source.vent && !source.unseen && source.radius > 0);
  // Away from every vent all light is the player's, which is nearly everywhere: no need to look further
  const ventReach2 = (LIGHT_RADIUS_TILES * VENT_LIGHT) ** 2 * 2;
  const nearVent = (i: number, j: number): boolean => vents.some(vent => (i - vent.i) ** 2 + (j - vent.j) ** 2 <= ventReach2);
  return (i: number, j: number) => !nearVent(i, j) || sources.some(source => contribution(((i - source.i) ** 2 + (j - source.j) ** 2) / (source.radius * source.radius)) >= LIGHT_TO_WORK_IN);
}

// Whether tile (i, j) is lit 0.2 or more by a place's own light, fires and vents, leaving out every lantern: where an
// exploration party fills its lantern again. Lanterns don't count, or two parties side by side, or one walking with
// a caravan, would never run out. With shadows, as the rules' light; asked once a step for each party.
export function inPlaceLight(i: number, j: number): boolean {
  let light = -DAMP_SWALLOWS * (world.damp?.[keyOf(i, j)] ?? 0);
  for (const source of lightSources()) {
    if (!source.place || source.radius === 0) continue;
    const a = i - source.i, b = j - source.j, distance2 = (a * a + b * b) / (source.radius * source.radius);
    const { tiles, tileSize, reach } = sightFrom(source);
    if (distance2 >= CUTOFF || Math.abs(a) > reach || Math.abs(b) > reach) continue;
    light += sightFactor[tiles[(a + reach) * tileSize + b + reach]] * contribution(distance2);
    if (light >= LIGHT_TO_WORK_IN) return true;
  }
  return false;
}

// ---------- For the rules: one steady value per tile ----------

const tileLight = new Float32Array(MAP * MAP);
// The same from a place's own light alone, fires and vents, without the lanterns that pass through: what a
// settlement's range follows (range.js), so a caravan walking out of a camp doesn't take the camp's reach with it
const placeTileLight = new Float32Array(MAP * MAP);
// The place light before the blackdamp drowned any of it: what holds the damp back (blackdamp.js)
const heldBy = new Float32Array(MAP * MAP);
let tileLightFor = -1;
// Which tiles that place light lights enough to work in, and a count bumped whenever one of them changes: a fire
// shrinks a little every step, but the edge of the ground lit enough to work in moves less often, and the ranges only
// need working out again when it does
const placeLit = new Uint8Array(MAP * MAP);
let placeLitChanges = 0;

function updateTileLight(): void {
  tileLightFor = world.lightChanges;
  tileLight.fill(0);
  placeTileLight.fill(0);
  for (const fire of lightSources()) {
    const radius = fire.radius;
    if (radius === 0) continue;
    const { tiles, tileSize, reach: seenTo } = sightFrom(fire);
    const reach = Math.min(seenTo, Math.ceil(Math.sqrt(CUTOFF) * radius));
    for (let i = Math.max(0, fire.i - reach); i <= Math.min(MAP - 1, fire.i + reach); i++) {
      for (let j = Math.max(0, fire.j - reach); j <= Math.min(MAP - 1, fire.j + reach); j++) {
        const seen = sightFactor[tiles[(i - fire.i + seenTo) * tileSize + j - fire.j + seenTo]];
        const light = seen * contribution(((i - fire.i) ** 2 + (j - fire.j) ** 2) / (radius * radius));
        tileLight[i * MAP + j] += light;
        if (fire.place) placeTileLight[i * MAP + j] += light;
      }
    }
  }
  heldBy.set(placeTileLight);
  const damp = world.damp;
  if (damp) for (let k = 0; k < damp.length; k++) {
    if (damp[k] === 0) continue;
    const drowned = DAMP_SWALLOWS * damp[k];
    tileLight[k] = Math.max(0, tileLight[k] - drowned);
    placeTileLight[k] = Math.max(0, placeTileLight[k] - drowned);
  }
  let changed = false;
  for (let k = 0; k < placeLit.length; k++) {
    const now = placeTileLight[k] >= LIGHT_TO_WORK_IN ? 1 : 0;
    if (now !== placeLit[k]) { placeLit[k] = now; changed = true; }
  }
  if (changed) placeLitChanges++;
}

const tileValue = (i: number, j: number): number => i < 0 || j < 0 || i >= MAP || j >= MAP ? 0 : tileLight[i * MAP + j];

// Light at a tile, without flicker. Between tiles (people walk anywhere) it is interpolated.
export function lightAt(i: number, j: number): number {
  if (tileLightFor !== world.lightChanges) updateTileLight();
  const i0 = Math.floor(i), j0 = Math.floor(j), fi = i - i0, fj = j - j0;
  if (fi === 0 && fj === 0) return tileValue(i0, j0);
  return (tileValue(i0, j0) * (1 - fi) + tileValue(i0 + 1, j0) * fi) * (1 - fj)
    + (tileValue(i0, j0 + 1) * (1 - fi) + tileValue(i0 + 1, j0 + 1) * fi) * fj;
}

// Whether a tile is lit enough to work in by fires and vents alone, without lanterns (whole tiles only)
export function placeLitAt(i: number, j: number): boolean {
  if (tileLightFor !== world.lightChanges) updateTileLight();
  return i >= 0 && j >= 0 && i < MAP && j < MAP && placeLit[i * MAP + j] === 1;
}

// The light of fires, braziers and vents on every tile (by key) before the blackdamp drowned any: what thins it
export function holdingLight(): Float32Array {
  if (tileLightFor !== world.lightChanges) updateTileLight();
  return heldBy;
}

// A count that changes whenever some tile becomes lit enough to work in by fires and vents, or stops being so
export function placeLitVersion(): number {
  if (tileLightFor !== world.lightChanges) updateTileLight();
  return placeLitChanges;
}

// Anything is built only in the light: on tiles lit at least as much as people need to work there. A new
// fire can stand at most about 6 tiles out from a burning one, so the light is pushed outward, not dropped
// into the dark.
export const BUILD_NEEDS_LIGHT = LIGHT_TO_WORK_IN;
export function litToBuild(target: Footprint): boolean {
  for (let a = 0; a < target.length; a++) for (let b = 0; b < target.depth; b++) {
    if (lightAt(target.i + a, target.j + b) < BUILD_NEEDS_LIGHT) return false;
  }
  return true;
}

// A fire is the one thing that may stand beyond the light: up to half a fire's radius out from ground lit enough to
// build on, so the light can be pushed into the dark by more than the last fire's edge
export const FIRE_BEYOND_LIGHT = LIGHT_RADIUS_TILES / 2;
export function nearLight(i: number, j: number, within: number = FIRE_BEYOND_LIGHT): boolean {
  const reach = Math.ceil(within);
  for (let a = -reach; a <= reach; a++) for (let b = -reach; b <= reach; b++) {
    if (a * a + b * b <= within * within && lightAt(i + a, j + b) >= BUILD_NEEDS_LIGHT) return true;
  }
  return false;
}

// Whether a footprint is lit enough at its centre for a tent
export const lit = (target: Footprint): boolean => lightAt(target.i + (target.length - 1) / 2, target.j + (target.depth - 1) / 2) >= TENT_NEEDS_LIGHT;

// The light on a field: the mean of its tiles
export function fieldLight(i: number, j: number): number {
  let light = 0;
  for (let a = 0; a < FIELD_SIZE; a++) for (let b = 0; b < FIELD_SIZE; b++) light += lightAt(i + a, j + b);
  return light / (FIELD_SIZE * FIELD_SIZE);
}

// ---------- For the picture: a finer grid with flicker, every frame ----------

// Sample (u, v) of the grid lies at world point (u / SAMPLES - MARGIN, v / SAMPLES - MARGIN).
// The margin covers tall walls at the back, which stand on screen above tiles outside the map.
export const SAMPLES = 4, MARGIN = 12, GRID = (MAP + 2 * MARGIN) * SAMPLES;
export const frameLight = new Float32Array(GRID * GRID);
// The blackdamp on each sample of the same grid, between the tiles' centres: for the light and the fog's picture
export const frameDamp = new Float32Array(GRID * GRID);

// Blackdamp on the samples of `region`, and the light it drowns. Only the samples around tiles where it lies are
// touched: a scan of the region's tiles finds them. Returns the samples it covers ({ u0, u1, v0, v1 }), or null.
// Samples of the grid, inclusive: what's on screen, or what the blackdamp covers
export interface SampleRegion { u0: number; u1: number; v0: number; v1: number }

const dampAt = (a: number, b: number): number => (a < 0 || b < 0 || a >= MAP || b >= MAP ? 0 : world.damp[a * MAP + b]);
function drownFrameLight({ u0: top, u1: bottom, v0: left, v1: right }: SampleRegion): SampleRegion | null {
  if (!world.damp) return null;
  const toTile = (sample: number): number => Math.floor(sample / SAMPLES - MARGIN);
  let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity;
  for (let i = Math.max(0, toTile(top)); i <= Math.min(MAP - 1, toTile(bottom)); i++) {
    for (let j = Math.max(0, toTile(left)); j <= Math.min(MAP - 1, toTile(right)); j++) {
      if (world.damp[i * MAP + j] === 0) continue;
      if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j;
    }
  }
  if (i0 === Infinity) return null;
  // A tile's damp reaches the samples up to its neighbours' centres
  const bounds: SampleRegion = {
    u0: Math.max(top, (i0 - 1 + MARGIN) * SAMPLES), u1: Math.min(bottom, (i1 + 2 + MARGIN) * SAMPLES),
    v0: Math.max(left, (j0 - 1 + MARGIN) * SAMPLES), v1: Math.min(right, (j1 + 2 + MARGIN) * SAMPLES),
  };
  for (let u = bounds.u0; u <= bounds.u1; u++) {
    const ti = u / SAMPLES - MARGIN - 0.5, ia = Math.floor(ti), fi = ti - ia, row = u * GRID;
    for (let v = bounds.v0; v <= bounds.v1; v++) {
      const tj = v / SAMPLES - MARGIN - 0.5, ja = Math.floor(tj), fj = tj - ja;
      const d00 = dampAt(ia, ja), d01 = dampAt(ia, ja + 1), d10 = dampAt(ia + 1, ja), d11 = dampAt(ia + 1, ja + 1);
      if (d00 + d01 + d10 + d11 === 0) { frameDamp[row + v] = 0; continue; }
      const density = (d00 * (1 - fj) + d01 * fj) * (1 - fi) + (d10 * (1 - fj) + d11 * fj) * fi;
      frameDamp[row + v] = density;
      frameLight[row + v] = Math.max(0, frameLight[row + v] - DAMP_SWALLOWS * density);
    }
  }
  return bounds;
}

// Only the samples within `region` ({ u0, u1, v0, v1 }, inclusive) are worked out: the part of the cave on
// screen, so the cost follows the window, not the size of the cave. Returns the samples blackdamp lies on, or null.
export function updateFrameLight(now: number, steady: boolean, region: SampleRegion): SampleRegion | null {
  const { u0: top, u1: bottom, v0: left, v1: right } = region;
  // Whole rows in one go: a fill per row costs more than the few samples it would leave alone
  frameLight.fill(0, top * GRID, (bottom + 1) * GRID);
  for (const fire of lightSources()) {
    const flicker = steady ? 1 : 1 + 0.035 * Math.sin(now * 0.011 + fire.phase) + 0.025 * Math.sin(now * 0.027 + fire.phase * 2);
    const radius = fire.radius * flicker, inverse = 1 / (radius * radius);
    if (radius === 0) continue;
    const ci = fire.centreI, cj = fire.centreJ;
    const reach = Math.sqrt(CUTOFF) * radius;
    const sight = sightFrom(fire);
    const u0 = Math.max(top, sight.u0, Math.ceil((ci - reach + MARGIN) * SAMPLES)), u1 = Math.min(bottom, sight.u0 + sight.sampleSize - 1, Math.floor((ci + reach + MARGIN) * SAMPLES));
    const v0 = Math.max(left, sight.v0, Math.ceil((cj - reach + MARGIN) * SAMPLES)), v1 = Math.min(right, sight.v0 + sight.sampleSize - 1, Math.floor((cj + reach + MARGIN) * SAMPLES));
    if (u0 > u1 || v0 > v1) continue;  // off screen
    for (let u = u0; u <= u1; u++) {
      const di2 = (u / SAMPLES - MARGIN - ci) ** 2;
      const row = u * GRID, sightRow = (u - sight.u0) * sight.sampleSize - sight.v0;
      for (let v = v0; v <= v1; v++) {
        frameLight[row + v] += sightFactor[sight.samples[sightRow + v]] * contribution((di2 + (v / SAMPLES - MARGIN - cj) ** 2) * inverse);
      }
    }
  }
  return drownFrameLight(region);
}
