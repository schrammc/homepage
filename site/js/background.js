// Animated dot grid behind the hero header.
//
// A slowly drifting noise terrain decides which areas of the grid are active;
// in those areas rings of light travel along the terrain's height lines.
// The mouse (or a finger) brightens nearby dots like a lens, a click or tap
// sends a ripple. The area behind the name stays dark so the text reads first.
// Runs at most at 30 frames per second, pauses while the hero is off screen or
// the tab is hidden, and shows a still frame with prefers-reduced-motion.

const hero = document.querySelector('.hero-header');
const heroContent = document.querySelector('.hero-header-content');
const canvas = document.createElement('canvas');
canvas.className = 'hero-background';
canvas.setAttribute('aria-hidden', 'true');
hero.prepend(canvas);
const context = canvas.getContext('2d');

const accent = hexToRgb(getComputedStyle(document.documentElement).getPropertyValue('--col-accent').trim() || '#5CC8CC');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const frameInterval = 1000 / 30;
let width = 0, height = 0;

function hexToRgb(hex) {
  const value = parseInt(hex.replace('#', ''), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

// 3D value noise, smooth, range 0..1, freshly seeded on every page load
const permutation = new Uint8Array(512);
{
  const base = [...Array(256).keys()];
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [base[i], base[j]] = [base[j], base[i]];
  }
  for (let i = 0; i < 512; i++) permutation[i] = base[i & 255];
}
const smooth = t => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;
const hash = (x, y, z) => permutation[permutation[permutation[x & 255] + (y & 255)] + (z & 255)] / 255;
function noise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = smooth(x - xi), yf = smooth(y - yi), zf = smooth(z - zi);
  const near = lerp(lerp(hash(xi, yi, zi), hash(xi + 1, yi, zi), xf), lerp(hash(xi, yi + 1, zi), hash(xi + 1, yi + 1, zi), xf), yf);
  const far = lerp(lerp(hash(xi, yi, zi + 1), hash(xi + 1, yi, zi + 1), xf), lerp(hash(xi, yi + 1, zi + 1), hash(xi + 1, yi + 1, zi + 1), xf), yf);
  return lerp(near, far, zf);
}
const fractalNoise = (x, y, z) => noise(x, y, z) * 0.65 + noise(x * 2.1, y * 2.1, z * 1.3) * 0.35;

// Pointer: the mouse follows continuously, a touch shows the lens briefly and fades out
const pointer = { x: -9999, y: -9999, strength: 0, target: 0, lastTouch: 0 };
const ripples = [];
function localPoint(event) {
  const box = canvas.getBoundingClientRect();
  return [event.clientX - box.left, event.clientY - box.top];
}
addEventListener('pointermove', event => {
  [pointer.x, pointer.y] = localPoint(event);
  pointer.target = 1;
  if (event.pointerType !== 'mouse') pointer.lastTouch = performance.now();
});
addEventListener('pointerdown', event => {
  const [x, y] = localPoint(event);
  pointer.x = x; pointer.y = y; pointer.target = 1;
  if (event.pointerType !== 'mouse') pointer.lastTouch = performance.now();
  ripples.push({ x, y, start: performance.now() });
  if (ripples.length > 6) ripples.shift();
});
document.documentElement.addEventListener('mouseleave', () => { pointer.target = 0; });
addEventListener('blur', () => { pointer.target = 0; });

// Oval behind the name and subtitle where the dots stay dark
const textArea = { x: 0, y: 0, radiusX: 1, radiusY: 1 };
function measureText() {
  const canvasBox = canvas.getBoundingClientRect(), box = heroContent.getBoundingClientRect();
  textArea.x = box.left + box.width / 2 - canvasBox.left;
  textArea.y = box.top + box.height / 2 - canvasBox.top;
  textArea.radiusX = box.width / 2 * 1.15;
  textArea.radiusY = box.height / 2 * 1.6;
}
// 0 at the centre of the text, rising smoothly to 1 just outside it
function textFade(x, y) {
  const distance = Math.hypot((x - textArea.x) / textArea.radiusX, (y - textArea.y) / textArea.radiusY);
  return smooth(Math.min(1, Math.max(0, (distance - 0.55) / 0.7)));
}

