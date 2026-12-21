// Everything drawn over the cave that isn't part of it: the HUD (what to build, the stock, a line of hints), its
// pixel font and icons, and the mouse cursor. All pixel art from rows of letters, like the
// people in render.js, so there are no image files to keep in step with the code.
//
// The HUD is drawn straight into the frame, after the cave, in HUD pixels of UI × UI game pixels: the cave's
// pixels are small enough to show much of it, and text and icons at that size would be too fine to read.

// Pixel art as rows of letters, one per pixel ('.' for none), and the colour of each letter
interface PixelArt<Color> {
  rows: readonly string[];
  colors: Readonly<Record<string, Color>>;
}

// A colour as red, green and blue, 0 to 255
type Rgb = readonly [number, number, number];

// Draws `rows` (one letter per pixel, '.' for none) in `colors`, each pixel `scale` × `scale` screen pixels
function sprite(rows: readonly string[], colors: Readonly<Record<string, string>>, scale: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = rows[0].length * scale;
  canvas.height = rows.length * scale;
  const context = canvas.getContext('2d')!;
  rows.forEach((row, y) => [...row].forEach((letter, x) => {
    if (letter === '.') return;
    context.fillStyle = colors[letter];
    context.fillRect(x * scale, y * scale, scale, scale);
  }));
  return canvas;
}

// A little wooden stick, pointing up and to the left with its pale, whittled tip. The tip is the hotspot.
const stickRows = [
  'oo..........',
  'opo.........',
  'oppo........',
  '.ophwo......',
  '..ohwwo.....',
  '...ohwwo....',
  '....ohwwoo..',
  '.....ohwwko.',
  '......ohwwo.',
  '.......ohwwo',
  '........owwo',
  '.........oo.',
];
const stickColors = { o: '#1a120c', p: '#e2c08a', h: '#b07a45', w: '#7a4e2a', k: '#5c3a22' };

// The stick as the cursor over the cave, sharp on screens with two device pixels per CSS pixel as well.
// It goes into a custom property, so the stylesheet decides where it shows (not while dragging, for one).
export function useStickCursor(): void {
  const url = (scale: number): string => `url(${sprite(stickRows, stickColors, scale).toDataURL()})`;
  const cursor = `image-set(${url(2)} 1x, ${url(4)} 2x) 1 1, default`;
  document.documentElement.style.setProperty('--stick-cursor', cursor);
}

// ---------- Icons, 12 × 12 HUD pixels ----------

