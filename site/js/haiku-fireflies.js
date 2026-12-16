// "Under a far moon": a few fireflies in the lower half of the page, each
// flashing briefly on its own random schedule. Off with prefers-reduced-motion.

const canvas = document.querySelector('.fireflies');
const context = canvas.getContext('2d');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
let width = 0, height = 0;

function resize() {
  const ratio = Math.min(devicePixelRatio || 1, 2);
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
}

const flies = Array.from({ length: 7 }, () => ({
  x: Math.random(),
  y: 0.45 + Math.random() * 0.5,
  angle: Math.random() * Math.PI * 2,
  speed: 0.00004 + Math.random() * 0.00004,
  // A short glow, then a random dark pause, re-rolled after every flash
  nextFlash: performance.now() + Math.random() * 7000,
  flashLength: 900 + Math.random() * 700,
}));

let last = performance.now();
let running = false;
function frame(now) {
  // rAF timestamps can lag performance.now() slightly, so never go negative
  const delta = Math.max(0, Math.min(now - last, 100));
  last = now;
  // Wander scaled to elapsed time, so 120 Hz screens don't make them twitchier
  const wander = 0.08 * Math.sqrt(delta / (1000 / 60));
  context.clearRect(0, 0, width, height);
  for (const fly of flies) {
    fly.angle += (Math.random() - 0.5) * wander;
    fly.x += Math.cos(fly.angle) * fly.speed * delta;
    fly.y += Math.sin(fly.angle) * fly.speed * delta * 0.6;
    if (fly.x < 0.03 || fly.x > 0.97) fly.angle = Math.PI - fly.angle;
    if (fly.y < 0.4 || fly.y > 0.97) fly.angle = -fly.angle;

    const into = now - fly.nextFlash;
    if (into > fly.flashLength) {
      fly.nextFlash = now + 2500 + Math.random() * 7500;
      fly.flashLength = 900 + Math.random() * 700;
    }
    if (into < 0 || into > fly.flashLength) continue;
    const glow = Math.sin(Math.PI * into / fly.flashLength) ** 2;

    const x = fly.x * width, y = fly.y * height;
    const halo = context.createRadialGradient(x, y, 0, x, y, 10);
    halo.addColorStop(0, `rgba(214,232,150,${0.35 * glow})`);
    halo.addColorStop(1, 'rgba(214,232,150,0)');
    context.fillStyle = halo;
    context.fillRect(x - 10, y - 10, 20, 20);
    context.fillStyle = `rgba(236,244,190,${0.7 * glow})`;
    context.beginPath();
    context.arc(x, y, 1.3, 0, Math.PI * 2);
    context.fill();
  }
  if (document.hidden) { running = false; return; }
  requestAnimationFrame(frame);
}

// Exactly one animation loop, also after switching tabs back and forth
function start() {
  if (running || document.hidden) return;
  running = true;
  last = performance.now();
  requestAnimationFrame(frame);
}

if (!reducedMotion) {
  new ResizeObserver(resize).observe(canvas);
  resize();
  document.addEventListener('visibilitychange', start);
  start();
}
