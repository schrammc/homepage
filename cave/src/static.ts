// The static layer: terrain and objects drawn once into a large buffer by painter's order, with a depth buffer
// for raised things, and redrawn only where something changes (redrawAreas) or grass grows (repaintTiles).
// The frame (render.js) copies the visible part of it each frame and lights it.

import type { TileKey, Footprint, Fissure, Campground, Pile, Mine, MineYields, Forge } from './world.ts';
import type { Ruin, WallSide, DebrisKind, ColumnKind, Gate } from './ruins.ts';
import { ruinWindows, wallTop, fullHeight, wallLength, bricked, WALL_SIDES, WALL_STEP, WALL_THICKNESS, PAVED, PAVED_DRUM, RUBBLE } from './ruins.ts';
import { world, MAP, WALL, WATER, campTentsOf, PILE_SIZE, PILE_HOLDS, FIELD_SIZE, POST_SIZE, MINE_SIZE, FORGE_SIZE, GOODS, MINE_HOLDS, ventUnder, hash, keyOf, tileOf, footprint } from './world.ts';

export const HALF_W = 12, HALF_H = 6;          // tiles are 24 x 12 pixels
export const OX = MAP * HALF_W + 24, OY = 110;  // where tile (0, 0) sits in the static buffer
export const SW = MAP * HALF_W * 2 + 48, SH = MAP * HALF_H * 2 + 150;  // the static buffer's size

export const staticBuffer = new Uint32Array(SW * SH);
// For every static pixel: how far forward the raised thing drawn there stands (0 for bare floor).
// Glowing things are drawn on top later and use it to hide behind walls and tents.
export const depthBuffer = new Uint16Array(SW * SH);
let drawingDepth = 0;
// For every static pixel an object (tent, fire pit, stockpile) drew: its depth, 0 for none. Where the depth buffer
// ends up further forward than that, a wall or another object covers it, and the frame shows a ghost there.
export const objectDepth = new Uint16Array(SW * SH);
let drawingObject = false;
// For every static pixel a wall or a stalagmite drew: its tile's key + 1, 0 for anything else. The light pass
// reads such a pixel's light within its own tile: read as if everything lay flat, a wall's face would take the
// light of the ground behind the wall, which is exactly where its shadow falls.
export const ownerOf = new Uint16Array(SW * SH);
let drawingOwner = 0;
// For every static pixel a wall or a stalagmite drew (ownerOf not 0): what it covered when the first rock was drawn
// over it, and how far forward that stood. The frame lets the rock thin out around what hides behind it, and shows
// this there. Read only where ownerOf is set, so clearing ownerOf clears these too.
export const behindBuffer = new Uint32Array(SW * SH);
export const behindDepth = new Uint16Array(SW * SH);
// Rock is about to be drawn over these pixels: keep what lies under those no rock covers yet
function keepBehind(from: number, to: number): void {
  for (let index = from; index < to; index++) {
    if (ownerOf[index] !== 0) continue;
    behindBuffer[index] = staticBuffer[index];
    behindDepth[index] = depthBuffer[index];
  }
}
// While repainting a single tile later on, only bare floor may be touched, so nothing standing in front is erased
let floorOnly = false;
// Drawing into the static buffer touches only this rectangle (left and top inclusive, right and bottom not):
// all of it for a full build, a small part when redrawing around one object
const clip = { left: 0, top: 0, right: SW, bottom: SH };

// ---------- Colours and geometry ----------

// A colour as red, green and blue, 0 to 255
export type Color = readonly number[];
// A point in the static buffer, in pixels
export type Point = [number, number];

export const rgb = (value: string): number[] => [parseInt(value.slice(1, 3), 16), parseInt(value.slice(3, 5), 16), parseInt(value.slice(5, 7), 16)];
const pack = ([r, g, b]: Color): number => ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
const shade = (color: Color, factor: number): number[] => color.map(channel => Math.max(0, Math.min(255, Math.round(channel * factor))));
export const iso = (i: number, j: number, z = 0): Point => [OX + (i - j) * HALF_W, OY + (i + j) * HALF_H - z];
export const depthOf = (i: number, j: number): number => (i + j) * 2 + 1;
export const mix = (from: Color, to: Color, amount: number): number[] => from.map((channel, k) => channel + (to[k] - channel) * amount);

// Fill a convex polygon into the static buffer, one horizontal span per row: crisp pixels, no smoothing
function polygon(points: readonly (readonly [number, number])[], color: Color): void {
  const packed = pack(color);
  let top = Infinity, bottom = -Infinity;
  for (const [, y] of points) { top = Math.min(top, y); bottom = Math.max(bottom, y); }
  for (let y = Math.floor(top); y < Math.ceil(bottom); y++) {
    if (y < clip.top || y >= clip.bottom) continue;
    const middle = y + 0.5;
    let left = Infinity, right = -Infinity;
    for (let k = 0; k < points.length; k++) {
      const [x0, y0] = points[k], [x1, y1] = points[(k + 1) % points.length];
      if ((y0 <= middle && middle < y1) || (y1 <= middle && middle < y0)) {
        const x = x0 + (middle - y0) * (x1 - x0) / (y1 - y0);
        left = Math.min(left, x); right = Math.max(right, x);
      }
    }
    if (left === Infinity) continue;
    const from = Math.max(clip.left, Math.round(left)), to = Math.min(clip.right, Math.round(right));
    if (from >= to) continue;
    if (floorOnly) {
      for (let index = y * SW + from; index < y * SW + to; index++) if (depthBuffer[index] === 0) staticBuffer[index] = packed;
      continue;
    }
    if (drawingOwner) keepBehind(y * SW + from, y * SW + to);
    staticBuffer.fill(packed, y * SW + from, y * SW + to);
    depthBuffer.fill(drawingDepth, y * SW + from, y * SW + to);
    ownerOf.fill(drawingOwner, y * SW + from, y * SW + to);
    if (drawingObject) objectDepth.fill(drawingDepth, y * SW + from, y * SW + to);
  }
}

function dot(x: number, y: number, color: Color): void {
  x = Math.round(x); y = Math.round(y);
  if (x < clip.left || y < clip.top || x >= clip.right || y >= clip.bottom) return;
  if (floorOnly && depthBuffer[y * SW + x] !== 0) return;
  if (drawingOwner && !floorOnly) keepBehind(y * SW + x, y * SW + x + 1);
  staticBuffer[y * SW + x] = pack(color);
  if (!floorOnly) { depthBuffer[y * SW + x] = drawingDepth; ownerOf[y * SW + x] = drawingOwner; }
  if (drawingObject) objectDepth[y * SW + x] = drawingDepth;
}

// ---------- Palette ----------

const background = rgb('#0c0b10');
const stoneTop = rgb('#5b5662'), stoneLeft = rgb('#3d3943'), stoneRight = rgb('#4a4651');
const floorColor = rgb('#4d4741'), floorAlt = rgb('#454039'), pebble = rgb('#6a645c');
// A magma vent's crust: a dark rim, lighter where it is raised, around a crack whose molten glow is drawn each frame
// Iron ore in the rock: rust-coloured specks, now and then a glint
const oreRust = rgb('#8c4a2c'), oreBright = rgb('#c8743a'), oreGlint = rgb('#e8b080');
// Coal in the rock: near-black lumps with a faint cold sheen, so a seam reads apart from rust-coloured ore
const coalBlack = rgb('#17141a'), coalDark = rgb('#26222a'), coalSheen = rgb('#5e6470');
const ventRim = rgb('#2b211d'), ventRimLight = rgb('#55463e'), ventCrack = rgb('#3a1208');
// A fissure: a dark, raw edge around a rift deeper than black, with a cold blue seam far down that render.js lights
const riftRim = rgb('#2a2630'), riftRimDark = rgb('#1c1a22'), riftDeep = rgb('#050509'), riftSeam = rgb('#0b2436');
// The barren ground, everywhere but on soil: grit and sand, and now and then a stone
const grit = rgb('#5a534b'), sand = rgb('#7a6c56'), stoneLit = rgb('#7c766d'), stoneBody = rgb('#5f5951'), stoneShade = rgb('#2c2824');
const waterDeep = rgb('#142a37'), waterShallow = rgb('#2a4a57'), waterGlint = rgb('#365a69');
const shoreMud = rgb('#36312b'), bankShadow = rgb('#101e27');
const soilEarth = rgb('#3b2c21'), soilDark = rgb('#33261c'), soilCrumb = rgb('#56402d'), soilClod = rgb('#271c14');
const spireLight = rgb('#57525d'), spireDark = rgb('#45414b');
const canvasColors = ['#8c7656', '#7a6f5b', '#86604c', '#7d7a62'].map(rgb);
const sackBody = rgb('#b08a5a'), sackShade = rgb('#7a5a38');
const pitStone = rgb('#6b6670'), log = rgb('#5c3a22'), logDark = rgb('#4a2e1c');
const grassStem = rgb('#5d7a37'), grassBlade = rgb('#789a44'), grassTip = rgb('#9cba58'), moss = rgb('#566b3a');
// Mushroom stalks, from the root up to the tip, and the bud of a ripe one: in stockpiles here, growing and
// carried in the frame. A cooler green than the grass, which the warm firelight turns olive, so they stand out.
export const stalkColors = ['#2f6a3c', '#3f8a4c', '#5aaa5e'].map(rgb), ripeBud = rgb('#f2ecc8'), ripeBudShadow = rgb('#c8bf92');

// ---------- Drawing the static layer ----------

function drawBlock(i: number, j: number, height: number): void {
  const { tiles, heights, seed } = world;
  const variation = 0.9 + 0.2 * hash(i, j, seed + 10);
  const front = tiles[i][j + 1], right = tiles[i + 1]?.[j];
  if (front !== WALL || heights[i][j + 1] < height) {
    polygon([iso(i, j + 1, height), iso(i + 1, j + 1, height), iso(i + 1, j + 1, 0), iso(i, j + 1, 0)], shade(stoneLeft, variation));
  }
  if (right !== WALL || heights[i + 1][j] < height) {
    polygon([iso(i + 1, j, height), iso(i + 1, j + 1, height), iso(i + 1, j + 1, 0), iso(i + 1, j, 0)], shade(stoneRight, variation));
  }
  polygon([iso(i, j, height), iso(i + 1, j, height), iso(i + 1, j + 1, height), iso(i, j + 1, height)], shade(stoneTop, variation));
  if (height > 20 && hash(i, j, seed + 11) < 0.45) {
    const [x0, y0] = iso(i + 0.25, j + 1, height * 0.6);
    for (let k = 0; k < 5; k++) dot(x0 + k, y0 - k * 0.5, shade(stoneLeft, 0.75));
  }
  const vein: MineYields | null = world.ore?.has(keyOf(i, j)) ? 'iron' : world.coal?.has(keyOf(i, j)) ? 'coal' : null;
  if (vein) drawOre(i, j, height, front !== WALL || heights[i][j + 1] < height, right !== WALL || heights[i + 1][j] < height, vein);
}

// Specks of ore on the faces that show and on the top: small clumps of two or three pixels in rust, a brighter
// one here and there, and a glint, at points fixed to the tile so a redraw puts them in the same place
function drawOre(i: number, j: number, height: number, frontShows: boolean, rightShows: boolean, vein: MineYields): void {
  const [glint, bright, body] = vein === 'coal' ? [coalSheen, coalDark, coalBlack] : [oreGlint, oreBright, oreRust];
  const seed = world.seed;
  const faces: ((u: number, v: number) => Point)[] = [];
  if (frontShows) faces.push((u, v) => iso(i + u, j + 1, height * v));
  if (rightShows) faces.push((u, v) => iso(i + 1, j + u, height * v));
  faces.push((u, v) => iso(i + u, j + v, height));
  faces.forEach((point, face) => {
    const specks = face === 2 ? 4 : 9;
    for (let k = 0; k < specks; k++) {
      const u = 0.12 + 0.76 * hash(i, j, seed + 300 + face * 20 + k), v = 0.1 + 0.8 * hash(j, i, seed + 340 + face * 20 + k);
      const [x, y] = point(u, v), roll = hash(i + k, j, seed + 380 + face);
      const color = roll < 0.12 ? glint : roll < 0.45 ? bright : body;
      dot(x, y, color);
      if (roll > 0.3) dot(x + 1, y, body);
      if (roll > 0.7) dot(x, y + 1, body);
    }
  });
}

// Moss for the barren ground: what little grows off the soil is a thin film, not blades. Low, flat clumps of a
// cool green, bluer than the grass, so the firelight's warm tint leaves it green instead of turning it yellow.
const mossDeep = rgb('#24503a'), mossBody = rgb('#336f48'), mossSpeck = rgb('#4f9462');
function drawMoss(i: number, j: number, stage: number): void {
  for (let k = 0; k < stage * 2; k++) {
    const u = i + 0.28 + hash(i, j, 300 + k) * 0.6, v = j + 0.28 + hash(i, j, 320 + k) * 0.6;
    if (!dry(u, v)) continue;
    const [x, y] = iso(u, v);
    const across = 2 + Math.floor(hash(i, j, 340 + k) * 2);
    for (let dx = 0; dx < across; dx++) dot(x + dx, y, dx === 0 || dx === across - 1 ? mossDeep : mossBody);
    // Now and then a second, shorter row on top and a lighter speck, so clumps aren't all the same
    if (hash(i, j, 360 + k) < 0.5) dot(x + 1, y - 1, mossBody);
    if (hash(i, j, 380 + k) < 0.35) dot(x + (across > 2 ? 1 : 0), y - (hash(i, j, 360 + k) < 0.5 ? 2 : 1), mossSpeck);
  }
}

// Blades stay in the lower part of the tile, so they never poke into the tile behind, and out of the water
// where a pond's rounded shore reaches into the tile. Off the soil only moss grows.
function drawGrass(i: number, j: number, stage: number): void {
  if (!world.soil[keyOf(i, j)]) { drawMoss(i, j, stage); return; }
  if (stage >= 2) {
    for (let k = 0; k < stage; k++) {
      const u = i + 0.25 + hash(i, j, 200 + k) * 0.6, v = j + 0.25 + hash(i, j, 210 + k) * 0.6;
      if (!dry(u, v)) continue;
      const [x, y] = iso(u, v);
      dot(x, y, moss); dot(x + 1, y, moss);
    }
  }
  for (let k = 0; k < stage * 3; k++) {
    const u = i + 0.28 + hash(i, j, 100 + k) * 0.6, v = j + 0.28 + hash(i, j, 120 + k) * 0.6;
    if (!dry(u, v)) continue;
    const [x, y] = iso(u, v);
    const height = 1 + Math.min(2, Math.floor(hash(i, j, 140 + k) * (stage + 1) / 2));
    for (let h = 0; h < height; h++) dot(x, y - h, h === height - 1 ? grassTip : h === 0 ? grassStem : grassBlade);
  }
}

// Repaint floor tiles in place, for when their grass changes. Bare floor only, so nothing standing in front is erased.
export function repaintTiles(keys: Iterable<TileKey>): void {
  floorOnly = true;
  for (const key of keys) {
    const [i, j] = tileOf(key);
    drawFloor(i, j);
    if (world.grassStage[key]) drawGrass(i, j, world.grassStage[key]);
  }
  floorOnly = false;
}

// ---------- Ponds ----------
//
// Water is a tile rule (nobody walks or builds there), but drawn tile by tile its shore would be a staircase of
// diamonds. So the tiles at a pond are drawn pixel by pixel from how wet each point is: the tiles' water blended
// smoothly between their centres, which rounds the corners off, plus a little noise fixed to the world, so the shore
// wanders. A floor tile's corner can show water and an inner corner of the pond shows earth; the rules don't change.
// Around the water a strip of damp earth, then a strip of shallow water, then deep water dithered in further out.
// The back bank stands a little higher than the water and shades it.
const isWater = (i: number, j: number): number => world.tiles[i]?.[j] === WATER ? 1 : 0;
function nearWater(i: number, j: number): boolean {
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (isWater(i + a, j + b)) return true;
  return false;
}
const smoothstep = (t: number): number => t * t * (3 - 2 * t);
// How wet the point (u, v), in tile coordinates, looks: 0 on dry ground, 1 in open water, the shore at 0.5
export function wetness(u: number, v: number): number {
  const fu = u - 0.5, fv = v - 0.5, i = Math.floor(fu), j = Math.floor(fv);
  const across = smoothstep(fu - i), down = smoothstep(fv - j);
  const back = isWater(i, j) * (1 - across) + isWater(i + 1, j) * across;
  const front = isWater(i, j + 1) * (1 - across) + isWater(i + 1, j + 1) * across;
  return back * (1 - down) + front * down + (hash(Math.floor(u * 3), Math.floor(v * 3), 77) - 0.5) * 0.18;
}
export const SHORE = 0.5;
const DAMP_FROM = 0.32, SHALLOW_TO = 0.62;
const dry = (u: number, v: number): boolean => wetness(u, v) < DAMP_FROM;
// The tile coordinates of the middle of the static buffer's pixel (x, y), on the floor
const floorAt = (x: number, y: number): Point => {
  const across = (x + 0.5 - OX) / HALF_W, down = (y + 0.5 - OY) / HALF_H;
  return [(across + down) / 2, (down - across) / 2];
};
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(value => (value + 0.5) / 16);

