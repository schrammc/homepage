// Each frame: the visible part of the static layer (static.js) is copied out and multiplied by a dithered light
// map, then the glowing things (flames, embers, fungus, eyes), crops and people are added on top, then what the
// cursor shows. Also the camera and the view's size.

import { world, MAP, PILE_SIZE, campTentsOf, footprint, hash, keyOf, tileOf, fires } from './world.ts';
import type { Campground, Field, FireSpot, Fissure, Footprint, Goods, Looks, MineYields, Patch, ShoreCap, ShoreTile, TileKey } from './world.ts';
import type { Task } from './people.ts';
import type { Lurker } from './lurkers.ts';
import type { Party } from './parties.ts';
import type { Caravan } from './caravans.ts';
import type { Newcomer } from './newcomers.ts';
import type { Protagonist, Opening } from './protagonist.ts';
import type { SampleRegion } from './light.ts';
import type { Color, PlacedTent, Point, RiftPixel, TentModel } from './static.ts';
import { WORKING, FORGE_CREW, MINE_CREW, canWork } from './people.ts';
import { standing, isBrute } from './lurkers.ts';
import { updateExplored } from './explored.ts';
import { lightAt, LIGHT_TO_WORK_IN, updateFrameLight, frameLight, frameDamp, fireStrength, SAMPLES, MARGIN, GRID } from './light.ts';
import { stirring } from './blackdamp.ts';
import { ruinWindows } from './ruins.ts';
import { ventPixels, riftPixels, RIFT_SEAM, RIFT_DEEP, HALF_W, HALF_H, OX, OY, SW, SH, staticBuffer, depthBuffer, objectDepth, ownerOf, behindBuffer, behindDepth, rgb, iso, depthOf, mix, stalkColors, ripeBud, ripeBudShadow, potatoLight, cropSpots, forgeHearth, forgeChimney, forgeAnvil, BRAZIER_BOWL, MINE_SHAFT, inShaftMouth, campTentModel, campTentDoor, wetness, SHORE, facePoint } from './static.ts';

// The picture's size in game pixels: as much as fills the window at PIXEL_SIZE (set in fitToWindow)
export let VIEW_W = 480, VIEW_H = 270;

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(value => (value + 0.5) / 16);

let canvas: HTMLCanvasElement, context: CanvasRenderingContext2D, frame: ImageData, out: Uint8ClampedArray;
// Per frame, for every screen pixel: part of an entity that is SHOWN, HIDDEN behind something, or neither (0)
let ghost: Uint8Array;
const SHOWN = 1, HIDDEN = 2, OUTLINED = 3;
// Per frame, for every screen pixel: how much of it has been seen, in FOG_STEPS dithered steps from nothing
// (the background) to all of it (see explored.js)
let fog: Uint8Array;
const FOG_STEPS = 4, unknownColor = rgb('#0c0b10');
// How much has been seen at each sample of the light grid (between the four nearest tile centres), for the part on
// screen: each pixel then reads it with the same weights as the light
const frameSeen = new Float32Array(GRID * GRID);
// Fills frameSeen for the region; returns whether anything in it is less than fully seen
function updateFrameSeen({ u0, u1, v0, v1 }: SampleRegion): boolean {
  const seen = world.seen;
  let anyUnknown = false;
  for (let u = u0; u <= u1; u++) {
    const ti = u / SAMPLES - MARGIN - 0.5, i0 = Math.floor(ti), fi = ti - i0;
    for (let v = v0; v <= v1; v++) {
      const tj = v / SAMPLES - MARGIN - 0.5, j0 = Math.floor(tj), fj = tj - j0;
      let known = 0;
      if (i0 >= 0 && j0 >= 0 && i0 < MAP - 1 && j0 < MAP - 1) {
        const at = i0 * MAP + j0;
        known = ((seen[at] * (1 - fj) + seen[at + 1] * fj) * (1 - fi) + (seen[at + MAP] * (1 - fj) + seen[at + MAP + 1] * fj) * fi) / 255;
      }
      if (known < 1) anyUnknown = true;
      frameSeen[u * GRID + v] = known;
    }
  }
  return anyUnknown;
}

export function attach(element: HTMLCanvasElement): void {
  canvas = element;
  context = canvas.getContext('2d')!;
  resizeView(VIEW_W, VIEW_H);
}

function resizeView(width: number, height: number) {
  VIEW_W = width; VIEW_H = height;
  canvas.width = VIEW_W;
  canvas.height = VIEW_H;
  frame = context.createImageData(VIEW_W, VIEW_H);
  out = frame.data;
  ghost = new Uint8Array(VIEW_W * VIEW_H);
  fog = new Uint8Array(VIEW_W * VIEW_H);
  seeSource = new Uint8Array(VIEW_W * VIEW_H);
  seeDistance = new Uint16Array(VIEW_W * VIEW_H).fill(SEE_FAR);
  blocksAcross = Math.ceil(VIEW_W / SEE_BLOCK); blocksDown = Math.ceil(VIEW_H / SEE_BLOCK);
  sourceBlocks = new Uint8Array(blocksAcross * blocksDown);
  nearBlocks = new Uint8Array(blocksAcross * blocksDown);
  behindLit = new Float32Array(VIEW_W * VIEW_H * 3);
  behindSet = new Uint8Array(VIEW_W * VIEW_H);
}

// ---------- Crops: drawn each frame, on the fields of the static layer ----------

// A potato plant in four sizes, bottom row on the ground: a sprout, a small and a full bush, and the full
// bush in flower once the crop is ripe
const cropRows = [
  ['.G.', '.g.'],
  ['.G.', 'GgG', '.g.'],
  ['.GG.', 'GgGG', 'gGgG', '.gg.'],
  ['.f.f', 'fGGf', 'GgGG', 'gGgG', '.gg.'],
];
const cropColors: Record<string, Color> = { G: rgb('#6a9a3e'), g: rgb('#3f6a2c'), f: rgb('#ece0f2') };

function drawCrop(i: number, j: number, field: Field, camX: number, camY: number) {
  if (!field.planted) return;
  const rows = cropRows[field.growth === 1 ? 3 : Math.min(2, Math.floor(field.growth * 3))];
  for (const [a, b] of cropSpots) {
    const [x, y] = iso(i + a, j + b);
    const sx = Math.round(x - camX), sy = Math.round(y - camY);
    if (sx < -4 || sy < -8 || sx > VIEW_W + 4 || sy > VIEW_H + 4) continue;
    const shadeOf = shadedByLight(lightAt(i + a, j + b)), depth = depthOf(Math.floor(i + a), Math.floor(j + b));
    rows.forEach((row, r) => {
      for (let c = 0; c < row.length; c++) if (row[c] !== '.') put(sx - 1 + c, sy - rows.length + r + 1, shadeOf(cropColors[row[c]]), 1, depth);
    });
  }
}

// ---------- Camera and view scale ----------

// Kept in whole pixels: camera and sprites snap together, so nothing jitters
export const camera = { x: 0, y: 0, scale: 1 };

export function clampCamera(): void {
  camera.x = Math.round(Math.max(0, Math.min(SW - VIEW_W, camera.x)));
  camera.y = Math.round(Math.max(0, Math.min(SH - VIEW_H, camera.y)));
}

export function centerOn(i: number, j: number): void {
  const [x, y] = iso(i + 0.5, j + 0.5);
  camera.x = x - VIEW_W / 2;
  camera.y = y - VIEW_H / 2;
  clampCamera();
}

// A game pixel is two device pixels on an ordinary screen and four on a high-density one: small enough to
// see a good part of the cave, and always a whole number of device pixels, so every pixel is the same size.
// The picture fills the window; a larger window shows more of the cave, up to the size of the static buffer,
// beyond which the pixels grow instead.
const PIXEL_SIZE = 2;
export function fitToWindow(): void {
  const ratio = devicePixelRatio || 1;
  let devicePixels = Math.max(PIXEL_SIZE, Math.round(PIXEL_SIZE * ratio));
  while (innerWidth * ratio / devicePixels > SW || innerHeight * ratio / devicePixels > SH) devicePixels++;
  camera.scale = devicePixels / ratio;  // in CSS pixels
  const width = Math.ceil(innerWidth / camera.scale), height = Math.ceil(innerHeight / camera.scale);
  if (width !== VIEW_W || height !== VIEW_H) {
    const middleX = camera.x + VIEW_W / 2, middleY = camera.y + VIEW_H / 2;
    resizeView(width, height);
    camera.x = Math.round(middleX - VIEW_W / 2); camera.y = Math.round(middleY - VIEW_H / 2);
    clampCamera();
  }
  canvas.style.width = `${VIEW_W * camera.scale}px`;
  canvas.style.height = `${VIEW_H * camera.scale}px`;
}

// The game pixel in the view under a point on the page
export function viewAt(clientX: number, clientY: number): { x: number; y: number } {
  const box = canvas.getBoundingClientRect();
  return { x: Math.floor((clientX - box.left) / camera.scale), y: Math.floor((clientY - box.top) / camera.scale) };
}

// The tile under a point on the page
export function tileAt(clientX: number, clientY: number): { i: number; j: number } {
  const box = canvas.getBoundingClientRect();
  const x = Math.floor((clientX - box.left) / camera.scale) + camera.x;
  const y = Math.floor((clientY - box.top) / camera.scale) + camera.y;
  const a = (x - OX) / HALF_W, b = (y - OY) / HALF_H;
  return { i: Math.floor((a + b) / 2), j: Math.floor((b - a) / 2) };
}

// ---------- Rendering each frame ----------

const warm = [1.0, 0.72, 0.42], ambient = [0.09, 0.1, 0.15];
const flameRows = ['...y...', '..yy...', '..yyy..', '.yyYy..', '.yYYyy.', 'oyYWYyo', 'oyYWWYy', 'oyYWWYo', '.oyYYo.', '..ooo..'];
const mediumFlameRows = ['...y...', '..yyy..', '.yyYy..', '.yYWYy.', 'oyYWYyo', '.oyYyo.', '..ooo..'];
const smallFlameRows = ['...y...', '..yYy..', '.oyYyo.', '..ooo..'];
const coalRows = ['..c.r..', '.rcrcr.'];
const brazierCoalRows = ['.rcCcCcr.', 'r.rcrcr.r'];
const coalColors: Record<string, Color> = { c: rgb('#a8361c'), r: rgb('#5a1f14'), C: rgb('#f2742a') };
const flameColors: Record<string, Color> = { o: rgb('#d9542b'), y: rgb('#f29a38'), Y: rgb('#ffd166'), W: rgb('#fff3c4') };
const ember = rgb('#ffb85c'), emberBright = rgb('#ffe39a'), fireGlow = rgb('#ffb347');
const fungusGlow = rgb('#5fe0cf'), fungusCap = rgb('#9ff5e8'), fungusStem = rgb('#3a8f86');
// Mushrooms in the light (their stalks are in stalkColors)
// Shore fungus: muted rust and coral, browner than the threat's red, drawn flat and lit like everything else (it
// doesn't glow, so in the dark it is barely seen). Its horns as rows from the mouth down to the foot, which stands on
// the spot (the column of the foot is `foot`): rim, the dark inside of the mouth, body, foot.
const shoreColors: Record<string, Color> = { r: rgb('#d08a6a'), i: rgb('#2a1412'), b: rgb('#a04c3a'), f: rgb('#6a2e26') };
const SHORE_HORNS = {
  sprout: { foot: 0, rows: ['r', 'f'] },
  small: { foot: 0, rows: ['rr.', '.b', 'f.'] },
  large: { foot: 1, rows: ['riir', '.bb.', '..b.', '..b.', '.f..'] },
};
const greenCap = rgb('#5fae58'), greenStem = rgb('#3a7a44');
const eyeColor = rgb('#d8432f'), validColor = rgb('#5CC8CC'), invalidColor = rgb('#d8432f');

// ---------- Seeing through rock ----------
//
// Rock thins out around what stands behind it: buildings, people, fungus, flames. A sprite hidden only by rock is
// drawn into a layer of what lies behind the rock (`behindLit`: what the static layer kept under it, lit as the
// ground there), and so is a building's hidden part; around every such pixel the rock is mixed with that layer, most
// where the hidden thing is and fading out SEE_THROUGH_REACH pixels away. Something hidden by a tent or another
// building still shows as a ghost. The lurkers stay hidden behind rock, as they always did.
const SEE_THROUGH = 0.65, SEE_THROUGH_REACH = 7, SEE_THROUGH_FULL = 2;
// Only the screen near something hidden is worked: blocks of 8 x 8 pixels holding a hidden pixel and the blocks
// around them (the reach is shorter than a block). One box around everything hidden took 3 ms a frame, as the
// mushroom beds behind rock are spread over the whole view.
const SEE_BLOCK = 8, SEE_FAR = SEE_THROUGH_REACH * 3 + 3;
let seeSource: Uint8Array, seeDistance: Uint16Array, behindLit: Float32Array, behindSet: Uint8Array, sourceBlocks: Uint8Array, nearBlocks: Uint8Array;
let blocksAcross: number, blocksDown: number;
let anythingSeen = false;
const behindTouched: number[] = [];
let throughRock = true;

function markSeen(x: number, y: number) {
  seeSource[y * VIEW_W + x] = 1;
  sourceBlocks[(y >> 3) * blocksAcross + (x >> 3)] = 1;
  anythingSeen = true;
}