const icons = {
  fire: {
    rows: [
      '............',
      '.....f......',
      '....fF......',
      '....fFf.....',
      '...fFYFf....',
      '...fFYYF....',
      '..fFYYYFf...',
      '...fFYYF....',
      '..llLLLLll..',
      '.lLLllllLLl.',
      '..llLLLLll..',
      '............',
    ],
    colors: { f: '#c4471f', F: '#f28a2e', Y: '#ffd25a', l: '#4a2e1c', L: '#6b4428' },
  },
  tent: {
    rows: [
      '............',
      '......p.....',
      '.....cc.....',
      '....cCCc....',
      '....cCCc....',
      '...cCddCc...',
      '...cCddCc...',
      '..cCCddCCc..',
      '..cCdddCCc..',
      '.cCCdddCCCc.',
      '.gggggggggg.',
      '............',
    ],
    colors: { p: '#4a2e1c', c: '#9a5f33', C: '#d08c4c', d: '#2a1a12', g: '#3d3943' },
  },
  pile: {
    rows: [
      '.sff........',
      '.sfff.......',
      '.sf.........',
      '.s..GB......',
      '.s..gg......',
      '.sGB..LLl...',
      '.sgg.LLlld..',
      'GB..GBLlldd.',
      'gg..gglldd..',
      'pppppppppppp',
      'p..........p',
      '............',
    ],
    colors: { G: '#5aaa5e', g: '#2f6a3c', B: '#f2ecc8', p: '#33291f', s: '#6b4428', f: '#5aaa5e', L: '#d8c4a0', l: '#a89c88', d: '#645a4a' },
  },
  field: {
    rows: [
      '............',
      '............',
      '..G...G...G.',
      '.GgG.GgG.GgG',
      '..g...g...g.',
      'rrrrrrrrrrrr',
      'ffffffffffff',
      '.G...G...G..',
      'GgG.GgG.GgG.',
      '.g...g...g..',
      'rrrrrrrrrrrr',
      'ffffffffffff',
    ],
    colors: { G: '#6a9a3e', g: '#3f6a2c', r: '#4a3829', f: '#2a1f17' },
  },
  party: {
    rows: [
      '.a..........',
      'aYa......e..',
      '.a......eh..',
      '.s..ppp.hhh.',
      '.s.pPPPphhhm',
      '.stbbbbbbb..',
      '.tbbbbbbbb..',
      '.s.bbbbbb...',
      '.s.l.l.l.l..',
      '.s.l.l.l.l..',
      '.s.l.l.l.l..',
      '............',
    ],
    colors: { a: '#2a2630', Y: '#ffd27a', s: '#6b4428', b: '#7d7064', h: '#7d7064', m: '#b3a898', e: '#4a4038', t: '#4a4038', p: '#5e4024', P: '#a07a48', l: '#4a4038' },
  },
  post: {
    rows: [
      '............',
      '.rrccrrccrr.',
      'rrccrrccrrcc',
      'r.c.r.c.r.c.',
      '.p........p.',
      '.p........p.',
      '.p.kk..s..p.',
      '.p.kK.sSs.p.',
      'tttttttttttt',
      'dddddddddddd',
      'd.d.d.d.d.d.',
      '............',
    ],
    colors: { r: '#9a3a2c', c: '#d8c8a0', p: '#6b4428', k: '#8a6a42', K: '#5c4428', s: '#b08a5a', S: '#7a5a38', t: '#7a5a3a', d: '#4a2e1c' },
  },
  // A pick into a lump of ore: the mine
  mine: {
    rows: [
      '..HHHHHH....',
      '.H...s..H...',
      'H....s...H..',
      '.....s......',
      '.....s......',
      '.....s......',
      '.....s......',
      '.....s..RR..',
      '.....s.RrRR.',
      '....RRRRRrR.',
      '..RrRRRrRRR.',
      '.RRRRRRRRRR.',
    ],
    colors: { H: '#a8a4ae', s: '#8a6a42', R: '#6e4a36', r: '#c8743a' },
  },
  // An anvil with a glowing bar on it, sparks flying: the forge
  forge: {
    rows: [
      '...Y...Y....',
      '.Y...Y......',
      '....Y.......',
      '............',
      '...OOOO.....',
      'AAAAAAAAAA..',
      '.AAAAAAAA.A.',
      '...aAAa.....',
      '...aAAa.....',
      '..aAAAAa....',
      '.aaaaaaaa...',
      '............',
    ],
    colors: { Y: '#ffd166', O: '#f28a2e', A: '#6e6a76', a: '#3d3943' },
  },
  // A pick over an anvil with a glowing bar on it: the group of the mine and the forge
  iron: {
    rows: [
      '...HHHHHH...',
      '..H..s...H..',
      '.H...s....H.',
      '.....s......',
      '.....s......',
      '.....s......',
      '...OOO......',
      'AAAAAAAAAA..',
      '.AAAAAAAA.A.',
      '...aAAa.....',
      '..aAAAAa....',
      '.aaaaaaaa...',
    ],
    colors: { H: '#a8a4ae', s: '#8a6a42', O: '#f28a2e', A: '#6e6a76', a: '#3d3943' },
  },
  // An iron brazier: a bowl of glowing coal on three legs, a small flame over it ("Brazier" is too wide for a button)
  brazier: {
    rows: [
      '.....Y......',
      '....YOY.....',
      '...YOOOY....',
      '..OOrOrOO...',
      '.AkrkrkrkA..',
      '.AAAAAAAAA..',
      '..aAAAAAa...',
      '...aAAAa....',
      '...a.a.a....',
      '..a..a..a...',
      '.a...a...a..',
      '............',
    ],
    colors: { Y: '#ffe08a', O: '#f28a2e', r: '#c8401e', k: '#2a2428', A: '#6e6a76', a: '#3d3943' },
  },
  remove: {
    rows: [
      '............',
      '.rr......rr.',
      '.rRr....rRr.',
      '..rRr..rRr..',
      '...rRrrRr...',
      '....rRRr....',
      '....rRRr....',
      '...rRrrRr...',
      '..rRr..rRr..',
      '.rRr....rRr.',
      '.rr......rr.',
      '............',
    ],
    colors: { r: '#7a2a20', R: '#d8432f' },
  },
} satisfies Record<string, PixelArt<string>>;
export type IconName = keyof typeof icons;

// ---------- Pixel font: capitals, digits and the punctuation the hints use, 5 HUD pixels tall ----------

