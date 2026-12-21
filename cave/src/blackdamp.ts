// Blackdamp: a dark fog that breathes out of fissures in the floor and drowns the light. The cave's own pressure on
// the player, growing over a game: it lingers as a haze around every fissure, now and then a fissure surges and the
// damp rolls out over a minute, holds, and ebbs; the surges come more often and reach further as time goes on, and
// new fissures open in the dark near the camps.
//
// It is a density per tile, 0 to 1 (`world.damp`), worked out once a second: thick at a fissure and at a surge's core,
// thinning toward its edge. Where it lies it swallows light (DAMP_SWALLOWS in light.js), so a tile counts as lit for
// every rule only if enough light is left; lanterns fail in it. Strong light thins it in turn: each second it loses
// THINS for every unit of fire, brazier and vent light on its tile, so a camp of several fires close together makes a
// surge fray at its edge, while a lone fire's thin edge gives way and the damp rolls in to its middle. Fires burn faster
// in it (`smothering`, simulation.js) and can go out. The lurkers walk in it, as it is dark to them too.
//
// Nothing here touches pixels: the fog and the fissures are drawn in static.js and render.js.

import { world, MAP, WALL, fires, keyOf, tileOf, walkable, growFissure, riftAllowed, rebuildRifts, rebuildOccupancy } from './world.ts';
import type { Fissure, TileKey } from './world.ts';
import { walkingDistances } from './paths.ts';
import { holdingLight, placeLitAt } from './light.ts';
import { livingSettlements, settlementLit } from './range.ts';

// Once a second, three tenths of a second after the grass's whole seconds and off the lurkers' half seconds, so no
// two of them add up in one step
const EVERY = 10, OFFSET = 3, STEP_SECONDS = 1;

// The haze around every fissure at all times: this thick at the rift, gone HAZE_REACH steps out
const HAZE = 0.6, HAZE_REACH = 3;
// A surge, in milliseconds: it gathers in the fissure (it glows brighter, the smoke thickens, nothing comes out yet),
// swells outward, holds, and ebbs back
export const GATHERS = 25000, SWELLS = 60000, HOLDS = 30000, EBBS = 60000;
const SURGE_LASTS = GATHERS + SWELLS + HOLDS + EBBS;
// How far a surge reaches, in steps of walking from its fissure through anything but rock, growing over the first hour
const REACH_AT_FIRST = 6, REACH_AT_LAST = 15, GROWS_FOR = 60 * 60000;
// Minutes from the end of one surge of a fissure to the start of its next, growing shorter over the same hour
const QUIET_AT_FIRST = [6, 10], QUIET_AT_LAST = [3, 5];
// How fast the damp follows what the fissures breathe out, per second: it rolls in quicker than it clears
const RISES = 0.15, CLEARS = 0.06;
// How much a unit of place light thins it each second: one fire's middle (about 1) barely holds a surge back, two
// overlapping fires do
const THINS = 0.1;
// New fissures: every 10 to 15 minutes, in the dark 10 to 22 steps of walking from some camp's light, 12 tiles from
// every other fissure, as long as there are fewer than MOST_FISSURES
const OPENS_EVERY = [10, 15], OPENS_FROM = [10, 22], OPENS_APART = 12, MOST_FISSURES = 14;
// A camp hears of a surge when it can reach this many steps past the camp's light
const WARNS_WITHIN = 4;
// Big camps draw it on (December 2026): a surge that starts near a camp burning more than PUSH_ABOVE fires and
// braziers is pushed, by one for each fire past that (at most PUSH_MOST). Each reaches REACH_PER_FIRE further and
// rolls in RISE_PER_FIRE faster, so a camp of many fires close together, whose light used to hold off any surge, has
// to keep growing its light to hold it. Fixed when the surge starts to gather, in `surge.push`, so it doesn't jump.
const PUSH_ABOVE = 10, PUSH_MOST = 20, REACH_PER_FIRE = 0.03, RISE_PER_FIRE = 0.05;
// How far any surge can ever reach: what the spreads are worked out to
const REACH_MOST = Math.ceil(REACH_AT_LAST * (1 + REACH_PER_FIRE * PUSH_MOST));

