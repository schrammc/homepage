// Cave: a small prototype of an underground colony where light is the territory.
// A procedurally generated isometric cave. Fires light the dark, tents can only stand
// in the light, and lurkers wait wherever the light doesn't reach.
//
// This file holds the tools, the input and the main loop. The cave and its state are in
// world.js, the light in light.js, what grows and burns in simulation.js, the people in
// people.js and their range in range.js; the static layer is drawn in static.js and each
// frame in render.js, the sound made in sound.js. It opens on the menu (title.js), which Escape brings back.

import { world, seededRandom, newLooks, PILE_HOLDS, COSTS as BUILDING_COSTS, FOOD_COSTS as BUILDING_FOOD_COSTS, keyOf, tileOf, footprint, rebuildOccupancy, roomFor, generate, newFire, newPile, newField, newTent, newPost, newMine, newForge, newBrazier, besideVein, ventUnder, goodsIn, TOOL_COSTS as BUILDING_TOOL_COSTS, FORGE_SIZE, MINE_HOLDS, FORGE_HOLDS_IRON, FORGE_HOLDS_COAL, COAL_PER_PIECE, FORGE_MAKES, IRON_PER_PIECE, stock, food, pay, fieldOnSoil, walkable, toClear, redrawObject, bedsOf, BEDS_PER_TENT, campName, suggestName, NAME_LONGEST } from './world.ts';
import { lit, litToBuild, inPlaceLight, nearLight, fieldLight, GRASS_GROWS_ABOVE, FIRE_BEYOND_LIGHT } from './light.ts';
import { STEP, step, foundCamp, FIRST_LEAVES_AFTER, EATS_EVERY, residentsIn } from './simulation.ts';
import { rehome, takeResidents, anyoneLeft, FOOD_PER_HEAD } from './newcomers.ts';
import { MINE_CREW, FORGE_CREW, crewOf } from './people.ts';
import { newParty, sendParty, partyAt, PARTY_LIGHT_SECONDS, PARTY_REFILLS } from './parties.ts';
import { newCaravan, caravanAt, caravansOf, postOf, plan, CARAVANS_PER_POST, CARAVAN_COSTS, GOODS, STACK, KEEPS, HEALS_SECONDS } from './caravans.ts';
import { rangeTiles, settlementCovering, settlementRangeTiles, tooCloseToAnother, APART } from './range.ts';
import { useStickCursor, drawHud, hudAt, TOOLS, drawObjectMenu, objectMenuAt, drawNameBox, drawIntro, drawScene, drawBark } from './hud.ts';
import { newProtagonist, placeOpening, sendProtagonist, follower, findDonkey, survivorsJoin, protagonistFrom, FINDS_WITHIN, MEETS_WITHIN } from './protagonist.ts';
import { AT_THE_FIRE, BARKS } from './scenes.ts';
import type { SceneLine } from './scenes.ts';
import type { HudSpot, ToolName } from './hud.ts';
import { openGroup, clickGroup, pressGroup, highlightInGroup, closeGroup, groupDue, groupWaited } from './groups.ts';
import { buildStatic, redrawAreas, repaintTiles } from './static.ts';
import { fissureAt, surgeOf, dampAt, smothering } from './blackdamp.ts';
import { drawMenu, menuAt, menuButtons } from './title.ts';
import { startSound, toggleSound, soundOn, updateSound, playBuild, playRemove, storySound, storyOver } from './sound.ts';
import { camera, attach, render, clampCamera, centerOn, fitToWindow, tileAt, viewAt, screenOf, VIEW_W, VIEW_H } from './render.ts';
import type { Building, BuildingType, Campground, Footprint, Forge, Goods, Mine, Pile, TileKey, Fissure } from './world.ts';
import type { Party } from './parties.ts';
import type { Overlay } from './render.ts';
import type { Caravan } from './caravans.ts';
import type { MenuButton, MenuPage, MenuState, PlacedButton } from './title.ts';

// The cost tables, looked up by any tool's name: a tool a table doesn't name costs nothing of that kind
const COSTS: Partial<Record<string, number>> = BUILDING_COSTS;
const FOOD_COSTS: Partial<Record<string, number>> = BUILDING_FOOD_COSTS;
const TOOL_COSTS: Partial<Record<string, number>> = BUILDING_TOOL_COSTS;

const canvas = document.querySelector('.cave') as HTMLCanvasElement;
attach(canvas);
useStickCursor();

// ---------- Tools ----------

// A tile of the cave, as tileAt gives it
interface TileSpot { i: number; j: number }

let tool: ToolName = 'inspect', hover: TileSpot | null = null, dragging = false;
// Whether the next campground is placed turned, 2 x 3 instead of 3 x 2 (R); kept between placements
let tentTurned = false;
// Twice the simulation's pace, for the long waits of a game that is mostly watched (F or the button under Inspect)
let fast = false;
function toggleSpeed() {
  fast = !fast;
  hint = fast ? 'Twice the speed. F or the button again for normal speed.' : 'Normal speed.';
}
// What the pointer is over on the HUD (as hudAt gives it), and the line of hints above it
let hudHover: ReturnType<typeof hudUnder> = null;
const START_HINT = 'You are alone with a lantern. Click where you should go. It burns down in the dark and fills again in the light of a fire or a magma vent; with it out, the lurkers find you. Drag or use the arrow keys to look around. Escape for the menu.';
// Once the survivors have joined: the party that follows the protagonist founds the first camp
const LEAD_HINT = 'They follow you now, with the donkey and its supplies. Their people will need fields, which grow only on soil, the dark crumbly earth: lead them to some and press Enter to found a camp there.';
let hint = START_HINT;
// The exploration party the player has chosen (parties.js): a click on the cave sends it there, Enter founds a camp
let chosenParty: Party | null = null;
const CHOSEN_HINT = 'Click where the party should go. Enter founds a camp where it stands. Q lets go of it.';
// Whether the protagonist is chosen: a click on the cave sends them there. They are chosen when a game starts.
let heroChosen = false;
const HERO_HINT = 'Click where you should go. Click yourself to let go. E finds you again.';


// What each tool builds
const BUILD: Partial<Record<string, () => Building>> = {
  fire: newFire, pile: newPile, field: newField, post: newPost, mine: newMine, forge: newForge, brazier: newBrazier,
  tent: () => newTent(Math.floor(Math.random() * 4), world.time + 2500, [], tentTurned),  // empty: newcomers come to it from the dark
};

// What a click on the hovered tile would affect: a campground is centred on the cursor along its length,
// removing targets the whole object under it (`anchor`); everything else names the tool as its `type`
interface Target extends Footprint { type?: ToolName; turned?: boolean; anchor?: TileKey }
function targetOf(tile: TileSpot): Target {
  if (tool === 'remove') {
    const anchor = world.occupied.get(keyOf(tile.i, tile.j));
    if (anchor !== undefined) {
      const [length, depth] = footprint(world.objects.get(anchor)!);
      const [i, j] = tileOf(anchor);
      return { i, j, length, depth, anchor };
    }
  }
  if (tool === 'forge') return forgeTarget(tile);
  if (!BUILD[tool]) return { i: tile.i, j: tile.j, length: 1, depth: 1, type: tool };
  if (tool === 'tent') {
    const [length, depth] = footprint({ type: tool, turned: tentTurned });
    return { i: tentTurned ? tile.i : tile.i - 1, j: tentTurned ? tile.j - 1 : tile.j, length, depth, type: tool, turned: tentTurned };
  }
  const [length, depth] = footprint({ type: tool as BuildingType });
  return { i: tile.i, j: tile.j, length, depth, type: tool };
}

// A forge stands anywhere, but near a magma vent its footprint snaps over it: the vent's heat is a fire that needs
// no coal
function forgeTarget(tile: TileSpot): Target {
  for (const key of world.vents) {
    const [vi, vj] = tileOf(key);
    if (Math.abs(vi - tile.i) > 1 || Math.abs(vj - tile.j) > 1) continue;
    return { i: tile.i < vi ? vi - 1 : vi, j: tile.j < vj ? vj - 1 : vj, length: FORGE_SIZE, depth: FORGE_SIZE, type: 'forge' };
  }
  return { i: tile.i, j: tile.j, length: FORGE_SIZE, depth: FORGE_SIZE, type: 'forge' };
}

// Which settlement a build here would belong to, and be paid by: the one whose range (its light) covers it, or for
// a fire reaches close enough, or null
const ownerOf = (target: Target) => settlementCovering(target, target.type);

// Settlements stay apart: a fire whose light would reach into another settlement's
// A brazier lights two tiles further than a fire, so it keeps two tiles further off
const apartFor = (type: string | undefined) => (type === 'brazier' ? APART + 2 : APART);
const lightsUp = (type: string | undefined) => type === 'fire' || type === 'brazier';
const tooClose = (target: Target, owner: number | null) => lightsUp(target.type) && tooCloseToAnother(target.i, target.j, owner, apartFor(target.type)) !== null;

