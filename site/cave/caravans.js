// Caravans: two people, a donkey and a lantern, at home at a trading post. A post starts with one and can have up
// to CARAVANS_PER_POST. The player gives each caravan a route in the post's menu: the post it goes to, the goods it
// takes there and the goods it brings back (nothing or one of the goods, each way). Beyond that it isn't steered: it
// is a role in the frame of the post.
//
// Its rules, checked every LOOK_EVERY while it rests beside its post:
// - It goes only if there is something to carry, one way or the other. A camp gives up to STACK of a kind, but
//   never so much that it keeps fewer than KEEPS, and never more than the other end has room for (the stockpiles
//   that hold that kind). With nothing to carry either way it stays at home.
// - It loads what it takes there from its own camp's stores, nearest to its post first, and walks.
// - There it puts the goods into that camp's stores, nearest to that post first, loads what it brings back by the
//   same rules, and walks home, where it unloads into its own stores.
// - What doesn't fit stays on the donkey. At home it doesn't set out again until all of it has been put away.
// The route is read when it sets out: changed on the way, it counts from the next tour. Its lantern burns while it
// travels and never runs out; at home it is put out. If its post is taken away the caravan goes with it; if the post
// it is going to is, it turns back.
// Travelling through the dark it may be struck by a pack of lurkers (lurkers.js): each strike costs a third of its
// health and 30 % of the goods it set out with on that leg (`setOutWith`), and three strikes are its end. In the light
// of a camp or a vent it heals, from nothing to full in HEALS_SECONDS, at home and on the way alike. Struck down to
// half or less, it turns aside to rest at a lit camp near its way, or at the post it is going to, and heals to full
// there before it goes on, goods and all (see Rest stops below).

import { world, GOODS, POST_SIZE, keyOf, tileOf, walkable, pay, redrawObject, roomIn } from './world.js?v=ASSET_VERSION';
import { findPath, waypoints, walkingDistances } from './paths.js?v=ASSET_VERSION';
import { livingSettlements, settlementLit } from './range.js?v=ASSET_VERSION';
import { PARTY_SPEED } from './parties.js?v=ASSET_VERSION';
import { placeLitAt } from './light.js?v=ASSET_VERSION';

export const STACK = 20, CARAVANS_PER_POST = 2;
// A camp's reserve of what it lives on; iron, swords and tools it gives away to the last
export const KEEPS = { stalks: 10, potatoes: 10 };
// A post comes with one caravan; another costs this much, from the post's own camp
export const CARAVAN_COSTS = { stalks: 10, potatoes: 10 };
export { GOODS };
const LOOK_EVERY = 5000;
// As a party's lantern fills in the light: two minutes from nothing to full
export const HEALS_SECONDS = 120;
// Struck down to half its health or less on the way, a caravan stops at a lit camp along its way to heal to full
// before it goes on: two more strikes on the same leg would be its end. Only a camp it reaches with at most
// REST_DETOUR steps of walking more than the way it would have gone anyway, so it doesn't wander off its route
// (at 0.6 tiles a second, about 20 s more through the dark); of those, the nearest. Where that is the camp it is
// going to, it rests there: at the other post before it turns for home, at home as always.
export const REST_BELOW = 0.5;
const REST_DETOUR = 12;

const hairColors = ['#3b2a22', '#6b4a2a', '#2a2a2e', '#8a6a3a'];
const skinColors = ['#e8b48e', '#c48e6a', '#8a5e44'];
const shirtColors = ['#5a4a2a', '#6a3b36', '#3b5a5c', '#7a5a3a'];
const pick = list => list[Math.floor(Math.random() * list.length)];

// A free tile beside a post, where its caravans rest and set out from: in front first, as the stall faces the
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