const lerp = (from: number, to: number, share: number): number => from + (to - from) * share;
const grown = (time: number): number => Math.min(1, time / GROWS_FOR);
export const surgeReach = (start: number): number => lerp(REACH_AT_FIRST, REACH_AT_LAST, grown(start));
const smooth = (share: number): number => share * share * (3 - 2 * share);

// What a fissure is doing at `time`: { phase, strength, gathering, reach }. `phase` is 'quiet', 'gathering',
// 'swelling', 'holding' or 'ebbing'; `strength` 0 to 1 how far its surge is out; `gathering` 0 to 1 how far it has
// gathered (and 1 while it surges), for how bright the rift glows; `reach` in steps for the whole surge.
export type SurgePhase = 'quiet' | 'gathering' | 'swelling' | 'holding' | 'ebbing';
export interface Surge { phase: SurgePhase; strength: number; gathering: number; reach: number; until?: number }

export function surgeOf(fissure: Fissure, time: number = world.time): Surge {
  const since = time - fissure.surge.start, reach = surgeReach(fissure.surge.start) * (1 + REACH_PER_FIRE * fissure.surge.push);
  if (since < 0) return { phase: 'quiet', strength: 0, gathering: 0, reach, until: -since };
  if (since < GATHERS) return { phase: 'gathering', strength: 0, gathering: since / GATHERS, reach };
  if (since < GATHERS + SWELLS) return { phase: 'swelling', strength: smooth((since - GATHERS) / SWELLS), gathering: 1, reach };
  if (since < GATHERS + SWELLS + HOLDS) return { phase: 'holding', strength: 1, gathering: 1, reach };
  const ebbed = (since - GATHERS - SWELLS - HOLDS) / EBBS;
  return { phase: 'ebbing', strength: 1 - smooth(Math.min(1, ebbed)), gathering: Math.max(0, 1 - ebbed * 2), reach };
}

// ---------- Where each fissure's damp can go ----------

// Through anything but rock: over water, under tents and between people
const open = (i: number, j: number): boolean => i >= 0 && j >= 0 && i < MAP && j < MAP && world.tiles[i][j] !== WALL;
// Walking distances from a fissure's tiles to every tile its damp can ever reach, as two parallel lists. Rock never
// changes, so this is worked out once per fissure.
interface Spread { keys: Int32Array; distances: Float32Array }
const spreads = new Map<string, Spread>();
function spreadOf(fissure: Fissure): Spread {
  const cacheKey = `${world.seed} ${fissure.id} ${fissure.tiles[0]}`;
  let spread = spreads.get(cacheKey);
  if (spread) return spread;
  const { cost, reached } = walkingDistances(fissure.tiles, REACH_MOST + 1, open);
  spread = { keys: Int32Array.from(reached), distances: Float32Array.from(reached, key => cost[key]) };
  spreads.set(cacheKey, spread);
  return spread;
}

// Every tile any fissure's damp can reach, once each: the only tiles the update looks at
let touched: Int32Array | null = null, touchedFor = '';
function touchedTiles(): Int32Array {
  const signature = `${world.seed} ${world.fissures.length} ${world.fissures.map(fissure => fissure.id).join(',')}`;
  if (signature === touchedFor) return touched!;
  const all = new Set<TileKey>();
  for (const fissure of world.fissures) for (const key of spreadOf(fissure).keys) all.add(key);
  touched = Int32Array.from(all).sort();
  touchedFor = signature;
  return touched;
}

// ---------- Each second ----------

// What the fissures breathe out on each tile, and how fast the damp rises there (faster under a pushed surge)
const breathed = new Float32Array(MAP * MAP), rises = new Float32Array(MAP * MAP);

