// Light: one field in world (tile) coordinates, read by the game's rules and by the renderer.
//
// The rules (where tents may stand, where grass grows, where people feel safe, where the
// watchers hide) read a steady value per tile, recomputed only when the objects change.
// The renderer reads a finer grid, four samples per tile, with the fires' flicker,
// recomputed every frame and sampled per pixel. Both come from the same falloff, so what
// the player sees is what the rules decide. Shadows belong in `contribution`'s callers:
// once light is blocked per tile, both rules and picture follow.

import { world, MAP, fires } from './world.js?v=ASSET_VERSION';

export const LIGHT_RADIUS_TILES = 4.5;
export const TENT_NEEDS_LIGHT = 0.45;
// Past this squared, radius-relative distance a fire's light is too faint to matter (about 1.5 %)
const CUTOFF = 8;

// How far a fire's light reaches, as a share of the full radius. A fire keeps its full light while it has more
// than half its fuel, then shrinks steadily: the player sees trouble coming for a minute or two. Out at 0.
export const fireStrength = fuel => fuel <= 0 ? 0 : Math.min(1, 0.2 + 1.6 * fuel);

// How much a fire lights a point at squared distance `distance2`, in units of its radius squared
const contribution = distance2 => distance2 < CUTOFF ? 1 / (1 + distance2 * distance2) : 0;

// ---------- For the rules: one steady value per tile ----------

const tileLight = new Float32Array(MAP * MAP);
let tileLightFor = -1;

function updateTileLight() {
  tileLightFor = world.changes;
  tileLight.fill(0);
  for (const fire of fires()) {
    const radius = LIGHT_RADIUS_TILES * fireStrength(fire.fuel);
    if (radius === 0) continue;
    const reach = Math.ceil(Math.sqrt(CUTOFF) * radius);
    for (let i = Math.max(0, fire.i - reach); i <= Math.min(MAP - 1, fire.i + reach); i++) {
      for (let j = Math.max(0, fire.j - reach); j <= Math.min(MAP - 1, fire.j + reach); j++) {
        tileLight[i * MAP + j] += contribution(((i - fire.i) ** 2 + (j - fire.j) ** 2) / (radius * radius));
      }
    }
  }
}

const tileValue = (i, j) => i < 0 || j < 0 || i >= MAP || j >= MAP ? 0 : tileLight[i * MAP + j];

// Light at a tile, without flicker. Between tiles (people walk anywhere) it is interpolated.
export function lightAt(i, j) {
  if (tileLightFor !== world.changes) updateTileLight();
  const i0 = Math.floor(i), j0 = Math.floor(j), fi = i - i0, fj = j - j0;
  if (fi === 0 && fj === 0) return tileValue(i0, j0);
  return (tileValue(i0, j0) * (1 - fi) + tileValue(i0 + 1, j0) * fi) * (1 - fj)
    + (tileValue(i0, j0 + 1) * (1 - fi) + tileValue(i0 + 1, j0 + 1) * fi) * fj;
}

// Anything is built only in the light: on tiles lit at least as much as people need to work there. A new
// fire can stand at most about 6 tiles out from a burning one, so the light is pushed outward, not dropped
// into the dark.
export const BUILD_NEEDS_LIGHT = 0.2;
export function litToBuild(target) {
  for (let a = 0; a < target.length; a++) for (let b = 0; b < target.depth; b++) {
    if (lightAt(target.i + a, target.j + b) < BUILD_NEEDS_LIGHT) return false;
  }
  return true;
}

// Whether a footprint is lit enough at its centre for a tent
export const lit = target => lightAt(target.i + (target.length - 1) / 2, target.j + (target.depth - 1) / 2) >= TENT_NEEDS_LIGHT;

// ---------- For the picture: a finer grid with flicker, every frame ----------

// Sample (u, v) of the grid lies at world point (u / SAMPLES - MARGIN, v / SAMPLES - MARGIN).
// The margin covers tall walls at the back, which stand on screen above tiles outside the map.
export const SAMPLES = 4, MARGIN = 12, GRID = (MAP + 2 * MARGIN) * SAMPLES;
export const frameLight = new Float32Array(GRID * GRID);
// The flames burn a little above the ground, so their light centres slightly behind the fire's tile
const FLAME_LIFT = 1 / 3;

export function updateFrameLight(now, steady) {
  frameLight.fill(0);
  for (const fire of fires()) {
    const flicker = steady ? 1 : 1 + 0.035 * Math.sin(now * 0.011 + fire.phase) + 0.025 * Math.sin(now * 0.027 + fire.phase * 2);
    const radius = LIGHT_RADIUS_TILES * fireStrength(fire.fuel) * flicker, inverse = 1 / (radius * radius);
    if (radius === 0) continue;
    const ci = fire.i + 0.5 - FLAME_LIFT, cj = fire.j + 0.5 - FLAME_LIFT;
    const reach = Math.sqrt(CUTOFF) * radius;
    const u0 = Math.max(0, Math.ceil((ci - reach + MARGIN) * SAMPLES)), u1 = Math.min(GRID - 1, Math.floor((ci + reach + MARGIN) * SAMPLES));
    const v0 = Math.max(0, Math.ceil((cj - reach + MARGIN) * SAMPLES)), v1 = Math.min(GRID - 1, Math.floor((cj + reach + MARGIN) * SAMPLES));
    for (let u = u0; u <= u1; u++) {
      const di2 = (u / SAMPLES - MARGIN - ci) ** 2;
      const row = u * GRID;
      for (let v = v0; v <= v1; v++) {
        frameLight[row + v] += contribution((di2 + (v / SAMPLES - MARGIN - cj) ** 2) * inverse);
      }
    }
  }
}