const GLYPHS: Record<string, readonly string[]> = {
  A: ['.#.', '#.#', '###', '#.#', '#.#'], B: ['##.', '#.#', '##.', '#.#', '##.'], C: ['.##', '#..', '#..', '#..', '.##'],
  D: ['##.', '#.#', '#.#', '#.#', '##.'], E: ['###', '#..', '##.', '#..', '###'], F: ['###', '#..', '##.', '#..', '#..'],
  G: ['.##', '#..', '#.#', '#.#', '.##'], H: ['#.#', '#.#', '###', '#.#', '#.#'], I: ['###', '.#.', '.#.', '.#.', '###'],
  J: ['..#', '..#', '..#', '#.#', '.#.'], K: ['#.#', '#.#', '##.', '#.#', '#.#'], L: ['#..', '#..', '#..', '#..', '###'],
  M: ['#...#', '##.##', '#.#.#', '#...#', '#...#'], N: ['#..#', '##.#', '#.##', '#..#', '#..#'],
  O: ['.#.', '#.#', '#.#', '#.#', '.#.'], P: ['##.', '#.#', '##.', '#..', '#..'], Q: ['.#.', '#.#', '#.#', '##.', '.##'],
  R: ['##.', '#.#', '##.', '#.#', '#.#'], S: ['.##', '#..', '.#.', '..#', '##.'], T: ['###', '.#.', '.#.', '.#.', '.#.'],
  U: ['#.#', '#.#', '#.#', '#.#', '###'], V: ['#.#', '#.#', '#.#', '#.#', '.#.'], W: ['#...#', '#...#', '#.#.#', '##.##', '#...#'],
  X: ['#.#', '#.#', '.#.', '#.#', '#.#'], Y: ['#.#', '#.#', '.#.', '.#.', '.#.'], Z: ['###', '..#', '.#.', '#..', '###'],
  0: ['###', '#.#', '#.#', '#.#', '###'], 1: ['.#.', '##.', '.#.', '.#.', '###'], 2: ['##.', '..#', '.#.', '#..', '###'],
  3: ['##.', '..#', '.#.', '..#', '##.'], 4: ['#.#', '#.#', '###', '..#', '..#'], 5: ['###', '#..', '##.', '..#', '##.'],
  6: ['.##', '#..', '###', '#.#', '###'], 7: ['###', '..#', '.#.', '.#.', '.#.'], 8: ['###', '#.#', '###', '#.#', '###'],
  9: ['###', '#.#', '###', '..#', '##.'],
  '.': ['.', '.', '.', '.', '#'], ',': ['.', '.', '.', '#', '#'], ';': ['.', '#', '.', '#', '#'], ':': ['.', '#', '.', '#', '.'],
  "'": ['#', '#', '.', '.', '.'], '-': ['...', '...', '###', '...', '...'], '<': ['..#', '.#.', '#..', '.#.', '..#'], '>': ['#..', '.#.', '..#', '.#.', '#..'], '+': ['...', '.#.', '###', '.#.', '...'], '×': ['...', '#.#', '.#.', '#.#', '...'],
  '!': ['#', '#', '#', '.', '#'], '?': ['##.', '..#', '.#.', '...', '.#.'], '/': ['..#', '..#', '.#.', '#..', '#..'],
  '%': ['#.#', '..#', '.#.', '#..', '#.#'], '(': ['.#', '#.', '#.', '#.', '.#'], ')': ['#.', '.#', '.#', '.#', '#.'], ' ': ['..', '..', '..', '..', '..'],
};
GLYPHS['–'] = GLYPHS['-'];
const glyphOf = (letter: string): readonly string[] => GLYPHS[letter.toUpperCase()] ?? GLYPHS['?'];

// Width of a line of text in HUD pixels, one pixel between letters
const textWidth = (text: string): number => [...text].reduce((width, letter) => width + glyphOf(letter)[0].length + 1, 0) - 1;

// ---------- Drawing into the frame ----------

const rgb = (value: string): Rgb => [parseInt(value.slice(1, 3), 16), parseInt(value.slice(3, 5), 16), parseInt(value.slice(5, 7), 16)];
const UI = 2;  // game pixels per HUD pixel
const colors = {
  panel: rgb('#14131a'), edge: rgb('#34323d'), button: rgb('#1b1a22'), buttonEdge: rgb('#2a2832'), hovered: rgb('#4c4957'),
  chosen: rgb('#5cc8cc'), text: rgb('#c9c6cf'), dim: rgb('#7b7886'), stalks: rgb('#5aaa5e'), potatoes: rgb('#c4ad88'), short: rgb('#d8432f'),
  shadow: rgb('#0c0b10'),
};
const iconColors: Record<string, Readonly<Record<string, Rgb>>> = Object.fromEntries(Object.entries(icons).map(([name, icon]) =>
  [name, Object.fromEntries(Object.entries(icon.colors).map(([letter, value]) => [letter, rgb(value)]))]));

// The frame being drawn into: its pixels and size in game pixels
let out: Uint8ClampedArray, width: number, height: number;

function block(x: number, y: number, w: number, h: number, color: Rgb, alpha = 1): void {
  const left = Math.max(0, x), right = Math.min(width, x + w), top = Math.max(0, y), bottom = Math.min(height, y + h);
  for (let py = top; py < bottom; py++) for (let px = left; px < right; px++) {
    const index = (py * width + px) * 4;
    out[index] += (color[0] - out[index]) * alpha;
    out[index + 1] += (color[1] - out[index + 1]) * alpha;
    out[index + 2] += (color[2] - out[index + 2]) * alpha;
  }
}

// A one-HUD-pixel frame around a box, all in game pixels
function frameAround(x: number, y: number, w: number, h: number, color: Rgb): void {
  block(x, y, w, UI, color); block(x, y + h - UI, w, UI, color);
  block(x, y, UI, h, color); block(x + w - UI, y, UI, h, color);
}

// Text at (x, y) in game pixels, each font pixel `size` HUD pixels, with a dark shadow so it reads on the cave
function text(line: string, x: number, y: number, color: Rgb, size = 1, shadow = false, alpha = 1): void {
  const unit = UI * size;
  for (const letter of line) {
    const glyph = glyphOf(letter);
    glyph.forEach((row, gy) => [...row].forEach((pixel, gx) => {
      if (pixel !== '#') return;
      if (shadow) block(x + gx * unit + UI, y + gy * unit + UI, unit, unit, colors.shadow, alpha);
      block(x + gx * unit, y + gy * unit, unit, unit, color, alpha);
    }));
    x += (glyph[0].length + 1) * unit;
  }
}

function icon(name: IconName, x: number, y: number): void {
  const { rows } = icons[name], palette = iconColors[name];
  rows.forEach((row, gy) => [...row].forEach((letter, gx) => {
    if (letter !== '.') block(x + gx * UI, y + gy * UI, UI, UI, palette[letter]);
  }));
}

