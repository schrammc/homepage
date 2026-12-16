// "In golden streetlight": a pixel-art night scene. A streetlight throws a
// dithered cone of golden light; snowflakes fall everywhere but are almost
// invisible except where they pass through the light. A small village stands
// to the left of the lamp, to the right there is only darkness. The village
// and its snowdrifts are random on every visit.
//
// The scene is drawn at low resolution and scaled up without smoothing.
// Capped at 30 fps, paused in hidden tabs, a still frame with reduced motion.

const canvas = document.querySelector('.snow-scene');
const context = canvas.getContext('2d');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(value => (value + 0.5) / 16);

// One seed per visit, so resizing keeps the same village
const visitSeed = Math.floor(Math.random() * 2 ** 31);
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

let width = 0, height = 0, groundY = 0;
let lamp = { x: 0, y: 0 };
let houses = [], surface = null, light = null;
let baseImage = null, frameImage = null, flakes = [];

function resize() {
  const narrow = innerWidth <= 700;
  const pixel = Math.max(3, Math.round(Math.min(innerWidth, innerHeight) / (narrow ? 150 : 170)));
  width = Math.ceil(innerWidth / pixel);
  height = Math.ceil(innerHeight / pixel);
  canvas.width = width;
  canvas.height = height;
  groundY = Math.round(height * (narrow ? 0.86 : 0.84));
  lamp = { x: Math.round(width * (narrow ? 0.32 : 0.26)), y: Math.round(height * (narrow ? 0.52 : 0.36)) };
  const random = seededRandom(visitSeed);
  buildVillage(random);
  buildSurface(random);
  buildLight();
  buildBase();
  frameImage = context.createImageData(width, height);
  flakes = Array.from({ length: Math.round(width * height / 45) }, () => newFlake(true));
  draw(performance.now());
}

// Houses to the left of the lamp, nothing beyond it
function buildVillage(random) {
  houses = [];
  let x = Math.round(lamp.x - width * 0.02);
  while (x > -20) {
    const houseWidth = 9 + Math.floor(random() * 9);
    const houseHeight = 6 + Math.floor(random() * 7);
    houses.push({ x: x - houseWidth, width: houseWidth, height: houseHeight, window: random() < 0.45, windowSpot: random() });
    x -= houseWidth + 2 + Math.floor(random() * 6);
  }
}

// Snow surface height per column: gentle undulation plus drifts that the wind
// (blowing to the right) piles up in the lee of every house and of the lamp post
function buildSurface(random) {
  const knots = Array.from({ length: Math.ceil(width / 6) + 3 }, () => random() * 2 - 1);
  const valueNoise = (x, scale) => {
    const position = x / scale, index = Math.floor(position), t = position - index;
    const a = knots[index % knots.length], b = knots[(index + 1) % knots.length];
    return a + (b - a) * (t * t * (3 - 2 * t));
  };
  const drift = new Float32Array(width);
  for (let x = 0; x < width; x++) drift[x] = 1.0 * valueNoise(x, 22) + 0.4 * valueNoise(x + 97, 8);
  const pileBehind = (edge, peak, length) => {
    for (let x = Math.max(0, edge); x < Math.min(width, edge + length); x++) {
      drift[x] += peak * (1 - (x - edge) / length) ** 1.6;
    }
    for (let x = Math.max(0, edge - 4); x < Math.min(width, edge); x++) drift[x] += peak * 0.5;
  };
  for (const house of houses) pileBehind(house.x + house.width, 1.6 + random() * 1.3, 12 + random() * 10);
  pileBehind(lamp.x - 2, 1.4, 10);
  surface = new Int16Array(width);
  for (let x = 0; x < width; x++) surface[x] = Math.round(groundY - drift[x]);
}

// Light intensity 0..1 for every pixel: a downward cone from the lamp head, plus a small halo
function buildLight() {
  light = new Float32Array(width * height);
  const halfAngle = 0.42;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x - lamp.x, dy = y - (lamp.y + 1);
      const distance = Math.hypot(dx, dy);
      let value = 0;
      if (dy > 0) {
        const inCone = Math.max(0, 1 - Math.abs(Math.atan2(dx, dy)) / halfAngle);
        value = inCone ** 0.7 * Math.max(0, 1 - distance / (height * 0.75)) ** 1.2;
      }
      value = Math.max(value, Math.max(0, 1 - distance / 7) ** 2 * 0.9);
      if (y > surface[x]) value *= 0.55;
      light[y * width + x] = value;
    }
  }
}