// Everything is built in the light, but a fire or brazier may stand up to half a fire's radius beyond it
const litEnough = (target: Target) => lightsUp(target.type) ? nearLight(target.i, target.j) : litToBuild(target);

// Whether a settlement has what a build costs, in stalks, potatoes and tools, and for a party three of its people
const PARTY_PEOPLE = 3;
const affords = (owner: number, name: string) => stock(owner) >= COSTS[name]! && food(owner) >= (FOOD_COSTS[name] ?? 0) && goodsIn(owner, 'tools') >= (TOOL_COSTS[name] ?? 0)
  && (name !== 'party' || bedsOf(owner).settled >= PARTY_PEOPLE);

function canPlace(target: Target) {
  if (tool === 'inspect') return false;
  if (tool === 'remove') return target.anchor !== undefined;
  const owner = ownerOf(target), type = target.type!;
  if (owner === null || !roomFor(target, type === 'forge') || !litEnough(target) || !affords(owner, type)) return false;
  if (type === 'field' && !fieldOnSoil(target.i, target.j)) return false;
  if (type === 'post' && postOf(owner) !== null) return false;
  if (type === 'mine' && !besideVein(target)) return false;
  if (tooClose(target, owner)) return false;
  return type === 'tent' ? lit(target) : true;
}

const NAMES: Partial<Record<string, string>> = { fire: 'A fire', tent: 'A campground', pile: 'A stockpile', field: 'A field', party: 'An exploration party', post: 'A trading post', mine: 'A mine', forge: 'A forge', brazier: 'An iron brazier' };
const costOf = (name: string) => `${NAMES[name]} costs ${COSTS[name] || 'nothing'}${COSTS[name] ? ' stalks' : ''}${FOOD_COSTS[name] ? ` and ${FOOD_COSTS[name]} potatoes` : ''}${TOOL_COSTS[name] ? ` and ${TOOL_COSTS[name]} tools` : ''}`;

// Why a build can't go here, for the hint
function whyNot(target: Target) {
  const owner = ownerOf(target), type = target.type!;
  if (type === 'mine' && !besideVein(target)) return 'A mine stands right beside a vein of iron ore (rust-flecked rock) or a seam of coal (black rock).';
  if (owner === null) return 'Out of reach. You can only build in a settlement\'s light, the lit ground its people can walk to from its fires.';
  if (stock(owner) < COSTS[type]!) return `Not enough stalks. ${costOf(type)}, and this settlement's stockpiles hold ${stock(owner)}.`;
  if (goodsIn(owner, 'tools') < (TOOL_COSTS[type] ?? 0)) return `Not enough tools. ${costOf(type)}, and this settlement's stockpiles hold ${goodsIn(owner, 'tools')}. A forge makes them.`;
  if (type === 'party' && bedsOf(owner).settled < PARTY_PEOPLE) return `Not enough people. ${PARTY_PEOPLE} of the camp's people set out with a party, and ${campName(owner)} has ${bedsOf(owner).settled}.`;
  if (!affords(owner, type)) return `Not enough potatoes. ${costOf(type)}, and this settlement's stockpiles hold ${food(owner)}.`;
  const room = target.length * target.depth === 1 ? 'a tile' : `${target.length} × ${target.depth} tiles`;
  if (!roomFor(target, type === 'forge')) return `Not enough room here. This needs ${room} of open floor.`;
  if (type === 'field' && !fieldOnSoil(target.i, target.j)) return 'Fields need soil: all four tiles on the dark, crumbly earth.';
  if (type === 'post' && postOf(owner) !== null) return `${campName(owner)} has its trading post already. There is one to a settlement.`;
  if (tooClose(target, owner)) return `Too close to ${campName(tooCloseToAnother(target.i, target.j, owner, apartFor(type))!)}. Settlements stay apart: a fire stands at least ${APART} tiles from another camp's light, a brazier ${APART + 2}.`;
  if (type === 'tent' && litToBuild(target)) return 'Too dark here. A tent needs to stand close to a fire.';
  if (lightsUp(type)) return `Too far into the dark. ${NAMES[type]} can stand at most ${FIRE_BEYOND_LIGHT} tiles beyond the light.`;
  return 'Too dark here. You can only build in the light.';
}

// What the hint line says once something is built
const BUILT: Partial<Record<string, string>> = {
  fire: 'A new fire. It burns four minutes unless workers feed it, and pushes the light outward.',
  tent: 'A campground: three tents, a bed in each. Newcomers come to it from the dark while the camp has food to spare.',
  field: 'Workers plant a field once it is lit well enough to grow, and bring the potatoes to a stockpile for potatoes.',
  pile: 'A stockpile for stalks. Choose in its menu what it stores: stalks for building and the fires, or potatoes, which the people eat.',
  post: 'A trading post, with a caravan. Click the post to give the caravan a route.',
  mine: `A mine. It digs only while a crew of ${MINE_CREW} works there; others carry what it digs to a stockpile for it.`,
  brazier: `An iron brazier, full of coal. It lights two tiles further than a fire and burns half an hour on a full load; workers feed it coal from a stockpile for coal. One coal mine keeps three burning.`,
  forge: `A forge. With a crew of ${FORGE_CREW} it turns ${IRON_PER_PIECE} iron and ${COAL_PER_PIECE} coal into a sword or a set of tools; choose which in its menu.`,
};

function useTool(tile: TileSpot) {
  const target = targetOf(tile);
  if (!canPlace(target)) {
    if (BUILD[tool]) hint = whyNot(target);
    return;
  }
  const middleI = target.i + target.length / 2, middleJ = target.j + target.depth / 2;
  // A party isn't built into the cave: it sets out from here, with the stalks and potatoes it takes along, and is
  // the one chosen at once
  if (tool === 'party') {
    const owner = ownerOf(target)!;
    pay(BUILDING_COSTS.party, target.i, target.j, owner);
    pay(BUILDING_FOOD_COSTS.party, target.i, target.j, owner, 'potatoes');
    chosenParty = newParty(target.i, target.j, takeResidents(owner, PARTY_PEOPLE)!);
    world.parties.push(chosenParty);
    world.lightChanges++;
    playBuild(tool, middleI, middleJ);
    tool = 'inspect';
    hint = `An exploration party sets out from ${campName(owner)}. ${CHOSEN_HINT}`;
    return;
  }
  if (tool === 'remove') {
    // A campground's people move into other free beds of the camp, or leave
    const anchor = target.anchor!;
    if (world.objects.get(anchor)!.type === 'tent') rehome(anchor);
    world.objects.delete(anchor);
    playRemove(middleI, middleJ);
  }
  else {
    const owner = ownerOf(target)!, type = target.type as BuildingType;
    const middle: [number, number] = [target.i + (target.length - 1) / 2, target.j + (target.depth - 1) / 2];
    if (COSTS[type]) pay(COSTS[type], ...middle, owner);
    if (TOOL_COSTS[type]) pay(TOOL_COSTS[type], ...middle, owner, 'tools');
    // A mine digs whatever it stands beside
    world.objects.set(keyOf(target.i, target.j), { ...(type === 'mine' ? newMine(besideVein(target)!) : type === 'forge' ? newForge('tools', ventUnder(target) !== null) : BUILD[type]!()), settlement: owner });
    shownSettlement = owner;
    playBuild(type, middleI, middleJ);
    hint = BUILT[type] ?? 'You can only build in the light.';
  }
  rebuildOccupancy();
  // A trading post comes with a caravan, resting beside it once the post blocks its tiles
  if (tool === 'post') {
    const key = keyOf(target.i, target.j);
    world.caravans.push(newCaravan(key));
    hint = `The trading post of ${campName(world.objects.get(key)!.settlement!)}, with a caravan. Click the post to give the caravan a route.`;
  }
  // A new stockpile's menu opens at once, to choose what it stores, and a forge's, to choose what it makes
  if (target.type === 'pile' || target.type === 'forge') objectMenu = keyOf(target.i, target.j);
  world.redraw.push(target);
}

// What opens a menu when clicked while inspecting
const WITH_MENU: (BuildingType | null | undefined)[] = ['post', 'pile', 'forge'];

