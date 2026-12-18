// Caravans: two people, a donkey and a lantern, one to each trading post. A caravan fetches food for its own
// settlement from another one: it is a role in the frame of the trading post, not steered by hand.
//
// Its rules, checked every LOOK_EVERY while it rests beside its post with nothing on the donkey:
// - Its settlement has no field (one that grows its own food doesn't send out for it), and room in its larders.
// - It goes to the nearest other settlement that has a trading post and more than KEEPS potatoes in its larders.
// - There it takes up to CARRIES, never so much that the other settlement is left with fewer than KEEPS, and never
//   more than its own larders have room for, and walks back.
// - At home it puts the potatoes into its settlement's larders, the nearest to the post first. What doesn't fit
//   stays on the donkey for the next time, and it doesn't set out again while it carries anything.
// Its lantern burns while it travels and never runs out, so the lurkers keep away; at home it is put out. If its post
// is taken away the caravan goes with it; if the post it is going to is, it turns back.

import { world, LARDER_HOLDS, POST_SIZE, tileOf, walkable, food, pay, redrawObject } from './world.js?v=ASSET_VERSION';
import { findPath, waypoints } from './paths.js?v=ASSET_VERSION';
import { PARTY_SPEED } from './parties.js?v=ASSET_VERSION';

export const CARRIES = 6, KEEPS = 10;
const LOOK_EVERY = 5000;

const hairColors = ['#3b2a22', '#6b4a2a', '#2a2a2e', '#8a6a3a'];
const skinColors = ['#e8b48e', '#c48e6a', '#8a5e44'];
const shirtColors = ['#5a4a2a', '#6a3b36', '#3b5a5c', '#7a5a3a'];
const pick = list => list[Math.floor(Math.random() * list.length)];

// A free tile beside a post, where its caravan rests and sets out from: in front first, as the stall faces the
// camera. Null if the post is walled in.
function besidePost(postKey) {
  const [i, j] = tileOf(postKey);
  const around = [];
  for (let b = 0; b < POST_SIZE; b++) around.push([i + POST_SIZE, j + b]);
  for (let a = 0; a < POST_SIZE; a++) around.push([i + a, j + POST_SIZE]);
  around.push([i + POST_SIZE, j + POST_SIZE]);
  for (let b = 0; b < POST_SIZE; b++) around.push([i - 1, j + b]);
  for (let a = 0; a < POST_SIZE; a++) around.push([i + a, j - 1]);
  return around.find(([a, b]) => walkable(a, b)) ?? null;
}

// A new caravan for the post at `postKey`, resting beside it. Its looks don't matter to the rules, so they come from
// Math.random, like a party's.
export function newCaravan(postKey) {
  const [i, j] = besidePost(postKey) ?? tileOf(postKey);
  return {
    post: postKey, i: i + 0.5, j: j + 0.5, fromI: i + 0.5, fromJ: j + 0.5, path: [], state: 'home', target: null,
    carrying: 0, light: 0, facing: 1, phase: Math.random() * 100, nextLook: world.time + LOOK_EVERY,
    people: Array.from({ length: 2 }, () => ({ hair: pick(hairColors), skin: pick(skinColors), shirt: pick(shirtColors) })),
  };
}

// The trading post of a settlement, or null: there is one to a settlement
export const postOf = settlement => {
  for (const [key, object] of world.objects) if (object.type === 'post' && object.settlement === settlement) return key;
  return null;
};

// How many more potatoes a settlement's larders can take
export function larderRoom(settlement) {
  let room = 0;
  for (const object of world.objects.values()) if (object.type === 'larder' && object.settlement === settlement) room += LARDER_HOLDS - object.potatoes;
  return room;
}

const hasField = settlement => [...world.objects.values()].some(object => object.type === 'field' && object.settlement === settlement);

// Why a caravan resting at home stays there, or null if it would set out; with the post it would go to
export function whyHome(caravan) {
  const home = world.objects.get(caravan.post)?.settlement;
  if (caravan.carrying) return { why: 'full' };
  if (hasField(home)) return { why: 'field' };
  if (larderRoom(home) === 0) return { why: 'room' };
  const [pi, pj] = tileOf(caravan.post);
  let best = null, bestDistance = Infinity;
  for (const [key, object] of world.objects) {
    if (object.type !== 'post' || object.settlement === home || food(object.settlement) <= KEEPS) continue;
    const [i, j] = tileOf(key), distance = Math.hypot(i - pi, j - pj);
    if (distance < bestDistance) { best = key; bestDistance = distance; }
  }
  return best === null ? { why: 'nobody' } : { why: null, target: best };
}