function drawShore(i: number, j: number, floor: Color): void {
  const [left] = iso(i, j + 1), [right] = iso(i + 1, j), [, top] = iso(i, j), [, bottom] = iso(i + 1, j + 1);
  for (let y = Math.floor(top); y < Math.ceil(bottom); y++) for (let x = Math.floor(left); x < Math.ceil(right); x++) {
    const [u, v] = floorAt(x, y);
    if (Math.floor(u) !== i || Math.floor(v) !== j) continue;  // the tile's own pixels only
    const wet = wetness(u, v), threshold = BAYER[(y & 3) * 4 + (x & 3)];
    let color: Color;
    if (wet < SHORE) color = wet < DAMP_FROM + (SHORE - DAMP_FROM) * threshold ? floor : shoreMud;  // damp earth, dithered in
    else if (wetness(...floorAt(x, y - 2)) < SHORE) color = bankShadow;  // dry ground just above: the bank's shadow
    else if (wet < SHALLOW_TO) color = waterShallow;
    else color = (wet - SHALLOW_TO) / (1 - SHALLOW_TO) * 1.4 > threshold ? waterDeep : waterShallow;
    dot(x, y, color);
  }
  if (isWater(i, j)) {
    const u = i + 0.2 + hash(i, j, 20) * 0.6, v = j + 0.2 + hash(i, j, 30) * 0.6;
    if (wetness(u, v) > 0.8) { const [x, y] = iso(u, v); dot(x, y, waterGlint); dot(x + 1, y, waterGlint); }
  }
}

// ---------- Soil ----------
//
// Drawn like the shore: how much like soil each point looks, blended smoothly between the tiles' centres with a
// little noise fixed to the world, so a patch has a round, wandering edge, dithered into the floor around it.
// Dark, crumbly earth in two shades, with lighter crumbs and dark clods on it.
const isSoil = (i: number, j: number): number => i >= 0 && j >= 0 && i < MAP && j < MAP && world.soil?.[keyOf(i, j)] ? 1 : 0;
function nearSoil(i: number, j: number): boolean {
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (isSoil(i + a, j + b)) return true;
  return false;
}
function soilness(u: number, v: number): number {
  const fu = u - 0.5, fv = v - 0.5, i = Math.floor(fu), j = Math.floor(fv);
  const across = smoothstep(fu - i), down = smoothstep(fv - j);
  const back = isSoil(i, j) * (1 - across) + isSoil(i + 1, j) * across;
  const front = isSoil(i, j + 1) * (1 - across) + isSoil(i + 1, j + 1) * across;
  return back * (1 - down) + front * down + (hash(Math.floor(u * 3), Math.floor(v * 3), 91) - 0.5) * 0.22;
}
const SOIL_EDGE = 0.5, SOIL_FADE = 0.36;
function drawSoil(i: number, j: number, floor: Color): void {
  const [left] = iso(i, j + 1), [right] = iso(i + 1, j), [, top] = iso(i, j), [, bottom] = iso(i + 1, j + 1);
  for (let y = Math.floor(top); y < Math.ceil(bottom); y++) for (let x = Math.floor(left); x < Math.ceil(right); x++) {
    const [u, v] = floorAt(x, y);
    if (Math.floor(u) !== i || Math.floor(v) !== j) continue;
    const amount = soilness(u, v), threshold = BAYER[(y & 3) * 4 + (x & 3)];
    let color = floor;
    if (amount >= SOIL_EDGE) color = hash(Math.floor(u * 4), Math.floor(v * 4), 92) < 0.3 ? soilDark : soilEarth;
    else if (amount > SOIL_FADE + (SOIL_EDGE - SOIL_FADE) * threshold) color = soilDark;
    dot(x, y, color);
  }
  if (!isSoil(i, j)) return;
  for (let k = 0; k < 4; k++) {
    const u = i + 0.15 + hash(i, j, 93 + k) * 0.7, v = j + 0.15 + hash(i, j, 97 + k) * 0.7;
    if (soilness(u, v) < SOIL_EDGE + 0.1) continue;
    const [x, y] = iso(u, v);
    if (k < 2) dot(x, y, soilCrumb);
    else { dot(x, y, soilClod); dot(x + 1, y, soilClod); }
  }
}

function drawFloor(i: number, j: number): void {
  // Inside a ruin that can be entered, its own floor
  const ruin = world.ruinAt.get(keyOf(i, j));
  if (ruin !== undefined) { drawRuinFloor(i, j, world.ruins[ruin]); return; }
  const floor = hash(i, j, world.seed + 12) < 0.35 ? floorAlt : floorColor;
  if (nearWater(i, j)) drawShore(i, j, floor);
  else if (nearSoil(i, j)) drawSoil(i, j, floor);
  else if (nearPaving(i, j)) drawPaving(i, j, floor);
  else polygon([iso(i, j), iso(i + 1, j), iso(i + 1, j + 1), iso(i, j + 1)], floor);
  const rift = riftsByTile().get(keyOf(i, j));
  if (world.vents.has(keyOf(i, j))) drawVent(i, j);
  else if (world.tiles[i][j] !== WATER && !isSoil(i, j) && !isPaved(i, j)) drawBarren(i, j);
  if (rift) for (const { x, y, kind } of rift) dot(x, y, kind === RIFT_SEAM ? riftSeam : kind === RIFT_DEEP ? riftDeep : hash(x, y, 91) < 0.4 ? riftRimDark : riftRim);
}

// A vent: an irregular crack about 19 x 9 pixels in the middle of its tile, its shape from noise fixed to the tile.
// `ventPixels` gives its pixels, each { dx, dy, inner } from the tile's middle on screen; the inner ones are the
// crack itself, which render.js fills with molten rock each frame.
export interface VentPixel {
  dx: number;
  dy: number;
  inner: boolean;
}
const ventShapes = new Map<string, VentPixel[]>();
export function ventPixels(i: number, j: number): VentPixel[] {
  const cacheKey = `${world.seed} ${keyOf(i, j)}`;
  let pixels = ventShapes.get(cacheKey);
  if (pixels) return pixels;
  pixels = [];
  for (let dy = -4; dy <= 4; dy++) for (let dx = -9; dx <= 9; dx++) {
    const reach = (dx / 9.2) ** 2 + (dy / 4.2) ** 2, noise = hash(i * 31 + dx, j * 17 + dy, 77);
    // A crack that runs along the length, ragged, inside a crust
    if (reach < 0.45 + noise * 0.3 && Math.abs(dy) <= 2 + noise * 1.5) pixels.push({ dx, dy, inner: true });
    else if (reach < 0.9 + noise * 0.3) pixels.push({ dx, dy, inner: false });
  }
  ventShapes.set(cacheKey, pixels);
  return pixels;
}
function drawVent(i: number, j: number): void {
  const [x, y] = iso(i + 0.5, j + 0.5);
  for (const { dx, dy, inner } of ventPixels(i, j)) dot(x + dx, y + dy, inner ? ventCrack : dy < 0 ? ventRimLight : ventRim);
}

// A fissure's pixels: along each of its lines a crack, widest in the middle and thinning to nothing at the ends, its
// width wandering with noise; a seam a pixel wide down its middle (RIFT_SEAM), the deep rift around it (RIFT_DEEP) and a
// raw edge (RIFT_RIM). Each { x, y, kind, along, tile } in the static buffer, `along` in pixels from the fissure's
// start for the glow that travels along it, `tile` the key of the tile the pixel lies on. Worked out once per fissure.
export const RIFT_RIM = 0, RIFT_DEEP = 1, RIFT_SEAM = 2;
export interface RiftPixel {
  x: number;
  y: number;
  kind: number;
  along: number;
  tile: TileKey;
}
const riftShapes = new Map<string, RiftPixel[]>();
const tileUnder = (x: number, y: number): Point => {
  const a = (x + 0.5 - OX) / HALF_W, b = (y + 0.5 - OY) / HALF_H;
  return [Math.floor((a + b) / 2), Math.floor((b - a) / 2)];
};
export function riftPixels(fissure: Fissure): RiftPixel[] {
  const cacheKey = `${world.seed} ${fissure.id} ${fissure.tiles[0]}`;
  let pixels = riftShapes.get(cacheKey);
  if (pixels) return pixels;
  const kinds = new Map<number, number>(), alongs = new Map<number, number>();
  fissure.lines.forEach((line, lineIndex) => {
    const points = line.map(([i, j]) => iso(i, j));
    const lengths = points.slice(1).map((point, k) => Math.hypot(point[0] - points[k][0], point[1] - points[k][1]));
    const total = lengths.reduce((sum, length) => sum + length, 0);
    // A branch is narrower, and starts where it leaves the main line
    const widest = lineIndex === 0 ? 3.2 : 2;
    let walked = 0;
    lengths.forEach((length, k) => {
      const [x0, y0] = points[k], [x1, y1] = points[k + 1];
      for (let step = 0; step <= length; step += 0.5) {
        const share = step / length, here = walked + step;
        // Jagged: the crack zigzags off the straight line, a few pixels either way, changing course every few pixels
        const lattice = here / 4, low = Math.floor(lattice), part = lattice - low;
        const zig = ((hash(low, fissure.id, 90 + lineIndex) * (1 - part) + hash(low + 1, fissure.id, 90 + lineIndex) * part) - 0.5) * 6;
        const normalX = -(y1 - y0) / length, normalY = (x1 - x0) / length, fade = Math.min(1, here / 4, (total - here) / 4);
        const x = x0 + (x1 - x0) * share + normalX * zig * fade, y = y0 + (y1 - y0) * share + normalY * zig * fade * 0.6;
        const taper = Math.min(1, here / 7, (total - here) / 7) * (lineIndex === 0 ? 1 : Math.min(1, (total - here) / 5 + 0.4));
        const width = Math.max(0, widest * taper * (0.65 + 0.7 * hash(Math.round(here), fissure.id, 93 + lineIndex)));
        const reach = Math.ceil(width + 2);
        for (let oy = -reach; oy <= reach; oy++) for (let ox = -reach; ox <= reach; ox++) {
          const px = Math.round(x + ox), py = Math.round(y + oy), away = Math.hypot(px - x, (py - y) * 1.6);
          const kind = away <= Math.min(1.1, width * 0.4) && width > 0.9 ? RIFT_SEAM : away <= width ? RIFT_DEEP : away <= width + 1.2 + hash(px, py, 92) * 0.8 ? RIFT_RIM : -1;
          if (kind < 0) continue;
          const at = py * SW + px;
          if (!kinds.has(at) || kinds.get(at)! < kind) { kinds.set(at, kind); alongs.set(at, (lineIndex === 0 ? 0 : 6) + here); }
        }
      }
      walked += length;
    });
  });
  pixels = [];
  for (const [at, kind] of kinds) {
    const x = at % SW, y = Math.floor(at / SW), [i, j] = tileUnder(x, y);
    // Only on the floor: rock beside it keeps its face
    if (i < 0 || j < 0 || i >= MAP || j >= MAP || world.tiles[i][j] === WALL) continue;
    pixels.push({ x, y, kind, along: alongs.get(at)!, tile: keyOf(i, j) });
  }
  riftShapes.set(cacheKey, pixels);
  return pixels;
}

// Every fissure's pixels by the tile they lie on, for drawing the floor tile by tile; worked out again when one opens
let riftTiles = new Map<TileKey, RiftPixel[]>(), riftTilesFor = '';
function riftsByTile(): Map<TileKey, RiftPixel[]> {
  const signature = `${world.seed} ${world.fissures.map(fissure => fissure.id).join(',')}`;
  if (signature === riftTilesFor) return riftTiles;
  riftTiles = new Map();
  for (const fissure of world.fissures) {
    for (const pixel of riftPixels(fissure)) {
      if (!riftTiles.has(pixel.tile)) riftTiles.set(pixel.tile, []);
      riftTiles.get(pixel.tile)!.push(pixel);
    }
  }
  riftTilesFor = signature;
  return riftTiles;
}

// Grit, sand and pebbles over the barren ground, so it looks it beside the dark soil, where things grow. Sand
// lies thicker in some stretches than in others (a slow noise fixed to the cave), and about one tile in nine has a
// small stone, lit on top and shaded below. All kept off soil and water, and stones away from the tile's edges, as
// a tile is repainted on its own when its grass changes.
const STONES = 0.11;
function drawBarren(i: number, j: number): void {
  const bare = (u: number, v: number): boolean => dry(u, v) && !(nearSoil(i, j) && soilness(u, v) >= SOIL_FADE);
  const sandy = hash(Math.floor(i / 3), Math.floor(j / 3), world.seed + 18) * 0.6 + hash(i, j, world.seed + 19) * 0.4;
  const specks = 3 + Math.floor(sandy * 6);
  for (let k = 0; k < specks; k++) {
    const u = i + 0.08 + hash(i, j, 300 + k) * 0.84, v = j + 0.08 + hash(i, j, 320 + k) * 0.84;
    if (bare(u, v)) dot(...iso(u, v), hash(i, j, 340 + k) < sandy ? sand : grit);
  }
  for (let k = 0; k < 2; k++) {
    if (hash(i, j, world.seed + 13 + k * 7) >= 0.35) continue;
    const u = i + 0.1 + hash(i, j, 14 + k * 7) * 0.8, v = j + 0.1 + hash(i, j, 15 + k * 7) * 0.8;
    if (bare(u, v)) dot(...iso(u, v), pebble);
  }
  if (hash(i, j, world.seed + 20) >= STONES) return;
  const u = i + 0.35 + hash(i, j, 21) * 0.3, v = j + 0.35 + hash(i, j, 22) * 0.3;
  if (!bare(u, v)) return;
  const [x, y] = iso(u, v), wide = hash(i, j, 23) < 0.5;
  // Two sizes: 3 x 2 and 4 x 3 pixels, with a dark line on the ground in front
  const width = wide ? 4 : 3;
  for (let dx = 0; dx < width; dx++) {
    dot(x + dx, y + 1, stoneShade);
    dot(x + dx, y, stoneBody);
    if (wide) dot(x + dx, y - 1, dx === 0 || dx === width - 1 ? stoneBody : stoneLit);
    else if (dx === 1) dot(x + dx, y - 1, stoneLit);
  }
  if (!wide) { dot(x, y, stoneLit); }
}

function drawSpire(i: number, j: number): void {
  const [x, y] = iso(i + 0.5, j + 0.5);
  const height = 12 + hash(i, j, world.seed + 16) * 20, width = 4 + hash(i, j, world.seed + 17) * 3;
  polygon([[x - width, y], [x + width, y], [x, y - height]], spireLight);
  polygon([[x, y], [x + width, y], [x, y - height]], spireDark);
}

// ---------- Ruins ----------
//
// The dwarves built in a dark, cool slate, set in courses, with hexagons for every opening: windows, doors, the
// stones of the streets, the section of the columns. All of it drawn flat and even, so the light shades it; the
// windows and doors are near black, so they stay black in any light.
const slateTop = rgb('#3a3e49'), slateLeft = rgb('#23262d'), slateRight = rgb('#2c3038'), slateTrim = rgb('#5d6371');
const slateCourse = rgb('#1a1c22'), opening = rgb('#08080c'), ruinInside = rgb('#1d1c22'), beamWood = rgb('#4a3424');
const rubbleLight = rgb('#5c616e'), rubbleDark = rgb('#2a2d35'), shellFloor = rgb('#3e3d45');
const paveColors = ['#4b4d57', '#45474f', '#52545d'].map(rgb), mortar = rgb('#26252b'), paveEdge = rgb('#5e606a');
const columnLight = rgb('#5a5f6c'), columnMid = rgb('#474b57'), columnDark = rgb('#30333c');