// What the rock at screen pixel (x, y) covers, lit like the ground it lies on, into behindLit
function lightBehind(x: number, y: number, at: number) {
  const across = (x + camera.x - OX) / HALF_W, down = (y + camera.y - OY) / HALF_H;
  const pu = ((across + down) / 2 + MARGIN) * SAMPLES, pv = ((down - across) / 2 + MARGIN) * SAMPLES;
  const u0 = Math.floor(pu), v0 = Math.floor(pv);
  let light = 0;
  if (u0 >= 0 && v0 >= 0 && u0 < GRID - 1 && v0 < GRID - 1) {
    const fu = pu - u0, fv = pv - v0, sample = u0 * GRID + v0;
    light = (frameLight[sample] * (1 - fv) + frameLight[sample + 1] * fv) * (1 - fu)
      + (frameLight[sample + GRID] * (1 - fv) + frameLight[sample + GRID + 1] * fv) * fu;
  }
  const level = Math.floor(Math.min(light, 1.1) * 6 + bayer[((y + camera.y) & 3) * 4 + ((x + camera.x) & 3)]) / 6;
  const source = behindBuffer[(y + camera.y) * SW + x + camera.x];
  behindLit[at * 3] = (source & 255) * (ambient[0] + level * 1.35 * warm[0]);
  behindLit[at * 3 + 1] = ((source >>> 8) & 255) * (ambient[1] + level * 1.35 * warm[1]);
  behindLit[at * 3 + 2] = ((source >>> 16) & 255) * (ambient[2] + level * 1.35 * warm[2]);
  behindSet[at] = 1;
  behindTouched.push(at);
}

// Mix the rock with what lies behind it around everything hidden there, then forget this frame's layer
function seeThroughRock() {
  if (!anythingSeen) return;
  const reach = SEE_THROUGH_REACH;
  nearBlocks.fill(0);
  for (let by = 0; by < blocksDown; by++) for (let bx = 0; bx < blocksAcross; bx++) {
    if (!sourceBlocks[by * blocksAcross + bx]) continue;
    for (let y = Math.max(0, by - 1); y <= Math.min(blocksDown - 1, by + 1); y++)
      for (let x = Math.max(0, bx - 1); x <= Math.min(blocksAcross - 1, bx + 1); x++) nearBlocks[y * blocksAcross + x] = 1;
  }
  // Calls visit(x, y) for every pixel of the near blocks, row by row, forward or backward. Pixels outside them stay
  // at SEE_FAR, so the distance passes can read across a block's edge.
  const eachNear = (backward: boolean, visit: (x: number, y: number) => void) => {
    for (let k = 0; k < blocksDown; k++) {
      const by = backward ? blocksDown - 1 - k : k;
      const top = by * SEE_BLOCK, bottom = Math.min(VIEW_H, top + SEE_BLOCK);
      for (let r = 0; r < bottom - top; r++) {
        const y = backward ? bottom - 1 - r : top + r;
        for (let c = 0; c < blocksAcross; c++) {
          const bx = backward ? blocksAcross - 1 - c : c;
          if (!nearBlocks[by * blocksAcross + bx]) continue;
          const left = bx * SEE_BLOCK, right = Math.min(VIEW_W, left + SEE_BLOCK);
          if (backward) for (let x = right - 1; x >= left; x--) visit(x, y);
          else for (let x = left; x < right; x++) visit(x, y);
        }
      }
    }
  };
  // Distance to the nearest hidden pixel, in thirds of a pixel (3 across, 4 diagonally), in two passes
  eachNear(false, (x, y) => {
    const at = y * VIEW_W + x;
    if (seeSource[at]) { seeDistance[at] = 0; return; }
    let d = SEE_FAR;
    if (x > 0) d = Math.min(d, seeDistance[at - 1] + 3);
    if (y > 0) {
      d = Math.min(d, seeDistance[at - VIEW_W] + 3);
      if (x > 0) d = Math.min(d, seeDistance[at - VIEW_W - 1] + 4);
      if (x < VIEW_W - 1) d = Math.min(d, seeDistance[at - VIEW_W + 1] + 4);
    }
    seeDistance[at] = d;
  });
  eachNear(true, (x, y) => {
    const at = y * VIEW_W + x;
    let d = seeDistance[at];
    if (d === 0) return;
    if (x < VIEW_W - 1) d = Math.min(d, seeDistance[at + 1] + 3);
    if (y < VIEW_H - 1) {
      d = Math.min(d, seeDistance[at + VIEW_W] + 3);
      if (x < VIEW_W - 1) d = Math.min(d, seeDistance[at + VIEW_W + 1] + 4);
      if (x > 0) d = Math.min(d, seeDistance[at + VIEW_W - 1] + 4);
    }
    seeDistance[at] = d;
  });
  eachNear(false, (x, y) => {
    const at = y * VIEW_W + x, distance = seeDistance[at] / 3;
    seeSource[at] = 0;
    seeDistance[at] = SEE_FAR;
    if (distance >= reach || ownerOf[(y + camera.y) * SW + x + camera.x] === 0) return;  // only rock thins out
    const near = distance <= SEE_THROUGH_FULL ? 1 : 1 - (distance - SEE_THROUGH_FULL) / (reach - SEE_THROUGH_FULL);
    // In dithered steps fixed to the cave, as everything else that fades
    const amount = Math.floor(SEE_THROUGH * near * 4 + bayer[((y + camera.y) & 3) * 4 + ((x + camera.x) & 3)]) / 4;
    if (amount <= 0) return;
    if (!behindSet[at]) lightBehind(x, y, at);
    const index = at * 4;
    out[index] += (behindLit[at * 3] - out[index]) * amount;
    out[index + 1] += (behindLit[at * 3 + 1] - out[index + 1]) * amount;
    out[index + 2] += (behindLit[at * 3 + 2] - out[index + 2]) * amount;
  });
  for (const at of behindTouched) behindSet[at] = 0;
  behindTouched.length = 0;
  sourceBlocks.fill(0);
  anythingSeen = false;
}

// Sprites drawn after the light pass get the same light as the terrain under them, in whole steps
type Shade = (color: Color) => number[];
function shadedByLight(light: number): Shade {
  const level = Math.floor(Math.min(light, 1.1) * 6 + 0.5) / 6;
  return color => color.map((channel, k) => Math.min(255, channel * (ambient[k] + level * 1.35 * warm[k])));
}

// Without depth: always on top (the cursor outline). With depth: hidden behind anything standing further forward,
// or, behind nothing but rock, drawn into the layer the rock thins out to (see Seeing through rock).
// Returns whether the pixel was drawn, either way.
function put(x: number, y: number, color: Color, alpha = 1, depth?: number): boolean {
  x = Math.round(x); y = Math.round(y);
  if (x < 0 || y < 0 || x >= VIEW_W || y >= VIEW_H) return false;
  if (depth !== undefined) {
    const at = (y + camera.y) * SW + x + camera.x;
    if (depthBuffer[at] > depth) {
      if (!throughRock || ownerOf[at] === 0 || behindDepth[at] > depth) return false;
      const view = y * VIEW_W + x;
      if (!behindSet[view]) lightBehind(x, y, view);
      behindLit[view * 3] += (color[0] - behindLit[view * 3]) * alpha;
      behindLit[view * 3 + 1] += (color[1] - behindLit[view * 3 + 1]) * alpha;
      behindLit[view * 3 + 2] += (color[2] - behindLit[view * 3 + 2]) * alpha;
      // Faint halos show where the rock has thinned for something else, but open no window of their own
      if (alpha === 1) markSeen(x, y);
      return true;
    }
  }
  const index = (y * VIEW_W + x) * 4;
  out[index] += (color[0] - out[index]) * alpha;
  out[index + 1] += (color[1] - out[index + 1]) * alpha;
  out[index + 2] += (color[2] - out[index + 2]) * alpha;
  return true;
}

function glow(x: number, y: number, color: Color, radius: number, strength: number, depth: number) {
  for (let yy = Math.floor(y - radius); yy <= y + radius; yy++) {
    for (let xx = Math.floor(x - radius); xx <= x + radius; xx++) {
      const distance = Math.hypot(xx - x, (yy - y) * 1.3) / radius;
      if (distance >= 1) continue;
      // Dithered against the cave, so a halo's grain stays on the ground while the view pans
      const level = Math.floor((1 - distance) ** 2 * strength * 4 + bayer[((yy + camera.y) & 3) * 4 + ((xx + camera.x) & 3)]) / 4;
      if (level > 0) put(xx, yy, color, level, depth);
    }
  }
}

// Whatever stands behind a wall or in front of nothing visible: hidden parts of people, tents, fire pits and
// stockpiles are filled in gray and outlined in white, so nothing the player built or relies on disappears.
// The outline goes on the pixels just outside the hidden part, never over a visible part of an entity.
const ghostFill = rgb('#8c8898'), ghostLine = rgb('#f2f0f6');
function drawGhosts() {
  const outline = (at: number) => {
    if (ghost[at] !== 0) return;
    ghost[at] = OUTLINED;
    blend(at, ghostLine, 0.85);
  };
  for (let y = 0; y < VIEW_H; y++) for (let x = 0; x < VIEW_W; x++) {
    const at = y * VIEW_W + x;
    if (ghost[at] !== HIDDEN) continue;
    blend(at, ghostFill, 0.6);
    if (x > 0) outline(at - 1);
    if (x < VIEW_W - 1) outline(at + 1);
    if (y > 0) outline(at - VIEW_W);
    if (y < VIEW_H - 1) outline(at + VIEW_W);
  }
}
// The dwarves' towers and halls loom out of the unknown before anyone has been there: once seen ground comes within
// LOOMS_WITHIN tiles of one, it stands in the fog as a dark shape, a shade lighter than the background, its faces
// told apart by a faint trace of their own colour (LOOM_TRACE), so the player knows something huge waits out there
// before seeing what. Marked per tile in `looming`, for the walls' own pixels (ownerOf).
const LOOMS_WITHIN = 24, LOOM_TRACE = 0.16, LOOM_SAMPLE = 3;
const looming = new Uint8Array(MAP * MAP);
let loomingTiles: number[] = [];
function updateLooming(): boolean {
  for (const key of loomingTiles) looming[key] = 0;
  loomingTiles = [];
  for (const ruin of world.ruins) {
    if ((ruin.kind !== 'tower' && ruin.kind !== 'hall') || ruin.state === 'shell') continue;
    let near = false;
    for (let i = Math.max(0, ruin.i - LOOMS_WITHIN); i < Math.min(MAP, ruin.i + ruin.length + LOOMS_WITHIN) && !near; i += LOOM_SAMPLE) {
      for (let j = Math.max(0, ruin.j - LOOMS_WITHIN); j < Math.min(MAP, ruin.j + ruin.depth + LOOMS_WITHIN); j += LOOM_SAMPLE) {
        if (world.seen[i * MAP + j]) { near = true; break; }
      }
    }
    if (!near) continue;
    for (let i = ruin.i; i < ruin.i + ruin.length; i++) for (let j = ruin.j; j < ruin.j + ruin.depth; j++) {
      looming[i * MAP + j] = 1; loomingTiles.push(i * MAP + j);
    }
  }
  return loomingTiles.length > 0;
}
// The unknown cave fades into the background, over everything drawn so far: the ground, and the eyes and glowing
// mushrooms standing on it, which would otherwise show where nobody has looked yet; the towers and halls in reach
// fade into their silhouettes instead
function drawFog(camX: number, camY: number) {
  const anyLooming = updateLooming();
  for (let at = 0; at < VIEW_W * VIEW_H; at++) {
    const known = fog[at];
    if (known === FOG_STEPS) continue;
    const index = at * 4, part = known / FOG_STEPS;
    let [r, g, b] = unknownColor;
    if (anyLooming) {
      const source = (Math.floor(at / VIEW_W) + camY) * SW + at % VIEW_W + camX, owner = ownerOf[source];
      if (owner && looming[owner - 1]) {
        const color = staticBuffer[source];
        r += (color & 255) * LOOM_TRACE; g += ((color >>> 8) & 255) * LOOM_TRACE; b += ((color >>> 16) & 255) * LOOM_TRACE;
      }
    }
    out[index] = r + (out[index] - r) * part;
    out[index + 1] = g + (out[index + 1] - g) * part;
    out[index + 2] = b + (out[index + 2] - b) * part;
  }
}
function blend(at: number, color: Color, alpha: number) {
  const index = at * 4;
  out[index] += (color[0] - out[index]) * alpha;
  out[index + 1] += (color[1] - out[index + 1]) * alpha;
  out[index + 2] += (color[2] - out[index + 2]) * alpha;
}

// The samples of the light grid the frame can read: those under the view's corners and everything between, with
// room below for tall walls, whose light is read at their own tile further down, and one sample more each way
// for the interpolation
const WALL_BELOW = 64;
function visibleSamples(): SampleRegion {
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const [x, y] of [[0, 0], [VIEW_W, 0], [0, VIEW_H + WALL_BELOW], [VIEW_W, VIEW_H + WALL_BELOW]]) {
    const across = (x + camera.x - OX) / HALF_W, down = (y + camera.y - OY) / HALF_H;
    const u = ((across + down) / 2 + MARGIN) * SAMPLES, v = ((down - across) / 2 + MARGIN) * SAMPLES;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  return {
    u0: Math.max(0, Math.floor(u0) - 2), u1: Math.min(GRID - 1, Math.ceil(u1) + 2),
    v0: Math.max(0, Math.floor(v0) - 2), v1: Math.min(GRID - 1, Math.ceil(v1) + 2),
  };
}

