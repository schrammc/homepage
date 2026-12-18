// Drawing the cave at 480 x 270, scaled up by whole numbers.
//
// Terrain and objects are drawn into one large static buffer (rebuilt only when something
// changes), then every frame the visible part is copied out, multiplied by a dithered light
// map, and the glowing things (flames, embers, fungus, eyes) and people are added on top.

import { world, MAP, WALL, WATER, TENT_LENGTH, TENT_DEPTH, PILE_SIZE, PILE_HOLDS, FIELD_SIZE, LARDER_SIZE, hash, keyOf, tileOf, footprint, fires } from './world.js?v=ASSET_VERSION';
import { WORKING } from './people.js?v=ASSET_VERSION';
import { tentsServedBy } from './range.js?v=ASSET_VERSION';
import { lightAt, updateFrameLight, frameLight, fireStrength, SAMPLES, MARGIN, GRID } from './light.js?v=ASSET_VERSION';

// The picture's size in game pixels: as much as fills the window at PIXEL_SIZE (set in fitToWindow)
export let VIEW_W = 480, VIEW_H = 270;
const HALF_W = 12, HALF_H = 6;          // tiles are 24 x 12 pixels
const OX = MAP * HALF_W + 24, OY = 110;  // where tile (0, 0) sits in the static buffer
const SW = MAP * HALF_W * 2 + 48, SH = MAP * HALF_H * 2 + 150;

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(value => (value + 0.5) / 16);

let canvas, context, frame, out;
const staticBuffer = new Uint32Array(SW * SH);
// For every static pixel: how far forward the raised thing drawn there stands (0 for bare floor).
// Glowing things are drawn on top later and use it to hide behind walls and tents.
const depthBuffer = new Uint16Array(SW * SH);
let drawingDepth = 0;
// For every static pixel an object (tent, fire pit, woodpile) drew: its depth, 0 for none. Where the depth buffer
// ends up further forward than that, a wall or another object covers it, and the frame shows a ghost there.
const objectDepth = new Uint16Array(SW * SH);
let drawingObject = false;
// For every static pixel a wall or a stalagmite drew: its tile's key + 1, 0 for anything else. The light pass
// reads such a pixel's light within its own tile: read as if everything lay flat, a wall's face would take the
// light of the ground behind the wall, which is exactly where its shadow falls.
const ownerOf = new Uint16Array(SW * SH);
let drawingOwner = 0;
// Per frame, for every screen pixel: part of an entity that is SHOWN, HIDDEN behind something, or neither (0)
let ghost;
const SHOWN = 1, HIDDEN = 2, OUTLINED = 3;
// While repainting a single tile later on, only bare floor may be touched, so nothing standing in front is erased
let floorOnly = false;
// Drawing into the static buffer touches only this rectangle (left and top inclusive, right and bottom not):
// all of it for a full build, a small part when redrawing around one object
const clip = { left: 0, top: 0, right: SW, bottom: SH };

export function attach(element) {
  canvas = element;
  context = canvas.getContext('2d');
  resizeView(VIEW_W, VIEW_H);
}

function resizeView(width, height) {
  VIEW_W = width; VIEW_H = height;
  canvas.width = VIEW_W;
  canvas.height = VIEW_H;
  frame = context.createImageData(VIEW_W, VIEW_H);
  out = frame.data;
  ghost = new Uint8Array(VIEW_W * VIEW_H);
}

// ---------- Small helpers ----------

const rgb = value => [parseInt(value.slice(1, 3), 16), parseInt(value.slice(3, 5), 16), parseInt(value.slice(5, 7), 16)];
const pack = ([r, g, b]) => ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
const shade = (color, factor) => color.map(channel => Math.max(0, Math.min(255, Math.round(channel * factor))));
const iso = (i, j, z = 0) => [OX + (i - j) * HALF_W, OY + (i + j) * HALF_H - z];
const depthOf = (i, j) => (i + j) * 2 + 1;

// Fill a convex polygon into the static buffer, one horizontal span per row: crisp pixels, no smoothing
function polygon(points, color) {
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
    staticBuffer.fill(packed, y * SW + from, y * SW + to);
    depthBuffer.fill(drawingDepth, y * SW + from, y * SW + to);
    ownerOf.fill(drawingOwner, y * SW + from, y * SW + to);
    if (drawingObject) objectDepth.fill(drawingDepth, y * SW + from, y * SW + to);
  }
}