// A click while inspecting: on a party, chooses it (or lets go of it, if it is the chosen one); anywhere else,
// sends the chosen party there
function clickWhileInspecting(tile: TileSpot) {
  // The protagonist, or the party that follows them, chooses them (or lets go)
  const hero = world.protagonist, party = partyAt(tile.i, tile.j);
  if (hero && hero.health > 0 && (protagonistFrom(tile.i + 0.5, tile.j + 0.5) < 1 || party?.follows)) {
    heroChosen = !heroChosen; chosenParty = null;
    hint = heroChosen ? HERO_HINT : 'Hover anything built to inspect it.';
    return;
  }
  if (heroChosen && hero && hero.health > 0) {
    hint = sendProtagonist(tile.i, tile.j) ? HERO_HINT : 'You can\'t get there: it needs open floor and a way to it.';
    return;
  }
  if (party) {
    chosenParty = party === chosenParty ? null : party;
    heroChosen = false;
    hint = chosenParty ? CHOSEN_HINT : 'Hover anything built to inspect it.';
    return;
  }
  if (!chosenParty) {
    // A trading post, or one of its caravans, opens the post's menu
    const anchor = world.occupied.get(keyOf(tile.i, tile.j)), caravan = caravanAt(tile.i, tile.j);
    const type = anchor !== undefined ? world.objects.get(anchor)!.type : null;
    const opened = caravan ? caravan.post : WITH_MENU.includes(type) ? anchor! : null;
    if (opened !== null) { objectMenu = opened; hint = 'Click a value to change it. Escape or X closes the menu.'; }
    return;
  }
  if (chosenParty.light <= 0) hint = 'The party\'s lantern is out. It goes nowhere in the dark.';
  else if (!sendParty(chosenParty, tile.i, tile.j)) hint = 'The party can\'t get there: it needs open floor and a way to it.';
  else hint = CHOSEN_HINT;
}

const FOUNDED_HINT = 'a fire, a campground where the party\'s three people live, a stockpile with the 14 stalks they carried and another with their 10 potatoes. They need a field on soil before the food runs out; with food to spare and free beds, more people come in from the dark.';

// E: the view jumps to the protagonist and chooses them, so they are found again after looking about the cave
function findHero() {
  const hero = world.protagonist;
  if (!hero || hero.health <= 0) return;
  selectTool('inspect', false);
  heroChosen = true; chosenParty = null;
  hint = HERO_HINT;
  centerOn(hero.i - 0.5, hero.j - 0.5);
}

// Enter: the chosen party founds a camp where it stands, and the player names it
// Enter pressed to hurry a scene along mustn't found a camp the moment it ends
const FOUNDS_AFTER_SCENE = 1000;
let sceneEnded = -Infinity;
function found() {
  if (performance.now() - sceneEnded < FOUNDS_AFTER_SCENE) return;
  // With the protagonist chosen, the party that follows them founds it, once it has its three people
  const party = chosenParty ?? (heroChosen ? follower() : null);
  if (heroChosen && !chosenParty && (!party || party.people.length < 3)) {
    hint = 'You have nobody to found a camp with yet.';
    return;
  }
  if (!party) return;
  const failed = foundCamp(party);
  if (!failed) {
    shownSettlement = party.settlement!;
    startNaming(party.settlement!, true);
    chosenParty = null;
    return;
  }
  hint = {
    dark: 'The party\'s lantern is out. It can\'t found a camp in the dark.',
    room: 'No room for a camp here: a fire, a campground and two stockpiles need open ground around the party.',
    near: `Too close to ${failed.why === 'near' ? campName(failed.settlement) : ''}. Settlements stay apart: take the party at least ${APART} tiles away from its light.`,
  }[failed.why];
}

// ---------- Trading posts: names, the menu, what caravans do ----------

const GOOD_NAMES: Record<Goods, string> = { stalks: 'stalks', potatoes: 'potatoes', coal: 'coal', iron: 'iron', swords: 'swords', tools: 'tools' };
const capital = (word: string) => word[0].toUpperCase() + word.slice(1);
// A trading post goes by its camp's name
const postName = (key: TileKey | null | undefined) => (key !== null && key !== undefined && world.objects.get(key)?.type === 'post' ? campName(world.objects.get(key)!.settlement!) : null);
const cargoText = (caravan: Caravan) => GOODS.filter(kind => caravan.cargo[kind]).map(kind => `${caravan.cargo[kind]} ${GOOD_NAMES[kind]}`).join(' and ');

// What a caravan is doing, or why it stays at home
function caravanStatus(caravan: Caravan) {
  const cargo = cargoText(caravan), withCargo = cargo ? ` with ${cargo}` : '';
  const hurt = caravan.health < 1 ? ` Struck by lurkers: ${Math.round(caravan.health * 100)} % left.` : '';
  if (caravan.state === 'out') return `On the way to ${postName(caravan.trip!.to) ?? 'a trading post'}${withCargo}.${hurt}`;
  if (caravan.state === 'back') return `On the way home${withCargo}.${hurt}`;
  if (caravan.state === 'resting') {
    const rest = caravan.rest!;
    const where = `${campName(rest.settlement)}`, then = rest.resume === 'out' ? `on to ${postName(caravan.trip!.to) ?? 'a trading post'}` : 'home';
    if (!rest.arrived) return `Badly hurt, ${Math.round(caravan.health * 100)} % left: turns aside to heal at ${where}${withCargo}.`;
    return `Heals at ${where}${withCargo}: ${Math.round(caravan.health * 100)} %, ${Math.ceil((1 - caravan.health) * HEALS_SECONDS)} s more, then ${then}.`;
  }
  const why = plan(caravan).why;
  if (why === 'cargo') return `Waits at home with ${cargo} that don't fit into the stores.`;
  if (why === 'healing') return `Heals at home from the lurkers' blows: ${Math.round(caravan.health * 100)} %, full in ${Math.ceil((1 - caravan.health) * HEALS_SECONDS)} s.`;
  if (why === 'route') return 'Rests at home. Choose a trading post for it to go to.';
  if (why === 'nothing') {
    const { there, back } = caravan.route;
    if (!there && !back) return 'Rests at home. Choose what it takes there or brings back.';
    return `Rests at home: nothing to carry. A camp gives what it has beyond a reserve of ${KEEPS.stalks} stalks and ${KEEPS.potatoes} potatoes (all its iron, swords and tools), up to ${STACK}, as far as the other end has room.`;
  }
  if (caravan.noWay) return `Can't find a way to ${postName(caravan.route.to)}.`;
  return 'About to set out.';
}

const describeCaravan = (caravan: Caravan) => `The caravan of ${postName(caravan.post)}: ${caravanStatus(caravan).replace(/^./, letter => letter.toLowerCase())}`;

// The menu of the post the player clicked, or null; and the name being typed for a camp, or null
interface Naming { settlement: number; text: string; selected: boolean; before: string; isNew: boolean }
let objectMenu: TileKey | null = null, naming: Naming | null = null;

// A camp is named when a party founds it, and renamed from its trading post's menu
function startNaming(settlement: number, isNew: boolean) {
  const name = world.names[settlement] ?? suggestName();
  world.names[settlement] = name;
  naming = { settlement, text: name, selected: true, before: name, isNew };
  hint = isNew ? 'Name the new camp: type, Enter to keep the name.' : 'Type a new name, Enter to keep it.';
}

function finishNaming(keep: boolean) {
  if (!naming) return;
  const name = keep && naming.text.trim() ? naming.text.trim() : naming.before;
  world.names[naming.settlement] = name;
  if (naming.isNew) hint = `${name}: ${FOUNDED_HINT}`;
  naming = null;
}