// Splits a sentence into lines no wider than `limit` HUD pixels
function wrap(sentence: string, limit: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of sentence.split(' ')) {
    const longer = line ? `${line} ${word}` : word;
    if (line && textWidth(longer) > limit) { lines.push(line); line = word; } else line = longer;
  }
  if (line) lines.push(line);
  return lines;
}

// ---------- Layout, shared by drawing and clicking ----------

export type ToolName = 'fire' | 'tent' | 'pile' | 'field' | 'remove' | 'party' | 'post' | 'mine' | 'forge' | 'brazier' | 'inspect';

// A tool in a group's stack, shown by its icon
export interface GroupTool {
  tool: Extract<ToolName, IconName>;
  label: string;
}

// An entry of TOOLS: a tool, or a group (`group`, with its `icon` and `tools`)
export type ToolEntry =
  | { tool: ToolName; label: string; key: string; group?: undefined; icon?: undefined; tools?: undefined }
  | { group: string; label: string; key: string; icon: IconName; tools: readonly GroupTool[]; tool?: undefined };

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

// Whatever hudAt or objectMenuAt can give: a button (a tool, a group, a tool in a group's stack, the speed, a
// menu's button), or the background of a panel (`panel`), which has no box
interface SpotFields {
  tool?: ToolName;
  action?: string;
  label?: string;
  key?: string;
  icon?: IconName;
  stacked?: boolean;
  index?: number;
  menu?: boolean;
  panel?: boolean;
  short?: boolean;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}
// A group's button has its `group` and `tools`; nothing else has either
export type HudSpot = (SpotFields & { group?: undefined; tools?: undefined }) | (SpotFields & { group: string; tools: readonly GroupTool[] });
export type HudButton = HudSpot & Box;
// A button on the panel, which shows its key
type PanelButton = HudButton & { key: string };

// What the HUD needs to know of the open group (groups.js)
export interface OpenGroupView {
  group: string;
  highlight: number;
}

export const TOOLS: readonly ToolEntry[] = [
  { tool: 'fire', label: 'Fire', key: '1' }, { tool: 'tent', label: 'Tent', key: '2' },
  { tool: 'pile', label: 'Pile', key: '3' }, { tool: 'field', label: 'Field', key: '4' },
  { tool: 'remove', label: 'Remove', key: '5' }, { tool: 'party', label: 'Party', key: '6' },
  { tool: 'post', label: 'Trade', key: '7' },
  // A group (groups.js): one button for several tools, which stand in a stack above it when it is open
  { group: 'works', label: 'Mine', key: '8', icon: 'iron', tools: [{ tool: 'mine', label: 'Mine' }, { tool: 'forge', label: 'Forge' }] },
  { tool: 'brazier', label: 'Lamp', key: '9' },
];
// Narrow enough for nine buttons, the stock and the last column (Inspect over the speed) in a window 1400 pixels
// wide (700 game pixels): the stock stands in two rows, each a small icon and its number
const BUTTON = { w: 27 * UI, h: 28 * UI }, GAP = 2 * UI, PAD = 3 * UI, STOCK_W = 34 * UI;
const LAST_W = (textWidth('F') + Math.max(textWidth('Inspect'), textWidth('Speed 2x')) + 11) * UI, HALF_H = (BUTTON.h - GAP) / 2;

// The small icons beside the stock: a stalk with its bud, and a potato
const stockIcons = {
  stalks: { rows: ['...bb..', '...bb..', '...s...', '.lls...', '..ls.l.', '...sll.', '...s...'], colors: { b: rgb('#f2ecc8'), s: rgb('#3f8a4c'), l: rgb('#5aaa5e') } },
  people: { rows: ['..hh...', '.hssh..', '..ss...', '.cccc..', 'c.cc.c.', '..pp...', '.p..p..'], colors: { h: rgb('#6b4a2a'), s: rgb('#e8b48e'), c: rgb('#5CC8CC'), p: rgb('#3a3a46') } },
  potatoes: { rows: ['.......', '..LLl..', '.LLlll.', 'LlllldD', '.lldddD', '..dDD..', '.......'], colors: { L: rgb('#d8c4a0'), l: rgb('#a89c88'), d: rgb('#7a6e5c'), D: rgb('#4e4538') } },
} satisfies Record<string, PixelArt<Rgb>>;
function stockIcon(name: keyof typeof stockIcons, x: number, y: number): void {
  const { rows, colors: palette }: PixelArt<Rgb> = stockIcons[name];
  rows.forEach((row, gy) => [...row].forEach((letter, gx) => { if (letter !== '.') block(x + gx * UI, y + gy * UI, UI, UI, palette[letter]); }));
}