// Walk to beside the post at `postKey`; false if there is no way
function setOut(caravan, postKey) {
  const goal = besidePost(postKey);
  if (!goal) return false;
  const [gi, gj] = goal;
  const tiles = findPath(Math.floor(caravan.i), Math.floor(caravan.j), (a, b) => a === gi && b === gj, gi, gj);
  if (!tiles) return false;
  caravan.path = waypoints(caravan.i, caravan.j, tiles);
  if (caravan.path.length) caravan.path[caravan.path.length - 1] = { i: gi + 0.5, j: gj + 0.5 };
  else caravan.path.push({ i: gi + 0.5, j: gj + 0.5 });
  if (!caravan.light) world.lightChanges++;
  caravan.light = 1;
  return true;
}

function goHome(caravan) {
  caravan.state = 'back';
  caravan.target = null;
  if (!setOut(caravan, caravan.post)) arriveHome(caravan);
}

function arriveHome(caravan) {
  caravan.state = 'home'; caravan.path = [];
  if (caravan.light) world.lightChanges++;
  caravan.light = 0;
  caravan.nextLook = world.time + LOOK_EVERY;
  // Into the larders, the nearest to the post first
  const home = world.objects.get(caravan.post).settlement, [pi, pj] = tileOf(caravan.post);
  const larders = [...world.objects].filter(([, object]) => object.type === 'larder' && object.settlement === home && object.potatoes < LARDER_HOLDS)
    .map(([key, larder]) => { const [i, j] = tileOf(key); return { key, larder, distance: Math.hypot(i - pi, j - pj) }; })
    .sort((a, b) => a.distance - b.distance);
  for (const { key, larder } of larders) {
    if (!caravan.carrying) break;
    const put = Math.min(caravan.carrying, LARDER_HOLDS - larder.potatoes);
    larder.potatoes += put; caravan.carrying -= put;
    redrawObject(key);
  }
}

function trade(caravan) {
  const source = world.objects.get(caravan.target).settlement, home = world.objects.get(caravan.post).settlement;
  const amount = Math.max(0, Math.min(CARRIES, food(source) - KEEPS, larderRoom(home)));
  if (amount) {
    const [ti, tj] = tileOf(caravan.target);
    pay(amount, ti, tj, source, 'potatoes');
    caravan.carrying = amount;
    world.tally.traded += amount;
  }
  goHome(caravan);
}

export function updateCaravans(delta) {
  // A caravan whose post is gone goes with it
  world.caravans = world.caravans.filter(caravan => world.objects.get(caravan.post)?.type === 'post');
  for (const caravan of world.caravans) {
    caravan.fromI = caravan.i; caravan.fromJ = caravan.j;
    if (caravan.state === 'home') {
      if (world.time < caravan.nextLook) continue;
      caravan.nextLook = world.time + LOOK_EVERY;
      const { why, target } = whyHome(caravan);
      if (why) continue;
      caravan.target = target;
      caravan.state = 'out';
      if (!setOut(caravan, target)) { caravan.state = 'home'; caravan.target = null; }
      continue;
    }
    if (caravan.state === 'out' && world.objects.get(caravan.target)?.type !== 'post') { goHome(caravan); continue; }
    const tileI = Math.floor(caravan.i), tileJ = Math.floor(caravan.j);
    let distance = PARTY_SPEED * delta;
    while (caravan.path.length) {
      const next = caravan.path[0], di = next.i - caravan.i, dj = next.j - caravan.j, left = Math.hypot(di, dj);
      if (Math.abs(di - dj) > 0.01) caravan.facing = di - dj > 0 ? 1 : -1;
      if (left > distance) { caravan.i += di / left * distance; caravan.j += dj / left * distance; break; }
      caravan.i = next.i; caravan.j = next.j; distance -= left;
      caravan.path.shift();
    }
    // The lantern's light follows it tile by tile, as a party's does
    if (Math.floor(caravan.i) !== tileI || Math.floor(caravan.j) !== tileJ) world.lightChanges++;
    if (caravan.path.length) continue;
    if (caravan.state === 'out') trade(caravan);
    else arriveHome(caravan);
  }
}

// The caravan on tile (i, j) or right beside it, the nearest, or null
export function caravanAt(i, j) {
  let best = null, bestDistance = 1.3;
  for (const caravan of world.caravans) {
    const distance = Math.hypot(caravan.i - (i + 0.5), caravan.j - (j + 0.5));
    if (distance < bestDistance) { best = caravan; bestDistance = distance; }
  }
  return best;
}

export const caravanOf = postKey => world.caravans.find(caravan => caravan.post === postKey) ?? null;