function dot(x, y, color) {
  x = Math.round(x); y = Math.round(y);
  if (x < clip.left || y < clip.top || x >= clip.right || y >= clip.bottom) return;
  if (floorOnly && depthBuffer[y * SW + x] !== 0) return;
  staticBuffer[y * SW + x] = pack(color);
  if (!floorOnly) { depthBuffer[y * SW + x] = drawingDepth; ownerOf[y * SW + x] = drawingOwner; }
  if (drawingObject) objectDepth[y * SW + x] = drawingDepth;
}

// ---------- Palette ----------

const background = rgb('#0c0b10');
const stoneTop = rgb('#5b5662'), stoneLeft = rgb('#3d3943'), stoneRight = rgb('#4a4651');
const floorColor = rgb('#4d4741'), floorAlt = rgb('#454039'), pebble = rgb('#6a645c');
const water = rgb('#1c3442'), waterLight = rgb('#2c4d5e');
const spireLight = rgb('#57525d'), spireDark = rgb('#45414b');
const canvasColors = ['#8c7656', '#7a6f5b', '#86604c', '#7d7a62'].map(rgb);
const pitStone = rgb('#6b6670'), log = rgb('#5c3a22'), logDark = rgb('#4a2e1c');
const grassStem = rgb('#5d7a37'), grassBlade = rgb('#789a44'), grassTip = rgb('#9cba58'), moss = rgb('#566b3a');

// ---------- Drawing the static layer ----------

function drawBlock(i, j, height) {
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
}

// Blades stay in the lower part of the tile, so they never poke into the tile behind
function drawGrass(i, j, stage) {
  if (stage >= 2) {
    for (let k = 0; k < stage; k++) {
      const [x, y] = iso(i + 0.25 + hash(i, j, 200 + k) * 0.6, j + 0.25 + hash(i, j, 210 + k) * 0.6);
      dot(x, y, moss); dot(x + 1, y, moss);
    }
  }
  for (let k = 0; k < stage * 3; k++) {
    const [x, y] = iso(i + 0.28 + hash(i, j, 100 + k) * 0.6, j + 0.28 + hash(i, j, 120 + k) * 0.6);
    const height = 1 + Math.min(2, Math.floor(hash(i, j, 140 + k) * (stage + 1) / 2));
    for (let h = 0; h < height; h++) dot(x, y - h, h === height - 1 ? grassTip : h === 0 ? grassStem : grassBlade);
  }
}

// Repaint floor tiles in place, for when their grass changes. Bare floor only, so nothing standing in front is erased.
export function repaintTiles(keys) {
  floorOnly = true;
  for (const key of keys) {
    const [i, j] = tileOf(key);
    drawFloor(i, j);
    if (world.grassStage[key]) drawGrass(i, j, world.grassStage[key]);
  }
  floorOnly = false;
}

function drawFloor(i, j) {
  const corners = [iso(i, j), iso(i + 1, j), iso(i + 1, j + 1), iso(i, j + 1)];
  if (world.tiles[i][j] === WATER) {
    polygon(corners, water);
    for (let k = 0; k < 2; k++) {
      const [x, y] = iso(i + hash(i, j, k + 20), j + hash(i, j, k + 30));
      dot(x, y, waterLight); dot(x + 1, y, waterLight);
    }
    return;
  }
  polygon(corners, hash(i, j, world.seed + 12) < 0.35 ? floorAlt : floorColor);
  if (hash(i, j, world.seed + 13) < 0.3) {
    const [x, y] = iso(i + hash(i, j, 14), j + hash(i, j, 15));
    dot(x, y, pebble);
  }
}

function drawSpire(i, j) {
  const [x, y] = iso(i + 0.5, j + 0.5);
  const height = 12 + hash(i, j, world.seed + 16) * 20, width = 4 + hash(i, j, world.seed + 17) * 3;
  polygon([[x - width, y], [x + width, y], [x, y - height]], spireLight);
  polygon([[x, y], [x + width, y], [x, y - height]], spireDark);
}