// Static layer: sky, village, snow, light cone, darkness around it, lamp post
function buildBase() {
  baseImage = context.createImageData(width, height);
  const data = baseImage.data;
  const set = (x, y, r, g, b) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const index = (y * width + x) * 4;
    data[index] = r; data[index + 1] = g; data[index + 2] = b; data[index + 3] = 255;
  };
  const dither = (x, y) => bayer[(y % 4) * 4 + (x % 4)];

  // Night sky, slightly darker towards the top
  for (let y = 0; y < height; y++) {
    const shade = Math.round(40 + 10 * (y / height));
    for (let x = 0; x < width; x++) set(x, y, shade, shade + 1, shade + 4);
  }

  for (const house of houses) {
    const top = groundY - house.height;
    for (let x = house.x; x < house.x + house.width; x++) {
      for (let y = top; y < groundY; y++) set(x, y, 30, 30, 33);
    }
    const roofHeight = Math.ceil(house.width / 2);
    for (let r = 0; r < roofHeight; r++) {
      for (let x = house.x + r; x < house.x + house.width - r; x++) set(x, top - r - 1, 30, 30, 33);
      // A thin cap of snow along the roof edges
      set(house.x + r, top - r - 1, 52, 53, 58);
      set(house.x + house.width - r - 1, top - r - 1, 52, 53, 58);
    }
    if (house.window) {
      const windowX = house.x + 2 + Math.floor(house.windowSpot * (house.width - 5));
      const windowY = top + 2 + Math.floor(house.windowSpot * Math.max(1, house.height - 5));
      set(windowX, windowY, 150, 118, 60);
      set(windowX + 1, windowY, 150, 118, 60);
    }
  }

  // Snow: dim grey, lit golden under the lamp in dithered steps; the crest of
  // each drift catches a little more light; fading out to the right, where the village ends
  for (let x = 0; x < width; x++) {
    const fade = Math.max(0, Math.min(1, (x - lamp.x - width * 0.12) / (width * 0.25)));
    for (let y = surface[x]; y < height; y++) {
      const crest = y === surface[x] ? 0.12 : 0;
      const value = Math.min(1, light[y * width + x] + crest);
      const level = Math.floor(value * 3 + dither(x, y)) / 3;
      const keep = 1 - fade * 0.6;
      set(x, y, Math.round((46 + level * 140) * keep), Math.round((46 + level * 112) * keep), Math.round((50 + level * 56) * keep));
    }
  }

  // Light cone in the air, dithered into a few warm steps
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < surface[x]; y++) {
      const level = Math.floor(light[y * width + x] * 0.55 * 5 + dither(x, y)) / 5;
      if (level <= 0) continue;
      const index = (y * width + x) * 4;
      data[index] = Math.min(255, data[index] + level * 120);
      data[index + 1] = Math.min(255, data[index + 1] + level * 92);
      data[index + 2] = Math.min(255, data[index + 2] + level * 40);
    }
  }

  // Darkness closing in away from the lamp, most towards the top and the right
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = (x - lamp.x) / width, dy = (y - (lamp.y + height * 0.2)) / height;
      const sideways = Math.max(0, dx) * 1.6 + Math.max(0, -dx) * 0.8;
      const vertical = Math.max(0, -dy) * 1.5 + Math.max(0, dy) * 0.4;
      const darkness = Math.min(1, Math.max(0, (Math.hypot(sideways, vertical) - 0.12) / 0.6));
      const level = Math.floor(darkness * darkness * (3 - 2 * darkness) * 6 + dither(x, y)) / 6;
      if (level <= 0) continue;
      const index = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) data[index + c] = Math.round(data[index + c] * (1 - 0.62 * level));
    }
  }

  // Lamp post, arm and lamp head
  for (let y = lamp.y + 2; y < surface[lamp.x - 3]; y++) set(lamp.x - 3, y, 24, 24, 26);
  for (let x = lamp.x - 3; x <= lamp.x; x++) set(x, lamp.y, 24, 24, 26);
  set(lamp.x - 1, lamp.y + 1, 255, 214, 130);
  set(lamp.x, lamp.y + 1, 255, 226, 150);
  set(lamp.x + 1, lamp.y + 1, 255, 214, 130);
}

function newFlake(anywhere) {
  return {
    x: Math.random() * width * 1.2 - width * 0.1,
    y: anywhere ? Math.random() * groundY : -2,
    speed: 0.05 + Math.random() * 0.07,
    phase: Math.random() * Math.PI * 2,
    sway: 0.3 + Math.random() * 0.5,
  };
}

// Each frame: copy the static layer, then blend in the flakes. A flake's
// visibility comes from the light map, so it only really shows in the light.
function draw(now) {
  const data = frameImage.data;
  data.set(baseImage.data);
  const wind = 0.04 + 0.05 * Math.sin(now / 4000);
  for (const flake of flakes) {
    if (!reducedMotion) {
      flake.y += flake.speed;
      flake.x += wind + Math.sin(now / 900 + flake.phase) * 0.06 * flake.sway;
      const column = Math.max(0, Math.min(width - 1, Math.round(flake.x)));
      if (flake.y >= surface[column] || flake.x < -width * 0.1 || flake.x > width * 1.1) Object.assign(flake, newFlake(false));
    }
    const x = Math.round(flake.x), y = Math.round(flake.y);
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    const lit = light[y * width + x];
    const strength = 0.035 + lit * 0.965;
    const index = (y * width + x) * 4;
    data[index] += (225 + lit * 30 - data[index]) * strength;
    data[index + 1] += (225 + lit * 10 - data[index + 1]) * strength;
    data[index + 2] += (230 - lit * 50 - data[index + 2]) * strength;
  }
  context.putImageData(frameImage, 0, 0);
}

let last = 0, running = false;
function frame(now) {
  if (document.hidden) { running = false; return; }
  if (now - last >= 1000 / 30) {
    last = now;
    draw(now);
  }
  requestAnimationFrame(frame);
}

// Exactly one animation loop, also after switching tabs back and forth
function start() {
  if (running || document.hidden) return;
  running = true;
  requestAnimationFrame(frame);
}

addEventListener('resize', resize);
resize();
if (!reducedMotion) {
  document.addEventListener('visibilitychange', start);
  start();
}