// Points on a building's faces: the face toward +i ('i') or +j ('j') of tile (i, j), `u` along it from 0 to 1 and
// `z` pixels up.
export const facePoint = (i: number, j: number, side: 'i' | 'j', u: number, z: number): Point =>
  side === 'j' ? iso(i + u, j + 1, z) : iso(i + 1, j + u, z);

// Openings on a face, as rows of pixels from the bottom up, each [from, to] across the opening's middle, sheared along
// the face, with a ring of trim round it. Windows are arrow slits, one pixel wide and seven high, their ring pointed at
// both ends (the first windows were hexagons seven wide, which made a house look like cheese). The door is a hexagon
// with a flat top and bottom (at this size a pointed one rounds into an oval).
const WINDOW_ROWS: [number, number][] = Array.from({ length: 7 }, (): [number, number] => [0, 0]);
// Doors are much bigger than the people who use them now: twice a person's height on a house, three times on a tower
// or a hall, as wide as the face of a tile allows
const HOUSE_DOOR: [number, number][] = [[-1, 1], [-2, 2], ...Array.from({ length: 10 }, (): [number, number] => [-3, 3]), [-2, 2], [-1, 1]];
const GREAT_DOOR: [number, number][] = [[-1, 1], [-2, 2], [-3, 3], ...Array.from({ length: 14 }, (): [number, number] => [-4, 4]), [-3, 3], [-2, 2], [-1, 1]];
export const doorRows = (ruin: Ruin): [number, number][] => (ruin.kind === 'house' ? HOUSE_DOOR : GREAT_DOOR);
// The pixels of an opening and of its ring of trim, in the static buffer
function openingPixels(i: number, j: number, side: 'i' | 'j', bottomZ: number, rows: [number, number][]): { x: number; y: number; open: boolean }[] {
  const [x0, y0] = facePoint(i, j, side, 0.5, bottomZ), slope = side === 'j' ? 0.5 : -0.5;
  const inside = (dx: number, row: number) => row >= 0 && row < rows.length && dx >= rows[row][0] && dx <= rows[row][1];
  const pixels: { x: number; y: number; open: boolean }[] = [];
  for (let row = -1; row <= rows.length; row++) for (let dx = -5; dx <= 5; dx++) {
    const open = inside(dx, row);
    const ring = !open && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => inside(dx + a, row + b));
    if (open || ring) pixels.push({ x: Math.round(x0) + dx, y: Math.round(y0 + dx * slope) - row, open });
  }
  return pixels;
}
function faceOpening(i: number, j: number, side: 'i' | 'j', bottomZ: number, rows: [number, number][], fill: Color, frame: Color): void {
  for (const { x, y, open } of openingPixels(i, j, side, bottomZ, rows)) dot(x, y, open ? fill : frame);
}

function line(from: Point, to: Point, color: Color): void {
  const steps = Math.max(Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1]), 1);
  for (let k = 0; k <= steps; k++) dot(from[0] + (to[0] - from[0]) * k / steps, from[1] + (to[1] - from[1]) * k / steps, color);
}

// A stretch of wall face, flat in its plane: `point(t, z)` gives the screen point `t` of the way along it (0 to 1) and
// `z` pixels up; `along0` and `along1` are where the stretch starts and ends along the whole wall, in tiles, so the
// courses and joints run on from one stretch and tile to the next. A darker plinth at its foot and, on a building
// still whole, a band of trim under its top.
function wallFace(point: (t: number, z: number) => Point, along0: number, along1: number, height: number, color: Color, cornice: boolean): void {
  if (height <= 0) return;
  polygon([point(0, height), point(1, height), point(1, 0), point(0, 0)], color);
  if (height > 6) polygon([point(0, 3), point(1, 3), point(1, 0), point(0, 0)], shade(color, 0.8));
  for (let z = 7; z < height - 1; z += 5) {
    line(point(0, z), point(1, z), slateCourse);
    const course = (z - 7) / 5;
    for (let joint = Math.ceil((along0 - course * 0.25) / 0.5) * 0.5 + course * 0.25; joint < along1; joint += 0.5) {
      const t = (joint - along0) / (along1 - along0);
      if (t <= 0 || t >= 1) continue;
      for (let dz = 1; dz < 5 && z + dz < height - 1; dz++) dot(...point(t, z + dz), slateCourse);
    }
  }
  if (cornice && height > 8) {
    polygon([point(0, height), point(1, height), point(1, height - 2), point(0, height - 2)], shade(slateTrim, 0.75));
  }
}

// A building drawn tile by tile as one: the rules see rock, of the heights of its walls (ruins.ts), but each tile
// draws its own share of the building, so the courses, trim and windows run on and nothing changes from tile to tile.
// A building still whole is solid, a flat roof behind a parapet; one without its roof, or only its foundations, is
// four thin walls round its floor, the walls' tops broken where they have fallen.
function drawRuinBlock(i: number, j: number, ruin: Ruin): void {
  if (ruin.kind === 'wall') drawCityWall(i, j, ruin);
  else if (ruin.state === 'intact') drawSolidRuin(i, j, ruin);
  else { drawRuinFloor(i, j, ruin); drawRuinWalls(i, j, ruin); }
  drawWindows(i, j, ruin);
  if (keyOf(i, j) === ruin.door && doorTop(ruin) >= doorRows(ruin).length + 4) {
    if (bricked(ruin)) drawBrickedDoor(i, j, ruin);
    else faceOpening(i, j, ruin.doorSide, 1, doorRows(ruin), opening, slateTrim);
  }
  drawScratches(i, j, ruin);
}

// A door bricked up from the outside: rough blocks of a paler, browner stone than the slate, laid in courses with
// staggered joints, plainly later work, and claw marks on them where something tried to get out
const brick = rgb('#4a463f'), brickDark = rgb('#3c3933'), brickMortar = rgb('#26241f');
function drawBrickedDoor(i: number, j: number, ruin: Ruin): void {
  const rows = doorRows(ruin), seed = world.seed;
  for (const { x, y, open } of openingPixels(i, j, ruin.doorSide, 1, rows)) {
    if (!open) { dot(x, y, slateTrim); continue; }
    const course = Math.floor((y + 1000) / 3), joint = (x + 1000 + (course % 2) * 2) % 4 === 0;
    const color = (y + 1000) % 3 === 0 || joint ? brickMortar : hash(Math.floor((x + 1000 + (course % 2) * 2) / 4), course, seed + 6810) < 0.4 ? brickDark : brick;
    dot(x, y, color);
  }
  const [x0, y0] = facePoint(i, j, ruin.doorSide, 0.5, 4);
  for (let claw = 0; claw < 3; claw++) line([x0 - 2 + claw * 2, y0 - 6], [x0 - 1 + claw * 2, y0 - 1], brickMortar);
}

// Claw marks on the façades, low down where something on four legs reaches: three or four strokes side by side, paler
// where they cut through the dark face, on one tile in six, never on a door
function drawScratches(i: number, j: number, ruin: Ruin): void {
  if (ruin.kind === 'wall' || ruin.state === 'shell' || keyOf(i, j) === ruin.door) return;
  const seed = world.seed;
  for (const side of ['i', 'j'] as const) {
    if (side === 'i' ? i !== ruin.i + ruin.length - 1 : j !== ruin.j + ruin.depth - 1) continue;
    if (hash(i * 2 + (side === 'i' ? 1 : 0), j, seed + 6820) > 0.17) continue;
    const along = side === 'i' ? j - ruin.j : i - ruin.i;
    const top = ruin.state === 'intact' ? fullHeight(ruin) : wallTop(ruin, side === 'i' ? 'front-i' : 'front-j', along + 0.5);
    if (top < 14) continue;
    const u = 0.25 + hash(i, j * 2, seed + 6821) * 0.5, z = 4 + Math.floor(hash(j, i, seed + 6822) * 5);
    const [x0, y0] = facePoint(i, j, side, u, z), strokes = 3 + (hash(i, j, seed + 6823) < 0.5 ? 1 : 0);
    const lean = hash(j, i * 3, seed + 6824) < 0.5 ? 1 : -1;
    for (let stroke = 0; stroke < strokes; stroke++) {
      const x = x0 + stroke * 2 - strokes;
      line([x, y0 - 6], [x + lean * 2, y0], slateTrim);
    }
  }
}

// The sealed pit on the avenue before a city's great hall: a round slab of dark stone in a ring of trim, an iron ring
// let into it riveted all round, a crack running out from its middle. Drawn by the frontmost of the four tiles round its
// middle, flat on the ground. (Inside the hall, where it was first, the hall's own walls hid it.)
function drawPit(ci: number, cj: number): void {
  const ring = (radius: number) => Array.from({ length: 12 }, (_, k): Point => iso(ci + radius * Math.cos(k * Math.PI / 6), cj + radius * Math.sin(k * Math.PI / 6)));
  polygon(ring(0.85), slateCourse);
  polygon(ring(0.78), slateTrim);
  polygon(ring(0.7), rgb('#2b2d34'));
  // An iron ring let into it, riveted all round, and an iron boss in the middle
  for (let k = 0; k < 48; k++) dot(...iso(ci + 0.45 * Math.cos(k * Math.PI / 24), cj + 0.45 * Math.sin(k * Math.PI / 24)), helmetIron);
  for (let k = 0; k < 8; k++) dot(...iso(ci + 0.45 * Math.cos(k * Math.PI / 4 + 0.4), cj + 0.45 * Math.sin(k * Math.PI / 4 + 0.4)), helmetRim);
  polygon(ring(0.12), helmetIron);
  dot(...iso(ci - 0.04, cj - 0.04), helmetRim);
  const crack: Point[] = [[ci + 0.05, cj + 0.1], [ci + 0.25, cj + 0.18], [ci + 0.35, cj + 0.38], [ci + 0.58, cj + 0.45]].map(([a, b]) => iso(a, b));
  for (let k = 0; k + 1 < crack.length; k++) line(crack[k], crack[k + 1], opening);
}
function drawWindows(i: number, j: number, ruin: Ruin): void {
  for (const window of ruinWindows(ruin)) {
    if (window.i === i && window.j === j) faceOpening(i, j, window.side, window.z - WINDOW_ROWS.length / 2, WINDOW_ROWS, opening, slateTrim);
  }
}
// How high the wall stands over a building's door
function doorTop(ruin: Ruin): number {
  const [i, j] = tileOf(ruin.door!), side = ruin.doorSide, along = side === 'i' ? j - ruin.j + 0.5 : i - ruin.i + 0.5;
  return ruin.state === 'intact' ? fullHeight(ruin) : wallTop(ruin, side === 'i' ? 'front-i' : 'front-j', along);
}

// The door of a building that can be entered: its tile is floor to the rules and drawn as floor, the walls on it
// over that, and the doorway a real opening: whatever lay there before the walls were drawn (the floor inside, the
// far wall, people in there) shows through it, framed in trim. Where the wall over it has fallen too low for a door
// there is a gap in the wall instead.
function drawRuinDoorway(i: number, j: number, ruin: Ruin): void {
  if (doorTop(ruin) < doorRows(ruin).length + 4 || ruin.state === 'shell') { drawRuinWalls(i, j, ruin, true); drawWindows(i, j, ruin); return; }
  const pixels = openingPixels(i, j, ruin.doorSide, 1, doorRows(ruin)), kept: number[][] = [];
  for (const { x, y, open } of pixels) {
    const index = y * SW + x;
    if (open && x >= clip.left && y >= clip.top && x < clip.right && y < clip.bottom) {
      kept.push([index, staticBuffer[index], depthBuffer[index], ownerOf[index], objectDepth[index]]);
    }
  }
  drawRuinWalls(i, j, ruin);
  drawWindows(i, j, ruin);
  for (const [index, color, depth, owner, object] of kept) {
    staticBuffer[index] = color; depthBuffer[index] = depth; ownerOf[index] = owner; objectDepth[index] = object;
  }
  for (const { x, y, open } of pixels) if (!open) dot(x, y, slateTrim);
}

function drawSolidRuin(i: number, j: number, ruin: Ruin): void {
  const { tiles, heights } = world, height = heights[i][j], key = keyOf(i, j);
  const inRuin = (a: number, b: number) => world.ruinAt.get(keyOf(a, b)) === world.ruinAt.get(key);
  const shows = (a: number, b: number) => !inRuin(a, b) && (tiles[a]?.[b] !== WALL || heights[a][b] < height);
  const building = ruin.kind !== 'wall';
  if (shows(i, j + 1)) wallFace((t, z) => iso(i + t, j + 1, z), i - ruin.i, i - ruin.i + 1, height, slateLeft, building);
  if (shows(i + 1, j)) wallFace((t, z) => iso(i + 1, j + t, z), j - ruin.j, j - ruin.j + 1, height, slateRight, building);
  polygon([iso(i, j, height), iso(i + 1, j, height), iso(i + 1, j + 1, height), iso(i, j + 1, height)], shade(slateTop, building ? 0.85 : 1));
  // The parapet round the roof, or the coping along the wall: a raised rim of trim where the building ends
  const rim = (from: Point, to: Point) => line(from, to, slateTrim);
  if (!inRuin(i, j + 1)) rim(iso(i, j + 1, height), iso(i + 1, j + 1, height));
  if (!inRuin(i + 1, j)) rim(iso(i + 1, j, height), iso(i + 1, j + 1, height));
  if (building && !inRuin(i, j - 1)) rim(iso(i, j, height + 1), iso(i + 1, j, height + 1));
  if (building && !inRuin(i - 1, j)) rim(iso(i, j, height + 1), iso(i, j + 1, height + 1));
  const merlon = (u0: number, v0: number, u1: number, v1: number) => {
    polygon([iso(u0, v1, height + 3), iso(u1, v1, height + 3), iso(u1, v1, height), iso(u0, v1, height)], slateLeft);
    polygon([iso(u1, v0, height + 3), iso(u1, v1, height + 3), iso(u1, v1, height), iso(u1, v0, height)], slateRight);
    polygon([iso(u0, v0, height + 3), iso(u1, v0, height + 3), iso(u1, v1, height + 3), iso(u0, v1, height + 3)], slateTrim);
  };
  // A tower keeps its battlements: merlons along its front edges
  if (ruin.kind === 'tower') {
    if (!inRuin(i, j + 1)) for (const u of [0.1, 0.6]) merlon(i + u, j + 0.8, i + u + 0.3, j + 1);
    if (!inRuin(i + 1, j)) for (const v of [0.1, 0.6]) merlon(i + 0.8, j + v, i + 1, j + v + 0.3);
  }
}

