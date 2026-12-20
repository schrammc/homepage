// What the player has seen of the cave. The light shows the ground it falls on, and the dark around it a little
// way further, about SEES_INTO_DARK steps of walking; beyond that the cave is unknown and drawn as nothing at all.
// What has been seen stays seen, even once its fire has gone out: the map reveals itself as the light is pushed out.
//
// world.seen holds a level per tile, from 0 (unknown) to 255 (seen): full up to SEES_INTO_DARK steps from lit
// ground, then fading over FADES_OVER steps, so the known cave ends in a soft edge rather than a wall of black.
// Walls count as seen where they stand beside seen ground. The steps go through anything but rock (one can see
// across a pond), never diagonally between two walls.
//
// Only for the picture: no rule reads it. It is saved with the game, as it can't be worked out from the state.

import { world, MAP, WALL } from './world.ts';
import { lightAt, litByThePlayer, LIGHT_TO_WORK_IN } from './light.ts';
import { walkingDistances } from './paths.ts';

export const SEES_INTO_DARK = 10, FADES_OVER = 3;

// Tiles that have been lit at some time: the walk only has to start from tiles lit for the first time, as the
// rest has been seen from already. The light changes nearly every step while fires burn low, and then nothing new
// is lit, so updating is a scan of the tile light and nothing more.
let everLit = new Uint8Array(MAP * MAP), forSeen: Uint8Array | null = null, forLight = -1;

const seeThrough = (i: number, j: number): boolean => i >= 0 && j >= 0 && i < MAP && j < MAP && world.tiles[i][j] !== WALL;

export function updateExplored(): void {
  if (world.seen !== forSeen) { everLit = new Uint8Array(MAP * MAP); forSeen = world.seen; forLight = -1; }
  if (forLight === world.lightChanges) return;
  forLight = world.lightChanges;
  const newlyLit: number[] = [], playersLight = world.vents?.size ? litByThePlayer() : () => true;
  for (let i = 0; i < MAP; i++) for (let j = 0; j < MAP; j++) {
    const key = i * MAP + j;
    if (everLit[key] || world.tiles[i][j] === WALL || lightAt(i, j) < LIGHT_TO_WORK_IN) continue;
    // A vent's glow isn't the player's: the cave around it stays unknown until the player's own light gets there
    if (!playersLight(i, j)) continue;
    everLit[key] = 1;
    newlyLit.push(key);
  }
  if (!newlyLit.length) return;
  const seen = world.seen, { cost, reached } = walkingDistances(newlyLit, SEES_INTO_DARK + FADES_OVER, seeThrough);
  for (const key of reached) {
    const steps = cost[key];
    const level = steps <= SEES_INTO_DARK ? 255 : Math.round(255 * (1 - (steps - SEES_INTO_DARK) / (FADES_OVER + 1)));
    if (level > seen[key]) seen[key] = level;
    // The walls around it, as seen as the ground in front of them
    const i = Math.floor(key / MAP), j = key % MAP;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const ni = i + a, nj = j + b;
      if (ni < 0 || nj < 0 || ni >= MAP || nj >= MAP || world.tiles[ni][nj] !== WALL) continue;
      const wall = ni * MAP + nj;
      if (level > seen[wall]) seen[wall] = level;
      // A ruined house is seen whole with its walls, the inside of one whose roof has gone too (ruins.ts)
      const ruin = world.ruinAt.get(wall);
      if (ruin !== undefined) seeRuin(ruin, level);
    }
  }
}

function seeRuin(index: number, level: number): void {
  const { i, j, length, depth } = world.ruins[index];
  for (let a = 0; a < length; a++) for (let b = 0; b < depth; b++) {
    const key = (i + a) * MAP + j + b;
    if (level > world.seen[key]) world.seen[key] = level;
  }
}