export function updateBlackdamp(): void {
  if (!world.fissures || Math.round(world.time / 100) % EVERY !== OFFSET) return;
  scheduleSurges();
  if (world.time >= world.nextRift) openFissure();
  spreadDamp(STEP_SECONDS);
}

// A surge that has ebbed is followed by a quiet spell, shorter the later in the game; one that starts to gather near a
// camp is told
function scheduleSurges(): void {
  for (const fissure of world.fissures) {
    const since = world.time - fissure.surge.start;
    if (since >= SURGE_LASTS) {
      const [low, high] = QUIET_AT_FIRST.map((first, k) => lerp(first, QUIET_AT_LAST[k], grown(world.time)));
      fissure.surge.start += SURGE_LASTS + (low + world.random() * (high - low)) * 60000;
      fissure.surge.push = 0;
    } else if (since >= 0 && since < EVERY * 100) {
      const pushing = pushingCamp(fissure);
      fissure.surge.push = pushing ? pushing.push : 0;
      const camp = pushing?.settlement ?? campWithin(fissure, surgeOf(fissure).reach + WARNS_WITHIN);
      if (camp !== null) world.fallen.push({ type: 'surge', settlement: camp, ...middleOf(fissure), ...(pushing ? { fires: pushing.fires } : {}) });
    }
  }
}

const middleOf = (fissure: Fissure): { i: number; j: number } => { const [i, j] = tileOf(fissure.tiles[0]); return { i: i + 0.5, j: j + 0.5 }; };

// The settlement with lit ground within `steps` of the fissure, or null
function campWithin(fissure: Fissure, steps: number): number | null {
  const { keys, distances } = spreadOf(fissure);
  for (const settlement of livingSettlements()) {
    const lit = settlementLit(settlement);
    for (let k = 0; k < keys.length; k++) if (distances[k] <= steps && lit.has(keys[k])) return settlement;
  }
  return null;
}

// The camp near a fissure (lit ground within its surge's reach and the warning's) that pushes its surge hardest, with
// its fires and braziers burning and the push, or null where no camp near burns more than PUSH_ABOVE
function pushingCamp(fissure: Fissure): { settlement: number; fires: number; push: number } | null {
  const { keys, distances } = spreadOf(fissure), steps = surgeReach(fissure.surge.start) + WARNS_WITHIN;
  let best: { settlement: number; fires: number; push: number } | null = null;
  for (const settlement of livingSettlements()) {
    const burning = fires().filter(fire => fire.settlement === settlement && fire.fuel > 0).length;
    if (burning <= PUSH_ABOVE || (best && burning <= best.fires)) continue;
    const lit = settlementLit(settlement);
    for (let k = 0; k < keys.length; k++) if (distances[k] <= steps && lit.has(keys[k])) {
      best = { settlement, fires: burning, push: Math.min(PUSH_MOST, burning - PUSH_ABOVE) };
      break;
    }
  }
  return best;
}

// What every fissure breathes out now, then the damp on each tile follows it, and the light thins it
function spreadDamp(seconds: number): void {
  const tiles = touchedTiles(), damp = world.damp;
  for (const key of tiles) { breathed[key] = 0; rises[key] = RISES; }
  for (const fissure of world.fissures) {
    const { strength, reach } = surgeOf(fissure), front = reach * strength, rise = RISES * (1 + RISE_PER_FIRE * fissure.surge.push);
    const { keys, distances } = spreadOf(fissure);
    for (let k = 0; k < keys.length; k++) {
      const distance = distances[k];
      let thickness = distance < HAZE_REACH ? HAZE * (1 - distance / HAZE_REACH) : 0;
      // A surge is thick most of the way out and thins at its edge
      if (distance < front) thickness = Math.max(thickness, Math.min(1, 1.4 * Math.sqrt(1 - distance / front)));
      if (thickness > breathed[keys[k]]) { breathed[keys[k]] = thickness; rises[keys[k]] = rise; }
    }
  }
  const held = holdingLight();
  let changed = false;
  for (const key of tiles) {
    const before = damp[key], goal = breathed[key];
    let now = before < goal ? Math.min(goal, before + rises[key] * seconds) : Math.max(goal, before - CLEARS * seconds);
    now = Math.max(0, now - THINS * held[key] * seconds);
    if (now < 0.005) now = 0;
    if (now !== before) { damp[key] = now; changed = true; }
  }
  // The light (and with it the ranges, the lurkers' ground and the lanterns) has moved
  if (changed) world.lightChanges++;
}