// The city's wall, a tile at a time, in four slices along the way it runs, each of its own height: whole, it stands
// at its full height with merlons on every other slice along both its sides (a parapet each side of the walk), and
// where the stretch beside it has fallen its end breaks off in a step or two, jagged. A stretch fallen to a stump has
// a ragged top, a few pixels up and down from slice to slice, with loose blocks lying on it, and rises toward a
// whole stretch beside it, as the stones came down in a slope. A corner, or a stretch alone, is one block.
const WALL_SLICES = 4;
function drawCityWall(i: number, j: number, ruin: Ruin): void {
  const seed = world.seed, full = fullHeight(ruin), stump = world.heights[i][j];
  const ruinAt = (a: number, b: number) => { const index = world.ruinAt.get(keyOf(a, b)); return index === undefined ? null : world.ruins[index]; };
  const standing = (a: number, b: number) => { const other = ruinAt(a, b); return other !== null && (other.kind === 'wall' || other.kind === 'tower'); };
  const whole = (a: number, b: number) => { const other = ruinAt(a, b); return other !== null && other.state !== 'shell' && (other.kind === 'tower' || other.kind === 'wall'); };
  const alongI = standing(i - 1, j) || standing(i + 1, j), alongJ = standing(i, j - 1) || standing(i, j + 1);
  const corner = alongI === alongJ, intact = ruin.state === 'intact';
  const slices = corner ? 1 : WALL_SLICES;
  const [bi, bj] = alongI ? [i - 1, j] : [i, j - 1], [ai, aj] = alongI ? [i + 1, j] : [i, j + 1];
  const wholeBefore = whole(bi, bj), wholeAfter = whole(ai, aj);
  const jitter = (k: number, salt: number, range: number) => Math.floor(hash(i * 4 + k, j, seed + salt) * range);
  const heights: number[] = [];
  for (let k = 0; k < slices; k++) {
    let height: number;
    if (intact) {
      height = full;
      if (!corner && !wholeAfter && k === slices - 1) height = full - 5 - jitter(k, 6960, 5);
      if (!corner && !wholeAfter && k === slices - 2) height = full - jitter(k, 6961, 3);
      if (!corner && !wholeBefore && k === 0) height = full - 5 - jitter(k, 6962, 5);
      if (!corner && !wholeBefore && k === 1) height = Math.min(height, full - jitter(k, 6963, 3));
    } else {
      height = stump - 1 + jitter(k, 6964, 4);
      const slope = Math.round(full * 0.6) + jitter(k, 6965, 3);
      if (!corner && wholeAfter && k === slices - 1) height = Math.max(height, slope);
      if (!corner && wholeAfter && k === slices - 2) height = Math.max(height, Math.round((stump + slope) / 2));
      if (!corner && wholeBefore && k === 0) height = Math.max(height, slope);
      if (!corner && wholeBefore && k === 1) height = Math.max(height, Math.round((stump + slope) / 2));
    }
    heights.push(Math.max(3, height));
  }
  heights.forEach((height, k) => {
    const [u0, u1, v0, v1] = corner ? [i, i + 1, j, j + 1]
      : alongI ? [i + k / slices, i + (k + 1) / slices, j, j + 1] : [i, i + 1, j + k / slices, j + (k + 1) / slices];
    const top = height === full;
    wallFace((t, z) => iso(u0 + t * (u1 - u0), v1, z), u0, u1, height, slateLeft, false);
    wallFace((t, z) => iso(u1, v0 + t * (v1 - v0), z), v0, v1, height, slateRight, false);
    polygon([iso(u0, v0, height), iso(u1, v0, height), iso(u1, v1, height), iso(u0, v1, height)], slateTop);
    if (top) {
      // The coping along the wall's sides, and the merlons on every other slice (on a corner, two along each edge)
      line(iso(u0, v1, height), iso(u1, v1, height), slateTrim);
      line(iso(u1, v0, height), iso(u1, v1, height), slateTrim);
      const merlon = (m0: number, n0: number, m1: number, n1: number) => {
        polygon([iso(m0, n1, height + 3), iso(m1, n1, height + 3), iso(m1, n1, height), iso(m0, n1, height)], slateLeft);
        polygon([iso(m1, n0, height + 3), iso(m1, n1, height + 3), iso(m1, n1, height), iso(m1, n0, height)], slateRight);
        polygon([iso(m0, n0, height + 3), iso(m1, n0, height + 3), iso(m1, n1, height + 3), iso(m0, n1, height + 3)], slateTrim);
      };
      for (const back of [true, false]) {
        if (corner) {
          for (const u of [0.1, 0.6]) merlon(i + u, back ? j : j + 0.78, i + u + 0.3, back ? j + 0.22 : j + 1);
          for (const v of [0.1, 0.6]) merlon(back ? i : i + 0.78, j + v, back ? i + 0.22 : i + 1, j + v + 0.3);
        } else if (k % 2 === 0) {
          if (alongI) merlon(u0 + 0.02, back ? j : j + 0.78, u1 - 0.02, back ? j + 0.22 : j + 1);
          else merlon(back ? i : i + 0.78, v0 + 0.02, back ? i + 0.22 : i + 1, v1 - 0.02);
        }
      }
    } else {
      // A broken top: cracks, and now and then a loose block left lying on it
      for (let crack = 0; crack < 2; crack++) {
        const [x, y] = iso(u0 + (u1 - u0) * hash(i * 4 + k, j + crack, seed + 6966), v0 + (v1 - v0) * hash(j * 4 + k, i + crack, seed + 6967), height);
        dot(x, y, rubbleDark);
      }
      if (hash(i * 4 + k, j, seed + 6968) < 0.4) {
        const cu = u0 + (u1 - u0) * 0.3, cv = v0 + (v1 - v0) * (0.2 + hash(i, j * 4 + k, seed + 6969) * 0.5), size = 0.16;
        polygon([iso(cu, cv + size, height + 2), iso(cu + size, cv + size, height + 2), iso(cu + size, cv + size, height), iso(cu, cv + size, height)], slateLeft);
        polygon([iso(cu + size, cv, height + 2), iso(cu + size, cv + size, height + 2), iso(cu + size, cv + size, height), iso(cu + size, cv, height)], slateRight);
        polygon([iso(cu, cv, height + 2), iso(cu + size, cv, height + 2), iso(cu + size, cv + size, height + 2), iso(cu, cv + size, height + 2)], rubbleLight);
      }
    }
  });
}

// One stretch of a thin wall, WALL_STEP long: its face toward the viewer (the façade on a front wall, the inside of a
// back one, in shadow), its broken end where the wall beyond it stands lower, and its top
function wallStretch(ruin: Ruin, side: WallSide, along: number): void {
  const height = wallTop(ruin, side, along), next = wallTop(ruin, side, along + WALL_STEP);
  const length = wallLength(ruin, side), last = along + WALL_STEP >= length - 1e-6;
  const lower = last ? 0 : next, thick = WALL_THICKNESS, inside = side.startsWith('back');
  if (side.endsWith('j')) {
    // Along i, at the back or front edge in j
    const v0 = side === 'back-j' ? ruin.j : ruin.j + ruin.depth - thick, v1 = v0 + thick;
    const u0 = ruin.i + along, u1 = u0 + WALL_STEP;
    wallFace((t, z) => iso(u0 + t * WALL_STEP, v1, z), along, along + WALL_STEP, height, inside ? shade(slateLeft, 0.7) : slateLeft, false);
    if (lower < height) polygon([iso(u1, v0, height), iso(u1, v1, height), iso(u1, v1, lower), iso(u1, v0, lower)], slateRight);
    polygon([iso(u0, v0, height), iso(u1, v0, height), iso(u1, v1, height), iso(u0, v1, height)], slateTop);
  } else {
    const u0 = side === 'back-i' ? ruin.i : ruin.i + ruin.length - thick, u1 = u0 + thick;
    const v0 = ruin.j + along, v1 = v0 + WALL_STEP;
    wallFace((t, z) => iso(u1, v0 + t * WALL_STEP, z), along, along + WALL_STEP, height, inside ? shade(slateRight, 0.7) : slateRight, false);
    if (lower < height) polygon([iso(u0, v1, height), iso(u1, v1, height), iso(u1, v1, lower), iso(u0, v1, lower)], slateLeft);
    polygon([iso(u0, v0, height), iso(u1, v0, height), iso(u1, v1, height), iso(u0, v1, height)], slateTop);
  }
}

// The floor inside: dark where the roof has fallen in, with its stones and now and then a beam; the old flagstones
// where only the foundations are left
function drawRuinFloor(i: number, j: number, ruin: Ruin): void {
  const seed = world.seed;
  polygon([iso(i, j), iso(i + 1, j), iso(i + 1, j + 1), iso(i, j + 1)], ruin.state === 'shell' ? shellFloor : ruinInside);
  for (let k = 0; k < 5; k++) {
    const [x, y] = iso(i + 0.15 + hash(i, j, seed + 6710 + k) * 0.7, j + 0.15 + hash(j, i, seed + 6720 + k) * 0.7);
    dot(x, y, k % 2 ? rubbleLight : rubbleDark); dot(x + 1, y, rubbleDark);
  }
  if (ruin.state === 'roofless' && hash(i, j, seed + 6730) < 0.3) {
    const along = hash(i, j, seed + 6731) < 0.5;
    line(along ? iso(i + 0.1, j + 0.3, 1) : iso(i + 0.3, j + 0.1, 1), along ? iso(i + 0.9, j + 0.6, 3) : iso(i + 0.6, j + 0.9, 3), beamWood);
  }
}

// The walls on a tile of a building without its roof, back to front, a stretch at a time; `gap` leaves out the façade
// with the door in it, where the door's tile is a way in and the wall over it has fallen
function drawRuinWalls(i: number, j: number, ruin: Ruin, gap = false): void {
  const a = i - ruin.i, b = j - ruin.j;
  for (const side of WALL_SIDES) {
    const onIt = side === 'back-i' ? a === 0 : side === 'back-j' ? b === 0 : side === 'front-i' ? a === ruin.length - 1 : b === ruin.depth - 1;
    if (!onIt || (gap && side === `front-${ruin.doorSide}`)) continue;
    const from = side.endsWith('i') ? b : a;
    for (let along = from; along < from + 1 - 1e-6; along += WALL_STEP) wallStretch(ruin, side, along);
  }
}

// Hexagonal paving: stones of a hexagonal grid on the floor, fixed to the cave, each its own shade, some gone. A stone
// is laid where its middle lies on a paved tile, so the paving's edge follows the stones rather than the tiles.
const HEX_SIZE = 0.3, SQRT3 = Math.sqrt(3);
const isPaved = (i: number, j: number): boolean => {
  if (i < 0 || j < 0 || i >= MAP || j >= MAP) return false;
  const code = world.paving[keyOf(i, j)];
  return code === PAVED || code === PAVED_DRUM;
};
function nearPaving(i: number, j: number): boolean {
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (isPaved(i + a, j + b)) return true;
  return false;
}
// The stone under the point (u, v), in tile coordinates: its cell and how far from its middle, 0 there and 1 at
// its edge
function hexCell(u: number, v: number): { q: number; r: number; middleU: number; middleV: number; edge: number } {
  const fq = (SQRT3 / 3 * u - v / 3) / HEX_SIZE, fr = (2 / 3 * v) / HEX_SIZE, fs = -fq - fr;
  let q = Math.round(fq), r = Math.round(fr);
  const s = Math.round(fs), dq = Math.abs(q - fq), dr = Math.abs(r - fr), ds = Math.abs(s - fs);
  if (dq > dr && dq > ds) q = -r - s; else if (dr > ds) r = -q - s;
  const middleU = HEX_SIZE * SQRT3 * (q + r / 2), middleV = HEX_SIZE * 1.5 * r;
  const du = u - middleU, dv = v - middleV, inner = HEX_SIZE * SQRT3 / 2;
  const edge = Math.max(Math.abs(du), Math.abs(du * 0.5 + dv * SQRT3 / 2), Math.abs(du * 0.5 - dv * SQRT3 / 2)) / inner;
  return { q, r, middleU, middleV, edge };
}
function drawPaving(i: number, j: number, floor: Color): void {
  const [left] = iso(i, j + 1), [right] = iso(i + 1, j), [, top] = iso(i, j), [, bottom] = iso(i + 1, j + 1);
  for (let y = Math.floor(top); y < Math.ceil(bottom); y++) for (let x = Math.floor(left); x < Math.ceil(right); x++) {
    const [u, v] = floorAt(x, y);
    if (Math.floor(u) !== i || Math.floor(v) !== j) continue;
    const { q, r, middleU, middleV, edge } = hexCell(u, v);
    const laid = isPaved(Math.floor(middleU), Math.floor(middleV)) && hash(q, r, world.seed + 6800) > 0.06;
    if (!laid) { dot(x, y, floor); continue; }
    if (edge > 0.82) { dot(x, y, mortar); continue; }
    const stone = paveColors[Math.floor(hash(q, r, world.seed + 6801) * paveColors.length)];
    // The back edge of each stone catches a little light, so the stones read as raised
    dot(x, y, edge > 0.62 && v < middleV - HEX_SIZE * 0.35 ? paveEdge : stone);
  }
}

// A drum of a fallen column lying on the paving: a short hexagonal log, its end toward the viewer
function drawDrum(i: number, j: number): void {
  const [x, y] = iso(i + 0.5, j + 0.5), flip = hash(i, j, world.seed + 6810) < 0.5 ? -1 : 1;
  for (let k = 0; k < 6; k++) {
    const bx = x + flip * (k - 3);
    dot(bx, y - 3, columnLight);
    dot(bx, y - 2, columnMid); dot(bx, y - 1, columnMid); dot(bx, y, columnDark);
  }
  const ex = x + flip * 3;
  polygon([[ex - 1, y - 3], [ex + 2, y - 3], [ex + 3, y - 1.5], [ex + 2, y + 1], [ex - 1, y + 1], [ex - 2, y - 1.5]], columnLight);
  dot(ex, y - 1, columnMid); dot(ex + 1, y - 1, columnMid);
}

// Fallen stones on the floor
function drawRubble(i: number, j: number): void {
  for (let k = 0; k < 3; k++) {
    const [x, y] = iso(i + 0.2 + hash(i, j, world.seed + 6820 + k) * 0.6, j + 0.2 + hash(j, i, world.seed + 6830 + k) * 0.6);
    const wide = 2 + Math.floor(hash(i, j, world.seed + 6840 + k) * 2);
    for (let dx = 0; dx < wide; dx++) { dot(x + dx, y, rubbleDark); dot(x + dx, y - 1, dx === 0 ? rubbleLight : columnMid); }
  }
}

// What lies about the ruins (ruins.ts): the dead in bleached bone, and splintered wood. Flat on the floor at depth 1,
// like a field, so people walk over it and the grass repainted around it leaves it alone. Bone is pale but not white,
// so it reads in the firelight without glowing.
const bone = rgb('#bdb6a2'), boneShade = rgb('#8a8474'), socket = rgb('#24211d');
const plank = rgb('#6b4b2e'), plankDark = rgb('#3f2c1b'), splinter = rgb('#9c7a4e');
const hoopIron = rgb('#6e6058'), helmetIron = rgb('#5d5a66'), helmetRim = rgb('#8e8b98');
const DEBRIS_COLORS: Record<string, Color> = { b: bone, d: boneShade, x: socket, i: helmetIron, r: helmetRim };
// Lying on its back, the skull at the left: ribs either side of the spine, an arm flung out, the legs apart
const SKELETON = [
  '..bbb.............',
  '.bbbbb..b.b.b.....',
  '.bxbxbddddddbbb...',
  '..bbb.d.b.b.b.bd..',
  '.......d.......d.d',
  '........d......d..d',
  '..............d....',
];
// A skull and a few long bones, scattered
const BONES = [
  '.bbb......d..',
  'bbbbb....b...',
  'bxbxb...b....',
  '.bbb...d...b.',
  '..........b..',
  '.dbbbbd..d...',
];
// A dwarf's helmet, fallen off beside its skull
const HELMET = ['.iii.', 'iiiii', 'rrrrr'];
function sprite(rows: string[], x: number, y: number, flip: boolean): void {
  const width = Math.max(...rows.map(row => row.length));
  rows.forEach((row, dy) => {
    for (let dx = 0; dx < row.length; dx++) {
      const color = DEBRIS_COLORS[row[dx]];
      if (color) dot(x + (flip ? width - 1 - dx : dx), y + dy, color);
    }
  });
}
// A plank lying along the floor, a pixel's light top over its dark edge, splintered at one end: its fibres stick out
// unevenly and paler where it broke
function brokenPlank(u: number, v: number, along: 'i' | 'j', length: number, seed: number): void {
  const [x0, y0] = iso(u, v), [x1, y1] = along === 'i' ? iso(u + length, v) : iso(u, v + length);
  const steps = Math.round(Math.abs(x1 - x0));
  for (let k = 0; k <= steps; k++) {
    const x = x0 + (x1 - x0) * k / steps, y = y0 + (y1 - y0) * k / steps;
    dot(x, y - 2, plank); dot(x, y - 1, plank); dot(x, y, plankDark);
  }
  const sx = Math.sign(x1 - x0), sy = (y1 - y0) / Math.max(1, Math.abs(x1 - x0));
  for (let fibre = 0; fibre < 3; fibre++) {
    const reach = 1 + Math.floor(hash(seed, fibre, 6870) * 3);
    for (let k = 1; k <= reach; k++) dot(x1 + sx * k, y1 + sy * k - 2 + fibre, fibre === 2 ? plankDark : splinter);
  }
}
// An ellipse lying flat on the floor, by its points: `gap` leaves a stretch of it out
function flatRing(x: number, y: number, radius: number, color: Color, gap: number): void {
  for (let step = 0; step < 32; step++) {
    const angle = step / 32 * Math.PI * 2;
    if (gap >= 0 && Math.abs(((angle - gap + Math.PI * 3) % (Math.PI * 2)) - Math.PI) < 0.6) continue;
    dot(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius / 2, color);
  }
}
function drawDebris(i: number, j: number, kind: DebrisKind): void {
  const seed = world.seed, flip = hash(i, j, seed + 6850) < 0.5;
  const u = i + 0.3 + hash(i, j, seed + 6851) * 0.4, v = j + 0.3 + hash(j, i, seed + 6852) * 0.4;
  const [x, y] = iso(u, v);
  if (kind === 'skeleton' || kind === 'helmeted') {
    sprite(SKELETON, Math.round(x) - 9, Math.round(y) - 3, flip);
    if (kind === 'helmeted') sprite(HELMET, Math.round(x) + (flip ? 10 : -15), Math.round(y) - 3, false);
  }
  if (kind === 'bones') sprite(BONES, Math.round(x) - 6, Math.round(y) - 3, flip);
  if (kind === 'planks') {
    // Two or three planks from a roof or a door, broken and fallen across each other
    const count = 2 + Math.floor(hash(i, j, seed + 6853) * 2);
    for (let k = 0; k < count; k++) {
      const along = (k + (flip ? 1 : 0)) % 2 ? 'i' : 'j';
      const length = 0.6 + hash(i + k, j, seed + 6854) * 0.35;
      const offset = (hash(i, j + k, seed + 6855) - 0.5) * 0.4;
      brokenPlank(along === 'i' ? u - length / 2 : u + offset, along === 'i' ? v + offset : v - length / 2, along, length, i * 7 + j + k);
    }
  }
  if (kind === 'barrel') {
    // Staved in: its hoops lying in the dirt and its staves scattered over them
    flatRing(x, y, 3.5, hoopIron, -1);
    flatRing(x + (flip ? -5 : 5), y + 2, 2.5, hoopIron, hash(i, j, seed + 6856) * 6);
    for (let k = 0; k < 3; k++) {
      const along = k % 2 ? 'i' : 'j';
      brokenPlank(u - 0.2 + k * 0.12, v - 0.15 + hash(i, j + k, seed + 6857) * 0.3, along, 0.22, i + j * 5 + k);
    }
  }
  if (kind === 'merlon') {
    // A merlon fallen off the wall, lying askew in the rubble
    const size = 0.2, tilt = flip ? 0.05 : -0.05;
    polygon([iso(u, v + size, 3), iso(u + size, v + size + tilt, 3), iso(u + size, v + size + tilt, 0), iso(u, v + size, 0)], slateLeft);
    polygon([iso(u + size, v + tilt, 3), iso(u + size, v + size + tilt, 3), iso(u + size, v + size + tilt, 0), iso(u + size, v + tilt, 0)], slateRight);
    polygon([iso(u, v, 3), iso(u + size, v + tilt, 3), iso(u + size, v + size + tilt, 3), iso(u, v + size, 3)], slateTrim);
  }
  if (kind === 'wheel') {
    // A cart's wheel fallen flat, a stretch of its rim gone, a spoke or two with it
    const gap = hash(i, j, seed + 6858) * Math.PI * 2;
    flatRing(x, y, 6, plank, gap);
    flatRing(x, y + 1, 6, plankDark, gap);
    for (let spoke = 0; spoke < 6; spoke++) {
      const angle = spoke / 6 * Math.PI * 2 + 0.3;
      if (Math.abs(((angle - gap + Math.PI * 3) % (Math.PI * 2)) - Math.PI) < 0.7) continue;
      line([x, y], [x + Math.cos(angle) * 5, y + Math.sin(angle) * 2.5], plank);
    }
    dot(x, y, plankDark); dot(x + 1, y, plankDark);
  }
}