function typeName(event: KeyboardEvent) {
  if (!naming) return;
  const key = event.key;
  if (key === 'Enter') finishNaming(true);
  else if (key === 'Escape') finishNaming(false);
  else if (key === 'Backspace') { naming.text = naming.selected ? '' : naming.text.slice(0, -1); naming.selected = false; }
  else if (key.length === 1 && /[A-Za-z0-9 '-]/.test(key)) {
    if (naming.selected) { naming.text = ''; naming.selected = false; }
    if (naming.text.length < NAME_LONGEST) naming.text += key;
  }
  event.preventDefault();
}

const settlementName = (key: TileKey) => campName(world.objects.get(key)!.settlement!);
const goodsName = (kind: Goods | null) => (kind ? capital(GOOD_NAMES[kind]) : 'Nothing');

// What a stockpile holds and does, for its menu and the hint
function pileStatus(pile: Pile) {
  const old = toClear(pile);
  if (old) return `Still holds ${pile[old]} ${GOOD_NAMES[old]} from before. Workers carry them to another pile for ${GOOD_NAMES[old]}; then it takes ${GOOD_NAMES[pile.holds]}.`;
  const use = {
    potatoes: 'Tents within reach eat from it.', stalks: 'Spare stalks go here; workers fetch them for the fires.',
    iron: 'Iron from a mine goes here; workers fetch it for a forge in reach.', swords: 'Swords from a forge go here. They have no use yet.',
    tools: 'Tools from a forge go here. Building an iron brazier takes two.',
    coal: 'Coal from a mine goes here; workers fetch it for the braziers.',
  }[pile.holds];
  return `${pile[pile.holds]} of ${PILE_HOLDS} ${GOOD_NAMES[pile.holds]}. ${use}`;
}

// What a mine or forge is doing, or why not: for its menu and the hint
function worksStatus(key: TileKey, object: Mine | Forge) {
  const crew = crewOf(key), working = crew.filter(person => person.task === 'manning').length, needed = object.type === 'mine' ? MINE_CREW : FORGE_CREW;
  const progress = `${Math.floor(object.progress * 100)} %`;
  if (object.type === 'mine') {
    const kind = object.yields, held = object[kind];
    if (held >= MINE_HOLDS) return `${held} ${kind} waits to be carried to a stockpile for ${kind}; until then nobody digs.`;
    const waiting = held ? ` ${held} ${kind} waits to be carried away.` : '';
    return (working >= needed ? `Its crew digs: next ${kind} ${progress}.` : `Crew ${working} of ${needed}: it digs only with all ${needed}.`) + waiting;
  }
  const wares = FORGE_MAKES.filter(kind => object[kind]).map(kind => `${object[kind]} ${GOOD_NAMES[kind]}`).join(' and ');
  const coal = object.vent ? '' : ` Coal ${object.coal} of ${FORGE_HOLDS_COAL}.`;
  if (object.iron < IRON_PER_PIECE && !wares) return `Holds ${object.iron} iron: it needs ${IRON_PER_PIECE} for each piece, fetched from a stockpile for iron in reach.${coal}`;
  const state = object.iron < IRON_PER_PIECE ? `Waits for iron (${object.iron} of ${IRON_PER_PIECE}).`
    : !object.vent && object.coal < COAL_PER_PIECE ? 'Waits for coal: the braziers get theirs first.'
    : working >= needed ? `Its crew smiths: next piece ${progress}.` : `Crew ${working} of ${needed}: it smiths only with both.`;
  return `${state} Iron ${object.iron} of ${FORGE_HOLDS_IRON}.${coal}${wares ? ` ${capital(wares)} wait to be carried away.` : ''}`;
}

// The menu of a trading post, a stockpile or a forge, as hud.js draws it
function menuModel(key: TileKey) {
  const object = world.objects.get(key)!;
  if (object.type === 'forge') {
    return {
      name: 'Forge', subtitle: `Of ${settlementName(key)}`, rename: false, add: null,
      blocks: [{ title: 'What it makes', status: worksStatus(key, object), rows: [{ action: 'makes', label: 'Makes', value: goodsName(object.makes) }] }],
    };
  }
  if (object.type === 'pile') {
    return {
      name: 'Stockpile', subtitle: `Of ${settlementName(key)}`, rename: false, add: null,
      blocks: [{ title: 'What it stores', status: pileStatus(object), rows: [{ action: 'holds', label: 'Stores', value: goodsName(object.holds) }] }],
    };
  }
  const caravans = caravansOf(key);
  return {
    name: settlementName(key), subtitle: 'Its trading post', rename: true,
    blocks: caravans.map((caravan, index) => ({
      title: `Caravan ${index + 1}`, status: caravanStatus(caravan),
      rows: [
        { action: 'to', label: 'Goes to', value: postName(caravan.route.to) ?? 'Nowhere' },
        { action: 'there', label: 'Takes there', value: goodsName(caravan.route.there) },
        { action: 'back', label: 'Brings back', value: goodsName(caravan.route.back) },
      ],
    })),
    add: caravans.length < CARAVANS_PER_POST ? {
      label: `+ New caravan: ${CARAVAN_COSTS.stalks} stalks, ${CARAVAN_COSTS.potatoes} food`,
      short: stock(object.settlement!) < CARAVAN_COSTS.stalks || food(object.settlement!) < CARAVAN_COSTS.potatoes,
    } : null,
  };
}

// The choice after `current` in `choices`, or before it, round and round
const next = <T,>(choices: readonly T[], current: T, step: number): T => choices[(choices.indexOf(current) + step + choices.length) % choices.length];

// A click on a value's left half steps back through the choices, on its right half forward, as its arrows say
// `item` is a value in the open menu, as objectMenuAt gives it: a caravan's carries the caravan's `index`
function useMenu(item: HudSpot, x: number) {
  const step = x < item.x! + item.w! / 2 ? -1 : 1;
  // A menu item comes only from the open menu
  if (objectMenu === null) return;
  const key = objectMenu, caravans = caravansOf(key), caravan = item.index === undefined ? undefined : caravans[item.index];
  if (item.action === 'close') objectMenu = null;
  // A stockpile switched to another kind: what it held before is cleared out by the workers
  if (item.action === 'makes') {
    const forge = world.objects.get(key) as Forge;
    forge.makes = next(FORGE_MAKES, forge.makes, step);
    forge.progress = 0;
    return;
  }
  if (item.action === 'holds') {
    const pile = world.objects.get(key) as Pile;
    pile.holds = next(GOODS, pile.holds, step);
    redrawObject(key);
    return;
  }
  if (item.action === 'rename') startNaming(world.objects.get(key)!.settlement!, false);
  // Another caravan is paid for by the post's camp, from the stores nearest to the post
  if (item.action === 'add') {
    const settlement = world.objects.get(key)!.settlement!, [pi, pj] = tileOf(key);
    if (stock(settlement) < CARAVAN_COSTS.stalks || food(settlement) < CARAVAN_COSTS.potatoes) {
      hint = `A caravan costs ${CARAVAN_COSTS.stalks} stalks and ${CARAVAN_COSTS.potatoes} potatoes, and ${campName(settlement)} has ${stock(settlement)} stalks and ${food(settlement)} potatoes.`;
    } else {
      pay(CARAVAN_COSTS.stalks, pi, pj, settlement);
      pay(CARAVAN_COSTS.potatoes, pi, pj, settlement, 'potatoes');
      world.caravans.push(newCaravan(key));
      hint = 'A new caravan. Give it a route.';
    }
  }
  if (item.action === 'to') {
    const others = [...world.objects].filter(([other, object]) => object.type === 'post' && other !== key)
      .sort(([, a], [, b]) => campName(a.settlement!).localeCompare(campName(b.settlement!))).map(([other]) => other);
    caravan!.route.to = next([null, ...others], caravan!.route.to, step);
    if (!others.length) hint = 'There is no other trading post yet. Build one in another camp.';
  }
  if (item.action === 'there' || item.action === 'back') caravan!.route[item.action] = next([null, ...GOODS], caravan!.route[item.action], step);
  if (caravan) caravan.noWay = false;
}

const minutesLeft = (party: Pick<Party, 'light'>) => minutes(party.light * PARTY_LIGHT_SECONDS * 1000);
const minutesToFull = (party: Pick<Party, 'light'>) => minutes((1 - party.light) * PARTY_LIGHT_SECONDS / PARTY_REFILLS * 1000);
function describeParty(party: Party) {
  if (party.follows) return party.people.length ? 'The survivors, with the dead man\'s donkey and its supplies: they follow you, by your lantern.' : 'The dead man\'s donkey, with his supplies: it follows you, by your lantern.';
  const refilling = inPlaceLight(Math.floor(party.i), Math.floor(party.j));
  const lantern = refilling ? (party.light >= 1 ? 'its lantern is full: in this light it burns nothing.' : `its lantern fills up in this light, full in ${minutesToFull(party)}.`)
    : party.light > 0 ? `its lantern burns ${minutesLeft(party)} more in the dark.` : 'its lantern is out, and the lurkers are coming.';
  return `An exploration party: three people and a donkey with 14 stalks and 10 potatoes for a new camp; ${lantern}`;
}

function describeHero() {
  const hero = world.protagonist!;
  const refilling = inPlaceLight(Math.floor(hero.i), Math.floor(hero.j));
  const lantern = refilling ? (hero.light >= 1 ? 'Your lantern is full.' : `Your lantern fills up in this light, full in ${minutesToFull(hero)}.`)
    : hero.light > 0 ? `Your lantern burns ${minutesLeft(hero)} more in the dark.` : 'Your lantern is out, and the lurkers will find you. Get to the light.';
  const health = hero.health >= 1 ? '' : ` You are hurt (${Math.round(hero.health * 100)} %); the light heals you.`;
  return `${lantern}${health}`;
}

// What the renderer draws over the cave for the cursor: the footprint the next click affects, and when
// inspecting, a fire's fuel, the tiles a tent's workers look after, or how full a stockpile is
function overlay(): Overlay | null {
  // The chosen party is marked wherever the pointer is, with how much light it has left
  const partyShown = chosenParty && tool === 'inspect' ? { party: chosenParty, chosen: true } : null;
  const hero = world.protagonist && world.protagonist.health > 0 ? world.protagonist : null;
  const heroShown = hero && heroChosen && tool === 'inspect';
  if (heroShown) {
    // The hint line stays the game's (the opening's lines) unless the pointer is on the protagonist
    const onHero = hover && !dragging && protagonistFrom(hover.i + 0.5, hover.j + 0.5) < 1;
    const shown: Overlay = { hero: { chosen: true }, text: onHero ? `${describeHero()} ${HERO_HINT}` : undefined };
    if (hover && !dragging && protagonistFrom(hover.i + 0.5, hover.j + 0.5) >= 1) shown.footprint = { i: hover.i, j: hover.j, length: 1, depth: 1, valid: walkable(hover.i, hover.j) };
    return shown;
  }
  if (!hover || dragging) return partyShown && { party: partyShown, text: describeParty(chosenParty!) };
  if (hero && tool === 'inspect' && protagonistFrom(hover.i + 0.5, hover.j + 0.5) < 1) return { hero: { chosen: false }, text: `${describeHero()} Click to choose yourself.` };
  if (tool !== 'inspect') {
    const target = targetOf(hover);
    // What is about to be built is shaded in; removing only outlines what would go
    const shown: Overlay = { footprint: { ...target, valid: canPlace(target), shaded: tool !== 'remove' } };
    // Building is bound to a settlement's range: outline the range of the one that would build here, or of the
    // one shown in the HUD
    if (BUILD[tool] || tool === 'party') {
      const settlement = ownerOf(target) ?? settlementShown();
      if (settlement !== null) shown.range = settlementRangeTiles(settlement);
    }
    return shown;
  }
  const hoveredParty = partyAt(hover.i, hover.j);
  if (partyShown) {
    // Where a click would send it: the tile under the pointer, unless that is the party itself
    const shown: Overlay = { party: partyShown, text: `${describeParty(chosenParty!)} ${CHOSEN_HINT}` };
    if (hoveredParty !== chosenParty) shown.footprint = { i: hover.i, j: hover.j, length: 1, depth: 1, valid: chosenParty!.light > 0 && walkable(hover.i, hover.j) };
    return shown;
  }
  if (hoveredParty) return { party: { party: hoveredParty, chosen: false }, text: `${describeParty(hoveredParty)} Click it to choose it.` };
  const hoveredCaravan = caravanAt(hover.i, hover.j);
  if (hoveredCaravan) return { text: `${describeCaravan(hoveredCaravan)} Click its post for its route.` };
  const anchor = world.occupied?.get(keyOf(hover.i, hover.j));
  if (anchor === undefined) {
    // A vent is the cave's, not the player's, but worth a word once it has been seen
    const key = keyOf(hover.i, hover.j);
    const fissure = world.rifts?.has(key) && world.seen[key] ? fissureAt(key) : null;
    if (fissure) return { footprint: { i: hover.i, j: hover.j, length: 1, depth: 1, valid: true }, text: describeFissure(fissure) };
    if (world.seen[key] && dampAt(hover.i, hover.j) >= 0.1) return { text: describeDamp(dampAt(hover.i, hover.j)) };
    if (world.vents?.has(key) && world.seen[key]) {
      return { footprint: { i: hover.i, j: hover.j, length: 1, depth: 1, valid: true },
        text: 'A magma vent: a crack where the cave runs hot. It glows on its own, never goes out, and the lurkers keep out of its light.' };
    }
    if (world.ore?.has(key) && world.seen[key]) {
      return { footprint: { i: hover.i, j: hover.j, length: 1, depth: 1, valid: true },
        text: 'Iron ore in the rock. Nothing uses iron yet.' };
    }
    return null;
  }
  const object = world.objects.get(anchor)!, [i, j] = tileOf(anchor), [length, depth] = footprint(object);
  const shown: Overlay = { footprint: { i, j, length, depth, valid: true } };
  if (object.type === 'fire' || object.type === 'brazier') shown.fuel = { i, j, fuel: object.fuel };
  if (object.type === 'tent') shown.range = rangeTiles(anchor);
  // The bar shows what lies in the pile, which while it is cleared is still the old kind
  if (object.type === 'pile') {
    const kind = toClear(object) ?? object.holds;
    shown.stock = { i, j, share: object[kind] / PILE_HOLDS, kind };
  }
  if (object.type === 'mine') shown.stock = { i, j, share: object[object.yields] / MINE_HOLDS, kind: object.yields, above: 22 };
  if (object.type === 'forge') shown.stock = { i, j, share: object.progress, kind: 'progress', above: 30 };
  if (object.type === 'field' && object.planted) shown.stock = { i, j, share: object.growth, kind: 'crop', above: 12 };
  // A hungry tent: a red bar for the time it has left before its people leave
  if (object.type === 'tent' && object.hungrySince !== null) {
    shown.stock = { i: i + 0.5, j, share: Math.max(0, 1 - (world.time - object.hungrySince) / FIRST_LEAVES_AFTER), kind: 'hunger', above: 26 };
  }
  // Gnawed by lurkers: how far, after whatever else it says
  shown.text = describe(object, i, j) + (object.gnawed ? ` Gnawed by lurkers: ${Math.round(object.gnawed * 100)} %, it falls at 100.` : '');
  return shown;
}

// A fissure: what it is doing, and what blackdamp does
const DAMP_DOES = 'Blackdamp drowns light and smothers fires; strong light, of fires close together, thins it.';
function describeFissure(fissure: Fissure) {
  const { phase, reach } = surgeOf(fissure), steps = Math.round(reach);
  const doing = {
    quiet: 'A haze of it lingers around the rift.',
    gathering: `A surge is gathering in it: soon the damp rolls out, up to ${steps} steps.`,
    swelling: `It is surging: the damp rolls out, up to ${steps} steps.`,
    holding: `Its surge is out, ${steps} steps at most.`,
    ebbing: 'Its surge is ebbing back.',
  }[phase];
  return `A fissure breathing blackdamp. ${doing} ${DAMP_DOES}`;
}
function describeDamp(density: number) {
  return `Blackdamp, ${density >= 0.6 ? 'thick' : density >= 0.3 ? 'heavy' : 'thin'} here (${Math.round(density * 100)} %). ${DAMP_DOES}`;
}
// Said of a fire or brazier the damp lies on
function smothered(i: number, j: number) {
  const density = dampAt(i, j);
  return density < 0.05 ? '' : ` Blackdamp lies on it (${Math.round(density * 100)} %): it burns ${smothering(i, j).toFixed(1)} times as fast.`;
}

const minutes = (milliseconds: number) => {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

// What hovering an object tells about it, in the hint line
function describe(object: Building, i: number, j: number) {
  if (object.type === 'fire') return `A fire, ${Math.round(object.fuel * 100)} % fuel.${smothered(i, j)}`;
  if (object.type === 'brazier') return `An iron brazier, ${Math.round(object.fuel * 100)} % coal. It burns only coal.${smothered(i, j)}`;
  if (object.type === 'mine') return `A mine at a ${object.yields === 'coal' ? 'seam of coal' : 'vein of iron ore'}. ${worksStatus(keyOf(i, j), object)}`;
  if (object.type === 'forge') return `${object.vent ? 'A forge by a magma vent, whose heat is its fire' : 'A coal forge'}, making ${GOOD_NAMES[object.makes]}. ${worksStatus(keyOf(i, j), object)} Click it to choose what it makes.`;
  if (object.type === 'pile') return `A stockpile for ${GOOD_NAMES[object.holds]}. ${pileStatus(object)} Click it to choose what it stores.`;
  if (object.type === 'field') {
    if (object.planted) return `Potatoes, ${object.growth === 1 ? 'ripe, to be dug up' : `${Math.floor(object.growth * 100)} % grown`}.`;
    return fieldLight(i, j) >= GRASS_GROWS_ABOVE ? 'A bare field, waiting for a worker to plant it.' : 'A bare field, too dark for anything to grow.';
  }
  if (object.type === 'post') {
    const count = caravansOf(keyOf(i, j)).length;
    return `The trading post of ${campName(object.settlement!)}, with ${count === 1 ? 'one caravan' : `${count} caravans`}. Click it for its menu.`;
  }
  return describeCampground(object);
}

// A campground: who lives there, who is on the way, and how they eat
function describeCampground(tent: Campground) {
  const residents = residentsIn(tent), arriving = tent.beds.filter(resident => resident?.arriving).length, free = BEDS_PER_TENT - residents - arriving;
  const people = residents === 0 ? 'nobody lives here yet' : residents === 1 ? 'one person lives here' : `${residents} people live here`;
  const coming = arriving ? `, ${arriving === 1 ? 'one more is' : `${arriving} more are`} on the way in` : '';
  const beds = free ? `${free === 1 ? 'one tent is' : `${free} tents are`} free` : 'every tent is taken';
  const camp = tent.settlement!, { settled, arriving: all } = bedsOf(camp), needed = FOOD_PER_HEAD * (settled + all + 1);
  const why = !free ? '' : food(camp) < needed ? ` Newcomers come from the dark once ${campName(camp)}'s stockpiles hold ${needed} potatoes.` : ' Newcomers come from the dark while there is food to spare.';
  if (tent.hungrySince !== null) {
    return `A hungry campground: ${people}, with no potatoes in a stockpile in its camp's light. ${residents === 1 ? 'They leave' : 'One leaves'} in ${minutes(FIRST_LEAVES_AFTER - (world.time - tent.hungrySince))}.`;
  }
  const eats = residents ? ` They eat a potato every ${minutes(EATS_EVERY / residents)}, the next in ${minutes(tent.nextMeal - world.time)}.` : '';
  return `A campground of three tents, one bed each: ${people}${coming}; ${beds}.${eats}${why}`;
}

const randomSeed = () => Math.floor(Math.random() * 2 ** 31);
const seedInAddress = Number.parseInt(new URLSearchParams(location.search).get('seed') ?? '', 10);

// The seed goes into the address, so a cave worth keeping can be reloaded or shared
// The game starts with nothing built: the protagonist alone where generate() put the first fire, in open ground by
// mushroom beds, and the opening laid out from there (protagonist.ts): the dead man and his donkey, and further on
// the survivors at their fire. Soil may lie near or not: finding a plot to found the first camp by comes after.
function newCave(caveSeed: number) {
  tool = 'inspect'; hint = START_HINT; hover = null; hudHover = null; shownSettlement = null;
  objectMenu = null; naming = null;
  const [i, j] = generate(caveSeed);
  world.objects.delete(keyOf(i, j));
  rebuildOccupancy();
  chosenParty = null; heroChosen = true; scene = null; bark = null;
  world.protagonist = newProtagonist(i, j);
  world.opening = placeOpening(i, j);
  // A cave with no room for the opening: the protagonist starts with their party
  if (!world.opening) {
    const random = seededRandom(caveSeed ^ 0x0BE2);
    const party = newParty(i, j, Array.from({ length: 3 }, () => newLooks(random)));
    party.follows = true;
    world.parties.push(party);
    hint = LEAD_HINT;
  }
  partiesLost = 0;
  buildStatic();
  centerOn(i, j);
  const address = new URL(location.href);
  address.searchParams.set('seed', String(caveSeed));
  history.replaceState(null, '', address);
}

// ---------- The menu ----------

// Behind the title: a cave of its own with its first fire, kept burning, and nothing built. A cave chosen for a
// fire in an alcove of tall rock, with mushroom beds in its light and open ground in front.
const TITLE_SEED = 1042;
// Simulated before the screen shows, so grass has grown in the firelight and the lurkers have found its edge
const TITLE_HEAD_START = 1200;
// The story, told at the start of every new game: a second of black and silence, then a single beat of a deep drum, and
// the text fades in over the cave, paused. A click or any key skips it, or once it is there begins the game. It
// explains why people wander in from the dark.
const STORY = 'It is the year 1038 of the Second Era. The last stronghold of the dwarves has fallen to the dark that '
  + 'rose from below. The survivors wander the caverns, hiding, searching for light. This is the story of one who '
  + 'is alone in the dark.';
// Milliseconds of black before the drum, and of the fade after it
const STORY_SILENCE = 1000, STORY_FADE = 3000;
let storySince = 0;
// How far the story has faded in, 0 to 1, eased so it comes up gently and settles; with reduced motion it is there
// at once when the drum is struck
function storyFaded(now: number) {
  const into = (now - storySince - STORY_SILENCE) / STORY_FADE;
  if (into < 0) return 0;
  if (stillTitle || into >= 1) return 1;
  return into * into * (3 - 2 * into);
}

function tellStory() {
  screen = 'story'; storySince = performance.now(); keys.clear();
  storySound(STORY_SILENCE / 1000, STORY_FADE / 1000);
  canvas.setAttribute('aria-label', `${STORY} Click or press any key to begin.`);
}

// `screen` is 'game', 'story', 'scene' (a scene of the story plays, the game paused) or 'menu'; `page` the menu's page, 'main', 'settings' or 'over' (the game is lost). `inGame`
// once a game has started: the menu then lies over it, and the game is paused while it is open. Before, it lies over
// the start screen's cave.
type Screen = 'game' | 'story' | 'scene' | 'menu';
let screen: Screen = 'menu', page: MenuPage = 'main', inGame = false, menuHover: PlacedButton | null = null;
const stillTitle = matchMedia('(prefers-reduced-motion: reduce)').matches;
const gameLabel = canvas.getAttribute('aria-label')!;
const menuState = (): MenuState => ({ page, inGame, sound: soundOn() });

const keepFiresBurning = () => { for (const object of world.objects.values()) if (object.type === 'fire' || object.type === 'brazier') object.fuel = 1; };

function showTitle() {
  const [i, j] = generate(TITLE_SEED);
  for (let k = 0; k < TITLE_HEAD_START; k++) { keepFiresBurning(); step(); }
  world.redraw = []; world.fallen = [];
  buildStatic();
  // The fire a little above the middle, between the title and the buttons
  centerOn(i, j);
  camera.y += Math.round(VIEW_H * 0.06);
  clampCamera();
}

// The canvas's label says what the menu offers, as nothing of it is in the page's text
function openMenu(onPage: MenuPage = 'main') {
  screen = 'menu'; page = onPage; menuHover = null; keys.clear();
  // An open group would choose the moment the game goes on
  closeGroup();
  hover = null; hudHover = null; press = null; dragging = false; canvas.classList.remove('dragging');
  const offers = menuButtons(menuState()).filter(button => button.enabled).map(button => button.label).join(', ');
  if (onPage === 'over') {
    canvas.setAttribute('aria-label', 'Game over: nobody is left in the cave. Menu: Main Menu. Enter chooses it.');
    return;
  }
  canvas.setAttribute('aria-label', `Dark Cave${inGame ? ', paused' : ': a campfire in a dark cave, with eyes watching from the dark'}. Menu: ${offers}. Enter chooses the first${inGame ? ', Escape resumes' : ''}. Load game and Save game are not available yet.`);
}

function resume() {
  if (screen === 'story') storyOver();
  screen = 'game'; menuHover = null;
  canvas.setAttribute('aria-label', gameLabel);
}

// The first game takes the seed in the address, if there is one; every new game after it a cave of its own
let addressSeedUsed = false;
function startGame() {
  const caveSeed = !addressSeedUsed && Number.isFinite(seedInAddress) ? seedInAddress : randomSeed();
  addressSeedUsed = true;
  inGame = true; lostSince = null;
  newCave(caveSeed);
  tellStory();
}

function choose(button: MenuButton | null | undefined) {
  if (!button?.enabled) return;
  if (button.action === 'resume') resume();
  if (button.action === 'new-game') startGame();
  if (button.action === 'settings') openMenu('settings');
  if (button.action === 'back') openMenu('main');
  if (button.action === 'sound') { toggleSound(); openMenu('settings'); }
  if (button.action === 'main-menu') { inGame = false; showTitle(); openMenu('main'); }
}

// The game is lost when nobody is left and nobody can come: no one in a camp or on the way, no party, no camp that
// could take someone in. Game Over shows a few seconds later, so the last of it (a party taken, a fire going out) is
// seen first.
const GAME_OVER_AFTER = 3000;
let lostSince: number | null = null;
function checkLost(now: number) {
  // The protagonist's death ends the game; before the survivors join, nobody else counts
  const hero = world.protagonist, dead = !!hero && hero.health <= 0;
  const beforeJoining = !!world.opening && world.opening.stage !== 'joined';
  if (!dead && (beforeJoining || anyoneLeft())) { lostSince = null; return; }
  lostSince ??= now;
  if (now - lostSince >= GAME_OVER_AFTER) { lostSince = null; openMenu('over'); }
}

function menuUnder(event: PointerEvent) {
  const { x, y } = viewAt(event.clientX, event.clientY);
  return menuAt(x, y, VIEW_W, VIEW_H, menuState());
}

// Choosing the tool that is already chosen puts it away again: back to inspecting (not when a group chooses it: the
// player asked for it there). Choosing any tool closes an open group.
function selectTool(name: ToolName, toggles = true) {
  if (toggles && name === tool && name !== 'inspect') name = 'inspect';
  tool = name;
  chosenParty = null; heroChosen = false;
  objectMenu = null;
  closeGroup();
  hint = toolHint(name);
}
function toolHint(name: ToolName) {
  let hint = '';
  if (name === 'inspect') hint = 'Hover anything built to inspect it.';
  if (name === 'remove') hint = 'Click anything built to take it away. Nothing comes back, and a stockpile loses what it holds.';
  if (COSTS[name] !== undefined) hint = `${costOf(name)}, taken from the stockpiles. You can only build in the light.`;
  if (name === 'fire') hint = `${costOf(name)}, taken from the stockpiles. A fire can stand up to ${FIRE_BEYOND_LIGHT} tiles beyond a settlement's light, and pushes it out: the light is the settlement's reach.`;
  if (name === 'party') hint = `${costOf(name)}, taken from the stockpiles. It sets out from the light within a settlement's range, to found a new camp away from the others.`;
  if (name === 'post') hint = `${costOf(name)}, one to a settlement. Its caravans carry goods to other trading posts and back, on routes you give them.`;
  if (name === 'brazier') hint = `${costOf(name)}, taken from the stockpiles. It burns coal, lights two tiles further than a fire and burns half an hour when full; one coal mine keeps three going. It can stand up to ${FIRE_BEYOND_LIGHT} tiles beyond a settlement's light.`;
  if (name === 'mine') hint = `${costOf(name)}. It stands right beside a vein of iron ore (rust-flecked rock) or a seam of coal (black rock) and digs it, with a crew of ${MINE_CREW}.`;
  if (name === 'forge') hint = `${costOf(name)}. It turns ${IRON_PER_PIECE} iron and ${COAL_PER_PIECE} coal into tools or swords, with a crew of ${FORGE_CREW}. Built at a magma vent it burns no coal: the vent's heat is its fire.`;
  if (name === 'tent') hint = `${costOf(name)}: three small tents, a bed in each. People come in from the dark to free beds while the camp has potatoes to spare, ${FOOD_PER_HEAD} for each of its people, and leave when the food runs out. R turns it.`;
  if (name === 'pile') hint = `Free. Holds up to ${PILE_HOLDS} of one kind of goods, stalks or potatoes; its menu opens once it stands, to choose which.`;
  return hint;
}

// While a group is open, the hint is for its highlighted tool, and says how the group works
function groupHint() {
  const open = openGroup()!, entry = TOOLS.find(({ group }) => group === open.group)!;
  return `${toolHint(open.tools[open.highlight])} ${entry.key} again for the next, wait to choose it, or click one. Escape closes.`;
}

// Nothing can be built before the first camp: the HUD shows no tools and their keys do nothing until then
const canBuild = () => world.objects.size > 0;

// The HUD lies over the cave: what is under the pointer there is the HUD's, not the cave's
function hudUnder(event: PointerEvent) {
  const { x, y } = viewAt(event.clientX, event.clientY);
  return (objectMenu !== null && objectMenuAt(x, y, menuModel(objectMenu), VIEW_W)) || hudAt(x, y, VIEW_W, VIEW_H, openGroup(), canBuild());
}

// While inspecting, the hint line tells about the hovered object
let inspected: string | null = null;

// The settlement the HUD shows the stock of: the one under the pointer (what stands there, else whose range covers
// it), else the last one shown
let shownSettlement: number | null = null;
function settlementShown() {
  if (hover) {
    const anchor = world.occupied?.get(keyOf(hover.i, hover.j));
    const under = anchor !== undefined ? world.objects.get(anchor)!.settlement : settlementCovering({ i: hover.i, j: hover.j, length: 1, depth: 1 });
    if (under !== undefined && under !== null) shownSettlement = under;
  }
  if (shownSettlement === null || ![...world.objects.values()].some(object => object.settlement === shownSettlement)) {
    shownSettlement = [...world.objects.values()].find(object => object.type === 'tent')?.settlement ?? null;
  }
  return shownSettlement;
}

// What became of the parties since the last frame: founded or lost, the chosen one is let go of; a party the lurkers
// took is told in the hint
let partiesLost = 0;
function followParties() {
  if (chosenParty && !world.parties.includes(chosenParty)) chosenParty = null;
  if (world.tally.partiesLost === partiesLost) return;
  partiesLost = world.tally.partiesLost;
  hint = 'The lurkers took an exploration party in the dark.';
}

// A caravan struck or brought down by lurkers since the last frame, from the simulation's notes, which the sound
// takes after the frame is drawn
function followCaravans() {
  for (const { type, post, taken, settlement, leaving, why, fires } of world.fallen) {
    const name = postName(post) ?? 'a trading post';
    if (type === 'struck' && why === 'protagonist') hint = 'Lurkers struck you in the dark. Get to the light: it heals you and fills your lantern.';
    else if (type === 'struck' && why === 'protagonist-dead') hint = 'The lurkers struck you down in the dark.';
    else if (type === 'struck') hint = `Lurkers struck the caravan of ${name}${taken ? ` and took ${taken} of its goods` : ''}. It heals in a camp's light.`;
    if (type === 'caravan') hint = `Lurkers brought down the caravan of ${name} in the dark, with all it carried.`;
    if (type === 'rest') hint = `The caravan of ${name} is badly hurt and turns aside to rest at ${campName(settlement!)}, with its goods.`;
    // People coming and going
    if (type === 'came') hint = `Someone came in from the dark to live in ${campName(settlement!)}.`;
    if (type === 'left') hint = `Someone left ${campName(settlement!)} for the dark: ${why === 'hungry' ? 'there was no food' : 'their tent is gone, and no other bed was free'}.`;
    // The blackdamp
    if (type === 'rift') hint = 'A rift has opened in the dark. Blackdamp breathes out of it.';
    if (type === 'surge') hint = fires ? `Blackdamp is rising near ${campName(settlement!)}, drawn on by its ${fires} fires: the more past ten, the harder it pushes.` : `Blackdamp is rising near ${campName(settlement!)}. Fires close together hold it back.`;
    if (type === 'newcomer') hint = leaving ? `Lurkers took someone who was leaving ${campName(settlement!)}.` : `Lurkers took someone on the way to ${campName(settlement!)}.`;
  }
}

// ---------- The opening: barks and scenes ----------

// A short line said in passing over the one who says it, while the game goes on: over the protagonist, or over a
// fixed point in the cave
const BARK_SHOWS = 4500, BARK_FADES = 700;
let bark: { text: string; hero: boolean; i: number; j: number; until: number } | null = null;
function sayBark(text: string, hero: boolean, i = 0, j = 0) { bark = { text, hero, i, j, until: performance.now() + BARK_SHOWS }; }
function drawBarkOver(pixels: Uint8ClampedArray, width: number, height: number) {
  if (!bark) return;
  const left = bark.until - performance.now();
  if (left <= 0) { bark = null; return; }
  const hero = world.protagonist;
  const [x, y] = bark.hero && hero ? screenOf(hero.i, hero.j) : screenOf(bark.i, bark.j);
  drawBark(pixels, width, height, bark.text, x, y - 26, Math.min(1, left / BARK_FADES));
}

// A scene: its lines, the one shown, and when it began showing (page time); the game is paused meanwhile
const LETTERS_A_SECOND = 32;
let scene: { lines: SceneLine[]; index: number; since: number; whole: boolean; then: () => void } | null = null;
function playScene(lines: SceneLine[], then: () => void) {
  scene = { lines, index: 0, since: performance.now(), whole: false, then };
  screen = 'scene'; keys.clear(); bark = null;
  hover = null; hudHover = null; press = null; dragging = false; canvas.classList.remove('dragging');
  closeGroup(); objectMenu = null;
  canvas.setAttribute('aria-label', `${lines.map(line => `${line.speaker}: ${line.text}`).join(' ')} Click or press Enter for the next line, Escape to skip.`);
}
const lettersShown = (now: number) => {
  const line = scene!.lines[scene!.index];
  return scene!.whole || stillTitle ? line.text.length : Math.max(0, Math.floor((now - scene!.since - (line.pause ?? 0)) / 1000 * LETTERS_A_SECOND));
};
// Click, Enter or Space: the whole line at once, or the next; Escape: the rest of the scene skipped
function advanceScene(skip = false) {
  if (!scene) return;
  const line = scene.lines[scene.index];
  if (!skip && lettersShown(performance.now()) < line.text.length) { scene.whole = true; return; }
  if (!skip && scene.index < scene.lines.length - 1) { scene.index++; scene.since = performance.now(); scene.whole = false; return; }
  const then = scene.then;
  scene = null; sceneEnded = performance.now();
  screen = 'game';
  canvas.setAttribute('aria-label', gameLabel);
  then();
}
const drawSceneScreen = (pixels: Uint8ClampedArray, width: number, height: number) => {
  if (!scene) return;
  const line = scene.lines[scene.index], shown = lettersShown(performance.now());
  const last = scene.index === scene.lines.length - 1;
  drawScene(pixels, width, height, { speaker: line.speaker, text: line.text, shown, prompt: shown < line.text.length ? '' : last ? 'Click to go on' : 'Click for more' });
};

// What the protagonist comes upon, checked each frame of the game: the dead man (the donkey follows from then on),
// the survivors' fire without the donkey (they say who they wait for), and with it (the scene)
function followOpening() {
  const opening = world.opening, hero = world.protagonist;
  if (!opening || !hero || hero.health <= 0 || opening.stage === 'joined') return;
  const nearFire = protagonistFrom(opening.fire.i + 0.5, opening.fire.j + 0.5) < MEETS_WITHIN;
  if (opening.stage === 'alone' && protagonistFrom(opening.dead.i + 0.5, opening.dead.j + 0.5) < FINDS_WITHIN) {
    findDonkey();
    sayBark(BARKS.dead, true);
    hint = 'A dead man, his lantern gone out. His donkey follows you now, with the supplies it carries.';
  } else if (opening.stage === 'alone' && nearFire && !opening.asked) {
    opening.asked = true;
    const spot = opening.spots[0];
    sayBark(BARKS.noDonkey, false, spot.i, spot.j);
  } else if (opening.stage === 'donkey' && nearFire) {
    hero.path = [];
    centerOn(opening.fire.i, opening.fire.j);
    clampCamera();
    playScene(AT_THE_FIRE, () => { survivorsJoin(); hint = LEAD_HINT; heroChosen = true; });
  }
}

const drawGame = (pixels: Uint8ClampedArray, width: number, height: number) => {
  followParties();
  followOpening();
  drawBarkOver(pixels, width, height);
  followCaravans();
  const settlement = settlementShown();
  drawHud(pixels, width, height, { tool, people: settlement === null ? null : bedsOf(settlement), stock: settlement === null ? 0 : stock(settlement), food: settlement === null ? 0 : food(settlement), settlement, name: settlement === null ? null : campName(settlement), costs: COSTS, foodCosts: FOOD_COSTS, tools: settlement === null ? 0 : goodsIn(settlement, 'tools'), toolCosts: TOOL_COSTS, hint: openGroup() ? groupHint() : inspected ?? hint, fast, hovered: dragging ? null : hudHover, open: openGroup(), waited: groupWaited(performance.now()), building: canBuild() });
  if (objectMenu !== null && !WITH_MENU.includes(world.objects.get(objectMenu)?.type)) objectMenu = null;
  if (objectMenu !== null) drawObjectMenu(pixels, width, height, menuModel(objectMenu), hudHover);
  if (naming) drawNameBox(pixels, width, height, { ...naming, now: performance.now() });
};

const drawMenuScreen = (pixels: Uint8ClampedArray, width: number, height: number) =>
  drawMenu(pixels, width, height, { ...menuState(), hovered: menuHover, now: performance.now(), still: stillTitle });
const drawStory = (pixels: Uint8ClampedArray, width: number, height: number) => {
  const faded = storyFaded(performance.now());
  drawIntro(pixels, width, height, { text: STORY, faded, prompt: faded < 1 ? 'Click to skip' : 'Click to begin' });
};
const drawOver = (pixels: Uint8ClampedArray, width: number, height: number) => (screen === 'menu' ? drawMenuScreen : screen === 'story' ? drawStory : screen === 'scene' ? drawSceneScreen : drawGame)(pixels, width, height);

// ---------- Input: click to build, drag or arrow keys to look around ----------

let press: { x: number; y: number; cameraX: number; cameraY: number } | null = null;
canvas.addEventListener('pointerdown', event => {
  startSound();
  if (screen === 'menu') { choose(menuUnder(event)); return; }
  if (screen === 'story') { resume(); return; }
  if (screen === 'scene') { advanceScene(); return; }
  // A click anywhere while naming keeps the name typed so far
  if (naming) { finishNaming(true); return; }
  const onHud = hudUnder(event);
  if (onHud) {
    if (onHud.menu && onHud.action) useMenu(onHud, viewAt(event.clientX, event.clientY).x);
    if (onHud.group) clickGroup(onHud, performance.now());
    else if (onHud.stacked) selectTool(onHud.tool!, false);
    else if (onHud.tool) selectTool(onHud.tool);
    if (onHud.action === 'speed') toggleSpeed();
    return;
  }
  press = { x: event.clientX, y: event.clientY, cameraX: camera.x, cameraY: camera.y };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (screen === 'story' || screen === 'scene') return;
  if (screen === 'menu') { menuHover = menuUnder(event); return; }
  hudHover = press ? null : hudUnder(event);
  if (hudHover?.stacked) highlightInGroup(hudHover.index!, performance.now());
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
  if (screen === 'menu' || screen === 'scene') return;
  if (press && !dragging) {
    const tile = tileAt(event.clientX, event.clientY);
    if (tool === 'inspect') clickWhileInspecting(tile); else useTool(tile);
  }
  press = null; dragging = false; canvas.classList.remove('dragging');
});
canvas.addEventListener('pointerleave', () => { if (!press) { hover = null; hudHover = null; } });

// The keys are the ones the HUD shows on its buttons
const TOOL_KEYS = new Map(TOOLS.map(entry => [entry.key, entry]));
const keys = new Set<string>();
addEventListener('keydown', event => {
  // While a name is typed, every key is the name's (M and the tool keys included)
  if (naming && screen === 'game') { typeName(event); return; }
  // M stays a shortcut for the sound, wherever one is
  if (event.key === 'm' || event.key === 'M') { toggleSound(); if (screen === 'menu') openMenu(page); }
  else startSound();
  // Any key skips the story or, once it is told, begins
  if (screen === 'story') { if (event.key !== 'm' && event.key !== 'M') resume(); return; }
  if (screen === 'scene') {
    if (event.key === 'Escape') advanceScene(true);
    else if (event.key === 'Enter' || event.key === ' ') { advanceScene(); event.preventDefault(); }
    return;
  }
  if (screen === 'menu') {
    if (event.key === 'Enter') choose(menuButtons(menuState()).find(button => button.enabled));
    if (event.key === 'n' || event.key === 'N') startGame();
    if (event.key === 'Escape') { if (page === 'settings') openMenu('main'); else if (inGame && page === 'main') resume(); }
    return;
  }
  if (event.key === 'Escape') { if (openGroup()) closeGroup(); else if (objectMenu !== null) objectMenu = null; else openMenu('main'); return; }
  if (event.key === 'Enter') found();
  if (event.key === 'q' || event.key === 'Q') selectTool('inspect');
  if (event.key === 'e' || event.key === 'E') findHero();
  if ((event.key === 'r' || event.key === 'R') && tool === 'tent') tentTurned = !tentTurned;
  if (event.key === 'f' || event.key === 'F') toggleSpeed();
  const entry = canBuild() ? TOOL_KEYS.get(event.key) : undefined;
  if (entry?.group) pressGroup(entry, performance.now());
  else if (entry) selectTool(entry.tool!);
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'a', 'd', 'w', 's'].includes(event.key)) {
    keys.add(event.key); event.preventDefault();
  }
});
addEventListener('keyup', event => keys.delete(event.key));

