// Cave: a small prototype of an underground colony where light is the territory.
// A procedurally generated isometric cave, drawn at 480x270 and scaled up by whole
// numbers. Fires light the dark, tents can only stand in the light, and eyes watch
// from wherever the light doesn't reach.
//
// Everything is drawn into typed arrays: the terrain and objects into one large
// static buffer (rebuilt only when something changes), then every frame the visible
// part is copied out, multiplied by a dithered light map, and the glowing things
// (flames, embers, fungus, eyes) are added on top.

const VIEW_W = 480, VIEW_H = 270;
const MAP = 56;
const HALF_W = 12, HALF_H = 6;          // tiles are 24 x 12 pixels
const OX = MAP * HALF_W + 24, OY = 110;  // where tile (0, 0) sits in the static buffer
const SW = MAP * HALF_W * 2 + 48, SH = MAP * HALF_H * 2 + 150;
const LIGHT_RADIUS_TILES = 4.5;
const LIGHT_RADIUS_PIXELS = LIGHT_RADIUS_TILES * Math.hypot(HALF_W, HALF_W); // same falloff on screen and in the world
const TENT_NEEDS_LIGHT = 0.45;
const TENT_LENGTH = 3, TENT_DEPTH = 2;  // tiles along i and along j
const WALL = 1, FLOOR = 0, WATER = 2;

const canvas = document.querySelector('.cave');
const context = canvas.getContext('2d');
canvas.width = VIEW_W;
canvas.height = VIEW_H;
const frame = context.createImageData(VIEW_W, VIEW_H);
const out = frame.data;
const staticBuffer = new Uint32Array(SW * SH);
// For every static pixel: how far forward the raised thing drawn there stands (0 for bare floor).
// Glowing things are drawn on top later and use it to hide behind walls and tents.
const depthBuffer = new Uint16Array(SW * SH);
let drawingDepth = 0;
// While repainting a single tile later on, only bare floor may be touched, so nothing standing in front is erased
let floorOnly = false;
const hint = document.querySelector('.hint');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(value => (value + 0.5) / 16);