// A column of hexagonal section on a plinth, under a capital; a broken one is a stump with a jagged top
function drawColumn(i: number, j: number, state: ColumnKind): void {
  if (state === 'statue' || state === 'toppled') { drawStatue(i, j, state === 'toppled'); return; }
  const [x, y] = iso(i + 0.5, j + 0.5), seed = world.seed;
  const height = state === 'standing' ? 28 + Math.floor(hash(i, j, seed + 6900) * 5) : 7 + Math.floor(hash(i, j, seed + 6901) * 6);
  const plinth = (cy: number, half: number, color: Color) => polygon([[x - half, cy], [x - half / 2, cy - 2], [x + half / 2, cy - 2], [x + half, cy], [x + half / 2, cy + 2], [x - half / 2, cy + 2]], color);
  plinth(y, 6, columnDark);
  plinth(y - 2, 5, columnMid);
  for (let dx = -3; dx <= 2; dx++) {
    const color = dx < -1 ? columnDark : dx < 1 ? columnMid : columnLight;
    const jag = state === 'broken' ? Math.floor(hash(i + dx, j, seed + 6902) * 4) : 0;
    for (let h = 2; h < height - jag; h++) dot(x + dx, y - h - Math.abs(dx + 0.5) * 0.3, color);
  }
  if (state === 'standing') {
    plinth(y - height, 5, columnMid);
    plinth(y - height - 2, 6, columnLight);
    dot(x - 1, y - height - 2, slateTrim); dot(x, y - height - 2, slateTrim);
  }
}

// A block on the ground from (i0, j0) to (i1, j1) and z0 to z1: its two faces toward the viewer and its top
function block(i0: number, j0: number, i1: number, j1: number, z0: number, z1: number, top: Color, left: Color, right: Color): void {
  polygon([iso(i0, j1, z1), iso(i1, j1, z1), iso(i1, j1, z0), iso(i0, j1, z0)], left);
  polygon([iso(i1, j0, z1), iso(i1, j1, z1), iso(i1, j1, z0), iso(i1, j0, z0)], right);
  polygon([iso(i0, j0, z1), iso(i1, j0, z1), iso(i1, j1, z1), iso(i0, j1, z1)], top);
}

// A dwarf in stone, 15 x 25, from the stump of its neck down to its boots: shoulders broader than the plinth, a pale
// beard in a wedge down its chest, arms at its sides parted from the body by a dark line (O), both hands (H) on the
// haft of an axe held head down before it (A), a robe flaring at the hem. D, M and L are the stone in shadow, half
// lit and lit (left to right, as everything is lit from the right here), B the beard. Every one has lost its head.
const STATUE = [
  '......D.L......',
  '......DML......',
  '.....DDMLL.....',
  '..DDDDDMLLLLL..',
  '.DDDDMMMMMLLLL.',
  'DDDDMBBBBBMLLLL',
  'DDDOMBBBBBMOLLL',
  'DDDOMBBBBBMOLLL',
  'DDDOMMBBBMMOLLL',
  'DDDOMMBBBMMOLLL',
  '.DDOMMMBMMMOLL.',
  '.DDOMMMBMMMOLL.',
  '..DDHHHAHHHLL..',
  '...DMMMAMMML...',
  '...DMMMAMMML...',
  '...DMMMAMMML...',
  '...DMMMAMMML...',
  '..DDMMMAMMMLL..',
  '..DDMAAAAAMLL..',
  '..DDAAAAAAALL..',
  '..DDMAAAAAMLL..',
  '..DDDMMAMMLLL..',
  '.DDDDDMMMLLLLL.',
  '.DDD.......LLL.',
  '.OOO.......OOO.',
];
const statueBeard = rgb('#666b79'), statueIron = rgb('#252830');
const STATUE_PLINTH = 8;
// A statue of a dwarf on a plinth; toppled, only the plinth with its boots and the hem of its robe on it, and the
// rest lying broken on the ground in front
function drawStatue(i: number, j: number, toppled: boolean): void {
  const seed = world.seed;
  block(i + 0.1, j + 0.1, i + 0.9, j + 0.9, 0, 2, columnMid, columnDark, columnLight);
  block(i + 0.18, j + 0.18, i + 0.82, j + 0.82, 0, STATUE_PLINTH, columnMid, columnDark, columnLight);
  line(iso(i + 0.18, j + 0.82, STATUE_PLINTH), iso(i + 0.82, j + 0.82, STATUE_PLINTH), slateTrim);
  line(iso(i + 0.82, j + 0.18, STATUE_PLINTH), iso(i + 0.82, j + 0.82, STATUE_PLINTH), slateTrim);
  const [x, y] = iso(i + 0.5, j + 0.5, STATUE_PLINTH + 1);
  const colors: Record<string, Color> = { D: columnDark, M: columnMid, L: columnLight, B: statueBeard, H: statueBeard, A: statueIron, O: slateCourse };
  const from = toppled ? STATUE.length - 4 - Math.floor(hash(i, j, seed + 6750) * 3) : 0;
  STATUE.forEach((row, r) => {
    if (r < from) return;
    for (let c = 0; c < row.length; c++) {
      if (row[c] === '.') continue;
      // A toppled one broke off raggedly
      if (toppled && r === from && hash(i * 13 + c, j, seed + 6751) < 0.5) continue;
      dot(x - 7 + c, y - STATUE.length + r, colors[row[c]]);
    }
  });
  if (!toppled) return;
  // What fell: the body lying along the ground before it, and pieces of it
  const flip = hash(i, j, seed + 6752) < 0.5;
  const [a0, b0] = flip ? [i + 0.55, j + 0.95] : [i + 0.95, j + 0.55];
  if (flip) block(a0, b0, a0 + 0.35, b0 + 0.55, 0, 4, columnMid, columnDark, columnLight);
  else block(a0, b0, a0 + 0.55, b0 + 0.35, 0, 4, columnMid, columnDark, columnLight);
  for (let piece = 0; piece < 3; piece++) {
    const u = i + 0.1 + hash(i + piece, j, seed + 6753) * 0.9, v = j + 0.85 + hash(i, j + piece, seed + 6754) * 0.3;
    const [pu, pv] = piece % 2 ? [v, u] : [u, v];
    block(pu, pv, pu + 0.12, pv + 0.12, 0, 2, columnMid, columnDark, columnLight);
  }
}

// Steps up to a hall's door: three slabs over the tile, rising toward the hall
function drawStairs(i: number, j: number, toward: 'i' | 'j'): void {
  for (let step = 0; step < 3; step++) {
    const short = 1 - step / 3, z = 2 * (step + 1);
    if (toward === 'i') block(i, j, i + short, j + 1, 0, z, columnMid, columnDark, shade(columnMid, 0.8));
    else block(i, j, i + 1, j + short, 0, z, columnMid, columnDark, shade(columnMid, 0.8));
    const edge = toward === 'i' ? [iso(i + short, j, z), iso(i + short, j + 1, z)] as const : [iso(i, j + short, z), iso(i + 1, j + short, z)] as const;
    line(edge[0], edge[1], columnLight);
  }
}

// The city's gate: a screen of stone over the front of the opening in the wall, taller than the wall, with a high
// pointed arch through it, its jambs a fifth of a tile thick. Thin (GATE_DEPTH), so the way through shows past the
// jamb; a tile deep, the inside of the jamb filled the arch and it looked bricked up. Drawn in strips across its
// face, as polygons fill only convex shapes.
const GATE_TOP = 46, GATE_SPRINGS = 20, GATE_PEAK = 34, GATE_JAMB = 0.2, GATE_DEPTH = 0.4;
function drawGate(gate: Gate): void {
  const { j, width } = gate, front = gate.i + 1, i = front - GATE_DEPTH;
  const underside = (t: number): number => {
    if (t < GATE_JAMB || t > width - GATE_JAMB) return 0;
    const s = (t - GATE_JAMB) / (width - 2 * GATE_JAMB);
    // Pointed: two arcs meeting at the top
    return GATE_SPRINGS + (GATE_PEAK - GATE_SPRINGS) * Math.sqrt(1 - (1 - 2 * Math.min(s, 1 - s)) ** 2);
  };
  // The inside of the right jamb, seen through the arch, in shadow
  polygon([iso(i, j + GATE_JAMB, GATE_SPRINGS), iso(front, j + GATE_JAMB, GATE_SPRINGS), iso(front, j + GATE_JAMB, 0), iso(i, j + GATE_JAMB, 0)], slateLeft);
  line(iso(i, j + GATE_JAMB, 10), iso(front, j + GATE_JAMB, 10), slateCourse);
  const strips = width * HALF_W * 2;
  for (let n = 0; n < strips; n++) {
    const t0 = n / strips * width, t1 = (n + 1) / strips * width, low = Math.min(underside(t0), underside(t1));
    polygon([iso(front, j + t0, GATE_TOP), iso(front, j + t1, GATE_TOP), iso(front, j + t1, low), iso(front, j + t0, low)], slateRight);
    if (low > 0) dot(...iso(front, j + (t0 + t1) / 2, low + 1), slateTrim);
  }
  // Courses across its face, a band of trim under the top, a keystone
  for (let z = 8; z < GATE_TOP - 4; z += 8) {
    for (let n = 0; n < strips; n++) {
      const t = (n + 0.5) / strips * width;
      if (underside(t) < z) dot(...iso(front, j + t, z), slateCourse);
    }
  }
  line(iso(front, j, GATE_TOP - 4), iso(front, j + width, GATE_TOP - 4), slateTrim);
  const [kx, ky] = iso(front, j + width / 2, GATE_PEAK);
  for (let dy = 0; dy < 5; dy++) for (let dx = -1; dx <= 1; dx++) dot(kx + dx, ky - dy, dy === 4 ? slateTrim : columnMid);
  polygon([iso(i, j, GATE_TOP), iso(front, j, GATE_TOP), iso(front, j + width, GATE_TOP), iso(i, j + width, GATE_TOP)], slateTop);
  line(iso(front, j, GATE_TOP), iso(front, j + width, GATE_TOP), slateTrim);
  // Merlons along it
  for (let m = 0; m < width * 2; m += 2) {
    const n0 = j + m * 0.5 + 0.08, n1 = n0 + 0.4;
    block(front - 0.25, n0, front, n1, GATE_TOP, GATE_TOP + 4, slateTrim, slateLeft, slateRight);
  }
}

// A buttress against a hall's façade, on the floor tile before it: two stepped piers with sloping tops, between its
// windows. On the hall's tiles that have no window, away from its door and its corners, where the wall still stands
// tall enough to need one.
function drawButtress(i: number, j: number): void {
  for (const side of ['front-i', 'front-j'] as const) {
    const [wi, wj] = side === 'front-i' ? [i - 1, j] : [i, j - 1];
    const index = world.ruinAt.get(keyOf(wi, wj));
    if (index === undefined) continue;
    const ruin = world.ruins[index];
    if (ruin.kind !== 'hall' || ruin.state === 'shell') continue;
    const along = side === 'front-i' ? j - ruin.j : i - ruin.i, length = wallLength(ruin, side);
    if (side === 'front-i' ? wi !== ruin.i + ruin.length - 1 : wj !== ruin.j + ruin.depth - 1) continue;
    if (along % 2 || along < 1 || along >= length - 1) continue;
    const height = wallTop(ruin, side, along + 0.5) - 6;
    if (height < 16) continue;
    const face = side === 'front-i' ? i : j, middle = along + 0.5 + (side === 'front-i' ? ruin.j : ruin.i);
    const at = (out: number, across: number, z: number): Point => side === 'front-i' ? iso(face + out, middle + across, z) : iso(middle + across, face + out, z);
    const [frontColor, sideColor] = side === 'front-i' ? [slateRight, slateLeft] : [slateLeft, slateRight];
    const pier = (out: number, half: number, high: number, low: number) => {
      polygon([at(0, half, high), at(out, half, low), at(out, half, 0), at(0, half, 0)], sideColor);
      polygon([at(out, -half, low), at(out, half, low), at(out, half, 0), at(out, -half, 0)], frontColor);
      polygon([at(0, -half, high), at(out, -half, low), at(out, half, low), at(0, half, high)], slateTop);
      line(at(out, -half, low), at(out, half, low), slateTrim);
    };
    pier(0.2, 0.15, height, height - 5);
    pier(0.38, 0.17, Math.round(height * 0.5), Math.round(height * 0.5) - 5);
  }
}