// `overlay` is what the cursor shows, or null: `footprint` is where the next click goes or what is inspected
// ({ i, j, length, depth, valid }), `range` a set of tile keys to draw a line around, `fuel` a fire's { i, j, fuel }.
// `between` is how far the clock is between the last simulation step and the next, from 0 to 1.
// `drawOver(pixels, width, height)`, if given, draws on top of the finished frame: the HUD.
export interface FootprintMark extends Footprint { valid: boolean; shaded?: boolean }
export interface FuelMark { i: number; j: number; fuel: number }
export interface StockMark { i: number; j: number; share: number; kind: BarKind; above?: number }
export interface PartyMark { party: Party; chosen: boolean }
// `text` is the hint for the HUD, which the renderer doesn't draw
export interface HeroMark { chosen: boolean }
export interface Overlay { footprint?: FootprintMark; range?: Set<TileKey>; party?: PartyMark; hero?: HeroMark; fuel?: FuelMark; stock?: StockMark; text?: string }
export type DrawOver = (pixels: Uint8ClampedArray, width: number, height: number) => void;
export function render(now: number, overlay: Overlay | null, between: number, drawOver?: DrawOver): void {
  const camX = camera.x, camY = camera.y;
  const region = visibleSamples();
  const dampBounds = updateFrameLight(now, reducedMotion, region);
  updateExplored();
  const anyUnknown = updateFrameSeen(region);

  // Terrain times light, quantised into a few dithered steps. Each pixel reads the light of the
  // ground point it shows (as if everything lay flat), between the four nearest samples.
  // Along a row that point moves by a fixed step, so it is advanced rather than recomputed.
  const stepAlong = SAMPLES / (2 * HALF_W);
  for (let y = 0; y < VIEW_H; y++) {
    const row = (y + camY) * SW + camX;
    const across = (camX - OX) / HALF_W, down = (y + camY - OY) / HALF_H;
    let u = ((across + down) / 2 + MARGIN) * SAMPLES, v = ((down - across) / 2 + MARGIN) * SAMPLES;
    for (let x = 0; x < VIEW_W; x++, u += stepAlong, v -= stepAlong) {
      const source = staticBuffer[row + x], depthOfObject = objectDepth[row + x], owner = ownerOf[row + x];
      // A building hidden by nothing but rock shows through it instead of as a ghost
      if (depthOfObject === 0) ghost[y * VIEW_W + x] = 0;
      else if (depthBuffer[row + x] <= depthOfObject) ghost[y * VIEW_W + x] = SHOWN;
      else if (owner && behindDepth[row + x] === depthOfObject) { ghost[y * VIEW_W + x] = SHOWN; markSeen(x, y); }
      else ghost[y * VIEW_W + x] = HIDDEN;
      let light = 0, known = 0, pu = u, pv = v;
      if (owner) {
        // Kept within the wall's own tile, a little inside its edges
        const tileU = (((owner - 1) / MAP | 0) + MARGIN) * SAMPLES, tileV = ((owner - 1) % MAP + MARGIN) * SAMPLES;
        pu = Math.min(Math.max(u, tileU + 0.5), tileU + SAMPLES - 0.5);
        pv = Math.min(Math.max(v, tileV + 0.5), tileV + SAMPLES - 0.5);
      }
      const u0 = Math.floor(pu), v0 = Math.floor(pv);
      if (u0 >= 0 && v0 >= 0 && u0 < GRID - 1 && v0 < GRID - 1) {
        const fu = pu - u0, fv = pv - v0, at = u0 * GRID + v0;
        light = (frameLight[at] * (1 - fv) + frameLight[at + 1] * fv) * (1 - fu)
          + (frameLight[at + GRID] * (1 - fv) + frameLight[at + GRID + 1] * fv) * fu;
        if (anyUnknown) {
          known = (frameSeen[at] * (1 - fv) + frameSeen[at + 1] * fv) * (1 - fu)
            + (frameSeen[at + GRID] * (1 - fv) + frameSeen[at + GRID + 1] * fv) * fu;
        }
      }
      // How much of it has been seen, dithered against the cave so the pattern stays put as the view moves
      if (anyUnknown) fog[y * VIEW_W + x] = known >= 1 ? FOG_STEPS : Math.floor(known * FOG_STEPS + bayer[((y + camY) & 3) * 4 + ((x + camX) & 3)]);
      // The light's steps dithered against the cave too, or their grain would slide over the ground while panning
      const level = Math.floor(Math.min(light, 1.1) * 6 + bayer[((y + camY) & 3) * 4 + ((x + camX) & 3)]) / 6;
      const index = (y * VIEW_W + x) * 4;
      out[index] = (source & 255) * (ambient[0] + level * 1.35 * warm[0]);
      out[index + 1] = ((source >>> 8) & 255) * (ambient[1] + level * 1.35 * warm[1]);
      out[index + 2] = ((source >>> 16) & 255) * (ambient[2] + level * 1.35 * warm[2]);
      out[index + 3] = 255;
    }
  }

  // Mushrooms: they glow in the dark and need no fire. In the light they stop glowing, turn green,
  // take the fire's light like everything else, and grow stalks.
  for (const patch of world.fungus) {
    const [px, py] = iso(patch.i + 0.5, patch.j + 0.5);
    if (px - camX < -HALF_W - 8 || px - camX > VIEW_W + HALF_W + 8 || py - camY < -HALF_H - 8 || py - camY > VIEW_H + 24) continue;
    if (world.occupied.has(keyOf(patch.i, patch.j))) continue;  // trampled under a tent
    // In three whole steps rather than a smooth blend, as befits pixel art
    const green = Math.round(patch.green * 3) / 3;
    const shade = shadedByLight(lightAt(patch.i, patch.j));
    const cap = mix(fungusCap, shade(greenCap), green), stem = mix(fungusStem, shade(greenStem), green);
    const depth = depthOf(patch.i, patch.j);
    patch.dots.forEach(([a, b], k) => {
      const [x, y] = iso(patch.i + 0.1 + a * 0.8, patch.j + 0.1 + b * 0.8);
      const sx = Math.round(x - camX), sy = Math.round(y - camY);
      if (sx < -6 || sy < -20 || sx > VIEW_W + 6 || sy > VIEW_H + 6) return;
      if (green < 1) glow(x - camX, y - camY - 1, fungusGlow, 4, 0.35 * (1 - green), depth);
      drawStalk(patch, k, sx, sy, shade, depth);
      put(sx, sy - 1, cap, 1, depth);
      put(sx, sy, stem, 1, depth);
    });
  }

  drawShoreFungus(camX, camY);

  // Crops on the fields
  for (const [key, object] of world.objects) if (object.type === 'field') drawCrop(...tileOf(key), object, camX, camY);

  // Flames, lanterns, people and lurkers, back to front, so someone standing in front of a fire covers it and not
  // the other way round
  const moving = [
    ...fires().map(fire => ({ depth: depthOf(fire.i, fire.j), draw: () => drawFlames(fire, now) })),
    // A forge by a vent leaves the crack open: the vent is its hearth
    ...[...world.vents].map(key => {
      const [i, j] = tileOf(key);
      return { depth: depthOf(i, j), draw: () => drawVent(i, j, now) };
    }),
    ...[...world.objects].filter(([, object]) => object.type === 'forge').map(([key]) => {
      const [i, j] = tileOf(key);
      return { depth: depthOf(i + 1, j + 1), draw: () => drawForgeWork(key, now) };
    }),
    ...[...world.objects].filter(([, object]) => object.type === 'mine').map(([key]) => {
      const [i, j] = tileOf(key);
      return { depth: depthOf(i + 1, j + 1), draw: () => drawMineWork(key, now) };
    }),
    ...[...world.objects].filter((entry): entry is [TileKey, Campground] => entry[1].type === 'tent').map(([key, tent]) => {
      const [i, j] = tileOf(key), [length, depth] = footprint(tent);
      return { depth: depthOf(i + length - 1, j + depth - 1), draw: () => drawCandles(i, j, tent, now) };
    }),
    ...world.people.map(person => {
      // People move in steps; drawing them part of the way along keeps their walk smooth
      const i = person.fromI + (person.i - person.fromI) * between, j = person.fromJ + (person.j - person.fromJ) * between;
      return { depth: depthOf(Math.floor(i), Math.floor(j)) + 0.5, draw: () => drawPerson(person, i, j, now) };
    }),
    ...world.newcomers.map(walker => {
      const i = walker.fromI + (walker.i - walker.fromI) * between, j = walker.fromJ + (walker.j - walker.fromJ) * between;
      return { depth: depthOf(Math.floor(i), Math.floor(j)) + 0.5, draw: () => drawNewcomer(walker, i, j, now) };
    }),
    ...world.parties.map(party => {
      const i = party.fromI + (party.i - party.fromI) * between, j = party.fromJ + (party.j - party.fromJ) * between;
      return { depth: depthOf(Math.floor(i), Math.floor(j)) + 0.5, draw: () => drawParty(party, i, j, now) };
    }),
    // A caravan is drawn like a party, with two people
    ...world.caravans.map(caravan => {
      const i = caravan.fromI + (caravan.i - caravan.fromI) * between, j = caravan.fromJ + (caravan.j - caravan.fromJ) * between;
      return { depth: depthOf(Math.floor(i), Math.floor(j)) + 0.5, draw: () => drawParty(caravan, i, j, now) };
    }),
    ...openingSprites(now),
    ...(world.protagonist && world.protagonist.health > 0 ? [heroSprite(world.protagonist, between, now)] : []),
    ...(world.lurkers ?? []).map(lurker => {
      const i = lurker.fromI + (lurker.i - lurker.fromI) * between, j = lurker.fromJ + (lurker.j - lurker.fromJ) * between;
      return { depth: depthOf(Math.floor(i), Math.floor(j)) + 0.5, draw: () => { throughRock = false; drawLurker(lurker, i, j, now); throughRock = true; } };
    }),
  ].sort((a, b) => a.depth - b.depth);
  for (const thing of moving) thing.draw();
  seeThroughRock();
  if (dampBounds) drawBlackdamp(now, dampBounds, camX, camY);
  // The fissures' cold seams glow through their own damp, and smoke rises off them
  for (const fissure of world.fissures) drawFissure(fissure, now);
  drawGhosts();
  if (anyUnknown) drawFog(camX, camY);
  drawFireThroughFog(now);

  if (overlay?.footprint) {
    const footprint = overlay.footprint;
    const color = footprint.valid ? validColor : invalidColor;
    const corners = [iso(footprint.i, footprint.j), iso(footprint.i + footprint.length, footprint.j), iso(footprint.i + footprint.length, footprint.j + footprint.depth), iso(footprint.i, footprint.j + footprint.depth)];
    if (footprint.shaded) tintFootprint(corners, color);
    for (let k = 0; k < 4; k++) line(corners[k], corners[(k + 1) % 4], color, 0.8);
  }
  if (overlay?.range) drawRange(overlay.range);
  if (overlay?.party) drawPartyMarks(overlay.party, between);
  if (overlay?.hero && world.protagonist) drawHeroMarks(world.protagonist, overlay.hero, between);
  if (overlay?.fuel) drawFuelBar(overlay.fuel);
  if (overlay?.stock) drawStockBar(overlay.stock);

  drawOver?.(frame.data, VIEW_W, VIEW_H);
  context.putImageData(frame, 0, 0);
}

// A stalk beside each mushroom, growing to between 8 and 13 pixels: two pixels thick in its lower third,
// a leaf on either side once it has grown past it, and on a ripe stalk a bud of 2 x 2
// Shore fungus by the ponds: horns come up one by one as a tile grows, the larger ones last, crowding toward the water.
// The horns that stand on ground, not on the water a shore tile's corner can show; worked out once per cave
const capsOnGround = new WeakMap<ShoreTile, ShoreCap[]>();
const groundCaps = (tile: ShoreTile): ShoreCap[] => {
  if (!capsOnGround.has(tile)) capsOnGround.set(tile, tile.caps.filter(spot => wetness(tile.i + spot.i, tile.j + spot.j) < SHORE - 0.08));
  return capsOnGround.get(tile)!;
};

function drawShoreFungus(camX: number, camY: number) {
  for (const tile of world.shoreTiles) {
    const { i, j, key } = tile;
    const growth = world.shoreFungus[key];
    if (growth <= 0 || world.occupied.has(key)) continue;
    const [px, py] = iso(i + 0.5, j + 0.5);
    if (px - camX < -HALF_W - 4 || px - camX > VIEW_W + HALF_W + 4 || py - camY < -HALF_H - 8 || py - camY > VIEW_H + HALF_H + 4) continue;
    const shade = shadedByLight(lightAt(i, j));
    const colors = Object.fromEntries(Object.entries(shoreColors).map(([name, color]) => [name, shade(color)]));
    const depth = depthOf(i, j);
    for (const spot of groundCaps(tile)) {
      if (growth <= spot.from) continue;
      const horn = SHORE_HORNS[spot.size === 2 && growth > 0.8 ? 'large' : growth > spot.from + 0.15 ? 'small' : 'sprout'];
      const [x, y] = iso(i + spot.i, j + spot.j);
      const sx = Math.round(x - camX), sy = Math.round(y - camY);
      if (sx < -4 || sy < -6 || sx > VIEW_W + 4 || sy > VIEW_H + 4) continue;
      horn.rows.forEach((row, r) => {
        const dy = r - horn.rows.length + 1;
        for (let c = 0; c < row.length; c++) {
          if (row[c] === '.') continue;
          put(sx + (spot.flip ? horn.foot - c : c - horn.foot), sy + dy, colors[row[c]], 1, depth);
        }
      });
    }
  }
}