// A new caravan for the post at `postKey`, resting beside it, with no route yet. A second one stands a little
// apart from the first. Its looks don't matter to the rules, so they come from Math.random, like a party's.
export function newCaravan(postKey) {
  const [i, j] = besidePost(postKey) ?? tileOf(postKey);
  const apart = caravansOf(postKey).length ? 0.45 : 0;
  return {
    post: postKey, i: i + 0.5 - apart, j: j + 0.5 + apart, fromI: i + 0.5 - apart, fromJ: j + 0.5 + apart, path: [],
    route: { to: null, there: null, back: null }, trip: null, state: 'home', cargo: Object.fromEntries(GOODS.map(kind => [kind, 0])),
    health: 1, setOutWith: Object.fromEntries(GOODS.map(kind => [kind, 0])), safeUntil: 0,
    light: 0, facing: 1, phase: Math.random() * 100, nextLook: world.time + LOOK_EVERY,
    people: Array.from({ length: 2 }, () => ({ hair: pick(hairColors), skin: pick(skinColors), shirt: pick(shirtColors) })),
  };
}

export const caravansOf = postKey => world.caravans.filter(caravan => caravan.post === postKey);

// The trading post of a settlement, or null: there is one to a settlement
export const postOf = settlement => {
  for (const [key, object] of world.objects) if (object.type === 'post' && object.settlement === settlement) return key;
  return null;
};

// ---------- A settlement's stores, of either kind ----------

const storesOf = settlement => [...world.objects].filter(([, object]) => object.type === 'pile' && object.settlement === settlement);
export const held = (settlement, kind) => storesOf(settlement).reduce((sum, [, store]) => sum + store[kind], 0);
export const room = (settlement, kind) => storesOf(settlement).reduce((sum, [, store]) => sum + roomIn(store, kind), 0);
// What a camp gives of a kind: up to a stack, keeping its reserve
const spare = (settlement, kind) => Math.max(0, held(settlement, kind) - (KEEPS[kind] ?? 0));

// Put `amount` into a settlement's stores of the kind, nearest to (i, j) first; returns what didn't fit
function store(settlement, kind, amount, i, j) {
  const stores = storesOf(settlement)
    .map(([key, object]) => { const [si, sj] = tileOf(key); return { key, object, distance: Math.hypot(si - i, sj - j) }; })
    .sort((a, b) => a.distance - b.distance);
  for (const { key, object } of stores) {
    if (!amount) break;
    const put = Math.min(amount, roomIn(object, kind));
    if (!put) continue;
    object[kind] += put; amount -= put;
    redrawObject(key);
  }
  return amount;
}

const unload = (caravan, settlement, postKey) => {
  const [i, j] = tileOf(postKey);
  for (const kind of GOODS) if (caravan.cargo[kind]) caravan.cargo[kind] = store(settlement, kind, caravan.cargo[kind], i, j);
};
const carrying = caravan => GOODS.some(kind => caravan.cargo[kind] > 0);

// ---------- The rules ----------

// What a tour on the caravan's route would carry each way, or why it stays at home: { why, there, back }, where
// `why` is null if it would set out. 'cargo': goods on the donkey that don't fit at home; 'healing': hurt by lurkers
// and not yet healed; 'route': no post to go to; 'nothing': nothing to carry either way.
export function plan(caravan) {
  const home = world.objects.get(caravan.post)?.settlement, { to, there, back } = caravan.route;
  if (carrying(caravan)) return { why: 'cargo' };
  // Hurt, it rests until it has healed: a caravan dies only of three strikes between two camps
  if (caravan.health < 1) return { why: 'healing' };
  const other = to !== null ? world.objects.get(to) : null;
  if (other?.type !== 'post' || to === caravan.post) return { why: 'route' };
  const amountThere = there ? Math.min(STACK, spare(home, there), room(other.settlement, there)) : 0;
  const amountBack = back ? Math.min(STACK, spare(other.settlement, back), room(home, back)) : 0;
  return { why: amountThere || amountBack ? null : 'nothing', there: amountThere, back: amountBack };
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
  if (!setOut(caravan, caravan.post)) arriveHome(caravan);
}

