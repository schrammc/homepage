// Cave: a small prototype of an underground colony where light is the territory.
// A procedurally generated isometric cave. Fires light the dark, tents can only stand
// in the light, and eyes watch from wherever the light doesn't reach.
//
// This file holds the tools, the input and the main loop. The cave and its state are in
// cave-world.js, light for the game's rules in cave-light.js, grass and people in
// cave-simulation.js, and all drawing in cave-render.js.

import { world, TENT_LENGTH, TENT_DEPTH, keyOf, tileOf, footprint, rebuildOccupancy, roomFor, generate } from './cave-world.js?v=ASSET_VERSION';
import { lit } from './cave-light.js?v=ASSET_VERSION';
import { STEP, step } from './cave-simulation.js?v=ASSET_VERSION';
import { camera, attach, buildStatic, repaintTiles, render, clampCamera, centerOn, fitToWindow, tileAt } from './cave-render.js?v=ASSET_VERSION';

const canvas = document.querySelector('.cave');
const hint = document.querySelector('.hint');
attach(canvas);

// ---------- Tools ----------

let tool = 'fire', hover = null, dragging = false;

// What a click on the hovered tile would affect: a tent is centred on the cursor,
// removing targets the whole object under it
function targetOf(tile) {
  if (tool === 'tent') return { i: tile.i - 1, j: tile.j, length: TENT_LENGTH, depth: TENT_DEPTH };
  if (tool === 'remove') {
    const anchor = world.occupied.get(keyOf(tile.i, tile.j));
    if (anchor !== undefined) {
      const [length, depth] = footprint(world.objects.get(anchor));
      const [i, j] = tileOf(anchor);
      return { i, j, length, depth, anchor };
    }
  }
  return { i: tile.i, j: tile.j, length: 1, depth: 1 };
}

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
  const key = keyOf(target.i, target.j);
  if (tool === 'remove') world.objects.delete(target.anchor);
  else if (tool === 'tent') world.objects.set(key, { type: 'tent', variant: Math.floor(Math.random() * 4), nextSpawn: world.time + 2500 });
  else world.objects.set(key, { type: 'fire', phase: Math.random() * 100 });
  hint.textContent = 'Tents need light. Drag or use the arrow keys to look around.';
  rebuildOccupancy();
  buildStatic();
}

// The outline of where the next click goes, for the renderer
function outline() {
  if (!hover || dragging) return null;
  const target = targetOf(hover);
  return { ...target, valid: canPlace(target) };
}

const randomSeed = () => Math.floor(Math.random() * 2 ** 31);

// The seed goes into the address, so a cave worth keeping can be reloaded or shared
function newCave(caveSeed) {
  const [i, j] = generate(caveSeed);
  buildStatic();
  centerOn(i, j);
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

let press = null;
canvas.addEventListener('pointerdown', event => {
  press = { x: event.clientX, y: event.clientY, cameraX: camera.x, cameraY: camera.y };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  hover = tileAt(event.clientX, event.clientY);
  if (!press) return;
  const dx = event.clientX - press.x, dy = event.clientY - press.y;
  if (!dragging && Math.hypot(dx, dy) > 5) { dragging = true; canvas.classList.add('dragging'); }
  if (dragging) {
    camera.x = press.cameraX - dx / camera.scale;
    camera.y = press.cameraY - dy / camera.scale;
    clampCamera();
  }
});
canvas.addEventListener('pointerup', event => {
  if (press && !dragging) useTool(tileAt(event.clientX, event.clientY));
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

const FRAME = 1000 / 30;
let last = performance.now(), sinceDraw = 0, unsimulated = 0, running = false;
function tick(now) {
  if (document.hidden) { running = false; return; }
  // A long gap (a slow frame, a breakpoint) is not made up for: the cave just carries on
  const delta = Math.max(0, Math.min(now - last, 250));
  last = now;
  const speed = 0.25 * delta;
  if (keys.has('ArrowLeft') || keys.has('a')) camera.x -= speed;
  if (keys.has('ArrowRight') || keys.has('d')) camera.x += speed;
  if (keys.has('ArrowUp') || keys.has('w')) camera.y -= speed;
  if (keys.has('ArrowDown') || keys.has('s')) camera.y += speed;
  if (keys.size) clampCamera();
  unsimulated += delta;
  while (unsimulated >= STEP) { unsimulated -= STEP; repaintTiles(step()); }
  sinceDraw += delta;
  if (sinceDraw >= FRAME) {
    // Keep the remainder, so frames come at 30 a second on average whatever the display's rate
    sinceDraw = Math.min(sinceDraw - FRAME, FRAME);
    render(now, outline(), unsimulated / STEP);
  }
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
render(performance.now(), outline(), 0);
start();
