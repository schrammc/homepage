// Checks for the cave, run with Node and Playwright from cave/ (npm run check -- <command> does the same):
//
//   node tools/check.ts snapshots <dir>       render fixed scenes into <dir>
//   node tools/check.ts compare <dirA> <dirB> count differing pixels between two runs
//   node tools/check.ts performance           render cost with one fire and with many,
//                                                       and the number of animation loops
//   node tools/check.ts balance [field] [minutes] [seed ...]
//                                                       fast-forward the starting base, left alone
//                                                       (or with one field added), and report where
//                                                       the stalks and the potatoes went
//   node tools/check.ts roundtrip            save a running game, load it, and check that it goes on
//                                                       exactly as the game it was saved from
//   node tools/check.ts stress [size]         a large cave (168 x 168 by default) with a colony of
//                                                       27 tents, about 80 people and 40 stand-ins for
//                                                       hostiles (A* and a shared flow field): simulation step times in Node, then
//                                                       frame times and static rebuilds in the browser
//
// The checks that open the page run on Vite's dev server, started here on a free port.
//
// Snapshots run on Playwright's fake clock with a seeded Math.random, so the same code
// draws the same pixels every time. A refactor that should change nothing must come
// out pixel for pixel identical: take snapshots before and after, then compare.
// They are read from the canvas at its own size (700 x 425 game pixels in the 1400 x 850 window), not from
// a scaled screenshot.

