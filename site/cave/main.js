// Cave: a small prototype of an underground colony where light is the territory.
// A procedurally generated isometric cave. Fires light the dark, tents can only stand
// in the light, and eyes watch from wherever the light doesn't reach.
//
// This file holds the tools, the input and the main loop. The cave and its state are in
// world.js, the light in light.js, grass and people in simulation.js, and all drawing
// in render.js.

import { world, MAP, TENT_LENGTH, TENT_DEPTH, PILE_SIZE, COSTS, keyOf, tileOf, footprint, rebuildOccupancy, roomFor, generate, newFire, newPile, stock, pay } from './world.js?v=ASSET_VERSION';
import { lit, litToBuild } from './light.js?v=ASSET_VERSION';
import { STEP, step, inWorkRange, buildStartingBase } from './simulation.js?v=ASSET_VERSION';
import { useStickCursor, drawHud, hudAt } from './hud.js?v=ASSET_VERSION';
import { camera, attach, buildStatic, repaintTiles, render, clampCamera, centerOn, fitToWindow, tileAt, viewAt, VIEW_W, VIEW_H } from './render.js?v=ASSET_VERSION';

const canvas = document.querySelector('.cave');
attach(canvas);
useStickCursor();

// ---------- Tools ----------

let tool = 'inspect', hover = null, dragging = false;
// What the pointer is over on the HUD (as hudAt gives it), and the line of hints above it
let hudHover = null;
let hint = 'Hover a fire, a tent or a woodpile to inspect it. Pick something to build below, Q to inspect again. Drag or use the arrow keys to look around.';


// What a click on the hovered tile would affect: a tent is centred on the cursor,
// removing targets the whole object under it
function targetOf(tile) {
  if (tool === 'tent') return { i: tile.i - 1, j: tile.j, length: TENT_LENGTH, depth: TENT_DEPTH };
  if (tool === 'pile') return { i: tile.i, j: tile.j, length: PILE_SIZE, depth: PILE_SIZE };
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
  if (tool === 'inspect') return false;
  if (tool === 'remove') return target.anchor !== undefined;
  if (!roomFor(target) || !litToBuild(target) || stock() < COSTS[tool]) return false;
  return tool === 'tent' ? lit(target) : true;
}

const NAMES = { fire: 'A fire', tent: 'A tent', pile: 'A woodpile' };
const costOf = name => `${NAMES[name]} costs ${COSTS[name] || 'nothing'}${COSTS[name] ? ' stalks' : ''}`;

// Why a build can't go here, for the hint
const ROOM_NEEDED = { fire: 'a tile', tent: '3 × 2 tiles', pile: '2 × 2 tiles' };
function whyNot(target) {
  if (stock() < COSTS[tool]) return `Not enough stalks. ${costOf(tool)}, and the woodpiles hold ${stock()}.`;
  if (!roomFor(target)) return `Not enough room here. This needs ${ROOM_NEEDED[tool]} of open floor.`;
  if (tool === 'tent' && litToBuild(target)) return 'Too dark here. A tent needs to stand close to a fire.';
  return 'Too dark here. You can only build in the light.';
}

function useTool(tile) {
  const target = targetOf(tile);
  if (!canPlace(target)) {
    if (tool !== 'inspect' && tool !== 'remove') hint = whyNot(target);
    return;
  }
  const key = keyOf(target.i, target.j);
  if (tool !== 'remove' && COSTS[tool]) pay(COSTS[tool], target.i + (target.length - 1) / 2, target.j + (target.depth - 1) / 2);
  if (tool === 'remove') world.objects.delete(target.anchor);
  else if (tool === 'tent') world.objects.set(key, { type: 'tent', variant: Math.floor(Math.random() * 4), nextSpawn: world.time + 2500 });
  else if (tool === 'pile') world.objects.set(key, newPile());
  else world.objects.set(key, newFire());
  hint = 'You can only build in the light. Hover a fire, a tent or a woodpile to inspect it.';
  rebuildOccupancy();
  buildStatic();
}