// Every place on the HUD that answers a click, plus the panel itself, in game pixels. With a group open (`open`,
// groups.js), its tools stand in a stack above its button, the first nearest to it, on a panel of their own.
interface HudLayout {
  panel: Box;
  buttons: PanelButton[];
  stack: { panel: Box; items: HudButton[] } | null;
}
// Before the first camp there is nothing to build with and nowhere to build (`building` false): the panel holds only
// Inspect and the speed, without the stock and the tools
function layout(viewWidth: number, viewHeight: number, open: OpenGroupView | null = null, building = true): HudLayout {
  const panelW = PAD * 2 + (building ? STOCK_W + GAP + TOOLS.length * (BUTTON.w + GAP) : 0) + LAST_W;
  const panel = { x: Math.round((viewWidth - panelW) / 2), y: viewHeight - BUTTON.h - PAD * 2 - 6 * UI, w: panelW, h: BUTTON.h + PAD * 2 };
  let x = panel.x + PAD + (building ? STOCK_W + GAP : 0);
  const buttons: PanelButton[] = (building ? TOOLS : []).map(entry => {
    const button: PanelButton = { ...entry, x, y: panel.y + PAD, w: BUTTON.w, h: BUTTON.h };
    x += BUTTON.w + GAP;
    return button;
  });
  buttons.push({ tool: 'inspect', label: 'Inspect', key: 'Q', x, y: panel.y + PAD, w: LAST_W, h: HALF_H });
  buttons.push({ action: 'speed', key: 'F', x, y: panel.y + PAD + HALF_H + GAP, w: LAST_W, h: HALF_H });
  let stack: HudLayout['stack'] = null;
  const owner = open && buttons.find(button => button.group === open.group);
  if (owner?.tools) {
    const items = owner.tools.map((entry, index) => ({ ...entry, stacked: true, index, x: owner.x, y: panel.y - (index + 1) * (BUTTON.h + GAP) - PAD, w: BUTTON.w, h: BUTTON.h }));
    const top = items[items.length - 1].y - PAD;
    stack = { panel: { x: owner.x - PAD, y: top, w: BUTTON.w + 2 * PAD, h: panel.y - top + UI }, items };
  }
  return { panel, buttons, stack };
}

const inside = (box: Box, x: number, y: number): boolean => x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;

// What is at (x, y) in the frame: { tool }, { action: 'speed' }, { panel: true } for the panel's background, or
// null for the cave
// `open` is the open group, if any (groups.js); a tool in its stack comes back with `stacked` and its `index`
export function hudAt(x: number, y: number, viewWidth: number, viewHeight: number, open: OpenGroupView | null = null, building = true): HudSpot | null {
  const { panel, buttons, stack } = layout(viewWidth, viewHeight, open, building);
  if (stack) {
    for (const item of stack.items) if (inside(item, x, y)) return item;
    if (inside(stack.panel, x, y)) return { panel: true };
  }
  for (const button of buttons) if (inside(button, x, y)) return button;
  return inside(panel, x, y) ? { panel: true } : null;
}