// A campground over 3 x 2 tiles (or 2 x 3, turned): three small tents (CAMP_TENTS, mirrored when turned), each of one of four kinds, so no two camps look
// alike, with a dark door at the end that faces open ground. Whether someone lives in one shows by the candle in its
// door, drawn each frame (render.js), which takes the door's shape from campTentDoor.
// A ridge tent of canvas, a wall tent (low walls under a pitched roof), a round tent of patched hides and a lean-to,
// a tarp on poles sloping from a high back to the ground, open at its end.
export const TENT_MODELS = ['ridge', 'wall', 'hide', 'lean'] as const;
export type TentModel = typeof TENT_MODELS[number];
// Chosen by the tent's place, not stored, so a loaded game, a redraw and the candles all agree
export const campTentModel = (i: number, j: number, k: number): TentModel => TENT_MODELS[Math.floor(hash(i * 3 + k, j, 4100) * TENT_MODELS.length)];
const CAMP_RIDGE = 13, WALL_HEIGHT = 5, WALL_PEAK = 12, HIDE_HEIGHT = 11, LEAN_HEIGHT = 12;
const hideColors = ['#6b5040', '#5e4a3c', '#74563e'].map(rgb), hidePatch = rgb('#8a6c4e'), hideStitch = rgb('#a88a64');
// A point on a small tent: `along` its ridge from the back end, `across` it from the far side, `up` in pixels
// A small tent where it stands: its corner in the cave (ci, cj), its i and j extent, and whether its ridge runs along j
export interface PlacedTent {
  ci: number;
  cj: number;
  length: number;
  depth: number;
  alongJ: boolean;
}
// A point on a small tent as campTentPoint gives it, for one tent
type TentPoint = (along: number, across: number, up?: number) => Point;
function campTentPoint(tent: PlacedTent, along: number, across: number, up = 0): Point {
  return tent.alongJ ? iso(tent.ci + across, tent.cj + along, up) : iso(tent.ci + along, tent.cj + across, up);
}
const tentLength = (tent: PlacedTent): number => (tent.alongJ ? tent.depth : tent.length), tentWidth = (tent: PlacedTent): number => (tent.alongJ ? tent.length : tent.depth);
// The round tent's cross-section: a half ellipse over its width, sampled from the far side to the near side
const HIDE_STEPS = 8;
const hideProfile = (width: number): Point[] => Array.from({ length: HIDE_STEPS + 1 }, (_, n): Point => {
  const t = n / HIDE_STEPS;
  return [t * width, HIDE_HEIGHT * Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2))];
});
// The door in the near end, as a convex outline in cave pixels: it starts and ends on the ground
export function campTentDoor(tent: PlacedTent, model: TentModel): Point[] {
  const length = tentLength(tent), width = tentWidth(tent);
  const at = (across: number, up: number): Point => campTentPoint(tent, length, across, up);
  if (model === 'wall') return [at(width * 0.3, 0), at(width * 0.3, WALL_HEIGHT + 1), at(width / 2, WALL_PEAK * 0.72), at(width * 0.7, WALL_HEIGHT + 1), at(width * 0.7, 0)];
  if (model === 'hide') return [at(width * 0.3, 0), at(width * 0.3, HIDE_HEIGHT * 0.45), at(width * 0.42, HIDE_HEIGHT * 0.66), at(width * 0.58, HIDE_HEIGHT * 0.66), at(width * 0.7, HIDE_HEIGHT * 0.45), at(width * 0.7, 0)];
  if (model === 'lean') return [at(width * 0.1, 0), at(width * 0.1, LEAN_HEIGHT * 0.78), at(width * 0.78, 0)];
  return [at(width * 0.28, 0), at(width / 2, CAMP_RIDGE * 0.62), at(width * 0.72, 0)];
}
function drawCampground(i: number, j: number, campground: Campground): void {
  const variant = campground.variant;
  const tents = campTentsOf(campground).map((place, k) => ({ ...place, k, ci: i + place.i, cj: j + place.j }));
  // Back to front, so a tent further back never covers one in front of it (each tent's i and j extent are
  // `length` and `depth` whichever way it is turned)
  tents.sort((a, b) => (a.ci + a.length / 2 + a.cj + a.depth / 2) - (b.ci + b.length / 2 + b.cj + b.depth / 2));
  for (const tent of tents) {
    const model = campTentModel(i, j, tent.k);
    const color = model === 'hide' ? hideColors[(variant + tent.k) % hideColors.length] : canvasColors[(variant + tent.k) % canvasColors.length];
    const at: TentPoint = (along, across, up) => campTentPoint(tent, along, across, up);
    const length = tentLength(tent), width = tentWidth(tent), door = campTentDoor(tent, model);
    if (model === 'ridge') drawRidgeTent(at, length, width, color);
    if (model === 'wall') drawWallTent(at, length, width, color);
    if (model === 'hide') drawHideTent(at, length, width, color, hash(tent.ci * 7, tent.cj * 7, 4101));
    if (model === 'lean') drawLeanTo(at, length, width, color);
    polygon(door, shade(color, model === 'lean' ? 0.3 : 0.42));
  }
}
function drawRidgeTent(at: TentPoint, length: number, width: number, color: Color): void {
  const middle = width / 2;
  polygon([at(0, 0), at(length, 0), at(length, middle, CAMP_RIDGE), at(0, middle, CAMP_RIDGE)], shade(color, 0.8));
  polygon([at(0, middle, CAMP_RIDGE), at(length, middle, CAMP_RIDGE), at(length, width), at(0, width)], color);
  // A seam down the near slope, where the canvas panels meet
  for (let t = 0.15; t < 1; t += 0.08) dot(...at(length / 2, middle + t * middle, CAMP_RIDGE * (1 - t)), shade(color, 0.85));
  polygon([at(length, 0), at(length, middle, CAMP_RIDGE), at(length, width)], shade(color, 1.12));
  // Tent poles poking out above the ridge at both ends
  for (const end of [0, length]) {
    const [x, y] = at(end, middle, CAMP_RIDGE);
    dot(x, y - 1, logDark); dot(x, y - 2, logDark);
  }
}
function drawWallTent(at: TentPoint, length: number, width: number, color: Color): void {
  const middle = width / 2, eave = 0.07;
  polygon([at(0, 0, WALL_HEIGHT), at(length, 0, WALL_HEIGHT), at(length, middle, WALL_PEAK), at(0, middle, WALL_PEAK)], shade(color, 0.78));
  polygon([at(0, width, 0), at(length, width, 0), at(length, width, WALL_HEIGHT), at(0, width, WALL_HEIGHT)], shade(color, 0.9));
  // The roof is a fly over the walls, overhanging them a little, with a darker hem where it ends
  polygon([at(0, middle, WALL_PEAK), at(length, middle, WALL_PEAK), at(length, width + eave, WALL_HEIGHT - 1), at(0, width + eave, WALL_HEIGHT - 1)], shade(color, 1.04));
  for (let t = 0; t <= 1; t += 0.05) dot(...at(t * length, width + eave, WALL_HEIGHT - 1), shade(color, 0.72));
  polygon([at(length, 0, 0), at(length, 0, WALL_HEIGHT), at(length, middle, WALL_PEAK), at(length, width, WALL_HEIGHT), at(length, width, 0)], shade(color, 1.15));
  // The ridge pole showing at the front, and a guy line from the corner of the fly down to a peg
  const [x, y] = at(length, middle, WALL_PEAK);
  dot(x, y - 1, logDark);
  const [cornerX, cornerY] = at(length, width + eave, WALL_HEIGHT - 1), [pegX, pegY] = at(length + 0.05, width + 0.12, 0);
  for (let t = 0; t <= 1; t += 0.15) dot(cornerX + (pegX - cornerX) * t, cornerY + (pegY - cornerY) * t, logDark);
}
function drawHideTent(at: TentPoint, length: number, width: number, color: Color, seed: number): void {
  const profile = hideProfile(width), half = HIDE_STEPS / 2;
  for (let n = 0; n < HIDE_STEPS; n++) {
    const [a0, z0] = profile[n], [a1, z1] = profile[n + 1];
    // Darker away from the viewer, lightest on the shoulder of the near side
    const light = n < half ? 0.74 + 0.04 * n : 1.06 - 0.05 * Math.abs(n - half - 1);
    polygon([at(0, a0, z0), at(length, a0, z0), at(length, a1, z1), at(0, a1, z1)], shade(color, light));
  }
  // Hides sewn together: a patch of a paler one or two on the near side, stitched round
  const patches = 1 + Math.floor(seed * 2);
  for (let p = 0; p < patches; p++) {
    const along = length * (0.18 + 0.5 * ((seed * (p + 3) * 7.31) % 1)), step = half + 1 + p;
    const [a0, z0] = profile[step], [a1, z1] = profile[step + 1];
    const corners = [at(along, a0, z0), at(along + 0.26, a0, z0), at(along + 0.26, a1, z1), at(along, a1, z1)];
    polygon(corners, hidePatch);
    for (const [x, y] of corners) dot(x, y, hideStitch);
  }
  polygon(profile.map(([across, up]) => at(length, across, up)), shade(color, 1.12));
  // A seam over the top, and the frame's poles crossing above it at the door
  for (let t = 0.1; t < 1; t += 0.12) dot(...at(t * length, width / 2, HIDE_HEIGHT), shade(color, 0.7));
  const [x, y] = at(length, width / 2, HIDE_HEIGHT);
  dot(x - 1, y - 1, logDark); dot(x + 1, y - 1, logDark); dot(x - 2, y - 2, logDark); dot(x + 2, y - 2, logDark);
}
function drawLeanTo(at: TentPoint, length: number, width: number, color: Color): void {
  // The tarp, sagging a little between its poles, then the open end with the dark inside
  polygon([at(0, 0, LEAN_HEIGHT), at(length, 0, LEAN_HEIGHT), at(length, width, 0), at(0, width, 0)], color);
  for (let t = 0.12; t < 1; t += 0.1) dot(...at(length / 2, t * width, LEAN_HEIGHT * (1 - t) - 1), shade(color, 0.86));
  polygon([at(length, 0, 0), at(length, 0, LEAN_HEIGHT), at(length, width, 0)], shade(color, 0.55));
  // The ridge pole along the high edge, standing on a post at each end and poking out past them
  for (let t = -0.04; t <= 1.04; t += 0.04) dot(...at(t * length, 0, LEAN_HEIGHT + 1), log);
  // (the back post is behind the tarp but for its top)
  for (let up = 0; up <= LEAN_HEIGHT + 2; up++) dot(...at(length, 0, up), logDark);
  for (let up = LEAN_HEIGHT + 1; up <= LEAN_HEIGHT + 2; up++) dot(...at(0, 0, up), logDark);
}

// A stockpile: a dark bed with a post at each corner and a pennant on the back one, green for stalks and pale
// brown for potatoes, so what it takes shows even when it is empty. Stalks lie on it in bundles, stacked like logs
// in a triangle of 5, 4, 3, 2 and 1; potatoes in a heap of 3 x 3, 2 x 2 and 2; bottom first and back to front, so
// how full it is shows at a glance. (Until December 2026 these were two buildings, woodpile and larder.)
const pileGround = rgb('#33291f'), bundleShadow = rgb('#1f3a26');
const PILE_EDGE = 0.15, PILE_INNER = PILE_SIZE - 2 * PILE_EDGE, BUNDLE_LENGTH = 1.1, BUNDLE_SPACING = 0.27, LAYER_HEIGHT = 3;
// Where each bundle lies: across the bed (in tiles from its back edge) and its layer
const pileSlots = [5, 4, 3, 2, 1].flatMap((count, layer) =>
  Array.from({ length: count }, (_, k) => [PILE_INNER / 2 + (k - (count - 1) / 2) * BUNDLE_SPACING, layer])).slice(0, PILE_HOLDS);

const pennantColors = {
  stalks: [rgb('#5aaa5e'), rgb('#3f8a4c')], potatoes: [rgb('#d8c4a0'), rgb('#a89c88')], iron: [rgb('#9a96a2'), rgb('#625e6a')],
  coal: [rgb('#4a4650'), rgb('#26222a')],
  swords: [rgb('#c8d4e4'), rgb('#7a8aa0')], tools: [rgb('#d0904a'), rgb('#8a5a2a')],
};
function drawStockpile(i: number, j: number, pile: Pile): void {
  const bi = i + PILE_EDGE, bj = j + PILE_EDGE;
  polygon([iso(bi, bj), iso(bi + PILE_INNER, bj), iso(bi + PILE_INNER, bj + PILE_INNER), iso(bi, bj + PILE_INNER)], pileGround);
  const post = (a: number, b: number, height = 6): void => { const [x, y] = iso(bi + a, bj + b); for (let h = 0; h < height; h++) dot(x, y - h, h === height - 1 ? log : logDark); };
  post(0, 0, 11); post(PILE_INNER, 0); post(0, PILE_INNER);
  // The pennant, flying from the top of the back post
  const [px, py] = iso(bi, bj), [light, dark] = pennantColors[pile.holds];
  for (let k = 0; k < 4; k++) for (let h = 0; h <= (3 - k) >> 1; h++) dot(px + 1 + k, py - 10 + h + (k >> 1), k === 3 || h ? dark : light);
  // What lies on it: the kind it holds, or while it is cleared, what is left of the old one
  const kind = GOODS.find(other => pile[other] > 0) ?? pile.holds;
  if (kind === 'stalks') drawBundles(bi, bj, pile.stalks);
  else if (kind === 'swords') drawSwords(bi, bj, pile.swords);
  else heap(bi, bj, pile[kind], kind === 'potatoes' ? drawPotato : kind === 'iron' ? drawIngot : kind === 'coal' ? drawCoalLump : drawTool);
  post(PILE_INNER, PILE_INNER);
}

function drawBundles(bi: number, bj: number, stalks: number): void {
  const start = (PILE_INNER - BUNDLE_LENGTH) / 2;
  for (const [across, layer] of pileSlots.slice(0, stalks)) {
    // A bundle lies along i: a dark underside, a lighter top, and the buds at its front end
    const z = layer * LAYER_HEIGHT + 1;
    const [x0, y0] = iso(bi + start, bj + across, z), [x1, y1] = iso(bi + start + BUNDLE_LENGTH, bj + across, z);
    const steps = Math.round(Math.abs(x1 - x0));
    for (let t = 0; t <= steps; t++) {
      const x = x0 + (x1 - x0) * t / steps, y = y0 + (y1 - y0) * t / steps;
      dot(x, y + 1, bundleShadow); dot(x, y, stalkColors[0]);
      dot(x, y - 1, t === steps ? ripeBud : t === steps - 1 ? ripeBudShadow : stalkColors[t % 4 === 1 ? 2 : 1]);
    }
  }
}

// A field: dark, dug soil in furrows along i. The crop on it is drawn each frame (drawCrop), as it grows.
const soil = rgb('#3a2b20'), furrow = rgb('#2a1f17'), ridgeOfSoil = rgb('#4a3829');
const FIELD_EDGE = 0.1, FURROWS = 5;
function drawField(i: number, j: number): void {
  const fi = i + FIELD_EDGE, fj = j + FIELD_EDGE, inner = FIELD_SIZE - 2 * FIELD_EDGE;
  polygon([iso(fi, fj), iso(fi + inner, fj), iso(fi + inner, fj + inner), iso(fi, fj + inner)], soil);
  for (let k = 0; k < FURROWS; k++) {
    const b = fj + (k + 0.5) * inner / FURROWS;
    const [x0, y0] = iso(fi + 0.05, b), [x1, y1] = iso(fi + inner - 0.05, b);
    const steps = Math.round(Math.abs(x1 - x0));
    for (let t = 0; t <= steps; t++) {
      const x = x0 + (x1 - x0) * t / steps, y = y0 + (y1 - y0) * t / steps;
      dot(x, y, ridgeOfSoil); dot(x, y + 1, furrow);
    }
  }
}

// Where the plants stand on a field: on every other furrow, three to a row
export const cropSpots = [1, 3].flatMap(k => [0.25, 0.5, 0.75].map(along => [FIELD_EDGE + along * (FIELD_SIZE - 2 * FIELD_EDGE), FIELD_EDGE + (k + 0.5) * (FIELD_SIZE - 2 * FIELD_EDGE) / FURROWS]))
  .concat([[FIELD_EDGE + 0.375 * (FIELD_SIZE - 2 * FIELD_EDGE), FIELD_EDGE + 4.5 * (FIELD_SIZE - 2 * FIELD_EDGE) / FURROWS], [FIELD_EDGE + 0.625 * (FIELD_SIZE - 2 * FIELD_EDGE), FIELD_EDGE + 4.5 * (FIELD_SIZE - 2 * FIELD_EDGE) / FURROWS]]);