function drawStalk(patch: Patch, index: number, sx: number, sy: number, shade: Shade, depth: number) {
  const tallest = 8 + Math.floor(hash(patch.i * 7 + index, patch.j, 301) * 6);
  const height = Math.round(patch.stalks * tallest);
  if (height === 0) return;
  const side = hash(patch.i, patch.j * 5 + index, 302) < 0.5 ? -1 : 1, x = sx + side;
  const colorAt = (h: number) => shade(stalkColors[Math.min(2, Math.floor(h / tallest * 3))]);
  for (let h = 0; h < height; h++) {
    put(x, sy - h, colorAt(h), 1, depth);
    if (height > 3 && h < tallest / 3) put(x + side, sy - h, shade(stalkColors[0]), 1, depth);
  }
  for (const [at, direction] of [[Math.round(tallest * 0.4), -side], [Math.round(tallest * 0.7), side]]) {
    if (height <= at + 1) continue;
    put(x + direction, sy - at, colorAt(at), 1, depth);
    put(x + 2 * direction, sy - at - 1, colorAt(at + 1), 1, depth);
  }
  if (patch.stalks === 1) {
    const top = sy - height;
    put(x, top, shade(ripeBud), 1, depth); put(x + side, top, shade(ripeBudShadow), 1, depth);
    put(x, top - 1, shade(ripeBud), 1, depth); put(x + side, top - 1, shade(ripeBud), 1, depth);
  }
}

// A line in world pixels, on top of everything: for the cursor, not part of the scene
function line([x0, y0]: Point, [x1, y1]: Point, color: Color, alpha: number) {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let t = 0; t <= steps; t++) put(x0 + (x1 - x0) * t / steps - camera.x, y0 + (y1 - y0) * t / steps - camera.y, color, alpha);
}

// Fill the diamond between these corners (in the static buffer's coordinates) with a dithered tint: every other
// pixel in a checkerboard fixed to the cave, not the screen, so it doesn't shimmer as the footprint moves
function tintFootprint(corners: Point[], color: Color) {
  const ys = corners.map(([, y]) => y), top = Math.ceil(Math.min(...ys)), bottom = Math.floor(Math.max(...ys));
  for (let y = top; y <= bottom; y++) {
    let left = Infinity, right = -Infinity;
    for (let k = 0; k < 4; k++) {
      const [x0, y0] = corners[k], [x1, y1] = corners[(k + 1) % 4];
      if ((y < y0) === (y < y1) || y0 === y1) continue;
      const x = x0 + (x1 - x0) * (y - y0) / (y1 - y0);
      left = Math.min(left, x); right = Math.max(right, x);
    }
    for (let x = Math.ceil(left); x < right; x++) if (((x + y) & 1) === 0) put(x - camera.x, y - camera.y, color, 0.45);
  }
}

// The outer edge of a set of tiles: every tile side whose neighbour isn't in the set
function drawRange(tiles: Set<TileKey>, color: Color = validColor) {
  for (const key of tiles) {
    const [i, j] = tileOf(key);
    if (!tiles.has(keyOf(i - 1, j))) line(iso(i, j), iso(i, j + 1), color, 0.6);
    if (!tiles.has(keyOf(i + 1, j))) line(iso(i + 1, j), iso(i + 1, j + 1), color, 0.6);
    if (!tiles.has(keyOf(i, j - 1))) line(iso(i, j), iso(i + 1, j), color, 0.6);
    if (!tiles.has(keyOf(i, j + 1))) line(iso(i, j + 1), iso(i + 1, j + 1), color, 0.6);
  }
}

// A small bar above a fire: turquoise while the fire has full reach, amber while its light shrinks
// (the medium flame), red when little is left (the small flame)
const barFrame = rgb('#14121a'), barEmpty = rgb('#3a3644'), barAmber = rgb('#f2a33a');
const BAR_LENGTH = 14;
function drawFuelBar({ i, j, fuel }: FuelMark) {
  const [x, y] = iso(i + 0.5, j + 0.5);
  drawBar(Math.round(x - camera.x), Math.round(y - camera.y) - 26, fuel, fuel > 0.5 ? validColor : fuel > 0.2 ? barAmber : invalidColor);
}

// A framed bar centred on (centre, top), filled to `share` from 0 to 1: anything above nothing shows at least one pixel
function drawBar(centre: number, top: number, share: number, color: Color) {
  const left = centre - BAR_LENGTH / 2 - 1;
  const filled = share > 0 ? Math.max(1, Math.round(share * BAR_LENGTH)) : 0;
  for (let dx = 0; dx < BAR_LENGTH + 2; dx++) for (let dy = 0; dy < 4; dy++) {
    const inside = dx > 0 && dx <= BAR_LENGTH && dy > 0 && dy < 3;
    put(left + dx, top + dy, inside ? (dx <= filled ? color : barEmpty) : barFrame, inside ? 1 : 0.85);
  }
}

// The same kind of bar above a 2 x 2 object: how full a stockpile is (stalk green
// for stalks, potato brown for potatoes), or how far a field has grown
export type BarKind = Goods | 'crop' | 'hunger' | 'progress';
const barColors: Record<BarKind, Color> = { stalks: stalkColors[2], potatoes: potatoLight, crop: rgb('#6a9a3e'), hunger: invalidColor, iron: rgb('#9a96a2'), swords: rgb('#c8d4e4'), tools: rgb('#d0904a'), coal: rgb('#5e6470'), progress: rgb('#f28a2e') };
function drawStockBar({ i, j, share, kind, above = 18 }: StockMark) {
  const [x, y] = iso(i + PILE_SIZE / 2, j + PILE_SIZE / 2);
  drawBar(Math.round(x - camera.x), Math.round(y - camera.y) - above, share, barColors[kind]);
}

// The lanterns of parties and caravans
const lanternFrame = rgb('#2a2630'), lanternLit = rgb('#ffd27a'), lanternCore = rgb('#fff1c4'), lanternDark = rgb('#4a4650');

// A fire's flame shrinks with its fuel, so the player can read how much is left at a glance.
// Out of fuel, only coals remain: no light, but the fire can still be fed again.
// A brazier's flames stand in its bowl, above the ground, and its coal glows hotter and longer than stalks: a wider glow.
function drawFlames(fire: FireSpot, now: number) {
  const [x, y] = iso(fire.i + 0.5, fire.j + 0.5);
  const brazier = fire.kind === 'brazier';
  const sx = Math.round(x - camera.x), sy = Math.round(y - camera.y) - (brazier ? BRAZIER_BOWL : 0);
  if (sx < -20 || sy < -40 || sx > VIEW_W + 20 || sy > VIEW_H + 20) return;
  const depth = depthOf(fire.i, fire.j);
  if (fire.fuel <= 0) {
    if (brazier) return;  // a cold bowl of coal, drawn in the static layer
    coalRows.forEach((row, r) => {
      for (let c = 0; c < row.length; c++) if (row[c] !== '.') put(sx - 3 + c, sy - coalRows.length + r, coalColors[row[c]], 1, depth);
    });
    return;
  }
  const strength = fireStrength(fire.fuel);
  // The coal in a burning brazier's bowl glows, unlit by anything but itself
  if (brazier) brazierCoalRows.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) if (row[c] !== '.') put(sx - 4 + c, sy - 1 + r, coalColors[row[c]], 1, depth);
  });
  const rows = fire.fuel > 0.5 ? flameRows : fire.fuel > 0.2 ? mediumFlameRows : smallFlameRows;
  glow(sx, sy - 6 * strength, fireGlow, (brazier ? 20 : 16) * strength, 0.5, depth);
  const sway = reducedMotion ? 0 : Math.round(Math.sin(now * 0.009 + fire.phase));
  rows.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) {
      if (row[c] === '.') continue;
      put(sx - 3 + c + (r < rows.length * 0.4 ? sway : 0), sy - rows.length + r - 1, flameColors[row[c]], 1, depth);
    }
  });
  for (let k = 0; k < Math.round(6 * strength); k++) {
    const life = ((now * 0.0006 + hash(fire.i, fire.j, k) * 10) % 1);
    const ex = sx - 3 + hash(fire.i, k, 1) * 7 + Math.sin(life * 6 + k) * 2;
    const ey = sy - rows.length - life * 26 * strength;
    put(ex, ey, k % 3 ? ember : emberBright, 1 - life, depth);
  }
}

// A candle in each small tent of a campground where someone lives, seen through its door: only for the eye, it lights
// nothing the rules see. In the dark, or once its bed is empty, it burns down over a minute, gutters red and goes out;
// back in the light, or with someone moved in, it is lit again within a few seconds. Kept per tent and moved on with
// cave time, so it waits while the game is paused.
const CANDLE_GOES_OUT_SECONDS = 60, CANDLE_LIGHTS_SECONDS = 3;
const candleWarm = rgb('#ffa847'), candleCore = rgb('#ffe7a3'), candleEmber = rgb('#a8401c');
interface CandleLevels { at: number; of: number[] }
const candles = new WeakMap<Campground, CandleLevels>();
function candleLevels(i: number, j: number, tent: Campground): number[] {
  const [length, depth] = footprint(tent), lightHere = lightAt(i + length / 2, j + depth / 2) >= LIGHT_TO_WORK_IN;
  let levels = candles.get(tent);
  if (!levels) { levels = { at: world.time, of: tent.beds.map(resident => (resident && !resident.arriving && lightHere ? 1 : 0)) }; candles.set(tent, levels); }
  const seconds = Math.max(0, world.time - levels.at) / 1000;
  levels.at = world.time;
  levels.of = levels.of.map((level, bed) => {
    const burning = lightHere && tent.beds[bed] && !tent.beds[bed].arriving;
    return burning ? Math.min(1, level + seconds / CANDLE_LIGHTS_SECONDS) : Math.max(0, level - seconds / CANDLE_GOES_OUT_SECONDS);
  });
  return levels.of;
}

function drawCandles(i: number, j: number, tent: Campground, now: number) {
  const [length, depth] = footprint(tent), layer = depthOf(i + length - 1, j + depth - 1), places = campTentsOf(tent);
  candleLevels(i, j, tent).forEach((level, bed) => {
    if (level > 0) drawCandle({ ...places[bed], ci: i + places[bed].i, cj: j + places[bed].j }, campTentModel(i, j, bed), level, layer, now, bed);
  });
}

function drawCandle(tent: PlacedTent, model: TentModel, level: number, layer: number, now: number, bed: number) {
  // The door as drawCampground in static.js shapes it, for each kind of tent: a convex outline from the ground up
  const corners = campTentDoor(tent, model).map(([x, y]): Point => [x - camera.x, y - camera.y]);
  const xs = corners.map(([x]) => x), ys = corners.map(([, y]) => y);
  const left = Math.floor(Math.min(...xs)), right = Math.ceil(Math.max(...xs)), top = Math.floor(Math.min(...ys)), bottom = Math.ceil(Math.max(...ys));
  if (right < 0 || left > VIEW_W || bottom < 0 || top > VIEW_H) return;
  // A small flicker, and the colour cooling to a red ember as it burns down
  const flicker = reducedMotion ? 1 : 0.85 + 0.15 * Math.sin(now * 0.011 + tent.ci * 3.1 + tent.cj + bed) * Math.sin(now * 0.0047 + tent.cj + bed * 2);
  const strength = Math.min(1, level * 1.6) * flicker, color = level < 0.35 ? candleEmber : candleWarm;
  const side = ([ax, ay]: Point, [bx, by]: Point, x: number, y: number) => (bx - ax) * (y - ay) - (by - ay) * (x - ax);
  const turn = Math.sign(side(corners[0], corners[1], ...corners[2]));
  const edges = corners.map((corner, k) => [corner, corners[(k + 1) % corners.length]]);
  for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
    const px = x + 0.5, py = y + 0.5;
    if (edges.some(([from, to]) => side(from, to, px, py) * turn < 0)) continue;
    // Brightest low down, where the candle stands, fading up into the peak; dithered into whole steps
    const height = (bottom - y) / Math.max(1, bottom - top);
    const shade = Math.floor((1 - 0.75 * height) * strength * 4 + bayer[((y + camera.y) & 3) * 4 + ((x + camera.x) & 3)]) / 4;
    if (shade > 0) put(x, y, color, Math.min(1, shade) * 0.85, layer);
  }
  // The flame itself, a speck at the foot of the door, and a faint warmth on the ground before it
  const [a, c] = [corners[0], corners[corners.length - 1]];
  const fx = Math.round((a[0] + c[0]) / 2), fy = Math.round((a[1] + c[1]) / 2) - 1;
  if (level >= 0.35) { put(fx, fy, candleCore, strength, layer); put(fx, fy - 1, candleWarm, strength * 0.8, layer); }
  glow(fx + (tent.alongJ ? -2 : 2), fy + 2, candleWarm, 4, 0.22 * strength, layer);
}