// Draws the HUD into the frame. `state`: { tool, people (the shown settlement's beds, see bedsOf), stock, food (the shown settlement's), settlement (its number, or
// null), costs, foodCosts (in potatoes), hint, fast (twice the speed), hovered (what hudAt gave, or null), open (the
// open group, or null) and waited (how far its wait has gone, 0 to 1) }
export interface HudState {
  tool: string;
  people: { settled: number; beds: number } | null;
  stock: number;
  food: number;
  settlement: number | null;
  name: string | null;
  costs: Readonly<Partial<Record<string, number>>>;
  foodCosts?: Readonly<Partial<Record<string, number>>>;
  tools?: number;
  toolCosts?: Readonly<Partial<Record<string, number>>>;
  hint: string;
  fast: boolean;
  hovered: HudSpot | null;
  open: OpenGroupView | null;
  waited?: number;
  // Whether anything can be built yet: false before the first camp, which hides the stock and the tools
  building?: boolean;
}
export function drawHud(frame: Uint8ClampedArray, viewWidth: number, viewHeight: number, state: HudState): void {
  out = frame; width = viewWidth; height = viewHeight;
  const building = state.building ?? true;
  const { panel, buttons, stack } = layout(width, height, state.open, building);
  const isHovered = (box: Box): boolean | null => state.hovered && state.hovered.x === box.x && state.hovered.y === box.y;

  // Which settlement the stock below is for, top left: settlements keep their stocks apart. Beside its name, its
  // people: those living there and its beds (no room for a third row in the stock at 1400 pixels)
  if (state.settlement !== null && state.settlement !== undefined) {
    const label = state.name!, people = state.people ? `${state.people.settled}/${state.people.beds}` : null;
    const w = (textWidth(label) + 10 + (people ? 12 + textWidth(people) : 0)) * UI, h = 13 * UI;
    block(6 * UI, 6 * UI, w, h, colors.panel, 0.85);
    frameAround(6 * UI, 6 * UI, w, h, colors.edge);
    text(label, 11 * UI, 10 * UI, colors.text);
    if (people) {
      const peopleX = (11 + textWidth(label) + 5) * UI;
      stockIcon('people', peopleX, 9 * UI);
      text(people, peopleX + 8 * UI, 10 * UI, state.people?.settled ? colors.text : colors.short);
    }
  }

  // The hint, above the panel (above an open group's stack), wrapped to the full panel's width or the window's, so it
  // reads the same before the first camp, when the panel is narrow
  const lines = wrap(state.hint, Math.min(width, layout(width, height).panel.w) / UI - 16), hintFoot = stack ? stack.panel.y : panel.y;
  lines.forEach((line, k) => {
    const lineY = hintFoot - (lines.length - k) * 8 * UI - 2 * UI;
    text(line, Math.round((width - textWidth(line) * UI) / 2), lineY, colors.dim, 1, true);
  });

  // The panel: the stock, then a button per tool
  block(panel.x, panel.y, panel.w, panel.h, colors.panel, 0.88);
  frameAround(panel.x, panel.y, panel.w, panel.h, colors.edge);
  const stockX = panel.x + PAD + 3 * UI;
  if (building) {
    stockIcon('stalks', stockX, panel.y + PAD + 3 * UI);
    text(String(state.stock), stockX + 9 * UI, panel.y + PAD + 3 * UI, colors.stalks, 2);
    stockIcon('potatoes', stockX, panel.y + PAD + 16 * UI);
    text(String(state.food), stockX + 9 * UI, panel.y + PAD + 16 * UI, state.food ? colors.potatoes : colors.short, 2);
  }

  for (const button of buttons) {
    // The speed is lit like a chosen tool while the game runs at twice its pace; a group while it is open or one of
    // its tools is chosen
    const chosen = button.action === 'speed' ? state.fast
      : button.group ? state.open?.group === button.group || button.tools.some(({ tool }) => tool === state.tool)
        : button.tool === state.tool;
    block(button.x, button.y, button.w, button.h, colors.button);
    frameAround(button.x, button.y, button.w, button.h, chosen ? colors.chosen : isHovered(button) ? colors.hovered : colors.buttonEdge);
    const labelColor = chosen ? colors.chosen : colors.text;
    if (button.tool === 'inspect' || button.action === 'speed') {
      const middle = button.y + Math.round((button.h - 5 * UI) / 2 / UI) * UI;
      text(button.key, button.x + 4 * UI, middle, colors.dim);
      text(button.label ?? (state.fast ? 'Speed 2x' : 'Speed 1x'), button.x + (4 + textWidth(button.key) + 3) * UI, middle, labelColor);
      continue;
    }
    text(button.key, button.x + 3 * UI, button.y + 3 * UI, colors.dim);
    // A group has no cost of its own; a small caret in its place says it opens upward
    if (button.group) for (let row = 0; row < 3; row++) block(button.x + button.w - (5 + row) * UI, button.y + (3 + row) * UI, (1 + 2 * row) * UI, UI, colors.dim);
    else toolCost(button, state);
    // A group's button wears the face of its tool that is chosen, if one is
    const active = button.group && button.tools.find(({ tool }) => tool === state.tool);
    toolFace(active ? { ...button, icon: active.tool, label: active.label } : button, labelColor);
  }

  if (stack) {
    block(stack.panel.x, stack.panel.y, stack.panel.w, stack.panel.h, colors.panel, 0.92);
    frameAround(stack.panel.x, stack.panel.y, stack.panel.w, stack.panel.h, colors.edge);
    for (const item of stack.items) {
      const highlighted = item.index === state.open?.highlight;
      block(item.x, item.y, item.w, item.h, colors.button);
      frameAround(item.x, item.y, item.w, item.h, highlighted ? colors.chosen : isHovered(item) ? colors.hovered : colors.buttonEdge);
      toolCost(item, state);
      toolFace(item, highlighted ? colors.chosen : colors.text);
      // The wait before the highlighted tool is chosen, filling along the foot of its button
      if (highlighted) block(item.x + UI, item.y + item.h - 2 * UI, Math.round((item.w - 2 * UI) * (state.waited ?? 0) / UI) * UI, UI, colors.chosen);
    }
  }
}

// A tool's cost at the top right of its button: green, or red when the stockpiles are short
function toolCost(button: HudButton, state: HudState): void {
  if (button.tool === undefined) return;
  const cost = state.costs[button.tool];
  if (cost === undefined) return;
  const costText = String(cost);
  // A party's cost shows in stalks; red as well when the stockpiles are short of its potatoes (a brazier's, of its tools)
  const affordable = state.stock >= cost && state.food >= (state.foodCosts?.[button.tool] ?? 0) && (state.tools ?? 0) >= (state.toolCosts?.[button.tool] ?? 0);
  text(costText, button.x + button.w - (3 + textWidth(costText)) * UI, button.y + 3 * UI, affordable ? colors.stalks : colors.short);
}

// A tool's icon and its label under it
function toolFace(button: HudButton, labelColor: Rgb): void {
  icon((button.icon ?? button.tool) as IconName, button.x + (button.w - 12 * UI) / 2, button.y + 4 * UI);
  text(button.label!, button.x + Math.round((button.w - textWidth(button.label!) * UI) / 2 / UI) * UI, button.y + 19 * UI, labelColor);
}

// ---------- The menu of a trading post or a stockpile ----------
//
// Opened by clicking the building. A name (with Rename, for a post) and X, then blocks: for each caravan of a post,
// or for a stockpile, a title, what it is doing, and values that change with a click (a caravan's route, what a
// pile stores); and an add button, for another caravan. `model`, from main.js: { name, subtitle, rename,
// blocks: [{ title, status, rows: [{ action, label, value }] }], add: { label, short } or null }, `short` for an
// add button whose cost the camp can't pay (its text red). One layout for drawing and clicking, like the HUD's.

const MENU = { x: 6, y: 24, pad: 5, column: 150, gap: 8, row: 11, button: 9, labelW: 52, statusLines: 3 };
// A block has a fixed height for its rows, so a status that grows a line never moves the buttons under the pointer
const blockHeight = (rows: number): number => 8 + 7 * MENU.statusLines + 2 + rows * MENU.row + 4;