function arriveHome(caravan) {
  caravan.state = 'home'; caravan.path = []; caravan.trip = null; caravan.wantsRest = false; caravan.rest = null;
  if (caravan.light) world.lightChanges++;
  caravan.light = 0;
  caravan.nextLook = world.time + LOOK_EVERY;
  unload(caravan, world.objects.get(caravan.post).settlement, caravan.post);
}

// At the other post: unload, then load what goes back, by the rules as they stand now
function trade(caravan) {
  const other = world.objects.get(caravan.trip.to), home = world.objects.get(caravan.post).settlement;
  const before = caravan.cargo[caravan.trip.there] ?? 0;
  unload(caravan, other.settlement, caravan.trip.to);
  world.tally.traded += before - (caravan.cargo[caravan.trip.there] ?? 0);
  const back = caravan.trip.back;
  if (back) {
    const amount = Math.max(0, Math.min(STACK - caravan.cargo[back], spare(other.settlement, back), room(home, back)));
    if (amount) {
      const [i, j] = tileOf(caravan.trip.to);
      pay(amount, i, j, other.settlement, back);
      caravan.cargo[back] += amount;
      world.tally.traded += amount;
    }
  }
  caravan.setOutWith = { ...caravan.cargo };
  // Badly hurt: it heals here, in this camp's light, before it sets out for home
  if (caravan.wantsRest) { restHere(caravan, other.settlement, 'back'); return; }
  goHome(caravan);
}

// ---------- Rest stops ----------

// The lit ground of a camp to rest at on the way, { key, settlement }: the nearest within REST_DETOUR of its way. Null
// where there is none, or where it is the camp it is going to anyway.
function restStop(caravan) {
  const toward = caravan.state === 'out' ? caravan.trip.to : caravan.post;
  const goal = besidePost(toward);
  if (!goal) return null;
  const here = keyOf(Math.floor(caravan.i), Math.floor(caravan.j));
  const fromGoal = walkingDistances([keyOf(...goal)]).cost, direct = fromGoal[here];
  if (!Number.isFinite(direct)) return null;
  const fromHere = walkingDistances([here], direct + REST_DETOUR).cost;
  // The first camp along the way: the nearest lit ground within the detour
  let best = null, bestFromHere = Infinity;
  for (const settlement of livingSettlements()) {
    for (const key of settlementLit(settlement)) {
      if (fromHere[key] < bestFromHere && fromHere[key] + fromGoal[key] <= direct + REST_DETOUR) {
        best = { key, settlement }; bestFromHere = fromHere[key];
      }
    }
  }
  if (!best || best.settlement === world.objects.get(toward).settlement) return null;
  return best;
}

// Put out the lantern and heal where it stands, then go on with the leg `resume` ('out' or 'back')
function restHere(caravan, settlement, resume) {
  caravan.state = 'resting'; caravan.path = [];
  caravan.rest = { settlement, resume, arrived: true };
  if (caravan.light) world.lightChanges++;
  caravan.light = 0;
}

// Just struck down to half or less on the way: turn aside to a camp near the way, if there is one, keeping its goods
function turnAside(caravan) {
  caravan.wantsRest = true;
  const stop = restStop(caravan);
  if (!stop) return;
  const [i, j] = tileOf(stop.key);
  const tiles = findPath(Math.floor(caravan.i), Math.floor(caravan.j), (a, b) => a === i && b === j, i, j);
  if (!tiles) return;
  caravan.path = waypoints(caravan.i, caravan.j, tiles);
  caravan.path.push({ i: i + 0.5, j: j + 0.5 });
  caravan.rest = { settlement: stop.settlement, resume: caravan.state, arrived: false };
  caravan.state = 'resting';
  world.fallen.push({ type: 'rest', i: caravan.i, j: caravan.j, post: caravan.post, settlement: stop.settlement });
}