// ---------- Main loop: 30 fps, exactly one loop, paused in hidden tabs ----------

const FRAME = 1000 / 30;
let last = performance.now(), sinceDraw = 0, unsimulated = 0, running = false;
function tick(now: number) {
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
  // The camera keeps its pace; only the cave runs faster. The start screen's cave plays on behind the menu; a game is
  // paused while the menu, the story or a scene is open. Paused, the time not yet simulated stands still too: it says
  // how far between their last two steps everyone is drawn, and while it grew and was thrown away every step, all
  // that moved jumped back and forth by a pixel three times a second.
  const paused = (screen === 'menu' && inGame) || screen === 'story' || screen === 'scene';
  if (!paused) unsimulated += fast && screen === 'game' ? 2 * delta : delta;
  while (unsimulated >= STEP) {
    unsimulated -= STEP;
    if (!inGame) keepFiresBurning();
    repaintTiles(step());
  }
  if (screen === 'game' && inGame) checkLost(now);
  // An open group chooses its highlighted tool once nothing has been pressed for a while
  const due = screen === 'game' ? groupDue(now) : null;
  if (due) selectTool(due, false);
  if (world.redraw.length) redrawAreas(world.redraw.splice(0));
  sinceDraw += delta;
  if (sinceDraw >= FRAME) {
    // Keep the remainder, so frames come at 30 a second on average whatever the display's rate
    sinceDraw = Math.min(sinceDraw - FRAME, FRAME);
    const shown = screen === 'game' ? overlay() : null;
    inspected = shown?.text ?? null;
    render(now, shown, unsimulated / STEP, drawOver);
    updateSound();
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
showTitle();
openMenu('main');
render(performance.now(), null, 0, drawOver);
start();