// Two blocks side by side where the view is wide enough, else one above the other
export interface MenuModel {
  name: string;
  subtitle: string;
  rename: boolean;
  blocks: { title: string; status: string; rows: { action: string; label: string; value: string }[] }[];
  add: { label: string; short: boolean } | null;
}
interface MenuText {
  line: string;
  x: number;
  y: number;
  color: Rgb;
  size?: number;
}
function menuLayout(model: MenuModel, viewWidth: number): { panel: Box; items: HudButton[]; texts: MenuText[] } {
  const u = UI, x = MENU.x * u, left = x + MENU.pad * u;
  const slots = model.blocks.length + (model.add ? 1 : 0);
  const twoWide = 2 * MENU.column + MENU.gap + 2 * MENU.pad + 2 * MENU.x;
  const columns = slots > 1 && viewWidth / u >= twoWide ? 2 : 1;
  const innerW = (columns * MENU.column + (columns - 1) * MENU.gap) * u, columnW = MENU.column * u;
  const rowsAtMost = Math.max(1, ...model.blocks.map(block => block.rows.length)), height = blockHeight(rowsAtMost) * u;
  const items: HudButton[] = [], texts: MenuText[] = [];
  const top = MENU.y * u + MENU.pad * u;
  texts.push({ line: model.name, x: left, y: top, color: colors.text, size: 2 });
  const closeW = (textWidth('X') + 6) * u, renameW = (textWidth('Rename') + 6) * u;
  items.push({ menu: true, action: 'close', label: 'X', x: left + innerW - closeW, y: top, w: closeW, h: MENU.button * u });
  if (model.rename) items.push({ menu: true, action: 'rename', label: 'Rename', x: left + innerW - closeW - 2 * u - renameW, y: top, w: renameW, h: MENU.button * u });
  texts.push({ line: model.subtitle, x: left, y: top + 13 * u, color: colors.dim });
  const blocksTop = top + 23 * u;
  const slot = (index: number): { x: number; y: number } => ({ x: left + (index % columns) * (columnW + MENU.gap * u), y: blocksTop + Math.floor(index / columns) * height });
  model.blocks.forEach((block, index) => {
    const { x: bx, y: by } = slot(index);
    let y = by;
    texts.push({ line: block.title, x: bx, y, color: colors.chosen });
    y += 8 * u;
    wrap(block.status, MENU.column).slice(0, MENU.statusLines).forEach((line, k) => texts.push({ line, x: bx, y: y + k * 7 * u, color: colors.dim }));
    y += (7 * MENU.statusLines + 2) * u;
    for (const { action, label, value } of block.rows) {
      texts.push({ line: label, x: bx, y: y + 2 * u, color: colors.text });
      items.push({ menu: true, action, index, label: `< ${value} >`, x: bx + MENU.labelW * u, y, w: columnW - MENU.labelW * u, h: MENU.button * u });
      y += MENU.row * u;
    }
  });
  let bottom = blocksTop + Math.ceil(model.blocks.length / columns) * height;
  if (model.add) {
    const { x: ax, y: ay } = slot(model.blocks.length);
    items.push({ menu: true, action: 'add', label: model.add.label, short: model.add.short, x: ax, y: ay, w: columnW, h: MENU.button * u });
    bottom = Math.max(bottom, ay + MENU.row * u);
  }
  const panel = { x, y: MENU.y * u, w: innerW + 2 * MENU.pad * u, h: bottom - MENU.y * u + (MENU.pad - 4) * u };
  return { panel, items, texts };
}

// What the menu has at (x, y): one of its buttons, { menu: true, panel: true } for the rest of it, or null
export function objectMenuAt(x: number, y: number, model: MenuModel, viewWidth: number): HudSpot | null {
  const { panel, items } = menuLayout(model, viewWidth);
  for (const item of items) if (inside(item, x, y)) return item;
  return inside(panel, x, y) ? { menu: true, panel: true } : null;
}

export function drawObjectMenu(frame: Uint8ClampedArray, viewWidth: number, viewHeight: number, model: MenuModel, hovered: HudSpot | null): void {
  out = frame; width = viewWidth; height = viewHeight;
  const { panel, items, texts } = menuLayout(model, viewWidth);
  block(panel.x, panel.y, panel.w, panel.h, colors.panel, 0.92);
  frameAround(panel.x, panel.y, panel.w, panel.h, colors.edge);
  for (const { line, x, y, color, size } of texts) text(line, x, y, color, size);
  for (const item of items) {
    const isHovered = hovered?.menu && hovered.x === item.x && hovered.y === item.y;
    block(item.x, item.y, item.w, item.h, colors.button);
    frameAround(item.x, item.y, item.w, item.h, isHovered ? colors.hovered : colors.buttonEdge);
    text(item.label!, item.x + Math.round((item.w - textWidth(item.label!) * UI) / 2 / UI) * UI, item.y + 2 * UI, item.short ? colors.short : isHovered ? colors.chosen : colors.text);
  }
}