function resize() {
  const pixelRatio = Math.min(devicePixelRatio || 1, 2);
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  canvas.width = Math.round(width * pixelRatio);
  canvas.height = Math.round(height * pixelRatio);
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  measureText();
  if (reducedMotion) draw(performance.now());
}

function draw(now) {
  context.clearRect(0, 0, width, height);
  // 1.25 x the dots per area of a 24 px grid (20 px on phones)
  const spacing = (width < 600 ? 20 : 24) / Math.sqrt(1.25), time = now / 1000;
  // Round dots, batched into brightness buckets so each bucket is one fill call
  const buckets = Array.from({ length: 12 }, () => new Path2D());
  for (let y = spacing / 2; y < height; y += spacing) {
    for (let x = spacing / 2; x < width; x += spacing) {
      const terrain = fractalNoise(x * 0.0035, y * 0.0035, time * 0.05);
      const active = Math.min(1, Math.max(0, (terrain - 0.52) / 0.18));
      const pulse = 0.5 + 0.5 * Math.sin(terrain * 40 - time * 1.4);
      let alpha = 0.1 + active * (0.08 + 0.45 * pulse * pulse);
      let glow = 0, pushX = 0, pushY = 0;

      const dx = x - pointer.x, dy = y - pointer.y, distance = Math.hypot(dx, dy) || 1;
      const lens = pointer.strength * Math.exp(-((distance / 110) ** 2)) * 0.45;
      glow += lens;
      pushX += dx / distance * 3 * lens;
      pushY += dy / distance * 3 * lens;

      for (const ripple of ripples) {
        const age = now - ripple.start, radius = age * 0.45;
        const rx = x - ripple.x, ry = y - ripple.y, rippleDistance = Math.hypot(rx, ry) || 1;
        const wave = Math.exp(-(((rippleDistance - radius) / 22) ** 2)) * Math.max(0, 1 - age / 2200);
        glow += wave * 0.8;
        pushX += rx / rippleDistance * 6 * wave;
        pushY += ry / rippleDistance * 6 * wave;
      }

      alpha = Math.min(1, alpha + glow * 0.75) * (0.12 + 0.88 * textFade(x, y));
      const dotRadius = 1.2 + (glow + active * pulse * 0.25) * 0.7;
      const bucket = buckets[Math.min(11, Math.round(alpha * 11))];
      bucket.moveTo(x + pushX + dotRadius, y + pushY);
      bucket.arc(x + pushX, y + pushY, dotRadius, 0, Math.PI * 2);
    }
  }
  buckets.forEach((bucket, index) => {
    if (index === 0) return;
    context.fillStyle = `rgba(${accent},${index / 11})`;
    context.fill(bucket);
  });
}

// Animation loop: capped at 30 fps, paused off screen and in hidden tabs
let heroVisible = true, running = false, lastDraw = 0;
function frame(now) {
  if (!heroVisible || document.hidden) { running = false; return; }
  if (now - lastDraw >= frameInterval - 2) {
    lastDraw = now;
    if (pointer.lastTouch && now - pointer.lastTouch > 900) { pointer.target = 0; pointer.lastTouch = 0; }
    pointer.strength += (pointer.target - pointer.strength) * 0.15;
    while (ripples.length && now - ripples[0].start > 2500) ripples.shift();
    draw(now);
  }
  requestAnimationFrame(frame);
}
function start() {
  if (reducedMotion || running || !heroVisible || document.hidden) return;
  running = true;
  requestAnimationFrame(frame);
}

new IntersectionObserver(entries => {
  heroVisible = entries[0].isIntersecting;
  start();
}).observe(hero);
document.addEventListener('visibilitychange', start);
new ResizeObserver(resize).observe(canvas);
document.fonts?.ready.then(measureText);
resize();
start();