// ---------- Small helpers ----------

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(a, b, salt = 0) {
  let h = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(salt | 0, 362437);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const rgb = value => [parseInt(value.slice(1, 3), 16), parseInt(value.slice(3, 5), 16), parseInt(value.slice(5, 7), 16)];
const pack = ([r, g, b]) => ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
const shade = (color, factor) => color.map(channel => Math.max(0, Math.min(255, Math.round(channel * factor))));
const iso = (i, j, z = 0) => [OX + (i - j) * HALF_W, OY + (i + j) * HALF_H - z];

// Fill a convex polygon into the static buffer, one horizontal span per row: crisp pixels, no smoothing
function polygon(points, color) {
  const packed = pack(color);
  let top = Infinity, bottom = -Infinity;
  for (const [, y] of points) { top = Math.min(top, y); bottom = Math.max(bottom, y); }
  for (let y = Math.floor(top); y < Math.ceil(bottom); y++) {
    if (y < 0 || y >= SH) continue;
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
    const from = Math.max(0, Math.round(left)), to = Math.min(SW, Math.round(right));
    if (floorOnly) {
      for (let index = y * SW + from; index < y * SW + to; index++) if (depthBuffer[index] === 0) staticBuffer[index] = packed;
      continue;
    }
    staticBuffer.fill(packed, y * SW + from, y * SW + to);
    depthBuffer.fill(drawingDepth, y * SW + from, y * SW + to);
  }
}

function dot(x, y, color) {
  x = Math.round(x); y = Math.round(y);
  if (x < 0 || y < 0 || x >= SW || y >= SH) return;
  if (floorOnly && depthBuffer[y * SW + x] !== 0) return;
  staticBuffer[y * SW + x] = pack(color);
  if (!floorOnly) depthBuffer[y * SW + x] = drawingDepth;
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

// ---------- The cave ----------

let tiles, heights, spires, fungus, watchers, objects, occupied, seed;
// Grass on every floor tile: an amount from 0 to 1 that grows in the light and dies in the dark,
// and the visible stage (0 to 4) it was last drawn at
let grass, grassStage;

// Objects are stored by their anchor tile (the one farthest back); occupied maps every tile they cover to that anchor
const footprint = object => object.type === 'tent' ? [TENT_LENGTH, TENT_DEPTH] : [1, 1];

function rebuildOccupancy() {
  occupied = new Map();
  for (const [key, object] of objects) {
    const [length, depth] = footprint(object);
    const i = Math.floor(key / MAP), j = key % MAP;
    for (let a = 0; a < length; a++) for (let b = 0; b < depth; b++) occupied.set((i + a) * MAP + j + b, key);
  }
}

function generate(newSeed) {
  seed = newSeed;
  const random = seededRandom(seed);
  for (let attempt = 0; attempt < 20; attempt++) {
    // Cellular automaton: random rock, smoothed into caverns
    let grid = Array.from({ length: MAP }, (_, i) => Array.from({ length: MAP }, (_, j) =>
      i < 2 || j < 2 || i >= MAP - 2 || j >= MAP - 2 || random() < 0.46 ? WALL : FLOOR));
    for (let step = 0; step < 5; step++) {
      grid = grid.map((row, i) => row.map((_, j) => {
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
      if (grid[i][j] !== FLOOR || region[i * MAP + j] >= 0) continue;
      const stack = [[i, j]]; region[i * MAP + j] = regions; let size = 0;
      while (stack.length) {
        const [ci, cj] = stack.pop(); size++;
        for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ni = ci + a, nj = cj + b;
          if (grid[ni][nj] === FLOOR && region[ni * MAP + nj] < 0) { region[ni * MAP + nj] = regions; stack.push([ni, nj]); }
        }
      }
      if (size > bestSize) { bestSize = size; best = regions; }
      regions++;
    }
    if (bestSize < MAP * MAP * 0.28) continue;
    for (let i = 0; i < MAP; i++) for (let j = 0; j < MAP; j++) if (region[i * MAP + j] !== best) grid[i][j] = WALL;
    tiles = grid;
    break;
  }

  // One or two ponds in open ground
  for (let pond = 0; pond < 1 + Math.floor(random() * 2); pond++) {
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
  heights = tiles.map((row, i) => row.map((tile, j) => {
    if (tile !== WALL) return 0;
    const hidesFloor = [[-1, 0], [0, -1], [-1, -1]].some(([a, b]) => tiles[i + a]?.[j + b] !== undefined && tiles[i + a][j + b] !== WALL);
    return hidesFloor ? 4 + Math.floor(hash(i, j, seed + 1) * 4) : 30 + Math.floor(hash(i, j, seed + 2) * 22);
  }));

  // Stalagmites, glowing fungus and watchers near the cave walls
  spires = new Set(); fungus = []; watchers = [];
  grass = new Float32Array(MAP * MAP); grassStage = new Uint8Array(MAP * MAP);
  for (let i = 1; i < MAP - 1; i++) for (let j = 1; j < MAP - 1; j++) {
    if (tiles[i][j] !== FLOOR) continue;
    const byWall = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => tiles[i + a][j + b] === WALL);
    if (byWall && hash(i, j, seed + 3) < 0.12) spires.add(i * MAP + j);
    else if (byWall && hash(i, j, seed + 4) < 0.1) fungus.push({ i, j, dots: Array.from({ length: 3 + Math.floor(hash(i, j, seed + 5) * 3) }, (_, k) => [hash(i, k, seed + 6), hash(j, k, seed + 7)]) });
    if (hash(i, j, seed + 8) < 0.03) watchers.push({ i, j, phase: hash(i, j, seed + 9) * 6000 });
  }

  // Start with one fire in open ground near the middle
  objects = new Map();
  people = [];
  let start = null, bestDistance = Infinity;
  for (let i = 3; i < MAP - 3; i++) for (let j = 3; j < MAP - 3; j++) {
    if (tiles[i][j] !== FLOOR || spires.has(i * MAP + j)) continue;
    let open = 0;
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) open += tiles[i + a][j + b] === FLOOR ? 1 : 0;
    const distance = Math.hypot(i - MAP / 2, j - MAP / 2) - open * 0.4;
    if (distance < bestDistance) { bestDistance = distance; start = [i, j]; }
  }
  objects.set(start[0] * MAP + start[1], { type: 'fire', phase: Math.random() * 100 });
  rebuildOccupancy();
  buildStatic();
  centerOn(start[0], start[1]);
}

// ---------- Drawing the static layer ----------

function drawBlock(i, j, height) {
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

// Repaint one floor tile in place, for when its grass changes
function repaintTile(i, j) {
  floorOnly = true;
  drawFloor(i, j);
  if (grassStage[i * MAP + j]) drawGrass(i, j, grassStage[i * MAP + j]);
  floorOnly = false;
}

function drawFloor(i, j) {
  const corners = [iso(i, j), iso(i + 1, j), iso(i + 1, j + 1), iso(i, j + 1)];
  if (tiles[i][j] === WATER) {
    polygon(corners, water);
    for (let k = 0; k < 2; k++) {
      const [x, y] = iso(i + hash(i, j, k + 20), j + hash(i, j, k + 30));
      dot(x, y, waterLight); dot(x + 1, y, waterLight);
    }
    return;
  }
  polygon(corners, hash(i, j, seed + 12) < 0.35 ? floorAlt : floorColor);
  if (hash(i, j, seed + 13) < 0.3) {
    const [x, y] = iso(i + hash(i, j, 14), j + hash(i, j, 15));
    dot(x, y, pebble);
  }
}

function drawSpire(i, j) {
  const [x, y] = iso(i + 0.5, j + 0.5);
  const height = 12 + hash(i, j, seed + 16) * 20, width = 4 + hash(i, j, seed + 17) * 3;
  polygon([[x - width, y], [x + width, y], [x, y - height]], spireLight);
  polygon([[x, y], [x + width, y], [x, y - height]], spireDark);
}

// A ridge tent over 3 x 2 tiles: the ridge runs along i, the entrance faces +i
function drawTent(i, j, variant) {
  const color = canvasColors[variant % canvasColors.length];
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

const depthOf = (i, j) => (i + j) * 2 + 1;

function buildStatic() {
  staticBuffer.fill(pack(background));
  depthBuffer.fill(0);
  // A large object is drawn once its frontmost tile comes up, after the floor beneath it
  const drawAt = new Map();
  for (const [key, object] of objects) {
    const [length, depth] = footprint(object);
    drawAt.set(key + (length - 1) * MAP + depth - 1, key);
  }
  // Back to front, so nearer things cover farther ones
  for (let sum = 0; sum < MAP * 2 - 1; sum++) {
    for (let i = Math.max(0, sum - MAP + 1); i <= Math.min(sum, MAP - 1); i++) {
      const j = sum - i;
      const raised = depthOf(i, j);
      if (tiles[i][j] === WALL) { drawingDepth = raised; drawBlock(i, j, heights[i][j]); continue; }
      drawingDepth = 0;
      drawFloor(i, j);
      if (grassStage[i * MAP + j]) drawGrass(i, j, grassStage[i * MAP + j]);
      drawingDepth = raised;
      const key = i * MAP + j;
      if (spires.has(key)) drawSpire(i, j);
      const anchor = drawAt.get(key);
      if (anchor === undefined) continue;
      const object = objects.get(anchor), ai = Math.floor(anchor / MAP), aj = anchor % MAP;
      if (object.type === 'tent') drawTent(ai, aj, object.variant);
      if (object.type === 'fire') drawFirePit(ai, aj);
    }
  }
}

// ---------- Light ----------

function fires() {
  const list = [];
  for (const [key, object] of objects) if (object.type === 'fire') list.push({ i: Math.floor(key / MAP), j: key % MAP, phase: object.phase });
  return list;
}

// Light at a tile, without flicker (the same falloff as on screen): decides where tents may stand and where the watchers hide
function lightAt(i, j) {
  let light = 0;
  for (const fire of fires()) {
    const d2 = ((i - fire.i) ** 2 + (j - fire.j) ** 2) / (LIGHT_RADIUS_TILES * LIGHT_RADIUS_TILES);
    light += 1 / (1 + d2 * d2);
  }
  return light;
}

// ---------- Grass: grows slowly in the light, dies in the dark ----------

const GRASS_GROWS_ABOVE = 0.35, GRASS_DIES_BELOW = 0.15;

function growGrass(seconds) {
  for (let i = 1; i < MAP - 1; i++) for (let j = 1; j < MAP - 1; j++) {
    const key = i * MAP + j;
    if (tiles[i][j] !== FLOOR || spires.has(key)) continue;
    const light = lightAt(i, j);
    let amount = grass[key];
    if (occupied.has(key) || light < GRASS_DIES_BELOW) amount -= 0.04 * seconds;
    else if (light >= GRASS_GROWS_ABOVE) amount += 0.008 * (0.6 + 0.8 * hash(i, j, seed + 77)) * Math.min(light, 1) * seconds;
    amount = Math.max(0, Math.min(1, amount));
    grass[key] = amount;
    const stage = amount < 0.1 ? 0 : 1 + Math.min(3, Math.floor((amount - 0.1) / 0.9 * 4));
    if (stage !== grassStage[key]) { grassStage[key] = stage; repaintTile(i, j); }
  }
}

// ---------- Camera and view scale ----------

let camX = 0, camY = 0, scale = 1;

function clampCamera() {
  camX = Math.round(Math.max(0, Math.min(SW - VIEW_W, camX)));
  camY = Math.round(Math.max(0, Math.min(SH - VIEW_H, camY)));
}

function centerOn(i, j) {
  const [x, y] = iso(i + 0.5, j + 0.5);
  camX = x - VIEW_W / 2;
  camY = y - VIEW_H / 2;
  clampCamera();
}

function fitToWindow() {
  scale = Math.max(1, Math.floor(Math.min(innerWidth / VIEW_W, (innerHeight - 40) / VIEW_H)));
  canvas.style.width = `${VIEW_W * scale}px`;
  canvas.style.height = `${VIEW_H * scale}px`;
}

// ---------- Rendering each frame ----------

const warm = [1.0, 0.72, 0.42], ambient = [0.09, 0.1, 0.15];
const flameRows = ['...y...', '..yy...', '..yyy..', '.yyYy..', '.yYYyy.', 'oyYWYyo', 'oyYWWYy', 'oyYWWYo', '.oyYYo.', '..ooo..'];
const flameColors = { o: rgb('#d9542b'), y: rgb('#f29a38'), Y: rgb('#ffd166'), W: rgb('#fff3c4') };
const ember = rgb('#ffb85c'), emberBright = rgb('#ffe39a'), fireGlow = rgb('#ffb347');
const fungusGlow = rgb('#5fe0cf'), fungusCap = rgb('#9ff5e8'), fungusStem = rgb('#3a8f86');
const eyeColor = rgb('#d8432f'), validColor = rgb('#5CC8CC'), invalidColor = rgb('#d8432f');

// Without depth: always on top (the cursor outline). With depth: hidden behind anything standing further forward.
function put(x, y, color, alpha = 1, depth) {
  x = Math.round(x); y = Math.round(y);
  if (x < 0 || y < 0 || x >= VIEW_W || y >= VIEW_H) return;
  if (depth !== undefined && depthBuffer[(y + camY) * SW + x + camX] > depth) return;
  const index = (y * VIEW_W + x) * 4;
  out[index] += (color[0] - out[index]) * alpha;
  out[index + 1] += (color[1] - out[index + 1]) * alpha;
  out[index + 2] += (color[2] - out[index + 2]) * alpha;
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

function render(now) {
  const lights = fires().map(fire => {
    const [x, y] = iso(fire.i + 0.5, fire.j + 0.5);
    const flicker = reducedMotion ? 1 : 1 + 0.035 * Math.sin(now * 0.011 + fire.phase) + 0.025 * Math.sin(now * 0.027 + fire.phase * 2);
    const radius = LIGHT_RADIUS_PIXELS * flicker;
    return { x: x - camX, y: y - camY - 4, inverse: 1 / (radius * radius) };
  });

  // Terrain times light, quantised into a few dithered steps
  for (let y = 0; y < VIEW_H; y++) {
    const row = (y + camY) * SW + camX;
    for (let x = 0; x < VIEW_W; x++) {
      const source = staticBuffer[row + x];
      let light = 0;
      for (const l of lights) {
        const dx = x - l.x, dy = (y - l.y) * 2;
        const d2 = (dx * dx + dy * dy) * l.inverse;
        if (d2 < 8) light += 1 / (1 + d2 * d2);
      }
      const level = Math.floor(Math.min(light, 1.1) * 6 + bayer[(y & 3) * 4 + (x & 3)]) / 6;
      const index = (y * VIEW_W + x) * 4;
      out[index] = (source & 255) * (ambient[0] + level * 1.35 * warm[0]);
      out[index + 1] = ((source >>> 8) & 255) * (ambient[1] + level * 1.35 * warm[1]);
      out[index + 2] = ((source >>> 16) & 255) * (ambient[2] + level * 1.35 * warm[2]);
      out[index + 3] = 255;
    }
  }

  // Glowing fungus: plants that don't need the fire
  for (const patch of fungus) {
    if (occupied.has(patch.i * MAP + patch.j)) continue;  // trampled under a tent
    for (const [a, b] of patch.dots) {
      const [x, y] = iso(patch.i + 0.1 + a * 0.8, patch.j + 0.1 + b * 0.8);
      const sx = x - camX, sy = y - camY;
      if (sx < -6 || sy < -6 || sx > VIEW_W + 6 || sy > VIEW_H + 6) continue;
      const depth = depthOf(patch.i, patch.j);
      glow(sx, sy - 1, fungusGlow, 4, 0.35, depth);
      put(sx, sy - 1, fungusCap, 1, depth);
      put(sx, sy, fungusStem, 1, depth);
    }
  }

  // Watchers: eyes in the dark, gone as soon as light reaches them
  for (const watcher of watchers) {
    if (occupied.has(watcher.i * MAP + watcher.j) || lightAt(watcher.i, watcher.j) > 0.12) continue;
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
    ...people.map(person => ({ depth: depthOf(Math.floor(person.i), Math.floor(person.j)) + 0.5, draw: () => drawPerson(person, now) })),
  ].sort((a, b) => a.depth - b.depth);
  for (const thing of moving) thing.draw();

  // Where the next click goes
  if (hover && !dragging) {
    const target = targetOf(hover);
    const color = canPlace(target) ? validColor : invalidColor;
    const corners = [iso(target.i, target.j), iso(target.i + target.length, target.j), iso(target.i + target.length, target.j + target.depth), iso(target.i, target.j + target.depth)];
    for (let k = 0; k < 4; k++) {
      const [x0, y0] = corners[k], [x1, y1] = corners[(k + 1) % 4];
      const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
      for (let t = 0; t <= steps; t++) put(x0 + (x1 - x0) * t / steps - camX, y0 + (y1 - y0) * t / steps - camY, color, 0.8);
    }
  }

  context.putImageData(frame, 0, 0);
}

function drawFlames(fire, now) {
  const [x, y] = iso(fire.i + 0.5, fire.j + 0.5);
  const sx = Math.round(x - camX), sy = Math.round(y - camY);
  if (sx < -20 || sy < -40 || sx > VIEW_W + 20 || sy > VIEW_H + 20) return;
  const depth = depthOf(fire.i, fire.j);
  glow(sx, sy - 6, fireGlow, 16, 0.5, depth);
  const sway = reducedMotion ? 0 : Math.round(Math.sin(now * 0.009 + fire.phase));
  flameRows.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) {
      if (row[c] === '.') continue;
      put(sx - 3 + c + (r < 4 ? sway : 0), sy - flameRows.length + r - 1, flameColors[row[c]], 1, depth);
    }
  });
  for (let k = 0; k < 6; k++) {
    const life = ((now * 0.0006 + hash(fire.i, fire.j, k) * 10) % 1);
    const ex = sx - 3 + hash(fire.i, k, 1) * 7 + Math.sin(life * 6 + k) * 2;
    const ey = sy - 10 - life * 26;
    put(ex, ey, k % 3 ? ember : emberBright, 1 - life, depth);
  }
}

// A person is a 3 x 7 sprite, lit by the fires like everything else
const personRows = ['.h.', 'hsh', 'ccc', 'ccc', '.c.'];
const walkingLegs = [['p.p', 'b.b'], ['.p.', '.b.']];
const hairColors = ['#3b2a22', '#6b4a2a', '#2a2a2e', '#8a6a3a'].map(rgb), skinColors = ['#e8b48e', '#c48e6a', '#8a5e44'].map(rgb);
const shirtColors = ['#3b4c5c', '#6a3b36', '#4c5c3b', '#5a4a6a', '#7a6a3a'].map(rgb), trousers = rgb('#2e3644'), boots = rgb('#1f1f24');

function drawPerson(person, now) {
  const [x, y] = iso(person.i, person.j);
  const sx = Math.round(x - camX), sy = Math.round(y - camY);
  if (sx < -4 || sy < 0 || sx > VIEW_W + 4 || sy > VIEW_H + 10) return;
  const light = lightAt(person.i - 0.5, person.j - 0.5);
  const level = Math.floor(Math.min(light, 1.1) * 6 + 0.5) / 6;
  const shadeByLight = color => color.map((channel, k) => Math.min(255, channel * (ambient[k] + level * 1.35 * warm[k])));
  const palette = { h: shadeByLight(person.hair), s: shadeByLight(person.skin), c: shadeByLight(person.shirt), p: shadeByLight(trousers), b: shadeByLight(boots) };
  const depth = depthOf(Math.floor(person.i), Math.floor(person.j)) + 1;
  const step = person.target && !reducedMotion ? Math.floor(now / 180) % 2 : 0;
  const rows = [...personRows, ...walkingLegs[step]];
  put(sx - 1, sy, [0, 0, 0], 0.35, depth); put(sx, sy, [0, 0, 0], 0.35, depth); put(sx + 1, sy, [0, 0, 0], 0.35, depth);
  rows.forEach((row, r) => {
    for (let c = 0; c < 3; c++) if (row[c] !== '.') put(sx - 1 + c, sy - rows.length + r, palette[row[c]], 1, depth);
  });
}

// ---------- People: up to three per tent, out in the light, back inside when it gets dark ----------

const PEOPLE_PER_TENT = 3, WALKING_SPEED = 0.0009;  // tiles per millisecond
let people = [], simulationTime = 0;

const walkable = (i, j) => i >= 0 && j >= 0 && i < MAP && j < MAP && tiles[i][j] === FLOOR && !spires.has(i * MAP + j) && !occupied.has(i * MAP + j);

// The open tile in front of the tent's entrance, or any open tile next to the tent
function doorOf(anchor) {
  const i = Math.floor(anchor / MAP), j = anchor % MAP;
  const candidates = [[i + TENT_LENGTH, j + 1], [i + TENT_LENGTH, j], [i + 1, j + TENT_DEPTH], [i + 1, j - 1], [i - 1, j]];
  return candidates.find(([a, b]) => walkable(a, b)) ?? null;
}

function clearPath(i0, j0, i1, j1) {
  const steps = Math.ceil(Math.hypot(i1 - i0, j1 - j0) * 3);
  for (let k = 1; k <= steps; k++) {
    if (!walkable(Math.floor(i0 + (i1 - i0) * k / steps), Math.floor(j0 + (j1 - j0) * k / steps))) return false;
  }
  return true;
}

function updatePeople(delta) {
  simulationTime += delta;
  // New people come out of lit tents, one at a time
  for (const [key, object] of objects) {
    if (object.type !== 'tent') continue;
    const tent = { i: Math.floor(key / MAP), j: key % MAP, length: TENT_LENGTH, depth: TENT_DEPTH };
    if (simulationTime < object.nextSpawn || people.filter(person => person.tent === key).length >= PEOPLE_PER_TENT || !lit(tent)) continue;
    object.nextSpawn = simulationTime + 8000 + Math.random() * 8000;
    const door = doorOf(key);
    if (!door) continue;
    people.push({
      tent: key, i: door[0] + 0.5, j: door[1] + 0.5, target: null, wait: 800 + Math.random() * 1500,
      hair: hairColors[Math.floor(Math.random() * hairColors.length)], skin: skinColors[Math.floor(Math.random() * skinColors.length)],
      shirt: shirtColors[Math.floor(Math.random() * shirtColors.length)],
    });
  }
  people = people.filter(person => {
    if (objects.get(person.tent)?.type !== 'tent') return false;  // the tent is gone, and its people with it
    const ti = Math.floor(person.tent / MAP), tj = person.tent % MAP;
    // In the dark, head home and go inside
    if (lightAt(person.i - 0.5, person.j - 0.5) < 0.2 && !person.goingHome) {
      const door = doorOf(person.tent);
      if (!door) return false;
      person.target = { i: door[0] + 0.5, j: door[1] + 0.5 }; person.goingHome = true; person.wait = 0;
    }
    if (person.wait > 0) { person.wait -= delta; return true; }
    if (!person.target) {
      // Wander to a lit, open spot near the tent
      for (let tries = 0; tries < 8; tries++) {
        const i = Math.floor(ti + 1 - 4 + Math.random() * 9), j = Math.floor(tj + 0.5 - 4 + Math.random() * 9);
        if (!walkable(i, j) || lightAt(i, j) < 0.3 || !clearPath(person.i, person.j, i + 0.5, j + 0.5)) continue;
        person.target = { i: i + 0.2 + Math.random() * 0.6, j: j + 0.2 + Math.random() * 0.6 };
        break;
      }
      if (!person.target) person.wait = 1500;
      return true;
    }
    const di = person.target.i - person.i, dj = person.target.j - person.j, distance = Math.hypot(di, dj);
    const step = WALKING_SPEED * delta;
    if (distance <= step) {
      person.i = person.target.i; person.j = person.target.j; person.target = null;
      if (person.goingHome) return false;  // inside the tent again
      person.wait = 1500 + Math.random() * 4500;
    } else {
      person.i += di / distance * step; person.j += dj / distance * step;
    }
    return true;
  });
}

// ---------- Tools ----------

let tool = 'fire', hover = null, dragging = false;

// What a click on the hovered tile would affect: a tent is centred on the cursor,
// removing targets the whole object under it
function targetOf(tile) {
  if (tool === 'tent') return { i: tile.i - 1, j: tile.j, length: TENT_LENGTH, depth: TENT_DEPTH };
  if (tool === 'remove') {
    const anchor = occupied.get(tile.i * MAP + tile.j);
    if (anchor !== undefined) {
      const [length, depth] = footprint(objects.get(anchor));
      return { i: Math.floor(anchor / MAP), j: anchor % MAP, length, depth, anchor };
    }
  }
  return { i: tile.i, j: tile.j, length: 1, depth: 1 };
}

function roomFor(target) {
  for (let a = 0; a < target.length; a++) for (let b = 0; b < target.depth; b++) {
    const i = target.i + a, j = target.j + b;
    if (i < 0 || j < 0 || i >= MAP || j >= MAP) return false;
    const key = i * MAP + j;
    if (tiles[i][j] !== FLOOR || spires.has(key) || occupied.has(key)) return false;
  }
  return true;
}

const lit = target => lightAt(target.i + (target.length - 1) / 2, target.j + (target.depth - 1) / 2) >= TENT_NEEDS_LIGHT;

function canPlace(target) {
  if (tool === 'remove') return target.anchor !== undefined;
  if (!roomFor(target)) return false;
  return tool === 'tent' ? lit(target) : true;
}

function useTool(tile) {
  const target = targetOf(tile);
  if (!canPlace(target)) {
    if (tool === 'tent') hint.textContent = roomFor(target) ? 'Too dark here. A tent needs to stand near a fire.' : 'Not enough room here. A tent needs 3 × 2 tiles of open floor.';
    return;
  }
  const key = target.i * MAP + target.j;
  if (tool === 'remove') objects.delete(target.anchor);
  else if (tool === 'tent') objects.set(key, { type: 'tent', variant: Math.floor(Math.random() * 4), nextSpawn: simulationTime + 2500 });
  else objects.set(key, { type: 'fire', phase: Math.random() * 100 });
  hint.textContent = 'Tents need light. Drag or use the arrow keys to look around.';
  rebuildOccupancy();
  buildStatic();
}

const randomSeed = () => Math.floor(Math.random() * 2 ** 31);

// The seed goes into the address, so a cave worth keeping can be reloaded or shared
function newCave(caveSeed) {
  generate(caveSeed);
  const address = new URL(location.href);
  address.searchParams.set('seed', String(caveSeed));
  history.replaceState(null, '', address);
}

function selectTool(name) {
  tool = name;
  document.querySelectorAll('[data-tool]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.tool === name)));
}

document.querySelectorAll('[data-tool]').forEach(button => button.addEventListener('click', () => selectTool(button.dataset.tool)));
document.querySelector('.new-cave').addEventListener('click', () => newCave(randomSeed()));

// ---------- Input: click to build, drag or arrow keys to look around ----------

function tileUnder(event) {
  const box = canvas.getBoundingClientRect();
  const x = Math.floor((event.clientX - box.left) / scale) + camX;
  const y = Math.floor((event.clientY - box.top) / scale) + camY;
  const a = (x - OX) / HALF_W, b = (y - OY) / HALF_H;
  return { i: Math.floor((a + b) / 2), j: Math.floor((b - a) / 2) };
}

let press = null;
canvas.addEventListener('pointerdown', event => {
  press = { x: event.clientX, y: event.clientY, camX, camY };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  hover = tileUnder(event);
  if (!press) return;
  const dx = event.clientX - press.x, dy = event.clientY - press.y;
  if (!dragging && Math.hypot(dx, dy) > 5) { dragging = true; canvas.classList.add('dragging'); }
  if (dragging) {
    camX = press.camX - dx / scale;
    camY = press.camY - dy / scale;
    clampCamera();
  }
});
canvas.addEventListener('pointerup', event => {
  if (press && !dragging) useTool(tileUnder(event));
  press = null; dragging = false; canvas.classList.remove('dragging');
});
canvas.addEventListener('pointerleave', () => { if (!press) hover = null; });

const keys = new Set();
addEventListener('keydown', event => {
  if (event.key === '1') selectTool('fire');
  if (event.key === '2') selectTool('tent');
  if (event.key === '3') selectTool('remove');
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'a', 'd', 'w', 's'].includes(event.key)) {
    keys.add(event.key); event.preventDefault();
  }
});
addEventListener('keyup', event => keys.delete(event.key));

// ---------- Main loop: 30 fps, exactly one loop, paused in hidden tabs ----------

let last = performance.now(), sinceDraw = 0, sinceGrowth = 0, running = false;
function tick(now) {
  if (document.hidden) { running = false; return; }
  const delta = Math.max(0, Math.min(now - last, 100));
  last = now;
  const speed = 0.25 * delta;
  if (keys.has('ArrowLeft') || keys.has('a')) camX -= speed;
  if (keys.has('ArrowRight') || keys.has('d')) camX += speed;
  if (keys.has('ArrowUp') || keys.has('w')) camY -= speed;
  if (keys.has('ArrowDown') || keys.has('s')) camY += speed;
  if (keys.size) clampCamera();
  updatePeople(delta);
  sinceGrowth += delta;
  if (sinceGrowth >= 1000) { growGrass(sinceGrowth / 1000); sinceGrowth = 0; }
  sinceDraw += delta;
  if (sinceDraw >= 1000 / 30) { sinceDraw = 0; render(now); }
  requestAnimationFrame(tick);
}
function start() {
  if (running || document.hidden) return;
  running = true;
  last = performance.now();
  requestAnimationFrame(tick);
}

addEventListener('resize', fitToWindow);
document.addEventListener('visibilitychange', start);
fitToWindow();
const seedInAddress = Number.parseInt(new URLSearchParams(location.search).get('seed'), 10);
newCave(Number.isFinite(seedInAddress) ? seedInAddress : randomSeed());
render(performance.now());
start();