import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';
import { createServer } from 'vite';
import type { Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import type { AddressInfo } from 'node:net';
import { pathToFileURL } from 'node:url';
import type { Footprint, Patch, TileKey, World } from '../src/world.ts';
import type { CostField } from '../src/paths.ts';
import type { SavedGame } from '../src/save.ts';

// The game's modules as types, for those imported where TypeScript can't follow the path: the copies the stress
// check imports, and the page's imports from the dev server
type WorldModule = typeof import('../src/world.ts');
type SimulationModule = typeof import('../src/simulation.ts');
type LightModule = typeof import('../src/light.ts');
type RangeModule = typeof import('../src/range.ts');
type PathsModule = typeof import('../src/paths.ts');
type StaticModule = typeof import('../src/static.ts');
type PartiesModule = typeof import('../src/parties.ts');
type ColonyModule = typeof import('./colony.ts');

// What the checks put on the page's window to measure it
declare global {
  interface Window {
    pretendHidden: boolean;
    renderTimes: number[];
    frameCallbacks: number;
    frameStart: number;
    keepFiresBurning: () => void;
  }
}

const CAVE = path.join(import.meta.dirname, '..'), SOURCE = path.join(CAVE, 'src');
const SEED = 424242;

// The cave's size is a constant in world.ts. The stress check wants a larger one without a test hook in the
// game, so it rewrites that one line on the way out: in the files it serves, or in copies it imports in Node.
const MAP_LINE = /export const MAP = \d+;/;
function withMapSize(source: string, mapSize: number): string {
  if (!MAP_LINE.test(source)) throw new Error('world.ts no longer declares MAP as the check expects');
  return source.replace(MAP_LINE, `export const MAP = ${mapSize};`);
}

// Vite's dev server: each module is served on its own, so the checks can import the game's modules in the page
// (`/cave/src/world.ts`) and get the instances the game uses
async function serve({ mapSize }: { mapSize?: number } = {}) {
  const resize: Plugin = {
    name: 'map-size',
    transform: (code: string, id: string) => mapSize && id === path.join(SOURCE, 'world.ts') ? withMapSize(code, mapSize) : null,
  };
  const server = await createServer({
    root: CAVE, logLevel: 'error', plugins: [resize],
    server: { port: 0, host: '127.0.0.1', hmr: false, watch: null },
  });
  await server.listen();
  // Listening on a TCP port, so there is a server and its address is an AddressInfo, not a pipe's name
  return { url: `http://127.0.0.1:${(server.httpServer!.address() as AddressInfo).port}`, close: () => server.close() };
}

async function openCave(browser: Browser, base: string, { fakeClock, seed = SEED }: { fakeClock: boolean; seed?: number }) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 850 } });
  const errors: string[] = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(String(error)));
  if (fakeClock) {
    // Frozen from the start, so the clock moves only when runFor says so
    await page.clock.install({ time: 0 });
    await page.clock.pauseAt(1000);
    // The same sequence of "random" numbers on every run
    // Seeded again when Enter starts the game, so the game draws the same numbers whatever the start screen's
    // cave used (a capturing listener on window runs before the game's own)
    await page.addInitScript(() => {
      let state = 987654321;
      addEventListener('keydown', event => { if (event.key === 'Enter') state = 987654321; }, true);
      Math.random = () => {
        state = (state + 0x6D2B79F5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    });
  }
  // Lets the check pretend the tab is hidden, to see that the loop stops and restarts exactly once
  await page.addInitScript(() => {
    window.pretendHidden = false;
    Object.defineProperty(Document.prototype, 'hidden', { get: () => window.pretendHidden });
  });
  await page.goto(`${base}/cave/?seed=${seed}`);
  // Past the start screen into the game, as a player would, and past the story (any key but Enter, which seeds the
  // snapshot check's random numbers again)
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  // The canvas fills the window, so it is visible and has a box
  const box = (await page.locator('canvas.cave').boundingBox())!;
  return { page, errors, box };
}

const canvasPixels = (page: Page) => page.evaluate(() => {
  const source = document.querySelector('canvas.cave') as HTMLCanvasElement;
  const copy = document.createElement('canvas');
  copy.width = source.width; copy.height = source.height;
  const context = copy.getContext('2d')!;
  context.drawImage(source, 0, 0);
  return { data: Array.from(context.getImageData(0, 0, copy.width, copy.height).data), png: copy.toDataURL('image/png') };
});

// Clicks relative to the middle of the canvas, where the party founds the first camp. Clicks that
// can't build anything simply do nothing, which is the same on every run.
const FIRES = [[-150, 60], [150, 60], [0, -120], [-260, -40], [260, -40]];
const TENTS = [[-60, 0], [90, 30], [-200, 90], [20, -90], [200, -100], [-120, -110]];

async function snapshots(directory: string) {
  fs.mkdirSync(directory, { recursive: true });
  const server = await serve();
  const base = server.url;
  const browser = await chromium.launch();
  const { page, errors, box } = await openCave(browser, base, { fakeClock: true });
  const middle = [box.x + box.width / 2, box.y + box.height / 2];
  const scenes: Record<string, string> = {};
  async function take(name: string) {
    const { data, png } = await canvasPixels(page);
    const raw = Buffer.from(data);
    fs.writeFileSync(path.join(directory, `${name}.rgba`), raw);
    fs.writeFileSync(path.join(directory, `${name}.png`), Buffer.from(png.split(',')[1], 'base64'));
    scenes[name] = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
    console.log(`${name.padEnd(16)} ${scenes[name]}`);
  }

  await page.clock.runFor(500);
  await take('1-start');

  // The game starts with the protagonist alone; the opening (the dead man's donkey, the survivors' scene) is skipped
  // here: the three join them where they stand, as after the scene. Enter then founds the first camp, with the
  // protagonist chosen, and opens the box to name it (taken with the box), and Enter again keeps the name offered.
  await page.evaluate(async () => {
    const worldPath = '/cave/src/world.ts', partiesPath = '/cave/src/parties.ts';
    const { world, newLooks, seededRandom }: WorldModule = await import(worldPath);
    const { newParty }: PartiesModule = await import(partiesPath);
    const hero = world.protagonist!, random = seededRandom(5);
    const party = newParty(Math.floor(hero.i), Math.floor(hero.j), Array.from({ length: 3 }, () => newLooks(random)));
    party.follows = true;
    world.parties.push(party);
    if (world.opening) { world.opening.stage = 'joined'; world.opening.survivors = []; }
  });
  await page.clock.runFor(1200);
  await page.keyboard.press('Enter');
  await page.clock.runFor(500);
  await take('1-founded');
  await page.keyboard.press('Enter');

  await page.keyboard.press('1');
  for (const [dx, dy] of FIRES) await page.mouse.click(middle[0] + dx, middle[1] + dy);
  await page.keyboard.press('2');
  for (const [dx, dy] of TENTS) await page.mouse.click(middle[0] + dx, middle[1] + dy);
  await page.mouse.move(middle[0] + 250, middle[1] - 150);
  await page.clock.runFor(500);
  await take('2-built');

  // Long enough for grass to grow and people to come out of their tents
  await page.clock.runFor(40000);
  await take('3-after-40s');

  // Remove the first fire, let the dark come back, and pan the camera with the keyboard
  await page.keyboard.press('5');
  await page.mouse.click(middle[0], middle[1]);
  await page.keyboard.down('ArrowLeft');
  await page.clock.runFor(400);
  await page.keyboard.up('ArrowLeft');
  await page.mouse.move(middle[0] - 300, middle[1] + 150);
  await page.clock.runFor(20000);
  await take('4-fire-removed');

  fs.writeFileSync(path.join(directory, 'scenes.json'), JSON.stringify(scenes, null, 2));
  await browser.close();
  await server.close();
  if (errors.length) { console.error('Errors on the page:\n' + errors.join('\n')); process.exitCode = 1; }
}

function compare(first: string, second: string) {
  let different = false;
  for (const file of fs.readdirSync(first).filter(name => name.endsWith('.rgba')).sort()) {
    const a = fs.readFileSync(path.join(first, file)), b = fs.readFileSync(path.join(second, file));
    if (a.length !== b.length) { console.log(`${file.replace('.rgba', '').padEnd(16)} different sizes`); different = true; continue; }
    let pixels = 0;
    for (let index = 0; index < a.length; index += 4) {
      if (a[index] !== b[index] || a[index + 1] !== b[index + 1] || a[index + 2] !== b[index + 2]) pixels++;
    }
    if (pixels) different = true;
    console.log(`${file.replace('.rgba', '').padEnd(16)} ${pixels ? `${pixels} of ${a.length / 4} pixels differ` : 'identical'}`);
  }
  process.exitCode = different ? 1 : 0;
}

async function measurePerformance() {
  const server = await serve();
  const base = server.url;
  const browser = await chromium.launch();
  const { page, errors } = await openCave(browser, base, { fakeClock: false });
  // Time from the start of each animation frame to the moment the picture is handed to the canvas
  await page.evaluate(() => {
    window.renderTimes = []; window.frameCallbacks = 0;
    const request = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = callback => request(time => { window.frameCallbacks++; window.frameStart = performance.now(); callback(time); });
    const put = CanvasRenderingContext2D.prototype.putImageData;
    // Forwards whichever of putImageData's two forms the game called it with
    CanvasRenderingContext2D.prototype.putImageData = function (this: CanvasRenderingContext2D, ...args: [ImageData, number, number] | Parameters<typeof put>) {
      window.renderTimes.push(performance.now() - window.frameStart);
      return put.apply(this, args as Parameters<typeof put>);
    };
  });
  async function measure(label: string) {
    await page.evaluate(() => { window.renderTimes = []; });
    await page.waitForTimeout(2000);
    const times = (await page.evaluate(() => window.renderTimes)).sort((a, b) => a - b);
    const median = times[times.length >> 1], slow = times[Math.floor(times.length * 0.95)];
    console.log(`${label.padEnd(12)} ${(times.length / 2).toFixed(0).padStart(3)} frames/s, render median ${median.toFixed(1)} ms, 95th percentile ${slow.toFixed(1)} ms`);
  }
  await page.waitForTimeout(500);
  await measure('1 fire');
  // Straight through the modules: the build tools only work in the light, and this wants fires everywhere
  const placed = await page.evaluate(async () => {
    // From the dev server, as the game has them; paths TypeScript can't follow, so their types are named here
    const worldPath = '/cave/src/world.ts', staticPath = '/cave/src/static.ts';
    const { world, MAP, keyOf, roomFor, newFire, rebuildOccupancy }: WorldModule = await import(worldPath);
    const { buildStatic }: StaticModule = await import(staticPath);
    let count = 0;
    for (let i = 2; i < MAP - 2; i += 4) for (let j = 2; j < MAP - 2; j += 4) {
      if (roomFor({ i, j, length: 1, depth: 1 })) { world.objects.set(keyOf(i, j), newFire()); count++; }
    }
    rebuildOccupancy(); buildStatic();
    return count;
  });
  await page.mouse.move(0, 0);
  await measure(`${placed} fires`);

  // Hide and show the tab a few times: there must still be exactly one loop afterwards
  for (let round = 0; round < 3; round++) {
    await page.evaluate(() => { window.pretendHidden = true; document.dispatchEvent(new Event('visibilitychange')); });
    await page.waitForTimeout(100);
    await page.evaluate(() => { window.pretendHidden = false; document.dispatchEvent(new Event('visibilitychange')); });
    await page.waitForTimeout(100);
  }
  const perSecond = async () => {
    const before = await page.evaluate(() => window.frameCallbacks);
    await page.waitForTimeout(1000);
    return (await page.evaluate(() => window.frameCallbacks)) - before;
  };
  const display = await page.evaluate(() => new Promise<number>(resolve => {
    let count = 0; const start = performance.now();
    (function step() { count++; if (performance.now() - start < 1000) requestAnimationFrame(step); else resolve(count); })();
  }));
  const callbacks = await perSecond();
  // The counting loop above is itself a requestAnimationFrame loop, so it is measured first, on its own
  const loops = Math.round(callbacks / display);
  console.log(`loops        ${loops} after hiding and showing the tab three times (${callbacks} callbacks/s at ${display} frames/s)`);
  await browser.close();
  await server.close();
  if (errors.length) console.error('Errors on the page:\n' + errors.join('\n'));
  if (errors.length || loops !== 1) process.exitCode = 1;
}

// The simulation alone, in Node: no browser, no frames, so half an hour of game time takes a second or two.
// Every cave starts with its base (fire, tent, half-full stockpile of stalks) by the plot of soil nearest the start,
// and nobody builds anything.
const BALANCE_SEEDS = [424242, 99, 7, 1, 2, 3, 4, 5, 6, 8];
async function balance(withField: boolean, minutes: number, seeds: number[]) {
  // The game's modules in Node, as the browser has them: one instance of each
  const { world, MAP, generate, fires, stock, food, keyOf, roomFor, rebuildOccupancy, newField, FIELD_SIZE, fieldOnSoil, bedsOf } = await import('../src/world.ts');
  const { step, buildStartingBase, bedYield } = await import('../src/simulation.ts');
  const { inWorkRange, footprintInRange } = await import('../src/range.ts'), { FUEL_PER_STALK } = await import('../src/people.ts');
  // How many lit, walkable tiles can be reached from (i, j): a field that lowers it by more than its own
  // tiles has closed a passage
  const { lightAt, fieldLight } = await import('../src/light.ts');
  const reachable = (fromI: number, fromJ: number): number => {
    const seen = new Set([keyOf(fromI, fromJ)]), stack: [number, number][] = [[fromI, fromJ]];
    while (stack.length) {
      const [i, j] = stack.pop()!;
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ni = i + a, nj = j + b, key = keyOf(ni, nj);
        if (seen.has(key)) continue;
        if (ni < 0 || nj < 0 || ni >= MAP || nj >= MAP) continue;
        if (!(world.tiles[ni][nj] === 0 && !world.spires.has(key) && !world.occupied.has(key) && lightAt(ni, nj) >= 0.2)) continue;
        seen.add(key); stack.push([ni, nj]);
      }
    }
    return seen.size;
  };
  // One field on soil where the light is best, within the tent's range and closing no passage, as a player might
  // place it first
  const addField = (tentKey: TileKey): boolean => {
    // Counted from a tile beside the tent, where its people come out (not from the fire, which isn't walkable
    // and would join both sides of a passage it stands in)
    const [ti, tj] = [Math.floor(tentKey / MAP), tentKey % MAP];
    let startI: number | undefined, startJ: number | undefined;
    for (let i = ti - 1; i <= ti + 3 && startI === undefined; i++) for (let j = tj - 1; j <= tj + 2; j++) {
      const key = keyOf(i, j);
      if (world.tiles[i][j] === 0 && !world.spires.has(key) && !world.occupied.has(key)) { startI = i; startJ = j; break; }
    }
    // A campground always has open ground beside it, where its people come out
    const before = reachable(startI!, startJ!);
    let best: Footprint | null = null, bestLight = 0.35;
    for (let i = 1; i < MAP - 1; i++) for (let j = 1; j < MAP - 1; j++) {
      const target = { i, j, length: FIELD_SIZE, depth: FIELD_SIZE };
      if (!roomFor(target) || !fieldOnSoil(i, j) || !inWorkRange(tentKey, i + 0.5, j + 0.5)) continue;
      const light = fieldLight(i, j);
      if (light <= bestLight) continue;
      const key = keyOf(i, j);
      world.objects.set(key, { ...newField(), settlement: 1 }); rebuildOccupancy();
      // A field also blocks the walk the range is made of: the stockpiles must stay within it
      const closesPassage = reachable(startI!, startJ!) < before - FIELD_SIZE * FIELD_SIZE
        || [...world.objects].some(([store, object]) => object.type === 'pile'
          && !footprintInRange(tentKey, Math.floor(store / MAP), store % MAP, 2, 2));
      world.objects.delete(key); rebuildOccupancy();
      if (!closesPassage) { bestLight = light; best = target; }
    }
    if (best) { world.objects.set(keyOf(best.i, best.j), { ...newField(), settlement: 1 }); rebuildOccupancy(); }
    return Boolean(best);
  };
  // Soil is no longer promised at the start (December 2026): the player leads the party to a plot. The check does
  // the same, roughly: the first fire moves to open ground beside mushroom beds, as generate() chooses, but with
  // room for at least two fields on soil within 3.5 tiles, the nearest such spot to where the game starts
  const fireBySoil = (startI: number, startJ: number): [number, number] => {
    const fieldSpots: [number, number][] = [];
    for (let i = 1; i < MAP - 2; i++) for (let j = 1; j < MAP - 2; j++) if (fieldOnSoil(i, j)) fieldSpots.push([i + 1, j + 1]);
    let best: [number, number] | null = null, bestScore = Infinity;
    for (let i = 3; i < MAP - 3; i++) for (let j = 3; j < MAP - 3; j++) {
      const key = keyOf(i, j);
      if (world.tiles[i][j] !== 0 || world.spires.has(key) || world.soil[key]) continue;
      const spots = fieldSpots.filter(([fi, fj]) => Math.hypot(fi - i - 0.5, fj - j - 0.5) <= 3.5).length;
      if (spots < 2) continue;
      let open = 0;
      for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) open += world.tiles[i + a][j + b] === 0 ? 1 : 0;
      const beds = world.fungus.filter(patch => Math.hypot(patch.i - i, patch.j - j) <= 4).length;
      const score = Math.hypot(i - startI, j - startJ) * 0.1 - open * 0.4 - Math.min(beds, 3) * 3;
      if (score < bestScore) { bestScore = score; best = [i, j]; }
    }
    // generate() put the first fire at the start; every check cave has a spot by soil (else this throws, as it did)
    const fire = world.objects.get(keyOf(startI, startJ))!;
    world.objects.delete(keyOf(startI, startJ));
    world.objects.set(keyOf(best![0], best![1]), fire);
    rebuildOccupancy();
    return best!;
  };
  const burnsPerMinute = 60 / (240 * FUEL_PER_STALK);
  console.log(`${minutes} minutes of game time per cave, ${withField ? 'one field added at the start' : 'nothing built'}. A fire burns ${burnsPerMinute.toFixed(1)} stalks a minute.`);
  console.log('Beds: lit beds in the tent\'s range after one minute, and what they give together in stalks a minute.');
  console.log('Fuel: lowest, average and last; then every five minutes. Stalks: totals over the whole run.\n');
  console.log('Food: potatoes in the stockpiles at the start and end, dug, eaten; people: living there at the end (of beds), came, left, taken on the way, and when the camp was empty.\n');
  console.log('seed      beds  stalks/min   fuel low  avg  end   every 5 min                      stock      harvested burned wasted stored fetched inside');
  const started = Date.now();
  for (const seed of seeds) {
    const [startI, startJ] = generate(seed), [fireI, fireJ] = fireBySoil(startI, startJ);
    buildStartingBase(fireI, fireJ);
    const tentKey = [...world.objects].find(([, object]) => object.type === 'tent')?.[0];
    const fieldAdded = withField && tentKey !== undefined && addField(tentKey);
    // The starting base is the only settlement, number 1
    const startStock = stock(1), startFood = food(1);
    let emptyAt: number | null = null;
    let lowest = 1, total = 0, beds: Patch[] = [], outAt: number | null = null;
    const everyFive: string[] = [];
    const steps = minutes * 600;
    for (let k = 1; k <= steps; k++) {
      step();
      // The fire may be gone: lurkers bring down what stands in the dark
      const fuel = fires()[0]?.fuel ?? 0;
      lowest = Math.min(lowest, fuel); total += fuel;
      if (fuel === 0 && outAt === null) outAt = k / 600;
      if (emptyAt === null && bedsOf(1).settled === 0) emptyAt = k / 600;
      if (k === 600) beds = world.fungus.filter(patch => patch.green === 1 && tentKey !== undefined && inWorkRange(tentKey, patch.i, patch.j));
      if (k % 3000 === 0) everyFive.push(fuel.toFixed(2).slice(1));
    }
    const tally = world.tally, yieldPerMinute = beds.reduce((sum, patch) => sum + bedYield(patch), 0);
    const fuel = fires()[0]?.fuel ?? 0;
    console.log([
      String(seed).padEnd(9), String(beds.length).padStart(4), yieldPerMinute.toFixed(1).padStart(11),
      '  ', lowest.toFixed(2).padStart(7), (total / steps).toFixed(2).padStart(5), fuel.toFixed(2).padStart(5),
      '  ', everyFive.join(' ').padEnd(31),
      `${startStock} → ${stock(1)}`.padEnd(10),
      String(tally.harvested).padStart(10), String(tally.burned).padStart(7), String(tally.wasted).padStart(7),
      String(tally.stored).padStart(7), String(tally.fetched).padStart(8), String(tally.carriedInside).padStart(7),
      outAt === null ? '' : `  out after ${outAt.toFixed(1)} min`,
    ].join(' '));
    console.log(' '.repeat(10) + `food ${startFood} → ${food(1)}, dug ${tally.dug}, eaten ${tally.eaten}, by lurkers ${tally.lurkersAte}, buildings lost ${tally.destroyed}`
      + (withField && !fieldAdded ? ', no lit spot for a field' : '')
      + `; people ${bedsOf(1).settled}/${bedsOf(1).beds}, came ${tally.came}, left ${tally.left}, taken ${tally.newcomersTaken}`
      + (emptyAt === null ? '' : `, camp empty after ${emptyAt.toFixed(1)} min`));
  }
  console.log(`\n${seeds.length} caves in ${((Date.now() - started) / 1000).toFixed(1)} s`);
}