// What the renderer draws over the cave for the cursor: the footprint the next click affects, and when
// inspecting, a fire's fuel, the tiles a tent's workers look after, or how full a woodpile is
function overlay() {
  if (!hover || dragging) return null;
  if (tool !== 'inspect') {
    const target = targetOf(hover);
    // What is about to be built is shaded in; removing only outlines what would go
    return { footprint: { ...target, valid: canPlace(target), shaded: tool !== 'remove' } };
  }
  const anchor = world.occupied?.get(keyOf(hover.i, hover.j));
  if (anchor === undefined) return null;
  const object = world.objects.get(anchor), [i, j] = tileOf(anchor), [length, depth] = footprint(object);
  const shown = { footprint: { i, j, length, depth, valid: true } };
  if (object.type === 'fire') shown.fuel = { i, j, fuel: object.fuel };
  if (object.type === 'tent') shown.range = workRangeOf(anchor);
  if (object.type === 'pile') shown.stock = { i, j, stalks: object.stalks };
  return shown;
}

// The tiles within a tent's working range, kept until another tent is hovered
let rangeShown = { anchor: null, tiles: null };
function workRangeOf(anchor) {
  if (rangeShown.anchor !== anchor) {
    const tiles = new Set();
    for (let i = 0; i < MAP; i++) for (let j = 0; j < MAP; j++) if (inWorkRange(anchor, i, j)) tiles.add(keyOf(i, j));
    rangeShown = { anchor, tiles };
  }
  return rangeShown.tiles;
}

const randomSeed = () => Math.floor(Math.random() * 2 ** 31);

// The seed goes into the address, so a cave worth keeping can be reloaded or shared
function newCave(caveSeed) {
  const [i, j] = generate(caveSeed);
  buildStartingBase(i, j);
  buildStatic();
  centerOn(i, j);
  const address = new URL(location.href);
  address.searchParams.set('seed', String(caveSeed));
  history.replaceState(null, '', address);
}

// Choosing the tool that is already chosen puts it away again: back to inspecting
function selectTool(name) {
  if (name === tool && name !== 'inspect') name = 'inspect';
  tool = name;
  if (name === 'inspect') hint = 'Hover a fire, a tent or a woodpile to inspect it.';
  if (COSTS[name] !== undefined) hint = `${costOf(name)}, taken from the woodpiles. You can only build in the light.`;
}

// The HUD lies over the cave: what is under the pointer there is the HUD's, not the cave's
function hudUnder(event) {
  const { x, y } = viewAt(event.clientX, event.clientY);
  return hudAt(x, y, VIEW_W, VIEW_H);
}

const drawOver = (pixels, width, height) =>
  drawHud(pixels, width, height, { tool, stock: stock(), costs: COSTS, hint, hovered: dragging ? null : hudHover });

// ---------- Input: click to build, drag or arrow keys to look around ----------

let press = null;
canvas.addEventListener('pointerdown', event => {
  const onHud = hudUnder(event);
  if (onHud) {
    if (onHud.tool) selectTool(onHud.tool);
    if (onHud.action === 'new-cave') newCave(randomSeed());
    return;
  }
  press = { x: event.clientX, y: event.clientY, cameraX: camera.x, cameraY: camera.y };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  hudHover = press ? null : hudUnder(event);
  hover = hudHover ? null : tileAt(event.clientX, event.clientY);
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
canvas.addEventListener('pointerleave', () => { if (!press) { hover = null; hudHover = null; } });

const keys = new Set();
addEventListener('keydown', event => {
  if (event.key === 'q' || event.key === 'Q' || event.key === 'Escape') selectTool('inspect');
  if (event.key === '1') selectTool('fire');
  if (event.key === '2') selectTool('tent');
  if (event.key === '3') selectTool('pile');
  if (event.key === '4') selectTool('remove');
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
  if (world.staticChanged) { world.staticChanged = false; buildStatic(); }
  sinceDraw += delta;
  if (sinceDraw >= FRAME) {
    // Keep the remainder, so frames come at 30 a second on average whatever the display's rate
    sinceDraw = Math.min(sinceDraw - FRAME, FRAME);
    render(now, overlay(), unsimulated / STEP, drawOver);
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
render(performance.now(), overlay(), 0, drawOver);
start();
