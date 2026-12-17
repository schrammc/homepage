// Cave: a small prototype of an underground colony where light is the territory.
// A procedurally generated isometric cave. Fires light the dark, tents can only stand
// in the light, and eyes watch from wherever the light doesn't reach.
//
// This file holds the tools, the input and the main loop. The cave and its state are in
// world.js, the light in light.js, grass and people in simulation.js, and all drawing
// in render.js.

import { world, MAP, TENT_LENGTH, TENT_DEPTH, PILE_SIZE, PILE_HOLDS, FIELD_SIZE, LARDER_SIZE, LARDER_HOLDS, COSTS, keyOf, tileOf, footprint, rebuildOccupancy, roomFor, generate, newFire, newPile, newField, newLarder, newMarker, newTent, stock, food, pay } from './world.js?v=ASSET_VERSION';
import { lit, litToBuild } from './light.js?v=ASSET_VERSION';
import { STEP, step, inWorkRange, buildStartingBase, fieldLight, STARVES_AFTER, MARKER_RANGE, tentsServedBy } from './simulation.js?v=ASSET_VERSION';
import { useStickCursor, drawHud, hudAt } from './hud.js?v=ASSET_VERSION';
import { camera, attach, buildStatic, repaintTiles, render, clampCamera, centerOn, fitToWindow, tileAt, viewAt, VIEW_W, VIEW_H } from './render.js?v=ASSET_VERSION';

const canvas = document.querySelector('.cave');
attach(canvas);
useStickCursor();

// ---------- Tools ----------

let tool = 'inspect', hover = null, dragging = false;
// What the pointer is over on the HUD (as hudAt gives it), and the line of hints above it
let hudHover = null;
let hint = 'Hover anything built to inspect it. Pick something to build below, Q to inspect again. Drag or use the arrow keys to look around.';


// What a click on the hovered tile would affect: a tent is centred on the cursor,
// removing targets the whole object under it
function targetOf(tile) {
  if (tool === 'tent') return { i: tile.i - 1, j: tile.j, length: TENT_LENGTH, depth: TENT_DEPTH };
  if (tool === 'pile') return { i: tile.i, j: tile.j, length: PILE_SIZE, depth: PILE_SIZE };
  if (tool === 'field') return { i: tile.i, j: tile.j, length: FIELD_SIZE, depth: FIELD_SIZE };
  if (tool === 'larder') return { i: tile.i, j: tile.j, length: LARDER_SIZE, depth: LARDER_SIZE };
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

const NAMES = { fire: 'A fire', tent: 'A tent', pile: 'A woodpile', field: 'A field', larder: 'A larder', marker: 'A marker' };
const costOf = name => `${NAMES[name]} costs ${COSTS[name] || 'nothing'}${COSTS[name] ? ' stalks' : ''}`;

// Why a build can't go here, for the hint
const ROOM_NEEDED = { fire: 'a tile', tent: '3 × 2 tiles', pile: '2 × 2 tiles', field: '2 × 2 tiles', larder: '2 × 2 tiles', marker: 'a tile' };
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
  else if (tool === 'tent') world.objects.set(key, newTent(Math.floor(Math.random() * 4), world.time + 2500));
  else if (tool === 'pile') world.objects.set(key, newPile());
  else if (tool === 'field') world.objects.set(key, newField());
  else if (tool === 'larder') world.objects.set(key, newLarder());
  else if (tool === 'marker') world.objects.set(key, newMarker());
  else world.objects.set(key, newFire());
  hint = tool === 'field' ? 'Workers plant a field near their tent once it is lit well enough to grow, and bring the potatoes to a larder.'
    : tool === 'larder' ? 'Every tent eats a potato a minute from a larder within its range.'
    : tool === 'marker' ? `A marker within a tent's range stretches it by ${MARKER_RANGE} tiles around the marker, and a second marker within that circle by ${MARKER_RANGE} more, as long as both are lit.`
    : 'You can only build in the light.';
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
    const shown = { footprint: { ...target, valid: canPlace(target), shaded: tool !== 'remove' } };
    // A marker about to be placed shows the circle it would add
    if (tool === 'marker') shown.markerRange = circleOf(target.i + 0.5, target.j + 0.5, MARKER_RANGE);
    return shown;
  }
  const anchor = world.occupied?.get(keyOf(hover.i, hover.j));
  if (anchor === undefined) return null;
  const object = world.objects.get(anchor), [i, j] = tileOf(anchor), [length, depth] = footprint(object);
  const shown = { footprint: { i, j, length, depth, valid: true } };
  if (object.type === 'fire') shown.fuel = { i, j, fuel: object.fuel };
  if (object.type === 'tent') shown.range = workRangeOf(anchor);
  if (object.type === 'marker') shown.markerRange = circleOf(i + 0.5, j + 0.5, MARKER_RANGE);
  if (object.type === 'pile') shown.stock = { i, j, share: object.stalks / PILE_HOLDS, kind: 'stalks' };
  if (object.type === 'larder') shown.stock = { i, j, share: object.potatoes / LARDER_HOLDS, kind: 'potatoes' };
  if (object.type === 'field' && object.planted) shown.stock = { i, j, share: object.growth, kind: 'crop', above: 12 };
  // A hungry tent: a red bar for the time it has left before its people leave
  if (object.type === 'tent' && object.hungrySince !== null && !object.abandoned) {
    shown.stock = { i: i + 0.5, j, share: 1 - (world.time - object.hungrySince) / STARVES_AFTER, kind: 'hunger', above: 34 };
  }
  shown.text = describe(object, i, j);
  return shown;
}