// ---------- New fissures ----------

// In the dark, 10 to 22 steps of walking from some camp's light, so the pressure comes to the player; tried at random
// among such tiles until one has room. Told in the hint either way the next comes 10 to 15 minutes later.
function openFissure(): void {
  const [low, high] = OPENS_EVERY;
  world.nextRift += (low + world.random() * (high - low)) * 60000;
  if (world.fissures.length >= MOST_FISSURES) return;
  const lit: TileKey[] = [];
  for (let key = 0; key < MAP * MAP; key++) if (placeLitAt(Math.floor(key / MAP), key % MAP)) lit.push(key);
  if (!lit.length) return;
  const { cost, reached } = walkingDistances(lit, OPENS_FROM[1], walkable);
  const standing = new Set([...world.people, ...world.newcomers, ...world.parties, ...world.caravans, ...(world.lurkers ?? [])]
    .map(walker => keyOf(Math.floor(walker.i), Math.floor(walker.j))));
  const fissureTiles = world.fissures.flatMap(fissure => fissure.tiles.map(tileOf));
  const candidates = reached.filter(key => {
    const [i, j] = tileOf(key);
    return cost[key] >= OPENS_FROM[0] && !placeLitAt(i, j) && riftAllowed(i, j) && !standing.has(key)
      && !fissureTiles.some(([fi, fj]) => Math.hypot(i - fi, j - fj) < OPENS_APART);
  });
  for (let tries = 0; tries < 30 && candidates.length; tries++) {
    const [i, j] = tileOf(candidates[Math.floor(world.random() * candidates.length)]);
    // Its first surge a few minutes off, so the player sees the rift before it breathes out
    const fissure = growFissure(world.random, i, j, world.time + (2 + world.random() * 3) * 60000);
    if (!fissure || fissure.tiles.some(key => standing.has(key) || placeLitAt(...tileOf(key)))) continue;
    world.fissures.push(fissure);
    rebuildRifts();
    rebuildOccupancy();
    const spots = fissure.tiles.map(tileOf), is = spots.map(([a]) => a), js = spots.map(([, b]) => b);
    const top = Math.min(...is) - 1, left = Math.min(...js) - 1;
    world.redraw.push({ i: top, j: left, length: Math.max(...is) + 2 - top, depth: Math.max(...js) + 2 - left });
    world.fallen.push({ type: 'rift', i: i + 0.5, j: j + 0.5 });
    return;
  }
}

// ---------- For the rest of the game ----------

// How thick the damp is on a tile
export const dampAt = (i: number, j: number): number => (i < 0 || j < 0 || i >= MAP || j >= MAP ? 0 : world.damp[keyOf(Math.floor(i), Math.floor(j))]);

// How much faster a fire or brazier burns under the damp on its tile: twice as fast at 0.33, four times in the thickest
export const SMOTHERS = 3;
export const smothering = (i: number, j: number): number => 1 + SMOTHERS * dampAt(i, j);

// The fissure whose tile this is, or null
export const fissureAt = (key: TileKey): Fissure | null => world.fissures?.find(fissure => fissure.tiles.includes(key)) ?? null;

// How stirred up a fissure is, 0 quiet to 1 surging, for the picture and the sound
export function stirring(fissure: Fissure, time: number = world.time): number {
  const { phase, gathering, strength } = surgeOf(fissure, time);
  if (phase === 'quiet') return 0;
  return Math.max(gathering, strength);
}