// A lurker: a low, black, four-legged shape, 8 x 5, facing the way it goes. In the dark only its eyes show,
// red and glowing; at the edge of the light the firelight picks out its body. While it eats or gnaws, its head
// dips. It hides behind walls like the eyes always did, without a ghost: it isn't the player's.
const lurkerRows = ['....b..b', 'b...bebe', '.bbbbbbb', '.bbbbbb.'];
const lurkerLegs = [['.b.b.b.b'], ['b.b.b.b.']], lurkerStanding = ['.bb..bb.'];
// A brute (lurkers.ts) half as big again, 12 x 7: a hump over its shoulders, horns, a heavy head carried low, a
// thick tail, two rows of legs; its eyes glow wider. Its legs move slower, a heavier gait.
const bruteRows = ['........b..b', 'b......bbebe', '.b..bbbbbbbb', '.bbbbbbbbbbb', '..bbbbbbbbb.'];
const bruteLegs = [['..b..b.b..b.', '.b...b.b...b'], ['...b.b...b.b', '..b..b...b..']], bruteStanding = ['..bb...bb...', '..bb...bb...'];
const lurkerBody = rgb('#141118');
function drawLurker(lurker: Lurker, i: number, j: number, now: number) {
  if (lurker.state === 'den') { drawEyesInWindow(lurker, now); return; }
  const [x, y] = iso(i, j);
  const sx = Math.round(x - camera.x), sy = Math.round(y - camera.y);
  if (sx < -8 || sy < -8 || sx > VIEW_W + 8 || sy > VIEW_H + 8) return;
  const body = shadedByLight(lightAt(i - 0.5, j - 0.5))(lurkerBody);
  const depth = depthOf(Math.floor(i), Math.floor(j)) + 1;
  const still = standing(lurker) || reducedMotion, brute = isBrute(lurker);
  const rows = brute
    ? [...bruteRows, ...(still ? bruteStanding : bruteLegs[Math.floor(now / 240) % 2])]
    : [...lurkerRows, ...(still ? lurkerStanding : lurkerLegs[Math.floor(now / 160) % 2])];
  const half = brute ? 6 : 4, headFrom = brute ? 7 : 4;
  const dipping = lurker.state === 'feed' && !reducedMotion && Math.floor(now / 300) % 2 === 1;
  const blinking = !reducedMotion && (now + lurker.phase) % 5200 < 160;
  const eyes: [number, number][] = [];
  rows.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) {
      if (row[c] === '.') continue;
      const px = sx - half + (lurker.facing > 0 ? c : row.length - 1 - c);
      const py = sy - rows.length + r + (dipping && r < 2 && c >= headFrom ? 1 : 0);
      if (row[c] === 'e') { if (!blinking) eyes.push([px, py]); else put(px, py, body, 1, depth); }
      else put(px, py, body, 1, depth);
    }
  });
  for (const [px, py] of eyes) put(px, py, eyeColor, 1, depth);
  if (eyes.length) glow((eyes[0][0] + eyes[1][0]) / 2, eyes[0][1], eyeColor, brute ? 4.5 : 3, brute ? 0.3 : 0.22, depth);
}

// A lurker resting in a ruined house (ruins.ts) is seen only by an eye in one of the house's windows, a different one
// every eight seconds or so, blinking now and then; in the doorway where the house has no window. With reduced motion
// it keeps to one window. When anyone walks past within WATCHES_WITHIN tiles, it watches them instead: its eye goes
// to the window nearest them and follows them from window to window.
const EYES_MOVE_EVERY = 8000, WATCHES_WITHIN = 10;
function drawEyesInWindow(lurker: Lurker, now: number) {
  const ruin = world.ruins[lurker.den ?? -1];
  if (!ruin || ruin.door === null) return;
  const windows = ruinWindows(ruin);
  const [di, dj] = tileOf(ruin.door);
  const spots = windows.length ? windows : [{ i: di, j: dj, side: ruin.doorSide, z: 9 }];
  const middleI = ruin.i + ruin.length / 2, middleJ = ruin.j + ruin.depth / 2;
  let watched: { i: number; j: number } | null = null, nearest = WATCHES_WITHIN;
  for (const walker of [...world.parties, ...world.caravans, ...world.newcomers, ...world.people]) {
    const distance = Math.hypot(walker.i - middleI, walker.j - middleJ);
    if (distance < nearest) { nearest = distance; watched = walker; }
  }
  const turn = reducedMotion ? 0 : Math.floor((now + lurker.phase * 3) / EYES_MOVE_EVERY);
  let spot = spots[Math.floor(hash(turn, Math.floor(lurker.phase), 7) * spots.length)];
  if (watched) {
    const { i, j } = watched;
    const away = (window: typeof spot) => Math.hypot(window.i + (window.side === 'i' ? 1 : 0.5) - i, window.j + (window.side === 'j' ? 1 : 0.5) - j);
    spot = spots.reduce((best, window) => (away(window) < away(best) ? window : best));
  }
  if (!reducedMotion && (now + lurker.phase) % 5200 < 160) return;
  const [x, y] = facePoint(spot.i, spot.j, spot.side, 0.5, spot.z);
  const sx = Math.round(x - camera.x), sy = Math.round(y - camera.y);
  if (sx < -8 || sy < -8 || sx > VIEW_W + 8 || sy > VIEW_H + 8) return;
  const depth = depthOf(spot.i, spot.j) + 0.5;
  // An arrow slit is one pixel wide: one eye looks out of it
  put(sx, sy, eyeColor, 1, depth);
  glow(sx, sy, eyeColor, 2.5, 0.22, depth);
}

// A person is a 3 x 7 sprite, lit by the fires like everything else
const personRows = ['.h.', 'hsh', 'ccc', 'ccc', '.c.'];
const walkingLegs = [['p.p', 'b.b'], ['.p.', '.b.']];
const trousers = rgb('#2e3644'), boots = rgb('#1f1f24');
const bundle: [number, number, Color][] = [[2, -2, stalkColors[0]], [2, -3, stalkColors[1]], [2, -4, stalkColors[1]], [2, -5, stalkColors[2]], [2, -6, ripeBud],
  [3, -4, stalkColors[1]], [3, -5, stalkColors[1]], [3, -6, stalkColors[2]], [3, -7, ripeBud]];
// A sack of potatoes over the shoulder
const sackLight = rgb('#b08a5a'), sackDark = rgb('#7a5a38');
const sack: [number, number, Color][] = [[2, -2, sackDark], [3, -2, sackDark], [2, -3, sackLight], [3, -3, sackDark], [2, -4, sackLight], [3, -4, sackLight], [2, -5, sackDark]];
const colorCache = new Map<string, Color>();
const colorOf = (value: string) => { if (!colorCache.has(value)) colorCache.set(value, rgb(value)); return colorCache.get(value)!; };

// Whoever is drawn as a person: a resident, or a newcomer's or party's people dressed up as one
interface Figure extends Looks { path: readonly unknown[]; task: Task | null; carrying: number | boolean; load?: Goods | null }
function drawPerson(person: Figure, i: number, j: number, now: number) {
  const [x, y] = iso(i, j);
  const sx = Math.round(x - camera.x), sy = Math.round(y - camera.y);
  if (sx < -4 || sy < 0 || sx > VIEW_W + 4 || sy > VIEW_H + 10) return;
  const shadeByLight = shadedByLight(lightAt(i - 0.5, j - 0.5));
  const palette: Record<string, Color> = { h: shadeByLight(colorOf(person.hair)), s: shadeByLight(colorOf(person.skin)), c: shadeByLight(colorOf(person.shirt)), p: shadeByLight(trousers), b: shadeByLight(boots) };
  const depth = depthOf(Math.floor(i), Math.floor(j)) + 1;
  const step = person.path.length && !reducedMotion ? Math.floor(now / 180) % 2 : 0;
  const rows = [...personRows, ...walkingLegs[step]];
  // Bending down and up while harvesting or feeding a fire, so the work can be seen
  const working = person.task !== null && WORKING.has(person.task) && !reducedMotion ? Math.floor(now / 250) % 2 : 0;
  // Behind a wall or a tent, a person still shows as a ghost (see drawGhosts): the work at the walls,
  // where the mushroom beds are, has to stay readable
  const draw = (px: number, py: number, color: Color) => {
    if (px < 0 || py < 0 || px >= VIEW_W || py >= VIEW_H) return;
    ghost[py * VIEW_W + px] = put(px, py, color, 1, depth) ? SHOWN : HIDDEN;
  };
  put(sx - 1, sy, [0, 0, 0], 0.35, depth); put(sx, sy, [0, 0, 0], 0.35, depth); put(sx + 1, sy, [0, 0, 0], 0.35, depth);
  rows.forEach((row, r) => {
    for (let c = 0; c < 3; c++) if (row[c] !== '.') draw(sx - 1 + c, sy - rows.length + r + (r < 5 ? working : 0), palette[row[c]]);
  });
  // A bundle of stalks over the shoulder, bud up, or a sack of potatoes
  if (person.carrying) {
    for (const [dx, dy, color] of person.load === 'potatoes' ? sack : bundle) draw(sx + dx, sy + dy + working, shadeByLight(color));
  }
}

// Someone walking in from the dark or out into it, a small lantern held out at their side
function drawNewcomer(walker: Newcomer, i: number, j: number, now: number) {
  drawPerson({ ...walker, task: null, carrying: 0 }, i, j, now);
  const [x, y] = iso(i, j);
  const lx = Math.round(x - camera.x) + 2, ly = Math.round(y - camera.y) - 5;
  if (lx < -10 || ly < -10 || lx > VIEW_W + 10 || ly > VIEW_H + 10) return;
  const depth = depthOf(Math.floor(i), Math.floor(j)) + 1;
  const flicker = reducedMotion ? 0 : Math.sin(now * 0.006 + walker.phase) * 0.06;
  glow(lx, ly + 1, fireGlow, 6, 0.4 + flicker, depth);
  put(lx, ly - 1, lanternFrame, 1, depth);
  put(lx, ly, lanternCore, 1, depth); put(lx, ly + 1, lanternLit, 1, depth);
}

// ---------- Exploration parties ----------

// A donkey with packs on its back, 10 x 8, facing right; the walk swaps its legs
const donkeyRows = ['........e.', '..ppp..ee.', '.pPPPp.hhh', 'tbbbbbbhhm', '.bbbbbbb..', '.bbbbbb...'];
const donkeyLegs = [['.l.l..l.l.', '.l.l..l.l.'], ['..l.l..l.l', '.l...l.l..']];
// A light gray donkey with a dark outline: the lantern turns the floor and anything mid-toned the same warm brown,
// so only a light body edged in dark reads against it
const donkeyColors: Record<string, Color> = { b: rgb('#9a938c'), h: rgb('#9a938c'), m: rgb('#d8d2ca'), e: rgb('#2c2826'), t: rgb('#2c2826'), l: rgb('#2c2826'), p: rgb('#4a2e16'), P: rgb('#d8aa66') };
const donkeyOutline = rgb('#1c1a1a');
const poleColor = rgb('#6b4428');

// Where a point `dx`, `dy` pixels off on screen lies in the cave, for placing the party's people around its donkey
const offsetOnScreen = (dx: number, dy: number): [number, number] => [(dx / HALF_W + dy / HALF_H) / 2, (dy / HALF_H - dx / HALF_W) / 2];

// The party at (i, j): one person behind the donkey on its far side, the donkey, one behind it, and one in front
// carrying the lantern on a pole, which glows while it burns. A caravan has two people: no one on the far side.
function drawParty(party: Pick<Party | Caravan, 'people' | 'path' | 'facing' | 'light' | 'phase'> & { follows?: boolean }, i: number, j: number, now: number) {
  const [x, y] = iso(i, j);
  const sx = Math.round(x - camera.x), sy = Math.round(y - camera.y), facing = party.facing;
  if (sx < -20 || sy < -20 || sx > VIEW_W + 20 || sy > VIEW_H + 20) return;
  const walking = party.path.length > 0 && !reducedMotion;
  const person = (index: number): Figure => ({ ...party.people[index], path: party.path, task: null, carrying: false });
  const at = (dx: number, dy: number): [number, number] => { const [di, dj] = offsetOnScreen(dx * facing, dy); return [i + di, j + dj]; };
  const threeOfThem = party.people.length > 2, alone = party.people.length === 0;
  if (threeOfThem) drawPerson(person(1), ...at(-1, -3), now);
  // The donkey, its pixels marked for the ghosts like a person's
  const shade = shadedByLight(lightAt(i - 0.5, j - 0.5));
  const depth = depthOf(Math.floor(i), Math.floor(j)) + 1;
  const rows = [...donkeyRows, ...donkeyLegs[walking ? Math.floor(now / 200) % 2 : 0]];
  for (let dx = -4; dx <= 3; dx++) put(sx + dx, sy, [0, 0, 0], 0.35, depth);
  const filled = (r: number, c: number) => rows[r]?.[c] !== undefined && rows[r][c] !== '.';
  const draw = (px: number, py: number, color: Color) => {
    if (px < 0 || py < 0 || px >= VIEW_W || py >= VIEW_H) return;
    ghost[py * VIEW_W + px] = put(px, py, color, 1, depth) ? SHOWN : HIDDEN;
  };
  for (let r = -1; r <= rows.length - 3; r++) for (let c = -1; c <= 10; c++) {
    // The outline: above and beside the body, not under it, where the legs are
    if (filled(r, c) || !(filled(r + 1, c) || filled(r, c - 1) || filled(r, c + 1))) continue;
    draw(sx + (c - 5) * facing, sy - rows.length + r, donkeyOutline);
  }
  rows.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) if (row[c] !== '.') draw(sx + (c - 5) * facing, sy - rows.length + r, shade(donkeyColors[row[c]]));
  });
  // A donkey on its own (the dead man's, waiting) has nobody round it
  if (alone) return;
  drawPerson(person(threeOfThem ? 2 : 1), ...at(-9, 1), now);
  // The leader, with the lantern held up on a pole in front; those who follow the protagonist go by their lantern
  const [leaderI, leaderJ] = at(7, 1);
  drawPerson(person(0), leaderI, leaderJ, now);
  if ('follows' in party && party.follows) return;
  const [lx, ly] = iso(leaderI, leaderJ);
  const poleX = Math.round(lx - camera.x) + 2 * facing, poleY = Math.round(ly - camera.y);
  const leaderDepth = depthOf(Math.floor(leaderI), Math.floor(leaderJ)) + 1;
  for (let dy = 3; dy <= 11; dy++) put(poleX, poleY - dy, shade(poleColor), 1, leaderDepth);
  const top = poleY - 15, burning = party.light > 0;
  if (burning) {
    const flicker = reducedMotion ? 0 : Math.sin(now * 0.005 + party.phase) * 0.06;
    glow(poleX, top + 2, fireGlow, 9, 0.35 + 0.3 * fireStrength(party.light) + flicker, leaderDepth);
  }
  put(poleX, top, shade(lanternFrame), 1, leaderDepth);
  for (let dy = 1; dy <= 2; dy++) {
    put(poleX - 1, top + dy, shade(lanternFrame), 1, leaderDepth);
    put(poleX, top + dy, burning ? (dy === 1 ? lanternCore : lanternLit) : shade(lanternDark), 1, leaderDepth);
    put(poleX + 1, top + dy, shade(lanternFrame), 1, leaderDepth);
  }
  put(poleX - 1, top + 3, shade(lanternFrame), 1, leaderDepth); put(poleX + 1, top + 3, shade(lanternFrame), 1, leaderDepth);
}

