// Light in the world, for the game's rules: where tents may stand, where grass grows,
// where people feel safe and where the watchers hide.

import { fires } from './cave-world.js?v=ASSET_VERSION';

export const LIGHT_RADIUS_TILES = 4.5;
export const TENT_NEEDS_LIGHT = 0.45;

// Light at a tile, without flicker (the same falloff as on screen)
export function lightAt(i, j) {
  let light = 0;
  for (const fire of fires()) {
    const d2 = ((i - fire.i) ** 2 + (j - fire.j) ** 2) / (LIGHT_RADIUS_TILES * LIGHT_RADIUS_TILES);
    light += 1 / (1 + d2 * d2);
  }
  return light;
}

// Whether a footprint is lit enough at its centre for a tent
export const lit = target => lightAt(target.i + (target.length - 1) / 2, target.j + (target.depth - 1) / 2) >= TENT_NEEDS_LIGHT;