// A ridge tent over 3 x 2 tiles: the ridge runs along i, the entrance faces +i. An abandoned one is faded
// to a dusty gray, so a tent that starved stands out among the others.
const dust = rgb('#8a8590');
function drawTent(i, j, variant, abandoned) {
  const color = abandoned ? mix(canvasColors[variant % canvasColors.length], dust, 0.75) : canvasColors[variant % canvasColors.length];
  const ti = i + 0.15, tj = j + 0.2, length = TENT_LENGTH - 0.3, depth = TENT_DEPTH - 0.4, ridge = 24;
  const middle = tj + depth / 2;
  polygon([iso(ti, tj), iso(ti + length, tj), iso(ti + length, middle, ridge), iso(ti, middle, ridge)], shade(color, 0.8));
  polygon([iso(ti, middle, ridge), iso(ti + length, middle, ridge), iso(ti + length, tj + depth), iso(ti, tj + depth)], color);
  // Seams down the front slope, where the canvas panels meet
  for (const at of [length / 3, length * 2 / 3]) {
    for (let t = 0.1; t < 1; t += 0.04) dot(...iso(ti + at, middle + t * depth / 2, ridge * (1 - t)), shade(color, 0.85));
  }
  polygon([iso(ti + length, tj), iso(ti + length, middle, ridge), iso(ti + length, tj + depth)], shade(color, 1.12));
  polygon([iso(ti + length, tj + depth * 0.3), iso(ti + length, middle, ridge * 0.62), iso(ti + length, tj + depth * 0.7)], shade(color, 0.42));
  // Tent poles poking out above the ridge at both ends
  for (const at of [0, length]) {
    const [x, y] = iso(ti + at, middle, ridge);
    dot(x, y - 1, logDark); dot(x, y - 2, logDark);
  }
}

// A woodpile: a dark bed with a post at each corner, and one bundle of stalks for each stalk it holds,
// stacked like logs in a triangle of 5, 4, 3, 2 and 1, bottom first and back to front, so how full it is
// shows at a glance
const pileGround = rgb('#33291f'), bundleShadow = rgb('#1f3a26');
const PILE_EDGE = 0.15, PILE_INNER = PILE_SIZE - 2 * PILE_EDGE, BUNDLE_LENGTH = 1.1, BUNDLE_SPACING = 0.27, LAYER_HEIGHT = 3;
// Where each bundle lies: across the bed (in tiles from its back edge) and its layer
const pileSlots = [5, 4, 3, 2, 1].flatMap((count, layer) =>
  Array.from({ length: count }, (_, k) => [PILE_INNER / 2 + (k - (count - 1) / 2) * BUNDLE_SPACING, layer])).slice(0, PILE_HOLDS);

function drawPile(i, j, stalks) {
  const bi = i + PILE_EDGE, bj = j + PILE_EDGE;
  polygon([iso(bi, bj), iso(bi + PILE_INNER, bj), iso(bi + PILE_INNER, bj + PILE_INNER), iso(bi, bj + PILE_INNER)], pileGround);
  const post = (a, b) => { const [x, y] = iso(bi + a, bj + b); for (let h = 0; h < 6; h++) dot(x, y - h, h === 5 ? log : logDark); };
  post(0, 0); post(PILE_INNER, 0); post(0, PILE_INNER);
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
  post(PILE_INNER, PILE_INNER);
}