// ---------- Stress: a large cave and a grown colony ----------

const STRESS_SEED = 424242, STRESS_TENTS = 27, HOSTILES = 40;
// A grown colony keeps its fires going. Topped up only once low, so each still shrinks below half and its light
// changes step by step, as fires do in play.
function keepFiresBurning(world: World) {
  for (const object of world.objects.values()) if (object.type === 'fire' && object.fuel < 0.25) { object.fuel = 1; world.lightChanges++; }
}
const percentile = (sorted: number[], share: number): number => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))];
const timings = (times: number[]): string => {
  const sorted = [...times].sort((a, b) => a - b);
  return `median ${percentile(sorted, 0.5).toFixed(2)} ms, 95th ${percentile(sorted, 0.95).toFixed(2)}, 99th ${percentile(sorted, 0.99).toFixed(2)}, max ${sorted[sorted.length - 1].toFixed(2)}`;
};

// The simulation in Node, on copies of the modules with the cave's size rewritten
async function stressSimulation(mapSize: number, minutes: number) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cave-stress-'));
  for (const name of fs.readdirSync(SOURCE).filter(name => name.endsWith('.ts'))) {
    const source = fs.readFileSync(path.join(SOURCE, name), 'utf8');
    fs.writeFileSync(path.join(directory, name), name === 'world.ts' ? withMapSize(source, mapSize) : source);
  }
  // Copies of the game's modules, with the types of the originals
  const loadCopy = <Module>(name: string): Promise<Module> => import(pathToFileURL(path.join(directory, name)).href);
  const worldModule = await loadCopy<WorldModule>('world.ts'), simulation = await loadCopy<SimulationModule>('simulation.ts'), { findPath, walkingDistances, downhill } = await loadCopy<PathsModule>('paths.ts');
  const light = await loadCopy<LightModule>('light.ts'), range = await loadCopy<RangeModule>('range.ts'), { lightAt } = light;
  const { buildColony } = await import('./colony.ts');
  const { world, MAP, generate, walkable } = worldModule;

  const [fireI, fireJ] = generate(STRESS_SEED);
  const counts = buildColony({ ...worldModule, ...light, ...range, ...simulation }, STRESS_TENTS);
  const floor: [number, number][] = [];
  for (let i = 0; i < MAP; i++) for (let j = 0; j < MAP; j++) if (walkable(i, j)) floor.push([i, j]);
  console.log(`Cave ${MAP} x ${MAP}, ${floor.length} open tiles; colony: ${Object.entries(counts).map(([type, count]) => `${count} ${type}s`).join(', ')}`);

  // Stand-ins for hostiles, which don't exist yet. Half head for a random open tile every 3 s, each searching on
  // its own (A*, as a creature with a place to go). Half are drawn to the light and follow one shared flow field
  // to the nearest lit tile, worked out again every 3 s, a step each every half second. They don't move;
  // this is only the searching.
  const random = (() => { let state = 1234567; return () => ((state = (state * 1103515245 + 12345) >>> 0) / 4294967296); })();
  const hostiles = Array.from({ length: HOSTILES }, (_, k) => ({ at: floor[Math.floor(random() * floor.length)], next: k * 75, toward: k % 2 === 0 }));
  let towardLight: CostField | null = null, fieldUntil = 0;

  const stepTimes = [], hostileTimes = [];
  let people = 0, mostPeople = 0;
  const steps = minutes * 600;
  for (let k = 0; k < steps; k++) {
    keepFiresBurning(world);
    let started = performance.now();
    simulation.step();
    stepTimes.push(performance.now() - started);
    started = performance.now();
    if (world.time >= fieldUntil) {
      const litTiles = [];
      for (const [i, j] of floor) if (lightAt(i, j) >= 0.2) litTiles.push(worldModule.keyOf(i, j));
      towardLight = walkingDistances(litTiles).cost;
      fieldUntil = world.time + 3000;
    }
    for (const hostile of hostiles) {
      if (world.time < hostile.next) continue;
      const [i, j] = hostile.at;
      if (hostile.toward) {
        hostile.next = world.time + 3000;
        const [ti, tj] = floor[Math.floor(random() * floor.length)];
        findPath(i, j, (a, b) => a === ti && b === tj, ti, tj);
      // Worked out above in the first step, as the world's time starts at or past fieldUntil's 0
      } else { hostile.next = world.time + 500; downhill(towardLight!, i, j); }
    }
    hostileTimes.push(performance.now() - started);
    people = world.people.length; mostPeople = Math.max(mostPeople, people);
  }
  console.log(`${minutes} minutes of game time: ${mostPeople} people at most, ${people} at the end, ${world.tally.left} left for want of food, ${world.tally.came} came`);
  console.log(`  simulation step   ${timings(stepTimes)}   (a step every 100 ms)`);
  console.log(`  hostile searches  ${timings(hostileTimes)}   per step, ${HOSTILES} hostiles`);
  fs.rmSync(directory, { recursive: true });
  return { fireI, fireJ };
}