// Over a hovered or chosen party: a bar for the lantern's light, coloured like a fire's fuel; for the chosen one also
// its tile and where it is going, outlined
function drawPartyMarks({ party, chosen }: PartyMark, between: number) {
  const i = party.fromI + (party.i - party.fromI) * between, j = party.fromJ + (party.j - party.fromJ) * between;
  const [x, y] = iso(i, j);
  const light = party.light;
  drawBar(Math.round(x - camera.x), Math.round(y - camera.y) - 30, light, light > 0.5 ? validColor : light > 0.2 ? barAmber : invalidColor);
  if (!chosen) return;
  const outline = (ti: number, tj: number, alpha: number) => {
    const corners = [iso(ti, tj), iso(ti + 1, tj), iso(ti + 1, tj + 1), iso(ti, tj + 1)];
    for (let k = 0; k < 4; k++) line(corners[k], corners[(k + 1) % 4], validColor, alpha);
  };
  outline(Math.floor(i), Math.floor(j), 0.6);
  const goal = party.path[party.path.length - 1];
  if (goal) outline(Math.floor(goal.i), Math.floor(goal.j), 0.5);
}

// ---------- The protagonist and the opening ----------

// Where cave point (i, j) is on screen, for what is drawn over the frame (a bark over whoever says it)
export const screenOf = (i: number, j: number): [number, number] => { const [x, y] = iso(i, j); return [Math.round(x - camera.x), Math.round(y - camera.y)]; };

// The protagonist: a person in a hooded cloak, a pixel taller than the others, holding their lantern out at their
// side. The cloak is a muted moss green, darker than the floor in firelight and warm-free, so they are told apart
// from their people at a glance.
const heroRows = ['.k.', 'kkk', 'ksk', 'kkk', 'kck', 'kkk'];
const heroColors: Record<string, Color> = { k: rgb('#3f5a44'), s: rgb('#c49a78'), c: rgb('#6b5a3a') };
function heroSprite(hero: Protagonist, between: number, now: number) {
  const i = hero.fromI + (hero.i - hero.fromI) * between, j = hero.fromJ + (hero.j - hero.fromJ) * between;
  return { depth: depthOf(Math.floor(i), Math.floor(j)) + 0.5, draw: () => drawHero(hero, i, j, now) };
}
function drawHero(hero: Protagonist, i: number, j: number, now: number) {
  const [x, y] = iso(i, j);
  const sx = Math.round(x - camera.x), sy = Math.round(y - camera.y);
  if (sx < -10 || sy < -4 || sx > VIEW_W + 10 || sy > VIEW_H + 12) return;
  const shade = shadedByLight(lightAt(i - 0.5, j - 0.5));
  const depth = depthOf(Math.floor(i), Math.floor(j)) + 1;
  const step = hero.path.length && !reducedMotion ? Math.floor(now / 180) % 2 : 0;
  const rows = [...heroRows, ...walkingLegs[step]];
  const palette: Record<string, Color> = { k: shade(heroColors.k), s: shade(heroColors.s), c: shade(heroColors.c), p: shade(trousers), b: shade(boots) };
  const draw = (px: number, py: number, color: Color) => {
    if (px < 0 || py < 0 || px >= VIEW_W || py >= VIEW_H) return;
    ghost[py * VIEW_W + px] = put(px, py, color, 1, depth) ? SHOWN : HIDDEN;
  };
  put(sx - 1, sy, [0, 0, 0], 0.35, depth); put(sx, sy, [0, 0, 0], 0.35, depth); put(sx + 1, sy, [0, 0, 0], 0.35, depth);
  rows.forEach((row, r) => {
    for (let c = 0; c < 3; c++) if (row[c] !== '.') draw(sx - 1 + c, sy - rows.length + r, palette[row[c]]);
  });
  // The lantern, held out on the side they face
  const lx = sx + 2 * hero.facing, ly = sy - 5, burning = hero.light > 0;
  if (burning) {
    const flicker = reducedMotion ? 0 : Math.sin(now * 0.006 + hero.phase) * 0.06;
    glow(lx, ly + 1, fireGlow, 8, 0.35 + 0.3 * fireStrength(hero.light) + flicker, depth);
  }
  draw(lx, ly - 1, shade(lanternFrame));
  draw(lx, ly, burning ? lanternCore : shade(lanternDark)); draw(lx, ly + 1, burning ? lanternLit : shade(lanternDark));
}

// Over the protagonist when hovered or chosen: their lantern, coloured like a fire's fuel, and their health in red
// under it; for the chosen one also their tile and where they are going
function drawHeroMarks(hero: Protagonist, { chosen }: HeroMark, between: number) {
  const i = hero.fromI + (hero.i - hero.fromI) * between, j = hero.fromJ + (hero.j - hero.fromJ) * between;
  const [sx, sy] = screenOf(i, j);
  drawBar(sx, sy - 18, hero.light, hero.light > 0.5 ? validColor : hero.light > 0.2 ? barAmber : invalidColor);
  if (hero.health < 1) drawBar(sx, sy - 14, hero.health, healthRed);
  if (!chosen) return;
  const outline = (ti: number, tj: number, alpha: number) => {
    const corners = [iso(ti, tj), iso(ti + 1, tj), iso(ti + 1, tj + 1), iso(ti, tj + 1)];
    for (let k = 0; k < 4; k++) line(corners[k], corners[(k + 1) % 4], validColor, alpha);
  };
  outline(Math.floor(i), Math.floor(j), 0.6);
  const goal = hero.path[hero.path.length - 1];
  if (goal) outline(Math.floor(goal.i), Math.floor(goal.j), 0.5);
}
const healthRed = rgb('#d8432f');

// The dead man, on his side in the dirt with his cold lantern beside him; the donkey waiting by him until it is found;
// the three survivors round their fire, and the fire itself, until they join
const deadRows = ['..cccpb', 'hscccpb'];
function openingSprites(now: number): { depth: number; draw: () => void }[] {
  const opening = world.opening;
  if (!opening) return [];
  const sprites = [{ depth: depthOf(opening.dead.i, opening.dead.j) + 0.4, draw: () => drawDead(opening) }];
  if (opening.stage === 'alone') {
    const { i, j } = opening.donkey, donkey = { people: [], path: [], facing: -1, light: 0, phase: 0 };
    sprites.push({ depth: depthOf(i, j) + 0.5, draw: () => drawParty(donkey, i + 0.5, j + 0.5, now) });
  }
  const { i, j } = opening.fire;
  sprites.push({ depth: depthOf(i, j), draw: () => drawFlames({ key: keyOf(i, j), i, j, kind: 'fire', phase: 37, fuel: opening.fuel, settlement: undefined }, now) });
  opening.survivors.forEach((looks, k) => {
    const spot = opening.spots[k];
    sprites.push({ depth: depthOf(Math.floor(spot.i), Math.floor(spot.j)) + 0.5, draw: () => drawPerson({ ...looks, path: [], task: null, carrying: false }, spot.i, spot.j, now) });
  });
  return sprites;
}
function drawDead(opening: Opening) {
  const [x, y] = iso(opening.dead.i + 0.5, opening.dead.j + 0.5);
  const sx = Math.round(x - camera.x) - 3, sy = Math.round(y - camera.y) - 1;
  if (sx < -10 || sy < -10 || sx > VIEW_W + 10 || sy > VIEW_H + 10) return;
  const shade = shadedByLight(lightAt(opening.dead.i, opening.dead.j));
  const depth = depthOf(opening.dead.i, opening.dead.j) + 1;
  const looks = opening.deadLooks;
  const palette: Record<string, Color> = { h: shade(colorOf(looks.hair)), s: shade(colorOf(looks.skin)), c: shade(colorOf(looks.shirt)), p: shade(trousers), b: shade(boots) };
  deadRows.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) if (row[c] !== '.') put(sx + c, sy + r, palette[row[c]], 1, depth);
  });
  // The lantern, fallen over and out
  put(sx + 8, sy + 1, shade(lanternFrame), 1, depth); put(sx + 9, sy + 1, shade(lanternDark), 1, depth); put(sx + 10, sy + 1, shade(lanternFrame), 1, depth);
}

// The survivors' fire as a speck of flame in the unknown, drawn over the fog: the first thing the player sees of them
function drawFireThroughFog(now: number) {
  const opening = world.opening;
  if (!opening || opening.fuel <= 0 || world.seen[keyOf(opening.fire.i, opening.fire.j)] >= 200) return;
  const [sx, sy] = screenOf(opening.fire.i + 0.5, opening.fire.j + 0.5);
  const flicker = reducedMotion ? 0 : Math.sin(now * 0.004) * 0.08 + Math.sin(now * 0.011) * 0.05;
  glow(sx, sy - 2, fireGlow, 4, 0.3 + flicker, Infinity);
  put(sx, sy - 2, emberSpeck, 0.9);
}
const emberSpeck = rgb('#ffb85c');

// ---------- Magma vents ----------

// The molten rock in a vent's crack, in three heats that shift slowly, a red glow over it, and sparks and wisps of
// smoke rising. Drawn over the light pass, like flames: it glows whatever the light around it.
const magmaColors = [rgb('#8a1e08'), rgb('#d2471a'), rgb('#ff8a2a'), rgb('#ffd27a')], magmaGlow = rgb('#ff5a1e'), smoke = rgb('#6a625e');
// A forge at work. A coal forge's hearth glows through its opening while it has coal, brighter while its crew smiths,
// and smoke rises from its chimney; a forge by a vent has the vent's own glow (drawVent). While the crew smiths, sparks
// fly from the anvil.
function drawForgeWork(key: TileKey, now: number) {
  const [i, j] = tileOf(key), forge = world.objects.get(key);
  if (forge?.type !== 'forge') return;  // never: it is drawn only for a forge's tile
  const [cx, cy] = iso(i + 1, j + 1);
  if (cx - camera.x < -60 || cy - camera.y < -70 || cx - camera.x > VIEW_W + 60 || cy - camera.y > VIEW_H + 30) return;
  const depth = depthOf(i + 1, j + 1) + 1, time = reducedMotion ? 0 : now;
  const smithing = canWork(forge) && world.people.filter(person => person.station === key && person.task === 'manning').length >= FORGE_CREW;
  if (!forge.vent && forge.coal > 0) {
    const [hx, hy] = iso(...forgeHearth(i, j), 0), sx = Math.round(hx - camera.x), sy = Math.round(hy - camera.y);
    const flicker = 0.06 * Math.sin(time * 0.013 + i) + 0.04 * Math.sin(time * 0.031 + j), heat = smithing ? 1 : 0.55;
    glow(sx, sy - 3, fireGlow, smithing ? 16 : 10, (0.22 + flicker) * heat, depth);
    for (let dx = -1; dx <= 1; dx++) for (let dz = 1; dz <= 4; dz++) put(sx + dx, sy + dx / 2 - dz, dz <= 2 ? emberBright : ember, (dz <= 2 ? 0.95 : 0.7) * heat, depth);
    if (!reducedMotion) {
      const [ca, cb, cz] = forgeChimney(i, j), [mx, my] = iso(ca, cb, cz);
      for (let k = 0; k < 3; k++) {
        const life = (now * 0.00018 + hash(i, j, 420 + k) * 10) % 1;
        const wx = Math.round(mx - camera.x) + Math.sin(life * 4 + k) * 3, wy = Math.round(my - camera.y) - life * 30;
        put(wx, wy, smoke, 0.25 * (1 - life) * heat, depth); put(wx + 1, wy, smoke, 0.18 * (1 - life) * heat, depth);
      }
    }
  }
  if (!smithing || reducedMotion) return;
  const [aa, ab] = forgeAnvil(i, j, forge), [ax, ay] = iso(aa, ab, forge.vent ? 3 : 0);
  const anvilX = Math.round(ax - camera.x), anvilY = Math.round(ay - camera.y) - 5;
  // A strike about every 0.6 s, its sparks flying out and falling
  const since = (now % 600) / 600;
  if (since < 0.4) for (let k = 0; k < 5; k++) {
    const angle = -Math.PI / 2 + (hash(i, Math.floor(now / 600), k) - 0.5) * 2.4, speed = 6 + hash(j, Math.floor(now / 600), k) * 6, t = since / 0.4;
    put(anvilX + Math.cos(angle) * speed * t, anvilY + Math.sin(angle) * speed * t + 6 * t * t, k % 2 ? emberBright : ember, 1 - t, depth);
  }
}