// Potatoes heaped on a stockpile
const potatoDark = rgb('#645a4a');
export const potatoLight = rgb('#a89c88');
const POTATO_SPACING = 0.36, POTATO_HEIGHT = 3;
const potatoSlots = [
  ...[-1, 0, 1].flatMap(a => [-1, 0, 1].map(b => [a, b, 0])),
  ...[-0.5, 0.5].flatMap(a => [-0.5, 0.5].map(b => [a, b, 1])),
  [-0.25, 0, 2], [0.25, 0, 2],
];
// Potatoes, iron bars or tools, heaped 3 x 3, 2 x 2 and 2 like potatoes; draw(x, y) draws one at its foot
function heap(bi: number, bj: number, count: number, draw: (x: number, y: number) => void): void {
  const middle = PILE_INNER / 2;
  // Back to front within each layer, bottom layer first
  const shown = potatoSlots.slice(0, count).sort((p, q) => p[2] - q[2] || (p[0] + p[1]) - (q[0] + q[1]));
  for (const [a, b, layer] of shown) draw(...iso(bi + middle + a * POTATO_SPACING, bj + middle + b * POTATO_SPACING, layer * POTATO_HEIGHT + 1));
}
function drawPotato(x: number, y: number): void {
  dot(x - 1, y, potatoDark); dot(x, y, potatoDark); dot(x + 1, y, potatoDark);
  dot(x - 1, y - 1, potatoLight); dot(x, y - 1, potatoLight); dot(x + 1, y - 1, potatoDark);
}
// An iron bar: dark sides, a lighter top
const ironDark = rgb('#3d3a44'), ironMid = rgb('#625e6a'), ironLight = rgb('#9a96a2');
function drawIngot(x: number, y: number): void {
  for (let dx = -1; dx <= 2; dx++) dot(x + dx, y, dx === 2 ? ironDark : ironMid);
  for (let dx = -1; dx <= 1; dx++) dot(x + dx, y - 1, ironLight);
}
// A lump of coal: black, with a glint of sheen on top
function drawCoalLump(x: number, y: number): void {
  dot(x - 1, y, coalBlack); dot(x, y, coalBlack); dot(x + 1, y, coalBlack);
  dot(x - 1, y - 1, coalDark); dot(x, y - 1, coalSheen); dot(x + 1, y - 1, coalDark);
}
// A hammer lying on its side: a wooden handle, an iron head
const handle = rgb('#8a6a42');
function drawTool(x: number, y: number): void {
  dot(x - 1, y, handle); dot(x, y, handle); dot(x + 1, y - 1, handle);
  dot(x + 1, y - 2, ironLight); dot(x + 2, y - 2, ironMid); dot(x + 2, y - 1, ironDark);
}
// Swords laid side by side along i, in layers like bundles: a bright blade, a dark guard and a wooden grip
const blade = rgb('#c8d4e4'), bladeShade = rgb('#7a8aa0');
function drawSwords(bi: number, bj: number, swords: number): void {
  const start = (PILE_INNER - BUNDLE_LENGTH) / 2;
  for (const [across, layer] of pileSlots.slice(0, swords)) {
    const z = layer * LAYER_HEIGHT + 1;
    const [x0, y0] = iso(bi + start, bj + across, z), [x1, y1] = iso(bi + start + BUNDLE_LENGTH, bj + across, z);
    const steps = Math.round(Math.abs(x1 - x0));
    for (let t = 0; t <= steps; t++) {
      const x = x0 + (x1 - x0) * t / steps, y = y0 + (y1 - y0) * t / steps;
      if (t < 3) { dot(x, y, handle); continue; }
      if (t === 3) { dot(x, y, ironDark); dot(x, y - 1, ironDark); dot(x, y + 1, ironDark); continue; }
      dot(x, y, blade); dot(x, y + 1, bladeShade);
    }
  }
}

// A mine: a shaft framed in timber cribbing, dropping into the dark, under a windlass on two braced posts, with the
// spoil heap beside it at the left and what it dug waiting at the front corner. The rope, the bucket and the
// windlass's crank are drawn each frame (drawMineWork in render.js), as they move while the crew works, and so is the
// lantern on the back post, lit only then. MINE_SHAFT is the geometry both share, in tiles from the mine's corner and
// pixels up.
const shaftDark = rgb('#120e10'), oreLump = rgb('#7a4a32'), oreLumpLight = rgb('#a8643e');
const shaftWall = rgb('#4a3f36'), shaftWallDeep = rgb('#2c2520'), cribLight = rgb('#7a5a3a'), lanternFrame = rgb('#2a2620');
export const MINE_SHAFT = { a: 0.42, b: 0.42, n: 0.92, rim: 3, inset: 0.13, top: 12 };
// Whether a cave pixel lies in the shaft's open mouth, and how far in from its back walls (in tiles): the walls
// show at the back and the rest is dark
export function inShaftMouth(i: number, j: number, x: number, y: number): number {
  const { a, b, n, rim, inset } = MINE_SHAFT;
  const across = (x + 0.5 - OX) / HALF_W, down = (y + 0.5 + rim - OY) / HALF_H;
  const ti = (down + across) / 2 - i - a - inset, tj = (down - across) / 2 - j - b - inset, size = n - 2 * inset;
  return ti >= 0 && tj >= 0 && ti <= size && tj <= size ? Math.min(ti, tj) : -1;
}
function drawMine(i: number, j: number, mine: Mine): void {
  const { a, b, n, rim, inset, top } = MINE_SHAFT;
  const a0 = i + a, b0 = j + b, middle = b0 + n / 2;
  // The spoil heap: rubble brought up, in a low mound at the left corner, lit from the top left
  const [hx, hy] = iso(i + 0.42, j + 1.62);
  for (let dy = -5; dy <= 0; dy++) for (let dx = -7; dx <= 7; dx++) {
    if ((dx / 7) ** 2 + ((dy + 0.5) / 5.5) ** 2 > 1) continue;
    const noise = hash(i * 31 + dx, j * 17 + dy, 4200);
    dot(hx + dx, hy + dy, noise < 0.12 ? stoneLit : dx + dy * 1.4 < -3 ? stoneLit : dx - dy > 6 ? stoneShade : noise > 0.85 ? stoneShade : stoneBody);
  }
  // A post with a strut braced against it from outside, each a pair of pixels wide
  const post = (pi: number, pj: number, height: number): void => { const [x, y] = iso(pi, pj); for (let h = 0; h < height; h++) { dot(x, y - h, logDark); dot(x + 1, y - h, h % 5 === 2 ? logDark : log); } };
  const strut = (from: [number, number, number], to: [number, number, number]): void => {
    const [x0, y0] = iso(...from), [x1, y1] = iso(...to), steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0));
    for (let t = 0; t <= steps; t++) dot(x0 + (x1 - x0) * t / steps, y0 + (y1 - y0) * t / steps, logDark);
  };
  // The back post (behind the shaft), its strut, and the lantern hanging from an arm off it
  strut([a0 - 0.4, middle, 0], [a0 - 0.06, middle, top - 2]);
  post(a0 - 0.06, middle, top + 2);
  const [px, py] = iso(a0 - 0.06, middle, top - 1);
  for (let dx = -3; dx <= 0; dx++) dot(px + dx, py, logDark);
  dot(px - 3, py + 1, lanternFrame); dot(px - 4, py + 2, lanternFrame); dot(px - 2, py + 2, lanternFrame); dot(px - 3, py + 3, lanternFrame); dot(px - 3, py + 2, rgb('#4a3a28'));
  // The collar: logs laid round the shaft, their top as a rim, two courses showing on the near sides
  const corner = (u: number, v: number, z: number): Point => iso(a0 + u, b0 + v, z);
  polygon([corner(0, 0, rim), corner(n, 0, rim), corner(n, n, rim), corner(0, n, rim)], log);
  polygon([corner(0, n, 0), corner(n, n, 0), corner(n, n, rim), corner(0, n, rim)], logDark);
  polygon([corner(n, 0, 0), corner(n, n, 0), corner(n, n, rim), corner(n, 0, rim)], shade(logDark, 0.8));
  for (let t = 0.04; t < 1; t += 0.06) { dot(...corner(t * n, n, rim), cribLight); dot(...corner(n, t * n, rim), cribLight); dot(...corner(t * n, n, 1.5), shade(logDark, 0.7)); dot(...corner(n, t * n, 1.5), shade(logDark, 0.6)); }
  // Log ends at the near corners
  for (const [u, v] of [[0, n], [n, n], [n, 0]]) { dot(...corner(u, v, 2), cribLight); dot(...corner(u, v, 0.6), cribLight); }
  // The mouth: rock walls at the back going down into the dark, dithered
  const mouth = [corner(inset, inset, rim), corner(n - inset, inset, rim), corner(n - inset, n - inset, rim), corner(inset, n - inset, rim)];
  const xs = mouth.map(([x]) => x), ys = mouth.map(([, y]) => y);
  for (let y = Math.floor(Math.min(...ys)); y <= Math.ceil(Math.max(...ys)); y++) for (let x = Math.floor(Math.min(...xs)); x <= Math.ceil(Math.max(...xs)); x++) {
    const inward = inShaftMouth(i, j, x, y);
    if (inward < 0) continue;
    const deep = inward * 2 * HALF_H + BAYER[(y & 3) * 4 + (x & 3)] * 2.2;
    dot(x, y, deep < 1.4 ? shaftWall : deep < 3.2 ? shaftWallDeep : shaftDark);
  }
  // The front post and its strut, in front of the shaft; the windlass's drum lies between the posts
  post(a0 + n + 0.06, middle, top + 2);
  strut([a0 + n + 0.4, middle, 0], [a0 + n + 0.06, middle, top - 2]);
  const [xa, ya] = iso(a0 - 0.06, middle, top), [xb, yb] = iso(a0 + n + 0.06, middle, top), steps = Math.round(Math.abs(xb - xa));
  for (let t = 0; t <= steps; t++) {
    const x = xa + (xb - xa) * t / steps, y = ya + (yb - ya) * t / steps;
    dot(x, y - 1, cribLight); dot(x, y, t % 2 ? rgb('#a8906a') : rgb('#7a6a4a')); dot(x, y + 1, logDark);
  }
  // The ore at the front corner, as much as waits there
  const coal = mine.yields === 'coal', lumps = Math.min(mine[mine.yields], MINE_HOLDS);
  for (let k = 0; k < lumps; k++) {
    const layer = k < 6 ? 0 : k < 9 ? 1 : 2, place = k < 6 ? k : k < 9 ? k - 6 : 0;
    const [x, y] = iso(i + MINE_SIZE - 0.35 - (place % 3) * 0.22, j + MINE_SIZE - 0.35 - Math.floor(place / 3) * 0.22, layer * 2);
    dot(x - 1, y, coal ? coalBlack : oreLump); dot(x, y, coal ? coalBlack : oreLump); dot(x, y - 1, coal ? coalSheen : oreLumpLight);
  }
}

// Planks, for the smithy's hut and the trading post's counter
const plankTop = rgb('#7a5a3a'), plankLeft = rgb('#5c3a22'), plankRight = rgb('#4a2e1c');

// A forge has two models. Burning coal it is a smithy: a hut of planks under a roof of boards, a stone chimney at its
// back, the hearth's opening in its left face (dark here: render.ts lights it while there is coal), an anvil in front.
// Over a magma vent it is no building at all: the crack stays open, the trench is its hearth, and beside it stand an
// anvil on a block of stone, a rack of tongs and hammers and a quench barrel.
const forgeTop = rgb('#5a5560'), forgeLeft = rgb('#3e3a44'), forgeRight = rgb('#2e2b34'), hearthDark = rgb('#1a1210');
const roofFront = rgb('#4a3424'), roofBack = rgb('#5e4430'), roofBoard = rgb('#33241a'), barrelWood = rgb('#6b4b2e'), barrelHoop = rgb('#3d3a44'), quench = rgb('#1c2a30');
const COAL_ANVIL = (i: number, j: number): [number, number] => [i + 1.6, j + 1.55];
const HUT_EDGE = 0.15, HUT_SIZE = 1.2, HUT_WALL = 11, HUT_RIDGE = 19, HUT_CHIMNEY = 27, HUT_EAVES = 0.1;
// The hearth's opening, in the hut's left face (render.ts draws its glow there)
export const forgeHearth = (i: number, j: number): [number, number] => [i + HUT_EDGE + 0.6, j + HUT_EDGE + HUT_SIZE];
export const forgeChimney = (i: number, j: number): [number, number, number] => [i + HUT_EDGE + 0.32, j + HUT_EDGE + 0.32, HUT_CHIMNEY];
// Where a forge's anvil stands: before the hut, or beside the vent on the tile across from it
export function forgeAnvil(i: number, j: number, forge: Forge): [number, number] {
  const vent = forge.vent ? ventUnder({ i, j, length: FORGE_SIZE, depth: FORGE_SIZE }) : null;
  if (vent === null) return COAL_ANVIL(i, j);
  const [vi, vj] = tileOf(vent), oi = 2 * i + 1 - vi, oj = 2 * j + 1 - vj;
  return [vi + 0.5 + (oi - vi) * 0.85, vj + 0.5 + (oj - vj) * 0.85];
}
function stoneBlock(u: number, v: number, size: number, height: number, z = 0): void {
  polygon([iso(u, v + size, z + height), iso(u + size, v + size, z + height), iso(u + size, v + size, z), iso(u, v + size, z)], forgeLeft);
  polygon([iso(u + size, v, z + height), iso(u + size, v + size, z + height), iso(u + size, v + size, z), iso(u + size, v, z)], forgeRight);
  polygon([iso(u, v, z + height), iso(u + size, v, z + height), iso(u + size, v + size, z + height), iso(u, v + size, z + height)], forgeTop);
}
function drawAnvil(a: number, b: number, z = 0): void {
  const [ax, ay] = iso(a, b, z);
  for (let dx = -2; dx <= 2; dx++) dot(ax + dx, ay - 4, ironLight);
  for (let dx = -2; dx <= 3; dx++) dot(ax + dx, ay - 3, ironMid);
  dot(ax, ay - 2, ironDark); dot(ax, ay - 1, ironDark);
  for (let dx = -1; dx <= 1; dx++) dot(ax + dx, ay, ironDark);
}
function drawForge(i: number, j: number, forge: Forge): void {
  if (forge.vent) drawVentForge(i, j, forge);
  else drawCoalForge(i, j);
}
function drawCoalForge(i: number, j: number): void {
  const a0 = i + HUT_EDGE, b0 = j + HUT_EDGE, n = HUT_SIZE, h = HUT_WALL, mid = b0 + n / 2, e = HUT_EAVES;
  // The back slope of the roof, seen over the ridge
  polygon([iso(a0 - e, b0 - e, h - 1), iso(a0 + n + e, b0 - e, h - 1), iso(a0 + n + e, mid, HUT_RIDGE), iso(a0 - e, mid, HUT_RIDGE)], roofBack);
  // The chimney at the back corner, through the back slope
  const [ca, cb] = forgeChimney(i, j);
  stoneBlock(ca - 0.17, cb - 0.17, 0.34, HUT_CHIMNEY);
  // The walls: planks, a seam every few pixels
  polygon([iso(a0 + n, b0, h), iso(a0 + n, b0 + n, h), iso(a0 + n, b0 + n, 0), iso(a0 + n, b0, 0)], plankRight);
  polygon([iso(a0 + n, b0, h), iso(a0 + n, mid, HUT_RIDGE), iso(a0 + n, b0 + n, h)], plankRight);
  polygon([iso(a0, b0 + n, h), iso(a0 + n, b0 + n, h), iso(a0 + n, b0 + n, 0), iso(a0, b0 + n, 0)], plankLeft);
  for (const z of [4, 8]) {
    const [x0, y0] = iso(a0, b0 + n, z), [x1] = iso(a0 + n, b0 + n, z);
    for (let x = Math.ceil(x0); x < x1; x++) dot(x, y0 + (x - x0) / 2, logDark);
    const [x2, y2] = iso(a0 + n, b0 + n, z), [x3] = iso(a0 + n, b0, z);
    for (let x = Math.ceil(x2); x < x3; x++) dot(x, y2 - (x - x2) / 2, roofBoard);
  }
  // The hearth's opening: a dark arch, lit each frame while the forge has coal
  const [hx, hy] = iso(...forgeHearth(i, j), 0);
  for (let dx = -2; dx <= 2; dx++) for (let dz = 1; dz <= 6 - (Math.abs(dx) === 2 ? 1 : 0); dz++) dot(hx + dx, hy + dx / 2 - dz, hearthDark);
  // The front slope of the roof, its boards running down it
  polygon([iso(a0 - e, mid, HUT_RIDGE), iso(a0 + n + e, mid, HUT_RIDGE), iso(a0 + n + e, b0 + n + e, h - 1), iso(a0 - e, b0 + n + e, h - 1)], roofFront);
  for (let k = 1; k < 6; k++) {
    const u = a0 - e + (n + 2 * e) * k / 6, [x0, y0] = iso(u, mid, HUT_RIDGE), [x1, y1] = iso(u, b0 + n + e, h - 1), steps = Math.round(Math.abs(y1 - y0) + Math.abs(x1 - x0));
    for (let t = 0; t <= steps; t++) dot(x0 + (x1 - x0) * t / steps, y0 + (y1 - y0) * t / steps, roofBoard);
  }
  drawAnvil(...COAL_ANVIL(i, j));
}
// Two posts and a bar with tongs and hammers hanging from it, at (a, b), running along a
function drawToolRack(a: number, b: number): void {
  const [x0, y0] = iso(a - 0.25, b), [x1, y1] = iso(a + 0.25, b);
  for (let z = 0; z < 12; z++) { dot(x0, y0 - z, z % 5 === 2 ? logDark : log); dot(x1, y1 - z, z % 5 === 2 ? logDark : log); }
  const steps = Math.round(x1 - x0);
  for (let t = 0; t <= steps; t++) dot(x0 + t, y0 + (y1 - y0) * t / steps - 11, plankTop);
  // Hanging from the bar: tongs, a hammer, tongs
  for (const [t, kind] of [[0.25, 'tongs'], [0.5, 'hammer'], [0.75, 'tongs']] as const) {
    const x = Math.round(x0 + (x1 - x0) * t), y = Math.round(y0 + (y1 - y0) * t) - 10;
    if (kind === 'hammer') { for (let k = 0; k < 4; k++) dot(x, y + k, log); dot(x - 1, y + 4, ironMid); dot(x, y + 4, ironLight); dot(x + 1, y + 4, ironMid); }
    else for (let k = 0; k < 5; k++) { dot(x - (k > 2 ? 1 : 0), y + k, ironDark); dot(x + (k > 2 ? 1 : 0), y + k, k < 2 ? ironMid : ironDark); }
  }
}
// A barrel of water to quench the iron in: staves lit on the left, shaded on the right, two hoops, dark water in its rim
function drawQuenchBarrel(a: number, b: number): void {
  const [x, y] = iso(a, b);
  for (let dx = -2; dx <= 2; dx++) for (let dy = 0; dy < 6; dy++) {
    if (Math.abs(dx) === 2 && (dy === 0 || dy === 5)) continue;
    dot(x + dx, y - dy, dy === 1 || dy === 4 ? barrelHoop : dx > 0 ? logDark : barrelWood);
  }
  for (let dx = -1; dx <= 1; dx++) { dot(x + dx, y - 7, logDark); dot(x + dx, y - 6, quench); }
  dot(x - 2, y - 6, barrelWood); dot(x + 2, y - 6, logDark);
}
function drawVentForge(i: number, j: number, forge: Forge): void {
  const vent = ventUnder({ i, j, length: FORGE_SIZE, depth: FORGE_SIZE });
  const [vi, vj] = vent === null ? [i, j] : tileOf(vent), oi = 2 * i + 1 - vi, oj = 2 * j + 1 - vj;
  const [aa, ab] = forgeAnvil(i, j, forge);
  // Back to front, so nothing in front is covered by what stands behind it
  const pieces: [number, () => void][] = [
    [vi + oj, () => drawToolRack(vi + 0.5, oj + 0.5)],
    [oi + vj, () => drawQuenchBarrel(oi + 0.5, vj + 0.5)],
    [aa + ab - 1, () => { stoneBlock(aa - 0.13, ab - 0.13, 0.26, 3); drawAnvil(aa, ab, 3); }],
  ];
  for (const [, draw] of pieces.sort((p, q) => p[0] - q[0])) draw();
}