// Frames in the browser: the same colony, fast-forwarded a minute, then measured as the performance check does.
// Also how long the static layer takes to build, and how often the simulation asks for it.
async function stressFrames(mapSize: number) {
  const server = await serve({ mapSize });
  const base = server.url;
  const browser = await chromium.launch();
  const { page, errors } = await openCave(browser, base, { fakeClock: false, seed: STRESS_SEED });
  await page.evaluate(() => {
    window.renderTimes = [];
    const request = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = callback => request(time => { window.frameStart = performance.now(); callback(time); });
    const put = CanvasRenderingContext2D.prototype.putImageData;
    // Forwards whichever of putImageData's two forms the game called it with
    CanvasRenderingContext2D.prototype.putImageData = function (this: CanvasRenderingContext2D, ...args: [ImageData, number, number] | Parameters<typeof put>) {
      window.renderTimes.push(performance.now() - window.frameStart);
      return put.apply(this, args as Parameters<typeof put>);
    };
  });
  const report = await page.evaluate(async ([tents, keepFires]: [number, string]) => {
    // From the dev server, as the game has them; paths TypeScript can't follow, so their types are named here
    const worldPath = '/cave/src/world.ts', simulationPath = '/cave/src/simulation.ts', staticPath = '/cave/src/static.ts';
    const lightPath = '/cave/src/light.ts', rangePath = '/cave/src/range.ts', colonyPath = '/cave/tools/colony.ts';
    const worldModule: WorldModule = await import(worldPath);
    const simulation: SimulationModule = await import(simulationPath);
    const layer: StaticModule = await import(staticPath);
    const light: LightModule = await import(lightPath), range: RangeModule = await import(rangePath);
    const { buildColony }: ColonyModule = await import(colonyPath);
    const { world } = worldModule;
    world.people = [];
    buildColony({ ...worldModule, ...light, ...range, ...simulation }, tents);
    // The function above, sent over as its source
    const keepFiresBurning = new Function('world', `(${keepFires})(world)`) as (world: World) => void;
    window.keepFiresBurning = () => keepFiresBurning(world);
    setInterval(window.keepFiresBurning, 100);
    // Every redraw of the static layer the simulation asks for during its third minute, once the colony is busy
    let redraws = 0;
    for (let k = 0; k < 1800; k++) {
      keepFiresBurning(world);
      simulation.step();
      if (k >= 1200) redraws += world.redraw.length;
      world.redraw = [];
    }
    let started = performance.now();
    layer.buildStatic();
    const build = performance.now() - started;
    // Redrawing around every stockpile, one at a time, as the loop does when their stock changes
    const piles = [...world.objects].filter(([, object]) => object.type === 'pile').map(([key]) => key);
    started = performance.now();
    for (const key of piles) { worldModule.redrawObject(key); layer.redrawAreas(world.redraw.splice(0)); }
    return { redraws, build, redraw: (performance.now() - started) / piles.length, people: world.people.length };
  }, [STRESS_TENTS, keepFiresBurning.toString()] satisfies [number, string]);
  console.log(`Browser: ${report.people} people after three minutes; the static layer takes ${report.build.toFixed(1)} ms to build in full,`
    + ` ${report.redraw.toFixed(2)} ms to redraw around a stockpile; ${report.redraws} redraws asked for in the third minute`);
  // Centred on the colony, where the fires and people are
  await page.mouse.move(0, 0);
  await page.evaluate(() => { window.renderTimes = []; });
  await page.waitForTimeout(3000);
  const times = await page.evaluate(() => window.renderTimes);
  console.log(`  frames            ${timings(times)}   (${(times.length / 3).toFixed(0)} frames/s, step and static rebuilds included)`);
  await browser.close();
  await server.close();
  if (errors.length) { console.error('Errors on the page:\n' + errors.join('\n')); process.exitCode = 1; }
}