// A mine's moving parts: the rope and bucket under the windlass, its crank, the lantern on the back post. While the
// whole crew works (and the mine has room for what it digs) the bucket goes down the shaft and comes up with a lump,
// about every 4 s, the crank winding with the rope, dust rising from the mouth and the lantern lit; otherwise the
// bucket hangs still under the drum and the lantern is dark, so a mine short of hands shows it at a glance.
const MINE_CYCLE = 4000, ROPE_SHORT = 3, ROPE_LONG = 24;
const ropeColor = rgb('#c8b088'), crankHandle = rgb('#4a2e1c'), bucketWood = rgb('#3a261a'), bucketBand = rgb('#9a96a2'), crankIron = rgb('#5e5a64'), dust = rgb('#8a8070');
const oreInBucket: Record<MineYields, Color> = { iron: rgb('#a8643e'), coal: rgb('#26222a') };
function ropeAt(phase: number) {
  if (phase < 0.4) return ROPE_SHORT + (ROPE_LONG - ROPE_SHORT) * (phase / 0.4);
  if (phase < 0.55) return ROPE_LONG;
  if (phase < 0.95) return ROPE_LONG - (ROPE_LONG - ROPE_SHORT) * ((phase - 0.55) / 0.4);
  return ROPE_SHORT;
}
function drawMineWork(key: TileKey, now: number) {
  const [i, j] = tileOf(key), mine = world.objects.get(key);
  if (mine?.type !== 'mine') return;  // never: it is drawn only for a mine's tile
  const { a, b, n, rim, top } = MINE_SHAFT;
  const [dx, dy] = iso(i + a + n / 2, j + b + n / 2, top);
  const drumX = Math.round(dx - camera.x), drumY = Math.round(dy - camera.y);
  if (drumX < -30 || drumY < -30 || drumX > VIEW_W + 30 || drumY > VIEW_H + 50) return;
  const crew = world.people.filter(person => person.station === key && person.task === 'manning').length;
  const working = crew >= MINE_CREW && canWork(mine);
  const phase = (now % MINE_CYCLE) / MINE_CYCLE;
  const rope = working ? (reducedMotion ? 12 : ropeAt(phase)) : ROPE_SHORT, coming = working && phase >= 0.55;
  const depth = depthOf(i + 1, j + 1) + 1, lit = shadedByLight(lightAt(i + 1, j + 1));
  // The mouth's height on screen: the rope is seen above it, and below it only within the mouth, fading into the dark
  const rimY = drumY + (top - rim);
  const draw = (x: number, y: number, color: Color) => {
    const below = y - rimY;
    if (below <= 0) { put(x, y, lit(color), 1, depth); return; }
    if (inShaftMouth(i, j, x + camera.x, y + camera.y) < 0 || below > 9) return;
    put(x, y, lit(color), 1 - below / 9, depth);
  };
  for (let h = 1; h < rope; h++) draw(drumX, drumY + h, ropeColor);
  // The bucket, 3 wide and 3 high, an iron band round its top, with a lump of what the mine digs on top on the way up
  const bucketY = Math.round(drumY + rope);
  for (let row = 0; row < 3; row++) for (let col = -1; col <= 1; col++) draw(drumX + col, bucketY + row, row === 0 ? bucketBand : bucketWood);
  if (coming) draw(drumX, bucketY - 1, oreInBucket[mine.yields] ?? oreInBucket.iron);
  // The crank on the front post turns as the rope winds, a turn for every few pixels of rope
  const [fx, fy] = iso(i + a + n + 0.06, j + b + n / 2, top);
  const axleX = Math.round(fx - camera.x) + 2, axleY = Math.round(fy - camera.y);
  const angle = rope * 0.55;
  const handX = Math.round(axleX + Math.cos(angle) * 2.5), handY = Math.round(axleY + Math.sin(angle) * 2.5);
  put(axleX, axleY, lit(crankIron), 1, depth);
  put(Math.round((axleX + handX) / 2), Math.round((axleY + handY) / 2), lit(crankIron), 1, depth);
  put(handX, handY, lit(crankHandle), 1, depth);
  // The lantern on the back post
  const [px, py] = iso(i + a - 0.06, j + b + n / 2, top - 1);
  const lanternX = Math.round(px - camera.x) - 3, lanternY = Math.round(py - camera.y) + 2;
  if (!working) return;
  put(lanternX, lanternY, lanternCore, 1, depth);
  glow(lanternX, lanternY, fireGlow, 5, 0.3, depth);
  if (reducedMotion) return;
  // Dust drifting up out of the mouth
  for (let k = 0; k < 4; k++) {
    const life = (now * 0.00045 + hash(i, j, 4300 + k) * 10) % 1;
    const mx = drumX - 6 + hash(i, k, 4301) * 12 + Math.sin(life * 5 + k) * 1.5, my = rimY + 2 - life * 14;
    put(mx, my, lit(dust), 0.45 * (1 - life), depth);
  }
}

function drawVent(i: number, j: number, now: number) {
  const [x, y] = iso(i + 0.5, j + 0.5);
  const sx = Math.round(x - camera.x), sy = Math.round(y - camera.y);
  if (sx < -30 || sy < -40 || sx > VIEW_W + 30 || sy > VIEW_H + 20) return;
  const depth = depthOf(i, j), time = reducedMotion ? 0 : now;
  const pulse = 0.08 * Math.sin(time * 0.0017 + i);
  // A wide, faint red over the firelight the rules see, and a hot core: a vent reads as red from afar
  glow(sx, sy - 2, magmaGlow, 34, 0.22 + pulse, depth);
  glow(sx, sy - 1, magmaColors[2], 12, 0.4 + pulse, depth);
  for (const { dx, dy, inner } of ventPixels(i, j)) {
    if (!inner) continue;
    // Hotter towards the middle, and slowly churning
    const heat = 2.6 - Math.hypot(dx / 3.2, dy) * 0.6 + 0.9 * Math.sin(time * 0.002 + dx * 0.9 + dy * 1.7 + hash(i, j, dx * 7 + dy));
    put(sx + dx, sy + dy, magmaColors[Math.max(0, Math.min(3, Math.round(heat)))], 1, depth);
  }
  if (reducedMotion) return;
  for (let k = 0; k < 6; k++) {
    const life = (now * 0.0005 + hash(i, j, 400 + k) * 10) % 1;
    put(sx - 7 + hash(i, k, 401) * 14 + Math.sin(life * 5 + k) * 2, sy - 2 - life * 22, k % 2 ? ember : emberBright, 1 - life, depth);
  }
  for (let k = 0; k < 3; k++) {
    const life = (now * 0.00018 + hash(i, j, 410 + k) * 10) % 1;
    const wx = sx - 2 + hash(i, k, 411) * 4 + Math.sin(life * 4 + k) * 3, wy = sy - 6 - life * 34;
    put(wx, wy, smoke, 0.22 * (1 - life), depth); put(wx + 1, wy, smoke, 0.16 * (1 - life), depth);
  }
}

// ---------- Blackdamp ----------

// A fissure each frame. Quiet, it is nearly still: its seam lies dark far down the rift, small icy sparks jump off
// it now and then, a few motes of its glow drift up, and every few seconds a short flash runs along part of it.
// While a surge gathers and rolls out it wakes: the seam glows an icy blue with a near-white core, breathing faster
// as it stirs, a brighter pulse runs along it, halos show along it, more glowing motes drift up, and black motes and
// wisps of smoke rise off its whole length. All of that grows with how
// stirred it is, so it comes on as a surge gathers and dies away as it ebbs. Bluer and colder than the mushrooms'
// cyan, and a line rather than dots. It lights nothing.
const seamColors = ['#0b2436', '#12577a', '#1f97c8', '#74d8f6', '#e6f9ff'].map(rgb);
const riftGlow = rgb('#2a8fd0'), riftDeepGlow = rgb('#0e3656'), riftSmoke = rgb('#050407');
// Each fissure's breath goes on from where it was, so it doesn't jump when the pace changes
const breaths = new Map<number, { phase: number; at: number }>();
// Flashes: a chance in each slot of time, per fissure, lasting FLASH_LASTS, along a stretch of the seam
const FLASH_SLOT = 700, FLASH_CHANCE = 0.11, FLASH_LASTS = 380, FLASH_REACH = 12;
// Sparks: each of a fissure's sparks jumps once in its own period, for SPARK_LASTS
const SPARKS_PER_TILE = 0.7, SPARK_LASTS = 320;
// Glowing motes per tile of a fissure, quiet and at the height of a surge
const MOTES_QUIET = 0.5, MOTES_STIRRED = 2.5;
interface Flash { strength: number; middle: number; reach: number }
function flashOf(fissure: Fissure, now: number, seams: RiftPixel[]): Flash | null {
  const slot = Math.floor(now / FLASH_SLOT);
  for (let back = 0; back * FLASH_SLOT < FLASH_LASTS; back++) {
    const when = slot - back;
    if (hash(fissure.id, when, 91) >= FLASH_CHANCE) continue;
    const age = (now - when * FLASH_SLOT - hash(fissure.id, when, 92) * (FLASH_SLOT - 100)) / FLASH_LASTS;
    if (age < 0 || age >= 1) continue;
    const middle = seams[Math.floor(hash(fissure.id, when, 93) * seams.length)].along;
    return { strength: (1 - age) ** 2, middle, reach: FLASH_REACH * (0.6 + 0.8 * hash(when, fissure.id, 94)) };
  }
  return null;
}
function drawFissure(fissure: Fissure, now: number) {
  const pixels = riftPixels(fissure);
  if (!pixels.length) return;
  const { x: firstX, y: firstY } = pixels[0];
  if (firstX - camera.x < -80 || firstX - camera.x > VIEW_W + 80 || firstY - camera.y < -80 || firstY - camera.y > VIEW_H + 80) return;
  const stirred = stirring(fissure);
  const breath = breaths.get(fissure.id) ?? { phase: hash(fissure.id, 1, 94) * 6.3, at: now };
  if (!reducedMotion) breath.phase += (now - breath.at) * 2 * Math.PI / (5500 - 3700 * stirred);
  breath.at = now;
  breaths.set(fissure.id, breath);
  const breathing = 0.5 + 0.5 * Math.sin(breath.phase), time = reducedMotion ? 0 : now;
  const seams = pixels.filter(pixel => pixel.kind === RIFT_SEAM);
  if (!seams.length) return;
  const flash = reducedMotion ? null : flashOf(fissure, now, seams);
  const flashAt = (pixel: RiftPixel) => (flash ? flash.strength * Math.max(0, 1 - Math.abs(pixel.along - flash.middle) / flash.reach) : 0);
  if (stirred > 0 || flash) pixels.forEach(pixel => {
    const sx = pixel.x - camera.x, sy = pixel.y - camera.y;
    if (sx < -2 || sy < -2 || sx > VIEW_W + 2 || sy > VIEW_H + 2) return;
    const depth = depthOf(...tileOf(pixel.tile)), dither = bayer[(pixel.y & 3) * 4 + (pixel.x & 3)];
    if (pixel.kind === RIFT_SEAM) {
      const running = Math.sin(pixel.along * 0.32 - time * 0.004 * (1 + 2 * stirred));
      const bright = stirred * (0.45 + 0.3 * breathing + 0.3 * stirred + (0.1 + 0.15 * stirred) * running) + 1.6 * flashAt(pixel);
      const level = Math.min(4, Math.floor(bright * 4 + dither - 0.5));
      if (level >= 1) put(sx, sy, seamColors[level], 1, depth);
    } else if (pixel.kind === RIFT_DEEP && stirred > 0) {
      // The deep rift holds a little of the glow as it stirs
      put(sx, sy, riftDeepGlow, Math.floor(stirred * (0.3 + 0.3 * breathing + 0.4 * stirred) * 3 + dither) / 4, depth);
    }
  });
  // A halo here and there along the seam while it stirs, and one where it flashes
  if (stirred > 0) for (let k = 0; k < seams.length; k += 10) {
    const pixel = seams[k];
    glow(pixel.x - camera.x, pixel.y - camera.y, riftGlow, 8, stirred * (0.2 + 0.15 * breathing + 0.35 * stirred), depthOf(...tileOf(pixel.tile)));
  }
  if (flash) {
    const pixel = seams.reduce((best, seam) => (Math.abs(seam.along - flash.middle) < Math.abs(best.along - flash.middle) ? seam : best));
    glow(pixel.x - camera.x, pixel.y - camera.y, riftGlow, 9, 0.55 * flash.strength, depthOf(...tileOf(pixel.tile)));
  }
  if (reducedMotion) return;
  // Sparks: a speck jumping up off the seam and falling back, quiet or not
  const sparks = Math.max(1, Math.round(fissure.tiles.length * SPARKS_PER_TILE * (1 + stirred)));
  for (let k = 0; k < sparks; k++) {
    const period = 1600 + hash(fissure.id, k, 97) * 2600, since = (now + hash(fissure.id, k, 98) * period) % period;
    if (since >= SPARK_LASTS) continue;
    const turn = Math.floor((now + hash(fissure.id, k, 98) * period) / period);
    const from = seams[Math.floor(hash(fissure.id * 13 + k, turn, 99) * seams.length)];
    const t = since / SPARK_LASTS, side = (hash(k, turn, fissure.id) - 0.5) * 4;
    const sx = from.x - camera.x + side * t, sy = from.y - camera.y - 5 * t + 4 * t * t;
    put(sx, sy, seamColors[t < 0.4 ? 4 : 3], 1 - t * 0.7, depthOf(...tileOf(from.tile)) + 0.5);
  }
  // Motes of the seam's cold glow drifting up off it: a few while it is quiet, many as it stirs
  const glowing = Math.round(fissure.tiles.length * (MOTES_QUIET + MOTES_STIRRED * stirred));
  for (let k = 0; k < glowing; k++) {
    const life = (now * 0.00016 * (1 + stirred) + hash(fissure.id, k, 88) * 10) % 1;
    const from = seams[Math.floor(hash(fissure.id, k + Math.floor(now * 0.00016 * (1 + stirred) + hash(fissure.id, k, 88) * 10), 89) * seams.length)];
    const sx = from.x - camera.x + Math.sin(life * 3 + k * 1.7) * 2 * life, sy = from.y - camera.y - 1 - life * (10 + 12 * stirred);
    put(sx, sy, seamColors[life < 0.3 ? 3 : 2], (1 - life) * (0.35 + 0.3 * stirred), depthOf(...tileOf(from.tile)) + 0.5);
  }
  // Smoke rising off the seam while it stirs
  const motes = Math.round(fissure.tiles.length * 7 * stirred);
  for (let k = 0; k < motes; k++) {
    const life = (now * 0.00022 * (1 + 1.5 * stirred) + hash(fissure.id, k, 95) * 10) % 1;
    const from = seams[Math.floor(hash(fissure.id, k, 96) * seams.length)];
    const sx = from.x - camera.x + Math.sin(life * 4 + k) * 2.5 * life, sy = from.y - camera.y - life * (14 + 18 * stirred);
    const alpha = (1 - life) * (0.45 + 0.35 * stirred), depth = depthOf(...tileOf(from.tile)) + 0.5;
    put(sx, sy, riftSmoke, alpha, depth);
    // Every third a wisp, two pixels wide and taller
    if (k % 3 === 0) { put(sx + 1, sy, riftSmoke, alpha * 0.8, depth); put(sx, sy - 1, riftSmoke, alpha * 0.6, depth); }
  }
}