// A trading post: a counter of planks with goods on it, under an awning striped red and cream on four poles,
// sloping down towards the front, with a fringe along its front edges
const awningRed = rgb('#9a3a2c'), awningCream = rgb('#d8c8a0'), crate = rgb('#8a6a42'), crateDark = rgb('#5c4428');
const POST_EDGE = 0.25, POST_INNER = POST_SIZE - 2 * POST_EDGE, COUNTER_HEIGHT = 6, AWNING_BACK = 19, AWNING_DROP = 3, STRIPES = 6;
function drawPost(i: number, j: number): void {
  const a0 = i + POST_EDGE, b0 = j + POST_EDGE, n = POST_INNER, h = COUNTER_HEIGHT;
  const pole = (a: number, b: number, from: number): void => { const [x, y] = iso(a0 + a, b0 + b); const top = AWNING_BACK - AWNING_DROP * (a + b) / n; for (let z = from; z < top; z++) dot(x, y - z, z % 6 === 3 ? logDark : log); };
  pole(0, 0, h); pole(n, 0, h); pole(0, n, h);
  // The counter
  polygon([iso(a0, b0 + n, h), iso(a0 + n, b0 + n, h), iso(a0 + n, b0 + n, 0), iso(a0, b0 + n, 0)], plankLeft);
  polygon([iso(a0 + n, b0, h), iso(a0 + n, b0 + n, h), iso(a0 + n, b0 + n, 0), iso(a0 + n, b0, 0)], plankRight);
  polygon([iso(a0, b0, h), iso(a0 + n, b0, h), iso(a0 + n, b0 + n, h), iso(a0, b0 + n, h)], plankTop);
  for (let k = 1; k < 3; k++) {
    const [x0, y0] = iso(a0, b0 + n, h * k / 3), [x1] = iso(a0 + n, b0 + n, h * k / 3);
    for (let x = Math.ceil(x0); x < x1; x++) dot(x, y0 + (x - x0) / 2, plankRight);
  }
  // Goods: a crate and two sacks
  const [cx, cy] = iso(a0 + n * 0.3, b0 + n * 0.35, h);
  for (let dx = -2; dx <= 2; dx++) for (let dy = -4; dy <= 0; dy++) dot(cx + dx, cy + dy, dy === -4 || dx === 2 ? crateDark : crate);
  for (const [u, v] of [[0.7, 0.5], [0.55, 0.75]]) {
    const [sx, sy] = iso(a0 + n * u, b0 + n * v, h);
    for (const [dx, dy, color] of [[-1, 0, sackShade], [0, 0, sackShade], [1, 0, sackShade], [-1, -1, sackBody], [0, -1, sackBody], [1, -1, sackShade], [0, -2, sackBody]] satisfies [number, number, Color][]) dot(sx + dx, sy + dy, color);
  }
  pole(n, n, 0);
  // The awning, a little wider than the poles, in stripes running down its slope
  const over = 0.12, z = (u: number, v: number): number => AWNING_BACK - AWNING_DROP * ((u - a0) + (v - b0)) / n;
  const u0 = a0 - over, u1 = a0 + n + over, v0 = b0 - over, v1 = b0 + n + over;
  for (let k = 0; k < STRIPES; k++) {
    const ua = u0 + (u1 - u0) * k / STRIPES, ub = u0 + (u1 - u0) * (k + 1) / STRIPES;
    polygon([iso(ua, v0, z(ua, v0)), iso(ub, v0, z(ub, v0)), iso(ub, v1, z(ub, v1)), iso(ua, v1, z(ua, v1))], k % 2 ? awningCream : awningRed);
  }
  // The fringe: scallops hanging from both front edges
  const fringe = (fromU: number, fromV: number, toU: number, toV: number): void => {
    const [x0] = iso(fromU, fromV), [x1] = iso(toU, toV), steps = Math.round(Math.abs(x1 - x0));
    for (let t = 0; t <= steps; t++) {
      const u = fromU + (toU - fromU) * t / steps, v = fromV + (toV - fromV) * t / steps, [x, y] = iso(u, v, z(u, v));
      const stripe = Math.min(STRIPES - 1, Math.floor((u - u0) / (u1 - u0) * STRIPES));
      dot(x, y + 1, shade(stripe % 2 ? awningCream : awningRed, 0.8));
      if (t % 3 === 1) dot(x, y + 2, shade(stripe % 2 ? awningCream : awningRed, 0.7));
    }
  };
  fringe(u0, v1, u1, v1);
  fringe(u1, v0, u1, v1);
}

function drawFirePit(i: number, j: number): void {
  const [x, y] = iso(i + 0.5, j + 0.5);
  for (let k = 0; k < 8; k++) {
    const angle = k / 8 * Math.PI * 2;
    dot(x + Math.cos(angle) * 6, y + Math.sin(angle) * 3, pitStone);
  }
  for (let k = -4; k <= 4; k++) {
    dot(x + k, y + Math.abs(k) / 3, logDark);
    dot(x + k, y - Math.abs(k) / 3 - 1, log);
  }
}

// An iron brazier: a wide bowl on three legs, with coal heaped in it. Its glow and flames are drawn each frame
// (render.js), so the bowl stays the same whether it burns or not.
export const BRAZIER_BOWL = 7;  // how high the bowl's rim stands, in pixels: the flames start there
// Blackened iron, darker than the floor even in its own glow, so the bowl stands out against the lit ground
const brazierIron = rgb('#1c1a20'), brazierEdge = rgb('#4a4652'), brazierRim = rgb('#7a7682');
function drawBrazier(i: number, j: number): void {
  const [x, y] = iso(i + 0.5, j + 0.5);
  // The legs: back one first, then the two in front, splayed out at the foot
  for (const [dx, dy] of [[0, -2], [-4, 1], [4, 1]]) {
    for (let h = 0; h < BRAZIER_BOWL - 1; h++) dot(x + dx + Math.sign(dx) * (h < 2 ? 1 : 0), y + dy - h, brazierIron);
  }
  // The bowl: an underside narrowing downwards, a lit rim; the coal in it is drawn each frame (render.js)
  const rim = y - BRAZIER_BOWL;
  for (let dx = -3; dx <= 3; dx++) dot(x + dx, rim + 3, brazierIron);
  for (let dx = -4; dx <= 4; dx++) dot(x + dx, rim + 2, Math.abs(dx) === 4 ? brazierEdge : brazierIron);
  for (let dx = -5; dx <= 5; dx++) dot(x + dx, rim + 1, Math.abs(dx) === 5 ? brazierEdge : brazierIron);
  for (let dx = -5; dx <= 5; dx++) dot(x + dx, rim, Math.abs(dx) >= 4 ? brazierRim : coalBlack);
  for (let dx = -3; dx <= 3; dx++) dot(x + dx, rim - 1, dx % 2 ? coalDark : coalBlack);
}

// A large object is drawn once its frontmost tile comes up, after the floor beneath it: the anchor of the
// object to draw at each such tile
function objectsByFrontTile(): Map<TileKey, TileKey> {
  const drawAt = new Map<TileKey, TileKey>();
  for (const [key, object] of world.objects) {
    const [length, depth] = footprint(object);
    drawAt.set(key + (length - 1) * MAP + depth - 1, key);
  }
  return drawAt;
}

// Everything drawn at one tile: the wall, or the floor with its grass, a stalagmite, and the object whose
// frontmost tile it is
function drawTile(i: number, j: number, drawAt: Map<TileKey, TileKey>): void {
  const raised = depthOf(i, j), key = keyOf(i, j);
  if (world.tiles[i][j] === WALL) {
    drawingDepth = raised; drawingOwner = key + 1;
    const ruin = world.ruinAt.get(key);
    if (ruin === undefined) drawBlock(i, j, world.heights[i][j]);
    else drawRuinBlock(i, j, world.ruins[ruin]);
    drawingOwner = 0;
    return;
  }
  drawingDepth = 0;
  drawFloor(i, j);
  if (world.grassStage[key]) drawGrass(i, j, world.grassStage[key]);
  drawingDepth = raised;
  const paving = world.paving[key];
  if (paving === PAVED_DRUM) drawDrum(i, j);
  if (paving === RUBBLE) drawRubble(i, j);
  const debris = world.debris.get(key);
  if (debris) { drawingDepth = 1; drawDebris(i, j, debris); drawingDepth = raised; }
  const ruin = world.ruinAt.get(key);
  if (ruin !== undefined && world.ruins[ruin].door === key) { drawingOwner = key + 1; drawRuinDoorway(i, j, world.ruins[ruin]); drawingOwner = 0; }
  if (world.pits.has(key)) { drawingDepth = 1; drawPit(i, j); drawingDepth = raised; }
  const stairs = world.stairs.get(key);
  if (stairs) { drawingDepth = 1; drawStairs(i, j, stairs); drawingDepth = raised; }
  drawingOwner = key + 1; drawButtress(i, j); drawingOwner = 0;
  const gate = world.gates.get(key);
  if (gate) { drawingOwner = key + 1; drawGate(gate); drawingOwner = 0; }
  const column = world.columns.get(key);
  if (column) { drawingOwner = key + 1; drawColumn(i, j, column); drawingOwner = 0; }
  else if (world.spires.has(key)) { drawingOwner = key + 1; drawSpire(i, j); drawingOwner = 0; }
  const anchor = drawAt.get(key);
  if (anchor === undefined) return;
  const object = world.objects.get(anchor)!, [ai, aj] = tileOf(anchor);
  drawingObject = true;
  if (object.type === 'tent') drawCampground(ai, aj, object);
  if (object.type === 'fire') drawFirePit(ai, aj);
  if (object.type === 'pile') drawStockpile(ai, aj, object);
  if (object.type === 'post') drawPost(ai, aj);
  if (object.type === 'mine') drawMine(ai, aj, object);
  if (object.type === 'forge') drawForge(ai, aj, object);
  if (object.type === 'brazier') drawBrazier(ai, aj);
  drawingObject = false;
  // A field lies flat: no ghost, nothing hides behind it. Its depth is 1 rather than 0 so that grass
  // repainted around it (which only touches depth 0, bare floor) leaves it alone.
  if (object.type === 'field') { drawingDepth = 1; drawField(ai, aj); }
}

// Clear the clip rectangle and draw every tile whose drawing may reach into it, back to front, so nearer things
// cover farther ones. Tiles are visited by diagonal rows (i + j, which is how far down the screen a tile sits)
// and within a row by i - j (how far across); only rows and columns that can reach the rectangle are visited.
function drawClipped(drawAt: Map<TileKey, TileKey>): void {
  const { left, top, right, bottom } = clip, empty = pack(background);
  if (left === 0 && right === SW) {
    staticBuffer.fill(empty, top * SW, bottom * SW);
    for (const buffer of [depthBuffer, objectDepth, ownerOf]) buffer.fill(0, top * SW, bottom * SW);
  } else {
    // A small rectangle: a plain loop, as a fill per row and buffer costs more than the clearing itself
    for (let y = top; y < bottom; y++) {
      for (let index = y * SW + left; index < y * SW + right; index++) {
        staticBuffer[index] = empty; depthBuffer[index] = 0; objectDepth[index] = 0; ownerOf[index] = 0;
      }
    }
  }
  // A tile draws from TALLEST pixels above its back corner (the highest wall) down to its front corner. Across,
  // an object drawn at its front tile reaches back over its footprint: up to three columns left of that tile
  // and two right (a tent), with a few pixels more for what sticks out (posts, a pit's stones).
  const TALLEST = 90, SIDEWAYS = 8;
  const firstRow = Math.max(0, Math.floor((top - OY) / HALF_H) - 3), lastRow = Math.min(MAP * 2 - 2, Math.ceil((bottom - OY + TALLEST) / HALF_H));
  const firstColumn = Math.floor((left - OX - SIDEWAYS) / HALF_W) - 3, lastColumn = Math.ceil((right - OX + SIDEWAYS) / HALF_W) + 4;
  for (let sum = firstRow; sum <= lastRow; sum++) {
    // i - j = column and i + j = sum, so i = (sum + column) / 2, in steps of one column pair
    const fromI = Math.max(0, sum - MAP + 1, Math.ceil((sum + firstColumn) / 2));
    const toI = Math.min(sum, MAP - 1, Math.floor((sum + lastColumn) / 2));
    for (let i = fromI; i <= toI; i++) drawTile(i, sum - i, drawAt);
  }
}

export function buildStatic(): void {
  Object.assign(clip, { left: 0, top: 0, right: SW, bottom: SH });
  drawClipped(objectsByFrontTile());
}

// Redraw the static layer around these footprints ({ i, j, length, depth }, in tiles), for when an object came,
// went or changed its look: only the pixels the object could ever have drawn, but with everything else that
// reaches into them, so the result is the same as building the whole layer again.
const OBJECT_HEIGHT = 32;  // more than the tallest object (a tent's ridge and poles, 26 px)
export function redrawAreas(areas: Iterable<Footprint>): void {
  const drawAt = objectsByFrontTile();
  for (const { i, j, length, depth } of areas) {
    clip.left = Math.max(0, Math.floor(iso(i, j + depth)[0]) - 2);
    clip.right = Math.min(SW, Math.ceil(iso(i + length, j)[0]) + 3);
    clip.top = Math.max(0, Math.floor(iso(i, j)[1]) - OBJECT_HEIGHT);
    clip.bottom = Math.min(SH, Math.ceil(iso(i + length, j + depth)[1]) + 3);
    if (clip.left < clip.right && clip.top < clip.bottom) drawClipped(drawAt);
  }
  Object.assign(clip, { left: 0, top: 0, right: SW, bottom: SH });
}