// Healed, or the light it rested in went out: on with the leg it broke off, or home if the post it went to is gone
function goOn(caravan) {
  const { resume } = caravan.rest;
  caravan.rest = null; caravan.wantsRest = false;
  if (resume === 'out' && world.objects.get(caravan.trip.to)?.type === 'post') {
    caravan.state = 'out';
    if (setOut(caravan, caravan.trip.to)) return;
  }
  goHome(caravan);
}

function look(caravan) {
  const home = world.objects.get(caravan.post).settlement;
  // Goods left on the donkey from the last tour go in first, as soon as there is room
  if (carrying(caravan)) unload(caravan, home, caravan.post);
  const { why, there } = plan(caravan);
  if (why) return;
  caravan.trip = { ...caravan.route };
  caravan.state = 'out';
  if (!setOut(caravan, caravan.trip.to)) { caravan.state = 'home'; caravan.trip = null; caravan.noWay = true; return; }
  caravan.noWay = false;
  if (there) {
    const [i, j] = tileOf(caravan.post);
    pay(there, i, j, home, caravan.trip.there);
    caravan.cargo[caravan.trip.there] += there;
  }
  caravan.setOutWith = { ...caravan.cargo };
}

export function updateCaravans(delta) {
  // A caravan whose post is gone goes with it
  world.caravans = world.caravans.filter(caravan => world.objects.get(caravan.post)?.type === 'post');
  for (const caravan of world.caravans) {
    caravan.fromI = caravan.i; caravan.fromJ = caravan.j;
    if (caravan.health < 1 && placeLitAt(Math.floor(caravan.i), Math.floor(caravan.j))) caravan.health = Math.min(1, caravan.health + delta / 1000 / HEALS_SECONDS);
    if (caravan.state === 'home') {
      if (world.time < caravan.nextLook) continue;
      caravan.nextLook = world.time + LOOK_EVERY;
      look(caravan);
      continue;
    }
    if (caravan.state === 'out' && world.objects.get(caravan.trip.to)?.type !== 'post') { goHome(caravan); continue; }
    if ((caravan.state === 'out' || caravan.state === 'back') && !caravan.wantsRest && caravan.health <= REST_BELOW) turnAside(caravan);
    if (caravan.state === 'resting' && caravan.rest.arrived) {
      if (caravan.health >= 1 || !placeLitAt(Math.floor(caravan.i), Math.floor(caravan.j))) goOn(caravan);
      continue;
    }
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
    else if (caravan.state === 'resting') restHere(caravan, caravan.rest.settlement, caravan.rest.resume);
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

// ---------- Names ----------

// A name for a new trading post, offered when it is built: two parts, a thing of the cave and a word for a small
// place (a nook, a dell, a croft), never one that sounds like a town. Not one already taken.
const NAME_STARTS = ['Moss', 'Ember', 'Glim', 'Fern', 'Ash', 'Bramble', 'Thistle', 'Wick', 'Cinder', 'Dusk', 'Lichen',
  'Root', 'Mole', 'Glow', 'Pebble', 'Tallow', 'Flint', 'Murk', 'Drip', 'Hob', 'Nettle', 'Toad', 'Candle', 'Spore',
  'Soot', 'Rush', 'Gloam', 'Burr', 'Mire', 'Lantern'];
const NAME_ENDS = ['nook', 'dell', 'cot', 'hollow', 'hearth', 'stead', 'end', 'bottom', 'combe', 'dingle', 'holt',
  'croft', 'hole', 'knap', 'fold', 'den'];
export const NAME_LONGEST = 14;
export function suggestName() {
  const taken = new Set([...world.objects.values()].filter(object => object.type === 'post').map(object => object.name?.toLowerCase()));
  for (let tries = 0; tries < 100; tries++) {
    const name = pick(NAME_STARTS) + pick(NAME_ENDS);
    if (name.length <= NAME_LONGEST && !taken.has(name.toLowerCase())) return name;
  }
  return 'Trading post';
}