// A field: dark, dug soil in furrows along i. The crop on it is drawn each frame (drawCrop), as it grows.
const soil = rgb('#3a2b20'), furrow = rgb('#2a1f17'), ridgeOfSoil = rgb('#4a3829');
const FIELD_EDGE = 0.1, FURROWS = 5;
function drawField(i, j) {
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
const cropSpots = [1, 3].flatMap(k => [0.25, 0.5, 0.75].map(along => [FIELD_EDGE + along * (FIELD_SIZE - 2 * FIELD_EDGE), FIELD_EDGE + (k + 0.5) * (FIELD_SIZE - 2 * FIELD_EDGE) / FURROWS]))
  .concat([[FIELD_EDGE + 0.375 * (FIELD_SIZE - 2 * FIELD_EDGE), FIELD_EDGE + 4.5 * (FIELD_SIZE - 2 * FIELD_EDGE) / FURROWS], [FIELD_EDGE + 0.625 * (FIELD_SIZE - 2 * FIELD_EDGE), FIELD_EDGE + 4.5 * (FIELD_SIZE - 2 * FIELD_EDGE) / FURROWS]]);
// A potato plant in four sizes, bottom row on the ground: a sprout, a small and a full bush, and the full
// bush in flower once the crop is ripe
const cropRows = [
  ['.G.', '.g.'],
  ['.G.', 'GgG', '.g.'],
  ['.GG.', 'GgGG', 'gGgG', '.gg.'],
  ['.f.f', 'fGGf', 'GgGG', 'gGgG', '.gg.'],
];
const cropColors = { G: rgb('#6a9a3e'), g: rgb('#3f6a2c'), f: rgb('#ece0f2') };

function drawCrop(i, j, field, camX, camY) {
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

// A larder: a bed of planks with a post at each corner and the potatoes heaped on it, 3 x 3, then 2 x 2,
// then two on top, so how full it is shows at a glance
const larderGround = rgb('#3d2c1e'), potatoLight = rgb('#a89c88'), potatoDark = rgb('#645a4a');
const LARDER_EDGE = 0.15, LARDER_INNER = LARDER_SIZE - 2 * LARDER_EDGE, POTATO_SPACING = 0.36, POTATO_HEIGHT = 3;
const potatoSlots = [
  ...[-1, 0, 1].flatMap(a => [-1, 0, 1].map(b => [a, b, 0])),
  ...[-0.5, 0.5].flatMap(a => [-0.5, 0.5].map(b => [a, b, 1])),
  [-0.25, 0, 2], [0.25, 0, 2],
];
function drawLarder(i, j, potatoes) {
  const bi = i + LARDER_EDGE, bj = j + LARDER_EDGE, middle = LARDER_INNER / 2;
  polygon([iso(bi, bj), iso(bi + LARDER_INNER, bj), iso(bi + LARDER_INNER, bj + LARDER_INNER), iso(bi, bj + LARDER_INNER)], larderGround);
  const post = (a, b) => { const [x, y] = iso(bi + a, bj + b); for (let h = 0; h < 5; h++) dot(x, y - h, h === 4 ? log : logDark); };
  post(0, 0); post(LARDER_INNER, 0); post(0, LARDER_INNER);
  // Back to front within each layer, bottom layer first
  const shown = potatoSlots.slice(0, potatoes).sort((p, q) => p[2] - q[2] || (p[0] + p[1]) - (q[0] + q[1]));
  for (const [a, b, layer] of shown) {
    const [x, y] = iso(bi + middle + a * POTATO_SPACING, bj + middle + b * POTATO_SPACING, layer * POTATO_HEIGHT + 1);
    dot(x - 1, y, potatoDark); dot(x, y, potatoDark); dot(x + 1, y, potatoDark);
    dot(x - 1, y - 1, potatoLight); dot(x, y - 1, potatoLight); dot(x + 1, y - 1, potatoDark);
  }
  post(LARDER_INNER, LARDER_INNER);
}

// A marker: a pole with an arm at the top, on which the lantern hangs (drawn each frame, see drawLantern)
const MARKER_HEIGHT = 18;
function drawMarker(i, j) {
  const [x, y] = iso(i + 0.5, j + 0.5);
  for (let h = 0; h < MARKER_HEIGHT; h++) { dot(x, y - h, logDark); dot(x + 1, y - h, h % 5 === 2 ? logDark : log); }
  dot(x - 1, y, logDark); dot(x + 2, y, logDark);  // a few stones at the foot
  for (let k = 2; k <= 4; k++) dot(x + k, y - MARKER_HEIGHT + 1, logDark);
}

function drawFirePit(i, j) {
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

// A large object is drawn once its frontmost tile comes up, after the floor beneath it: the anchor of the
// object to draw at each such tile
function objectsByFrontTile() {
  const drawAt = new Map();
  for (const [key, object] of world.objects) {
    const [length, depth] = footprint(object);
    drawAt.set(key + (length - 1) * MAP + depth - 1, key);
  }
  return drawAt;
}

// Everything drawn at one tile: the wall, or the floor with its grass, a stalagmite, and the object whose
// frontmost tile it is
function drawTile(i, j, drawAt) {
  const raised = depthOf(i, j), key = keyOf(i, j);
  if (world.tiles[i][j] === WALL) {
    drawingDepth = raised; drawingOwner = key + 1;
    drawBlock(i, j, world.heights[i][j]);
    drawingOwner = 0;
    return;
  }
  drawingDepth = 0;
  drawFloor(i, j);
  if (world.grassStage[key]) drawGrass(i, j, world.grassStage[key]);
  drawingDepth = raised;
  if (world.spires.has(key)) { drawingOwner = key + 1; drawSpire(i, j); drawingOwner = 0; }
  const anchor = drawAt.get(key);
  if (anchor === undefined) return;
  const object = world.objects.get(anchor), [ai, aj] = tileOf(anchor);
  drawingObject = true;
  if (object.type === 'tent') drawTent(ai, aj, object.variant, object.abandoned);
  if (object.type === 'fire') drawFirePit(ai, aj);
  if (object.type === 'pile') drawPile(ai, aj, object.stalks);
  if (object.type === 'larder') drawLarder(ai, aj, object.potatoes);
  if (object.type === 'marker') drawMarker(ai, aj);
  drawingObject = false;
  // A field lies flat: no ghost, nothing hides behind it. Its depth is 1 rather than 0 so that grass
  // repainted around it (which only touches depth 0, bare floor) leaves it alone.
  if (object.type === 'field') { drawingDepth = 1; drawField(ai, aj); }
}

// Clear the clip rectangle and draw every tile whose drawing may reach into it, back to front, so nearer things
// cover farther ones. Tiles are visited by diagonal rows (i + j, which is how far down the screen a tile sits)
// and within a row by i - j (how far across); only rows and columns that can reach the rectangle are visited.
function drawClipped(drawAt) {
  const { left, top, right, bottom } = clip;
  for (let y = top; y < bottom; y++) {
    staticBuffer.fill(pack(background), y * SW + left, y * SW + right);
    depthBuffer.fill(0, y * SW + left, y * SW + right);
    objectDepth.fill(0, y * SW + left, y * SW + right);
    ownerOf.fill(0, y * SW + left, y * SW + right);
  }
  // A tile draws from TALLEST pixels above its back corner (the highest wall) down to its front corner. Across,
  // an object drawn at its front tile reaches back over its footprint: up to three columns left of that tile
  // and two right (a tent), with a few pixels more for what sticks out (posts, a pit's stones).
  const TALLEST = 60, SIDEWAYS = 8;
  const firstRow = Math.max(0, Math.floor((top - OY) / HALF_H) - 3), lastRow = Math.min(MAP * 2 - 2, Math.ceil((bottom - OY + TALLEST) / HALF_H));
  const firstColumn = Math.floor((left - OX - SIDEWAYS) / HALF_W) - 3, lastColumn = Math.ceil((right - OX + SIDEWAYS) / HALF_W) + 4;
  for (let sum = firstRow; sum <= lastRow; sum++) {
    // i - j = column and i + j = sum, so i = (sum + column) / 2, in steps of one column pair
    const fromI = Math.max(0, sum - MAP + 1, Math.ceil((sum + firstColumn) / 2));
    const toI = Math.min(sum, MAP - 1, Math.floor((sum + lastColumn) / 2));
    for (let i = fromI; i <= toI; i++) drawTile(i, sum - i, drawAt);
  }
}

export function buildStatic() {
  Object.assign(clip, { left: 0, top: 0, right: SW, bottom: SH });
  drawClipped(objectsByFrontTile());
}

// Redraw the static layer around these footprints ({ i, j, length, depth }, in tiles), for when an object came,
// went or changed its look: only the pixels the object could ever have drawn, but with everything else that
// reaches into them, so the result is the same as building the whole layer again.
const OBJECT_HEIGHT = 32;  // more than the tallest object (a tent's ridge and poles, 26 px)
export function redrawAreas(areas) {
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

// ---------- Camera and view scale ----------

// Kept in whole pixels: camera and sprites snap together, so nothing jitters
export const camera = { x: 0, y: 0, scale: 1 };

export function clampCamera() {
  camera.x = Math.round(Math.max(0, Math.min(SW - VIEW_W, camera.x)));
  camera.y = Math.round(Math.max(0, Math.min(SH - VIEW_H, camera.y)));
}

export function centerOn(i, j) {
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
export function fitToWindow() {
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
export function viewAt(clientX, clientY) {
  const box = canvas.getBoundingClientRect();
  return { x: Math.floor((clientX - box.left) / camera.scale), y: Math.floor((clientY - box.top) / camera.scale) };
}

// The tile under a point on the page
export function tileAt(clientX, clientY) {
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
const coalColors = { c: rgb('#a8361c'), r: rgb('#5a1f14') };
const flameColors = { o: rgb('#d9542b'), y: rgb('#f29a38'), Y: rgb('#ffd166'), W: rgb('#fff3c4') };
const ember = rgb('#ffb85c'), emberBright = rgb('#ffe39a'), fireGlow = rgb('#ffb347');
const fungusGlow = rgb('#5fe0cf'), fungusCap = rgb('#9ff5e8'), fungusStem = rgb('#3a8f86');
// Mushrooms in the light, and their stalks: from the root up to the tip, and the bud of a ripe stalk.
// A cooler green than the grass, which the warm firelight turns olive, so the stalks stand out.
const greenCap = rgb('#5fae58'), greenStem = rgb('#3a7a44');
const stalkColors = ['#2f6a3c', '#3f8a4c', '#5aaa5e'].map(rgb), ripeBud = rgb('#f2ecc8'), ripeBudShadow = rgb('#c8bf92');
const eyeColor = rgb('#d8432f'), validColor = rgb('#5CC8CC'), invalidColor = rgb('#d8432f');

// Sprites drawn after the light pass get the same light as the terrain under them, in whole steps
function shadedByLight(light) {
  const level = Math.floor(Math.min(light, 1.1) * 6 + 0.5) / 6;
  return color => color.map((channel, k) => Math.min(255, channel * (ambient[k] + level * 1.35 * warm[k])));
}

const mix = (from, to, amount) => from.map((channel, k) => channel + (to[k] - channel) * amount);

// Without depth: always on top (the cursor outline). With depth: hidden behind anything standing further forward.
// Returns whether the pixel was drawn.
function put(x, y, color, alpha = 1, depth) {
  x = Math.round(x); y = Math.round(y);
  if (x < 0 || y < 0 || x >= VIEW_W || y >= VIEW_H) return false;
  if (depth !== undefined && depthBuffer[(y + camera.y) * SW + x + camera.x] > depth) return false;
  const index = (y * VIEW_W + x) * 4;
  out[index] += (color[0] - out[index]) * alpha;
  out[index + 1] += (color[1] - out[index + 1]) * alpha;
  out[index + 2] += (color[2] - out[index + 2]) * alpha;
  return true;
}

function glow(x, y, color, radius, strength, depth) {
  for (let yy = Math.floor(y - radius); yy <= y + radius; yy++) {
    for (let xx = Math.floor(x - radius); xx <= x + radius; xx++) {
      const distance = Math.hypot(xx - x, (yy - y) * 1.3) / radius;
      if (distance >= 1) continue;
      const level = Math.floor((1 - distance) ** 2 * strength * 4 + bayer[(yy & 3) * 4 + (xx & 3)]) / 4;
      if (level > 0) put(xx, yy, color, level, depth);
    }
  }
}

// Whatever stands behind a wall or in front of nothing visible: hidden parts of people, tents, fire pits and
// woodpiles are filled in gray and outlined in white, so nothing the player built or relies on disappears.
// The outline goes on the pixels just outside the hidden part, never over a visible part of an entity.
const ghostFill = rgb('#8c8898'), ghostLine = rgb('#f2f0f6');
function drawGhosts() {
  const outline = at => {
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
function blend(at, color, alpha) {
  const index = at * 4;
  out[index] += (color[0] - out[index]) * alpha;
  out[index + 1] += (color[1] - out[index + 1]) * alpha;
  out[index + 2] += (color[2] - out[index + 2]) * alpha;
}

// The samples of the light grid the frame can read: those under the view's corners and everything between, with
// room below for tall walls, whose light is read at their own tile further down, and one sample more each way
// for the interpolation
const WALL_BELOW = 64;
function visibleSamples() {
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
export function render(now, overlay, between, drawOver) {
  const camX = camera.x, camY = camera.y;
  updateFrameLight(now, reducedMotion, visibleSamples());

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
      ghost[y * VIEW_W + x] = depthOfObject === 0 ? 0 : depthBuffer[row + x] > depthOfObject ? HIDDEN : SHOWN;
      let light = 0, pu = u, pv = v;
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
      }
      const level = Math.floor(Math.min(light, 1.1) * 6 + bayer[(y & 3) * 4 + (x & 3)]) / 6;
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

  // Crops on the fields
  for (const [key, object] of world.objects) if (object.type === 'field') drawCrop(...tileOf(key), object, camX, camY);

  // Watchers: eyes in the dark, gone as soon as light reaches them
  for (const watcher of world.watchers) {
    if (world.occupied.has(keyOf(watcher.i, watcher.j)) || lightAt(watcher.i, watcher.j) > 0.12) continue;
    const blinking = !reducedMotion && (now + watcher.phase) % 5200 < 160;
    if (blinking) continue;
    const [x, y] = iso(watcher.i + 0.5, watcher.j + 0.5);
    const sx = x - camX, sy = y - camY - 4;
    if (sx < 0 || sy < 0 || sx > VIEW_W || sy > VIEW_H) continue;
    const depth = depthOf(watcher.i, watcher.j);
    put(sx - 1, sy, eyeColor, 1, depth); put(sx + 2, sy, eyeColor, 1, depth);
    glow(sx + 0.5, sy, eyeColor, 3, 0.22, depth);
  }

  // Flames and people, back to front, so someone standing in front of a fire covers it and not the other way round
  const moving = [
    ...fires().map(fire => ({ depth: depthOf(fire.i, fire.j), draw: () => drawFlames(fire, now) })),
    ...[...world.objects].filter(([, object]) => object.type === 'marker')
      .map(([key]) => { const [i, j] = tileOf(key); return { depth: depthOf(i, j), draw: () => drawLantern(key, now) }; }),
    ...world.people.map(person => {
      // People move in steps; drawing them part of the way along keeps their walk smooth
      const i = person.fromI + (person.i - person.fromI) * between, j = person.fromJ + (person.j - person.fromJ) * between;
      return { depth: depthOf(Math.floor(i), Math.floor(j)) + 0.5, draw: () => drawPerson(person, i, j, now) };
    }),
  ].sort((a, b) => a.depth - b.depth);
  for (const thing of moving) thing.draw();
  drawGhosts();

  if (overlay?.footprint) {
    const footprint = overlay.footprint;
    const color = footprint.valid ? validColor : invalidColor;
    const corners = [iso(footprint.i, footprint.j), iso(footprint.i + footprint.length, footprint.j), iso(footprint.i + footprint.length, footprint.j + footprint.depth), iso(footprint.i, footprint.j + footprint.depth)];
    if (footprint.shaded) tintFootprint(corners, color);
    for (let k = 0; k < 4; k++) line(corners[k], corners[(k + 1) % 4], color, 0.8);
  }
  if (overlay?.range) drawRange(overlay.range);
  if (overlay?.markerRange) drawRange(overlay.markerRange, markerRangeColor);
  if (overlay?.fuel) drawFuelBar(overlay.fuel);
  if (overlay?.stock) drawStockBar(overlay.stock);

  drawOver?.(frame.data, VIEW_W, VIEW_H);
  context.putImageData(frame, 0, 0);
}

// A stalk beside each mushroom, growing to between 8 and 13 pixels: two pixels thick in its lower third,
// a leaf on either side once it has grown past it, and on a ripe stalk a bud of 2 x 2
function drawStalk(patch, index, sx, sy, shade, depth) {
  const tallest = 8 + Math.floor(hash(patch.i * 7 + index, patch.j, 301) * 6);
  const height = Math.round(patch.stalks * tallest);
  if (height === 0) return;
  const side = hash(patch.i, patch.j * 5 + index, 302) < 0.5 ? -1 : 1, x = sx + side;
  const colorAt = h => shade(stalkColors[Math.min(2, Math.floor(h / tallest * 3))]);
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
function line([x0, y0], [x1, y1], color, alpha) {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let t = 0; t <= steps; t++) put(x0 + (x1 - x0) * t / steps - camera.x, y0 + (y1 - y0) * t / steps - camera.y, color, alpha);
}

// Fill the diamond between these corners (in the static buffer's coordinates) with a dithered tint: every other
// pixel in a checkerboard fixed to the cave, not the screen, so it doesn't shimmer as the footprint moves
function tintFootprint(corners, color) {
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
const markerRangeColor = rgb('#ffd27a');
function drawRange(tiles, color = validColor) {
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
function drawFuelBar({ i, j, fuel }) {
  const [x, y] = iso(i + 0.5, j + 0.5);
  drawBar(Math.round(x - camera.x), Math.round(y - camera.y) - 26, fuel, fuel > 0.5 ? validColor : fuel > 0.2 ? barAmber : invalidColor);
}

// A framed bar centred on (centre, top), filled to `share` from 0 to 1: anything above nothing shows at least one pixel
function drawBar(centre, top, share, color) {
  const left = centre - BAR_LENGTH / 2 - 1;
  const filled = share > 0 ? Math.max(1, Math.round(share * BAR_LENGTH)) : 0;
  for (let dx = 0; dx < BAR_LENGTH + 2; dx++) for (let dy = 0; dy < 4; dy++) {
    const inside = dx > 0 && dx <= BAR_LENGTH && dy > 0 && dy < 3;
    put(left + dx, top + dy, inside ? (dx <= filled ? color : barEmpty) : barFrame, inside ? 1 : 0.85);
  }
}

// The same kind of bar above a 2 x 2 object: how full a woodpile (stalk green) or a larder (potato brown)
// is, or how far a field has grown
const barColors = { stalks: stalkColors[2], potatoes: potatoLight, crop: rgb('#6a9a3e'), hunger: invalidColor };
function drawStockBar({ i, j, share, kind, above = 18 }) {
  const [x, y] = iso(i + PILE_SIZE / 2, j + PILE_SIZE / 2);
  drawBar(Math.round(x - camera.x), Math.round(y - camera.y) - above, share, barColors[kind]);
}

// The lantern on a marker: lit while the marker stretches some tent's range, dark while it doesn't, so a
// marker out of reach shows at a glance. Its glow is only for the eye: it lights nothing and adds no room to build.
const lanternFrame = rgb('#2a2630'), lanternLit = rgb('#ffd27a'), lanternCore = rgb('#fff1c4'), lanternDark = rgb('#4a4650');
function drawLantern(key, now) {
  const [i, j] = tileOf(key);
  const [x, y] = iso(i + 0.5, j + 0.5);
  const sx = Math.round(x - camera.x) + 4, sy = Math.round(y - camera.y) - MARKER_HEIGHT + 2;
  if (sx < -10 || sy < -10 || sx > VIEW_W + 10 || sy > VIEW_H + 10) return;
  const depth = depthOf(i, j) + 1, lit = tentsServedBy(key).length > 0;
  const flicker = reducedMotion ? 0 : Math.sin(now * 0.004 + world.objects.get(key).phase) * 0.06;
  if (lit) glow(sx, sy + 2, lanternLit, 7, 0.4 + flicker, depth);
  const shadeOf = shadedByLight(lightAt(i, j));
  put(sx, sy, shadeOf(lanternFrame), 1, depth);
  for (let dy = 1; dy <= 3; dy++) {
    put(sx - 1, sy + dy, shadeOf(lanternFrame), 1, depth);
    put(sx, sy + dy, lit ? (dy === 2 ? lanternCore : lanternLit) : shadeOf(lanternDark), 1, depth);
    put(sx + 1, sy + dy, shadeOf(lanternFrame), 1, depth);
  }
  put(sx - 1, sy + 4, shadeOf(lanternFrame), 1, depth); put(sx, sy + 4, shadeOf(lanternFrame), 1, depth); put(sx + 1, sy + 4, shadeOf(lanternFrame), 1, depth);
}

// A fire's flame shrinks with its fuel, so the player can read how much is left at a glance.
// Out of fuel, only coals remain: no light, but the fire can still be fed again.
function drawFlames(fire, now) {
  const [x, y] = iso(fire.i + 0.5, fire.j + 0.5);
  const sx = Math.round(x - camera.x), sy = Math.round(y - camera.y);
  if (sx < -20 || sy < -40 || sx > VIEW_W + 20 || sy > VIEW_H + 20) return;
  const depth = depthOf(fire.i, fire.j);
  if (fire.fuel <= 0) {
    coalRows.forEach((row, r) => {
      for (let c = 0; c < row.length; c++) if (row[c] !== '.') put(sx - 3 + c, sy - coalRows.length + r, coalColors[row[c]], 1, depth);
    });
    return;
  }
  const strength = fireStrength(fire.fuel);
  const rows = fire.fuel > 0.5 ? flameRows : fire.fuel > 0.2 ? mediumFlameRows : smallFlameRows;
  glow(sx, sy - 6 * strength, fireGlow, 16 * strength, 0.5, depth);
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

// A person is a 3 x 7 sprite, lit by the fires like everything else
const personRows = ['.h.', 'hsh', 'ccc', 'ccc', '.c.'];
const walkingLegs = [['p.p', 'b.b'], ['.p.', '.b.']];
const trousers = rgb('#2e3644'), boots = rgb('#1f1f24');
const bundle = [[2, -2, stalkColors[0]], [2, -3, stalkColors[1]], [2, -4, stalkColors[1]], [2, -5, stalkColors[2]], [2, -6, ripeBud],
  [3, -4, stalkColors[1]], [3, -5, stalkColors[1]], [3, -6, stalkColors[2]], [3, -7, ripeBud]];
// A sack of potatoes over the shoulder
const sackLight = rgb('#b08a5a'), sackDark = rgb('#7a5a38');
const sack = [[2, -2, sackDark], [3, -2, sackDark], [2, -3, sackLight], [3, -3, sackDark], [2, -4, sackLight], [3, -4, sackLight], [2, -5, sackDark]];
const colorCache = new Map();
const colorOf = value => { if (!colorCache.has(value)) colorCache.set(value, rgb(value)); return colorCache.get(value); };

function drawPerson(person, i, j, now) {
  const [x, y] = iso(i, j);
  const sx = Math.round(x - camera.x), sy = Math.round(y - camera.y);
  if (sx < -4 || sy < 0 || sx > VIEW_W + 4 || sy > VIEW_H + 10) return;
  const shadeByLight = shadedByLight(lightAt(i - 0.5, j - 0.5));
  const palette = { h: shadeByLight(colorOf(person.hair)), s: shadeByLight(colorOf(person.skin)), c: shadeByLight(colorOf(person.shirt)), p: shadeByLight(trousers), b: shadeByLight(boots) };
  const depth = depthOf(Math.floor(i), Math.floor(j)) + 1;
  const step = person.path.length && !reducedMotion ? Math.floor(now / 180) % 2 : 0;
  const rows = [...personRows, ...walkingLegs[step]];
  // Bending down and up while harvesting or feeding a fire, so the work can be seen
  const working = WORKING.has(person.task) && !reducedMotion ? Math.floor(now / 250) % 2 : 0;
  // Behind a wall or a tent, a person still shows as a ghost (see drawGhosts): the work at the walls,
  // where the mushroom beds are, has to stay readable
  const draw = (px, py, color) => {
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