// The fog itself, over everything on the ground and the people in it, after the light: rolling, billowing masses in
// two layers of slow noise fixed to the cave, drifting at different speeds and directions, so it looks like banks
// rolling over each other rather than a flat tint. The density (frameDamp) sets how thick it is: dark at the core,
// fraying at the edge. Their crests catch a little cold grey, so the fog shows even in the dark. Blue ripples spread
// out through it from the rifts, the rift's glow showing through: a wave that follows the rift's shape, leaving its
// edge and widening as it fades, one with each flash of a quiet fissure and about one every RIPPLE_EVERY while a
// surge stirs it. In dithered steps like the light. With reduced motion it stands still and doesn't ripple.
const fogAmount = new Float32Array(GRID * GRID), fogCrest = new Float32Array(GRID * GRID), fogBlue = new Float32Array(GRID * GRID);
const fogDark = rgb('#08090f'), fogLight = rgb('#262c3c'), fogRipple = rgb('#3cb4d8');
// Slow: they were 2.6 tiles a second over 2.6 s, every 1.8 s like a clock, and looked hurried
const RIPPLE_LIFE = 4400, RIPPLE_SPEED = 1.3, RIPPLE_WIDTH = 0.3, RIPPLE_EVERY = 2600, RIPPLE_SKIPS = 0.25;
const RIPPLE_BENDS = 1.1, RIPPLE_STIRRED = 0.3;

// Smooth noise from 0 to 1 over a lattice of whole numbers
function valueNoise(x: number, y: number, salt: number) {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const top = hash(x0, y0, salt) + (hash(x0 + 1, y0, salt) - hash(x0, y0, salt)) * sx;
  const bottom = hash(x0, y0 + 1, salt) + (hash(x0 + 1, y0 + 1, salt) - hash(x0, y0 + 1, salt)) * sx;
  return top + (bottom - top) * sy;
}

// The waves out of each fissure near the view this frame: its tiles' centres and its waves, or none. A wave leaves
// with each flash (flashOf's slots, before its own reduced-motion check), and while the fissure is stirred enough,
// about one every RIPPLE_EVERY: one in each such slot at a random moment in it, now and then none, so they don't
// come like a clock. Each wave has a pace and strength of its own (from its hash), so they don't march out in step.
interface Wave { age: number; pace: number; strength: number; salt: number }
interface RippleSource { centres: [number, number][]; waves: Wave[] }
function wave(fissure: Fissure, when: number, salt: number, age: number): Wave {
  return {
    age, salt: when * 7 + salt,
    pace: 0.7 + 0.6 * hash(fissure.id, when, salt + 1),
    strength: 0.6 + 0.4 * hash(fissure.id, when, salt + 2),
  };
}
function rippleSources(now: number, view: { i0: number; i1: number; j0: number; j1: number }): RippleSource[] {
  const sources: RippleSource[] = [];
  for (const fissure of world.fissures) {
    const centres = fissure.tiles.map((key): [number, number] => { const [i, j] = tileOf(key); return [i + 0.5, j + 0.5]; });
    if (!centres.some(([i, j]) => i > view.i0 && i < view.i1 && j > view.j0 && j < view.j1)) continue;
    const waves: Wave[] = [];
    const flashSlot = Math.floor(now / FLASH_SLOT);
    for (let back = 0; back * FLASH_SLOT < RIPPLE_LIFE + FLASH_SLOT; back++) {
      const when = flashSlot - back;
      if (hash(fissure.id, when, 91) >= FLASH_CHANCE) continue;
      const age = (now - when * FLASH_SLOT - hash(fissure.id, when, 92) * (FLASH_SLOT - 100)) / RIPPLE_LIFE;
      if (age >= 0 && age < 1) waves.push(wave(fissure, when, 93, age));
    }
    if (stirring(fissure) >= RIPPLE_STIRRED) {
      const slot = Math.floor(now / RIPPLE_EVERY);
      for (let back = 0; back * RIPPLE_EVERY < RIPPLE_LIFE + RIPPLE_EVERY; back++) {
        const when = slot - back;
        if (hash(fissure.id, when, 96) < RIPPLE_SKIPS) continue;
        const age = (now - (when + hash(fissure.id, when, 97)) * RIPPLE_EVERY) / RIPPLE_LIFE;
        if (age >= 0 && age < 1) waves.push(wave(fissure, when, 98, age));
      }
    }
    if (waves.length) sources.push({ centres, waves });
  }
  return sources;
}

// How strongly the waves light world point (i, j): a ring at a distance from the rift's edge that grows with the
// wave's age, fading as it goes. Slow noise fixed to the cave bends each ring, a little differently for every wave,
// so a wave runs ahead in one place and lags in another instead of following the rift's shape exactly.
const RIPPLE_REACH = 0.1 + RIPPLE_SPEED * 1.3 * RIPPLE_LIFE / 1000 + RIPPLE_WIDTH + RIPPLE_BENDS / 2;
function rippleAt(i: number, j: number, sources: RippleSource[]) {
  let strongest = 0;
  for (const { centres, waves } of sources) {
    let nearest = Infinity;
    for (const [ci, cj] of centres) nearest = Math.min(nearest, (i - ci) ** 2 + (j - cj) ** 2);
    const fromEdge = Math.max(0, Math.sqrt(nearest) - 0.45);
    if (fromEdge > RIPPLE_REACH) continue;
    for (const { age, pace, strength, salt } of waves) {
      const bend = (valueNoise(i * 0.6, j * 0.6, salt) - 0.5) * RIPPLE_BENDS * Math.min(1, age * 3);
      const ring = Math.abs(fromEdge + bend - (0.1 + RIPPLE_SPEED * pace * age * RIPPLE_LIFE / 1000));
      if (ring < RIPPLE_WIDTH) strongest = Math.max(strongest, strength * (1 - age) ** 1.5 * (1 - ring / RIPPLE_WIDTH) * 0.6);
    }
  }
  return strongest;
}

function drawBlackdamp(now: number, { u0, u1, v0, v1 }: SampleRegion, camX: number, camY: number) {
  const time = reducedMotion ? 0 : now;
  const sources = reducedMotion ? [] : rippleSources(now, {
    i0: u0 / SAMPLES - MARGIN - RIPPLE_REACH - 1, i1: u1 / SAMPLES - MARGIN + RIPPLE_REACH + 1,
    j0: v0 / SAMPLES - MARGIN - RIPPLE_REACH - 1, j1: v1 / SAMPLES - MARGIN + RIPPLE_REACH + 1,
  });
  let any = false;
  for (let u = u0; u <= u1; u++) {
    const i = u / SAMPLES - MARGIN, row = u * GRID;
    for (let v = v0; v <= v1; v++) {
      const at = row + v, density = frameDamp[at];
      if (density < 0.004) { fogAmount[at] = 0; continue; }
      const j = v / SAMPLES - MARGIN;
      const billow = 0.6 * valueNoise(i * 0.4 + time * 0.0001, j * 0.4 + time * 0.00004, 501)
        + 0.4 * valueNoise(i * 0.85 - time * 0.00007, j * 0.85 + time * 0.00011, 502);
      fogAmount[at] = Math.min(0.92, density * (0.3 + billow));
      fogCrest[at] = Math.max(0, billow - 0.55) * 2.2 * Math.min(1, density * 1.5);
      fogBlue[at] = sources.length && density > 0.2 ? rippleAt(i, j, sources) * Math.min(1, density * 1.4) : 0;
      any = true;
    }
  }
  if (!any) return;
  // Only the rows and columns of the screen those samples can show: their corners on screen, and up to WALL_BELOW above
  // for the walls, which read their own tile further down
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const [u, v] of [[u0, v0], [u0, v1], [u1, v0], [u1, v1]]) {
    const [x, y] = iso(u / SAMPLES - MARGIN, v / SAMPLES - MARGIN);
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  const fromX = Math.max(0, Math.floor(left - camX) - 1), toX = Math.min(VIEW_W, Math.ceil(right - camX) + 1);
  const fromY = Math.max(0, Math.floor(top - camY) - WALL_BELOW), toY = Math.min(VIEW_H, Math.ceil(bottom - camY) + 1);
  const stepAlong = SAMPLES / (2 * HALF_W);
  for (let y = fromY; y < toY; y++) {
    const row = (y + camY) * SW + camX;
    const across = (camX - OX) / HALF_W, down = (y + camY - OY) / HALF_H;
    let u = ((across + down) / 2 + MARGIN) * SAMPLES + fromX * stepAlong, v = ((down - across) / 2 + MARGIN) * SAMPLES - fromX * stepAlong;
    for (let x = fromX; x < toX; x++, u += stepAlong, v -= stepAlong) {
      let pu = u, pv = v;
      const owner = ownerOf[row + x];
      if (owner) {
        const tileU = (((owner - 1) / MAP | 0) + MARGIN) * SAMPLES, tileV = ((owner - 1) % MAP + MARGIN) * SAMPLES;
        pu = Math.min(Math.max(u, tileU + 0.5), tileU + SAMPLES - 0.5);
        pv = Math.min(Math.max(v, tileV + 0.5), tileV + SAMPLES - 0.5);
      }
      const su = Math.floor(pu), sv = Math.floor(pv);
      if (su < u0 || sv < v0 || su >= u1 || sv >= v1) continue;
      const at = su * GRID + sv;
      if (fogAmount[at] + fogAmount[at + 1] + fogAmount[at + GRID] + fogAmount[at + GRID + 1] === 0) continue;
      const fu = pu - su, fv = pv - sv;
      const w00 = (1 - fv) * (1 - fu), w01 = fv * (1 - fu), w10 = (1 - fv) * fu, w11 = fv * fu;
      const weigh = (field: Float32Array) => field[at] * w00 + field[at + 1] * w01 + field[at + GRID] * w10 + field[at + GRID + 1] * w11;
      const dither = bayer[((y + camY) & 3) * 4 + ((x + camX) & 3)];
      const amount = Math.floor(weigh(fogAmount) * 6 + dither) / 6;
      const index = (y * VIEW_W + x) * 4;
      if (amount > 0) {
        const crest = Math.floor(weigh(fogCrest) * 3 + dither) / 3;
        for (let k = 0; k < 3; k++) out[index + k] += (fogDark[k] + (fogLight[k] - fogDark[k]) * crest - out[index + k]) * amount;
      }
      const blue = Math.floor(weigh(fogBlue) * 4 + dither) / 4;
      if (blue > 0) for (let k = 0; k < 3; k++) out[index + k] += (fogRipple[k] - out[index + k]) * blue * 0.55;
    }
  }
}