// ---------- Naming a trading post ----------
//
// A box in the middle of the view with the name being typed. `entry`: { text, selected (the whole name is marked:
// the first letter typed replaces it), now (for the blinking cursor) }.
export interface NameEntry {
  text: string;
  selected: boolean;
  isNew: boolean;
  now: number;
}
export function drawNameBox(frame: Uint8ClampedArray, viewWidth: number, viewHeight: number, entry: NameEntry): void {
  out = frame; width = viewWidth; height = viewHeight;
  const u = UI, w = 190 * u, h = 40 * u, x = Math.round((width - w) / 2 / u) * u, y = Math.round((height - h) / 3 / u) * u;
  block(x, y, w, h, colors.panel, 0.94);
  frameAround(x, y, w, h, colors.edge);
  text(entry.isNew ? 'Name the new camp' : 'Rename the camp', x + 6 * u, y + 6 * u, colors.dim);
  const fieldY = y + 15 * u, fieldW = w - 12 * u;
  block(x + 6 * u, fieldY, fieldW, 14 * u, colors.button);
  frameAround(x + 6 * u, fieldY, fieldW, 14 * u, colors.chosen);
  const textW = textWidth(entry.text) * 2 * u;
  if (entry.selected && entry.text) block(x + 8 * u, fieldY + 1 * u, textW + 2 * u, 12 * u, colors.hovered);
  text(entry.text, x + 9 * u, fieldY + 2 * u, colors.text, 2);
  if (!entry.selected && Math.floor(entry.now / 500) % 2 === 0) block(x + 9 * u + textW + 2 * u, fieldY + 2 * u, 2 * u, 10 * u, colors.chosen);
  text('Enter to keep it, Escape to cancel', x + 6 * u, y + 32 * u, colors.dim);
}

// ---------- The story, on every new game ----------

// The text revealed letter by letter in the middle of the view, over the cave dimmed and paused, in the HUD's pixel
// font at twice its size where the view is wide enough; and a line under it saying how to go on. `state`: { text,
// shown (how many of its letters show), prompt }.
const introColors = { text: rgb('#d8ccb0'), prompt: rgb('#7b7886'), dark: rgb('#08070b') };
export interface IntroState {
  text: string;
  faded: number;
  prompt: string;
}
export function drawIntro(frame: Uint8ClampedArray, viewWidth: number, viewHeight: number, { text: story, faded, prompt }: IntroState): void {
  out = frame; width = viewWidth; height = viewHeight;
  // From black to the cave dimmed, as the text comes up
  block(0, 0, width, height, introColors.dark, 1 - 0.28 * faded);
  if (faded <= 0) return;
  const size = width >= 560 ? 2 : 1, unit = UI * size, lineHeight = 9 * unit;
  const lines = wrap(story, Math.min(150, Math.floor(width / unit) - 12));
  const top = Math.round((height - lines.length * lineHeight) / 2) - 2 * lineHeight / 3;
  lines.forEach((line, k) => {
    const x = Math.round((width - textWidth(line) * unit) / 2);
    text(line, x, top + k * lineHeight, introColors.text, size, true, faded);
  });
  const promptX = Math.round((width - textWidth(prompt) * UI) / 2);
  text(prompt, promptX, top + lines.length * lineHeight + 3 * unit, introColors.prompt, 1, true, faded);
}

// ---------- Scenes and barks ----------

// A line of a scene (scenes.ts) at the foot of the view over a dark band, in the story's lettering: the speaker's name
// in gold above it, the text revealed letter by letter (`shown` letters of it), and a hint to go on once it is all
// there. The cave above stays as it is, paused.
const sceneColors = { name: rgb('#e0b860'), band: rgb('#08070b') };
export interface SceneState { speaker: string; text: string; shown: number; prompt: string }
export function drawScene(frame: Uint8ClampedArray, viewWidth: number, viewHeight: number, { speaker, text: said, shown, prompt }: SceneState): void {
  out = frame; width = viewWidth; height = viewHeight;
  const size = width >= 560 ? 2 : 1, unit = UI * size, lineHeight = 9 * unit;
  const limit = Math.min(150, Math.floor(width / unit) - 16);
  const lines = wrap(said, limit);
  const bandHeight = (lines.length + 1) * lineHeight + 14 * UI, top = height - bandHeight;
  // The band fades into the cave over its top few pixels
  for (let k = 0; k < 8; k++) block(0, top - (8 - k) * UI, width, UI, sceneColors.band, 0.1 * k);
  block(0, top, width, bandHeight, sceneColors.band, 0.85);
  const left = Math.round((width - limit * unit) / 2);
  text(speaker, left, top + 4 * UI, sceneColors.name, 1, true);
  let remaining = shown;
  lines.forEach((line, k) => {
    const visible = line.slice(0, Math.max(0, remaining));
    remaining -= line.length + 1;
    text(visible, left, top + 4 * UI + 7 * UI + k * lineHeight, introColors.text, size, true);
  });
  if (shown >= said.length) text(prompt, left + limit * unit - textWidth(prompt) * UI, height - 7 * UI, introColors.prompt, 1, true);
}

// A short line said in passing, over the one who says it at (x, y) in game pixels, fading in and out with `alpha`
export function drawBark(frame: Uint8ClampedArray, viewWidth: number, viewHeight: number, said: string, x: number, y: number, alpha: number): void {
  out = frame; width = viewWidth; height = viewHeight;
  const lines = wrap(said, 90), lineHeight = 7 * UI;
  const top = Math.round(y - lines.length * lineHeight);
  lines.forEach((line, k) => {
    const lineX = Math.round(Math.min(Math.max(x - textWidth(line) * UI / 2, 4), width - textWidth(line) * UI - 4));
    text(line, lineX, top + k * lineHeight, introColors.text, 1, true, alpha);
  });
}