const minutes = milliseconds => {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

// What hovering an object tells about it, in the hint line
function describe(object, i, j) {
  if (object.type === 'fire') return `A fire, ${Math.round(object.fuel * 100)} % fuel.`;
  if (object.type === 'pile') return `A woodpile with ${object.stalks} of ${PILE_HOLDS} stalks.`;
  if (object.type === 'marker') {
    const served = tentsServedBy(keyOf(i, j)).length;
    return served ? `A marker, stretching the range of ${served === 1 ? 'one tent' : `${served} tents`}.`
      : 'A marker no tent reaches: it has to stand lit within a tent\'s range, or within the circle of a marker that does.';
  }
  if (object.type === 'larder') return `A larder with ${object.potatoes} of ${LARDER_HOLDS} potatoes.`;
  if (object.type === 'field') {
    if (object.planted) return `Potatoes, ${object.growth === 1 ? 'ripe, to be dug up' : `${Math.floor(object.growth * 100)} % grown`}.`;
    return fieldLight(i, j) >= 0.35 ? 'A bare field, waiting for a worker to plant it.' : 'A bare field, too dark for anything to grow.';
  }
  if (object.abandoned) return 'An abandoned tent. Its people went hungry for too long and left.';
  if (object.hungrySince !== null) return `A hungry tent: no potatoes in a larder within its range. Its people leave in ${minutes(STARVES_AFTER - (world.time - object.hungrySince))}.`;
  return `A tent. Its people eat again in ${minutes(object.nextMeal - world.time)}, from a larder within its range.`;
}

// The tiles within a tent's working range, kept until another tent is hovered or something changes
// (markers come and go with the light)
let rangeShown = { anchor: null, changes: -1, tiles: null };
function workRangeOf(anchor) {
  if (rangeShown.anchor !== anchor || rangeShown.changes !== world.changes) {
    const tiles = new Set();
    for (let i = 0; i < MAP; i++) for (let j = 0; j < MAP; j++) if (inWorkRange(anchor, i, j)) tiles.add(keyOf(i, j));
    rangeShown = { anchor, changes: world.changes, tiles };
  }
  return rangeShown.tiles;
}

// The tiles whose middle lies within `radius` of (ci, cj)
function circleOf(ci, cj, radius) {
  const tiles = new Set();
  for (let i = Math.floor(ci - radius); i <= ci + radius; i++) for (let j = Math.floor(cj - radius); j <= cj + radius; j++) {
    if (Math.hypot(i + 0.5 - ci, j + 0.5 - cj) <= radius) tiles.add(keyOf(i, j));
  }
  return tiles;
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
  if (name === 'inspect') hint = 'Hover anything built to inspect it.';
  if (COSTS[name] !== undefined) hint = `${costOf(name)}, taken from the woodpiles. You can only build in the light.`;
  if (name === 'marker') hint = `${costOf(name)}. Lit within a tent's range, it stretches the range ${MARKER_RANGE} tiles around itself; a second marker within that circle, ${MARKER_RANGE} more.`;
}

// The HUD lies over the cave: what is under the pointer there is the HUD's, not the cave's
function hudUnder(event) {
  const { x, y } = viewAt(event.clientX, event.clientY);
  return hudAt(x, y, VIEW_W, VIEW_H);
}

// While inspecting, the hint line tells about the hovered object
let inspected = null;
const drawOver = (pixels, width, height) =>
  drawHud(pixels, width, height, { tool, stock: stock(), food: food(), costs: COSTS, hint: inspected ?? hint, hovered: dragging ? null : hudHover });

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
  if (event.key === '4') selectTool('field');
  if (event.key === '5') selectTool('larder');
  if (event.key === '6') selectTool('marker');
  if (event.key === '7') selectTool('remove');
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
    const shown = overlay();
    inspected = shown?.text ?? null;
    render(now, shown, unsimulated / STEP, drawOver);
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
