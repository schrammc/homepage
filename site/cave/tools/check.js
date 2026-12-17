// Checks for the cave prototype, run with Node and Playwright from the repository root:
//
//   node site/cave/tools/check.js snapshots <dir>       render fixed scenes into <dir>
//   node site/cave/tools/check.js compare <dirA> <dirB> count differing pixels between two runs
//   node site/cave/tools/check.js performance           render cost with one fire and with many,
//                                                       and the number of animation loops
//   node site/cave/tools/check.js balance [field] [minutes] [seed ...]
//                                                       fast-forward the starting base, left alone
//                                                       (or with one field added), and report where
//                                                       the stalks and the potatoes went
//
// This folder is excluded from the deploy (see .github/workflows/deploy.yml).
//
// Snapshots run on Playwright's fake clock with a seeded Math.random, so the same code
// draws the same pixels every time. A refactor that should change nothing must come
// out pixel for pixel identical: take snapshots before and after, then compare.
// They are read from the canvas at its own size (700 x 425 game pixels in the 1400 x 850 window), not from
// a scaled screenshot.

const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SITE = path.join(__dirname, '..', '..');
const SEED = 424242;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.png': 'image/png' };

function serve() {
  const server = http.createServer((request, response) => {
    let file = path.join(SITE, decodeURIComponent(new URL(request.url, 'http://localhost').pathname));
    if (!file.startsWith(SITE)) { response.writeHead(403).end(); return; }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) { response.writeHead(404).end(); return; }
    response.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(response);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function openCave(browser, base, { fakeClock }) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 850 } });
  const errors = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(String(error)));
  if (fakeClock) {
    // Frozen from the start, so the clock moves only when runFor says so
    await page.clock.install({ time: 0 });
    await page.clock.pauseAt(1000);
    // The same sequence of "random" numbers on every run
    await page.addInitScript(() => {
      let state = 987654321;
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
  await page.goto(`${base}/cave/?seed=${SEED}`);
  const box = await page.locator('canvas.cave').boundingBox();
  return { page, errors, box };
}

const canvasPixels = page => page.evaluate(() => {
  const source = document.querySelector('canvas.cave');
  const copy = document.createElement('canvas');
  copy.width = source.width; copy.height = source.height;
  const context = copy.getContext('2d');
  context.drawImage(source, 0, 0);
  return { data: Array.from(context.getImageData(0, 0, copy.width, copy.height).data), png: copy.toDataURL('image/png') };
});

// Clicks relative to the middle of the canvas, where the first fire stands. Clicks that
// can't build anything simply do nothing, which is the same on every run.
const FIRES = [[-150, 60], [150, 60], [0, -120], [-260, -40], [260, -40]];
const TENTS = [[-60, 0], [90, 30], [-200, 90], [20, -90], [200, -100], [-120, -110]];

async function snapshots(directory) {
  fs.mkdirSync(directory, { recursive: true });
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const { page, errors, box } = await openCave(browser, base, { fakeClock: true });
  const middle = [box.x + box.width / 2, box.y + box.height / 2];
  const scenes = {};
  async function take(name) {
    const { data, png } = await canvasPixels(page);
    const raw = Buffer.from(data);
    fs.writeFileSync(path.join(directory, `${name}.rgba`), raw);
    fs.writeFileSync(path.join(directory, `${name}.png`), Buffer.from(png.split(',')[1], 'base64'));
    scenes[name] = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
    console.log(`${name.padEnd(16)} ${scenes[name]}`);
  }

  await page.clock.runFor(500);
  await take('1-start');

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
  await page.keyboard.press('6');
  await page.mouse.click(middle[0], middle[1]);
  await page.keyboard.down('ArrowLeft');
  await page.clock.runFor(400);
  await page.keyboard.up('ArrowLeft');
  await page.mouse.move(middle[0] - 300, middle[1] + 150);
  await page.clock.runFor(20000);
  await take('4-fire-removed');

  fs.writeFileSync(path.join(directory, 'scenes.json'), JSON.stringify(scenes, null, 2));
  await browser.close();
  server.close();
  if (errors.length) { console.error('Errors on the page:\n' + errors.join('\n')); process.exitCode = 1; }
}

function compare(first, second) {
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
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const { page, errors, box } = await openCave(browser, base, { fakeClock: false });
  // Time from the start of each animation frame to the moment the picture is handed to the canvas
  await page.evaluate(() => {
    window.renderTimes = []; window.frameCallbacks = 0;
    const request = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = callback => request(time => { window.frameCallbacks++; window.frameStart = performance.now(); callback(time); });
    const put = CanvasRenderingContext2D.prototype.putImageData;
    CanvasRenderingContext2D.prototype.putImageData = function (...args) {
      window.renderTimes.push(performance.now() - window.frameStart);
      return put.apply(this, args);
    };
  });
  async function measure(label) {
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
    const { world, MAP, keyOf, roomFor, newFire, rebuildOccupancy } = await import('/cave/world.js?v=ASSET_VERSION');
    const { buildStatic } = await import('/cave/render.js?v=ASSET_VERSION');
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
  const display = await page.evaluate(() => new Promise(resolve => {
    let count = 0; const start = performance.now();
    (function step() { count++; if (performance.now() - start < 1000) requestAnimationFrame(step); else resolve(count); })();
  }));
  const callbacks = await perSecond();
  // The counting loop above is itself a requestAnimationFrame loop, so it is measured first, on its own
  const loops = Math.round(callbacks / display);
  console.log(`loops        ${loops} after hiding and showing the tab three times (${callbacks} callbacks/s at ${display} frames/s)`);
  await browser.close();
  server.close();
  if (errors.length) console.error('Errors on the page:\n' + errors.join('\n'));
  if (errors.length || loops !== 1) process.exitCode = 1;
}

// The simulation alone, in Node: no browser, no frames, so half an hour of game time takes a second or two.
// Every cave starts with its base (fire, tent, half-full woodpile) and nobody builds anything.
const BALANCE_SEEDS = [424242, 99, 7, 1, 2, 3, 4, 5, 6, 8];
async function balance(withField, minutes, seeds) {
  const { pathToFileURL } = require('url');
  // With the same ?v suffix as the modules use among themselves, so each is loaded once
  const load = name => import(`${pathToFileURL(path.join(SITE, 'cave', name)).href}?v=ASSET_VERSION`);
  const { world, generate, fires, stock, food, keyOf, roomFor, rebuildOccupancy, newField, FIELD_SIZE } = await load('world.js');
  const { step, buildStartingBase, bedYield, inWorkRange, fieldLight, FUEL_PER_STALK } = await load('simulation.js');
  // How many lit, walkable tiles can be reached from (i, j): a field that lowers it by more than its own
  // tiles has closed a passage
  const { lightAt } = await load('light.js');
  const reachable = (fromI, fromJ) => {
    const seen = new Set([keyOf(fromI, fromJ)]), stack = [[fromI, fromJ]];
    while (stack.length) {
      const [i, j] = stack.pop();
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ni = i + a, nj = j + b, key = keyOf(ni, nj);
        if (seen.has(key)) continue;
        if (ni < 0 || nj < 0 || ni > 55 || nj > 55) continue;
        if (!(world.tiles[ni][nj] === 0 && !world.spires.has(key) && !world.occupied.has(key) && lightAt(ni, nj) >= 0.2)) continue;
        seen.add(key); stack.push([ni, nj]);
      }
    }
    return seen.size;
  };
  // One field where the light is best, within the tent's range and closing no passage, as a player might
  // place it first
  const addField = tentKey => {
    // Counted from a tile beside the tent, where its people come out (not from the fire, which isn't walkable
    // and would join both sides of a passage it stands in)
    const [ti, tj] = [Math.floor(tentKey / 56), tentKey % 56];
    let startI, startJ;
    for (let i = ti - 1; i <= ti + 3 && startI === undefined; i++) for (let j = tj - 1; j <= tj + 2; j++) {
      const key = keyOf(i, j);
      if (world.tiles[i][j] === 0 && !world.spires.has(key) && !world.occupied.has(key)) { startI = i; startJ = j; break; }
    }
    const before = reachable(startI, startJ);
    let best = null, bestLight = 0.35;
    for (let i = 1; i < 55; i++) for (let j = 1; j < 55; j++) {
      const target = { i, j, length: FIELD_SIZE, depth: FIELD_SIZE };
      if (!roomFor(target) || !inWorkRange(tentKey, i + 0.5, j + 0.5)) continue;
      const light = fieldLight(i, j);
      if (light <= bestLight) continue;
      const key = keyOf(i, j);
      world.objects.set(key, newField()); rebuildOccupancy();
      const closesPassage = reachable(startI, startJ) < before - FIELD_SIZE * FIELD_SIZE;
      world.objects.delete(key); rebuildOccupancy();
      if (!closesPassage) { bestLight = light; best = target; }
    }
    if (best) { world.objects.set(keyOf(best.i, best.j), newField()); rebuildOccupancy(); }
    return Boolean(best);
  };
  const burnsPerMinute = 60 / (240 * FUEL_PER_STALK);
  console.log(`${minutes} minutes of game time per cave, ${withField ? 'one field added at the start' : 'nothing built'}. A fire burns ${burnsPerMinute.toFixed(1)} stalks a minute.`);
  console.log('Beds: lit beds in the tent\'s range after one minute, and what they give together in stalks a minute.');
  console.log('Fuel: lowest, average and last; then every five minutes. Stalks: totals over the whole run.\n');
  console.log('Food: potatoes in the larders at the start and end, dug, eaten, and when the tent was abandoned.\n');
  console.log('seed      beds  stalks/min   fuel low  avg  end   every 5 min                      stock      harvested burned wasted stored fetched inside');
  const started = Date.now();
  for (const seed of seeds) {
    const [fireI, fireJ] = generate(seed);
    buildStartingBase(fireI, fireJ);
    const tentKey = [...world.objects].find(([, object]) => object.type === 'tent')?.[0];
    const fieldAdded = withField && tentKey !== undefined && addField(tentKey);
    const startStock = stock(), startFood = food();
    let abandonedAt = null;
    let lowest = 1, total = 0, beds = [], outAt = null;
    const everyFive = [];
    const steps = minutes * 600;
    for (let k = 1; k <= steps; k++) {
      step();
      const fuel = fires()[0].fuel;
      lowest = Math.min(lowest, fuel); total += fuel;
      if (fuel === 0 && outAt === null) outAt = k / 600;
      if (abandonedAt === null && world.objects.get(tentKey)?.abandoned) abandonedAt = k / 600;
      if (k === 600) beds = world.fungus.filter(patch => patch.green === 1 && tentKey !== undefined && inWorkRange(tentKey, patch.i, patch.j));
      if (k % 3000 === 0) everyFive.push(fuel.toFixed(2).slice(1));
    }
    const tally = world.tally, yieldPerMinute = beds.reduce((sum, patch) => sum + bedYield(patch), 0);
    const fuel = fires()[0].fuel;
    console.log([
      String(seed).padEnd(9), String(beds.length).padStart(4), yieldPerMinute.toFixed(1).padStart(11),
      '  ', lowest.toFixed(2).padStart(7), (total / steps).toFixed(2).padStart(5), fuel.toFixed(2).padStart(5),
      '  ', everyFive.join(' ').padEnd(31),
      `${startStock} → ${stock()}`.padEnd(10),
      String(tally.harvested).padStart(10), String(tally.burned).padStart(7), String(tally.wasted).padStart(7),
      String(tally.stored).padStart(7), String(tally.fetched).padStart(8), String(tally.carriedInside).padStart(7),
      outAt === null ? '' : `  out after ${outAt.toFixed(1)} min`,
    ].join(' '));
    console.log(' '.repeat(10) + `food ${startFood} → ${food()}, dug ${tally.dug}, eaten ${tally.eaten}`
      + (withField && !fieldAdded ? ', no lit spot for a field' : '')
      + (abandonedAt === null ? '' : `, tent abandoned after ${abandonedAt.toFixed(1)} min`));
  }
  console.log(`\n${seeds.length} caves in ${((Date.now() - started) / 1000).toFixed(1)} s`);
}

const [command, ...rest] = process.argv.slice(2);
if (command === 'snapshots' && rest[0]) snapshots(rest[0]);
else if (command === 'compare' && rest.length === 2) compare(rest[0], rest[1]);
else if (command === 'performance') measurePerformance();
else if (command === 'balance') {
  const withField = rest[0] === 'field', numbers = rest.slice(withField ? 1 : 0).map(Number);
  balance(withField, numbers[0] || 30, numbers.length > 1 ? numbers.slice(1) : BALANCE_SEEDS);
}
else { console.error('Usage: node site/cave/tools/check.js snapshots <dir> | compare <dirA> <dirB> | performance | balance [field] [minutes] [seed ...]'); process.exitCode = 2; }