// Saving and loading: a game is saved, played on, then the save is loaded (after another cave was played in
// between, so nothing left over from before can help) and played on just as long; both must come out the same.
// Saved just after the lurkers worked out their fields (see save.ts).
async function roundtrip(seeds: number[], minutes: number) {
  const { world, generate, keyOf, tileOf, walkable, roomFor, rebuildOccupancy, newPost, newTent, TENT_LENGTH, TENT_DEPTH } = await import('../src/world.ts');
  const { step, buildStartingBase, foundCamp } = await import('../src/simulation.ts');
  const { litToBuild, lit } = await import('../src/light.ts');
  const { newCaravan } = await import('../src/caravans.ts');
  const { saveGame, loadGame } = await import('../src/save.ts');
  const { FIELDS_PHASE } = await import('../src/lurkers.ts');
  const { newParty, sendParty } = await import('../src/parties.ts');
  const { newProtagonist, placeOpening, sendProtagonist } = await import('../src/protagonist.ts');
  const run = (steps: number) => { for (let k = 0; k < steps; k++) step(); };
  const snapshot = () => { const saved: Partial<SavedGame> = saveGame({ view: [1, 2] }); delete saved.savedAt; return JSON.stringify(saved); };
  const firstDifference = (a: unknown, b: unknown, where = ''): string | null => {
    if (JSON.stringify(a) === JSON.stringify(b)) return null;
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return `${where}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      // Plain objects and arrays from JSON, read by their keys
      const found = firstDifference((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], `${where}.${key}`);
      if (found) return found;
    }
    return where;
  };
  const steps = minutes * 600 + FIELDS_PHASE / 100;
  let failed = false;
  for (const seed of seeds) {
    const [i, j] = generate(seed);
    buildStartingBase(i, j);
    // A second camp some 30 tiles away, founded by a party, and a trading post in each, so the caravans trade
    // across the save
    found: for (let r = 28; r < 60; r += 2) for (let a = 0; a < 24; a++) {
      const ci = Math.round(i + r * Math.cos(a / 12 * Math.PI)), cj = Math.round(j + r * Math.sin(a / 12 * Math.PI));
      if (!walkable(ci, cj)) continue;
      const founder = newParty(ci, cj);
      world.parties.push(founder);
      step();
      // Named as a player would, so the name goes across the save too
      // A camp founded names its settlement on the party
      if (!foundCamp(founder)) { world.names[founder.settlement!] = 'Flintcroft'; break found; }
      world.parties.splice(world.parties.indexOf(founder), 1);
    }
    for (const [tent, object] of [...world.objects].filter(([, object]) => object.type === 'tent')) {
      const [ti, tj] = tileOf(tent);
      let best: (Footprint & { distance: number }) | null = null;
      for (let a = -6; a <= 6; a++) for (let b = -6; b <= 6; b++) {
        const target = { i: ti + a, j: tj + b, length: 2, depth: 2 }, distance = Math.hypot(a, b);
        if (distance > 2 && roomFor(target) && litToBuild(target) && (!best || distance < best.distance)) best = { ...target, distance };
      }
      if (!best) continue;
      world.objects.set(keyOf(best.i, best.j), { ...newPost(), settlement: object.settlement });
      rebuildOccupancy();
      world.caravans.push(newCaravan(keyOf(best.i, best.j)));
    }
    // An empty campground in the first camp, so newcomers walk in from the dark across the save; turned, 2 x 3, so
    // that is saved too
    empty: for (let a = -6; a <= 6; a++) for (let b = -6; b <= 6; b++) {
      const target = { i: i + a, j: j + b, length: TENT_DEPTH, depth: TENT_LENGTH };
      if (!roomFor(target) || !litToBuild(target) || !lit(target)) continue;
      world.objects.set(keyOf(target.i, target.j), { ...newTent(1, world.time + 1000, [], true), settlement: 1 });
      rebuildOccupancy();
      break empty;
    }
    // Routes both ways, for goods the camps have beyond their reserve at the start: the first camp (a full stockpile of potatoes)
    // sends potatoes and fetches stalks, the second (14 stalks) sends stalks
    const [first, second] = world.caravans;
    if (first && second) {
      first.route = { to: second.post, there: 'potatoes', back: 'stalks' };
      second.route = { to: first.post, there: 'stalks', back: null };
    }
    // The protagonist and the opening, the protagonist sent off into the dark the other way from the party below, so
    // their lantern runs low and the lurkers may strike them across the save
    world.protagonist = newProtagonist(i, j);
    world.opening = placeOpening(i, j);
    for (let r = 24; r > 5 && !world.protagonist.path.length; r--) for (const [a, b] of [[-1, 0], [0, -1], [1, 0], [0, 1]]) if (sendProtagonist(i + a * r, j + b * r)) break;
    // An exploration party sent off into the dark: its lantern goes out as the game is saved, so the lurkers hunt it
    // in the minutes played after
    const party = newParty(i, j);
    world.parties.push(party);
    for (let r = 20; r > 5 && !party.path.length; r--) for (const [a, b] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) if (sendParty(party, i + a * r, j + b * r)) break;
    run(steps);
    const saved = snapshot(), walkingAtSave = world.newcomers.length;
    run(steps);
    const played = snapshot();
    // The lurkers are placed in the first steps of a game
    const summary = `${world.people.length} people, ${world.lurkers!.length} lurkers, ${world.objects.size} objects, ${world.tally.destroyed} lost, ${world.tally.partiesLost} parties lost, ${world.caravans.length} caravans (${world.caravans.map(caravan => caravan.state).join(', ')}), ${world.tally.traded} goods traded, ${world.tally.came} came (${walkingAtSave} walking at the save)`;
    generate(seed + 1); run(300);
    const extra = loadGame(JSON.parse(saved));
    run(steps);
    const replayed = snapshot();
    const same = played === replayed;
    if (!same) failed = true;
    console.log(`seed ${String(seed).padEnd(7)} ${same ? 'same' : 'DIFFERENT'}  save ${(saved.length / 1024).toFixed(1)} KB  extra ${JSON.stringify(extra)}  at the end: ${summary}`);
    if (!same) console.log('  first difference:', firstDifference(JSON.parse(played), JSON.parse(replayed)));
  }
  // What a broken or foreign save does: an error, and the world untouched
  const before = snapshot();
  for (const [label, bad] of [['not a save', { hello: 1 }], ['newer', { format: 'dark-cave', version: 99 }], ['other size', { ...JSON.parse(before), map: 3 }]]) {
    try { loadGame(bad); console.log(`${label}: loaded, which it should not`); failed = true; } catch (error) { console.log(`${label}: refused (${(error as Error).message})`); }
  }
  if (snapshot() !== before) { console.log('a refused save changed the world'); failed = true; }
  if (failed) process.exitCode = 1;
}

async function stress(mapSize: number) {
  await stressSimulation(mapSize, 10);
  await stressFrames(mapSize);
}

const [command, ...rest] = process.argv.slice(2);
if (command === 'snapshots' && rest[0]) snapshots(rest[0]);
else if (command === 'compare' && rest.length === 2) compare(rest[0], rest[1]);
else if (command === 'performance') measurePerformance();
else if (command === 'stress') stress(Number(rest[0]) || 168);
else if (command === 'roundtrip') roundtrip(BALANCE_SEEDS.slice(0, 5), 4);
else if (command === 'balance') {
  const withField = rest[0] === 'field', numbers = rest.slice(withField ? 1 : 0).map(Number);
  balance(withField, numbers[0] || 30, numbers.length > 1 ? numbers.slice(1) : BALANCE_SEEDS);
}
else { console.error('Usage: node tools/check.ts snapshots <dir> | compare <dirA> <dirB> | performance | balance [field] [minutes] [seed ...] | roundtrip | stress [size]'); process.exitCode = 2; }
