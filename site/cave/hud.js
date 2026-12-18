// Everything drawn over the cave that isn't part of it: the HUD (what to build, the stock, a line of hints,
// New cave, sound on or off), its pixel font and icons, and the mouse cursor. All pixel art from rows of letters, like the
// people in render.js, so there are no image files to keep in step with the code.
//
// The HUD is drawn straight into the frame, after the cave, in HUD pixels of UI × UI game pixels: the cave's
// pixels are small enough to show much of it, and text and icons at that size would be too fine to read.

// Draws `rows` (one letter per pixel, '.' for none) in `colors`, each pixel `scale` × `scale` screen pixels
function sprite(rows, colors, scale) {
  const canvas = document.createElement('canvas');
  canvas.width = rows[0].length * scale;
  canvas.height = rows.length * scale;
  const context = canvas.getContext('2d');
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
export function useStickCursor() {
  const url = scale => `url(${sprite(stickRows, stickColors, scale).toDataURL()})`;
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
      '............',
      '............',
      '.....GB.....',
      '.....gg.....',
      '...GB..GB...',
      '...gg..gg...',
      '.GB..GB..GB.',
      '.gg..gg..gg.',
      'pp.pp..pp.pp',
      'pppppppppppp',
      '............',
      '............',
    ],
    colors: { G: '#5aaa5e', g: '#2f6a3c', B: '#f2ecc8', p: '#33291f' },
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
  larder: {
    rows: [
      '............',
      '............',
      '.....ll.....',
      '....lLLd....',
      '...ldd.ll...',
      '..lLLdlLLd..',
      '..ldd.ldd...',
      '.lLLdlLLdll.',
      '.lddlldd.LLd',
      'pppppppppppp',
      'p..........p',
      '............',
    ],
    colors: { l: '#8a7456', L: '#c4ad88', d: '#5e4a34', p: '#4a2e1c' },
  },
  marker: {
    rows: [
      '....ppppa...',
      '....p...a...',
      '....p..aYa..',
      '....p..aWa..',
      '....p..aYa..',
      '....p...a...',
      '....p.......',
      '....p.......',
      '....p.......',
      '....p.......',
      '...sps......',
      '..ssss......',
    ],
    colors: { p: '#6b4428', a: '#2a2630', Y: '#ffd27a', W: '#fff1c4', s: '#5b5662' },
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
};

// ---------- Pixel font: capitals, digits and the punctuation the hints use, 5 HUD pixels tall ----------

const GLYPHS = {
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
  "'": ['#', '#', '.', '.', '.'], '-': ['...', '...', '###', '...', '...'], '×': ['...', '#.#', '.#.', '#.#', '...'],
  '!': ['#', '#', '#', '.', '#'], '?': ['##.', '..#', '.#.', '...', '.#.'], '/': ['..#', '..#', '.#.', '#..', '#..'],
  '(': ['.#', '#.', '#.', '#.', '.#'], ')': ['#.', '.#', '.#', '.#', '#.'], ' ': ['..', '..', '..', '..', '..'],
};
GLYPHS['–'] = GLYPHS['-'];
const glyphOf = letter => GLYPHS[letter.toUpperCase()] ?? GLYPHS['?'];

// Width of a line of text in HUD pixels, one pixel between letters
const textWidth = text => [...text].reduce((width, letter) => width + glyphOf(letter)[0].length + 1, 0) - 1;

// ---------- Drawing into the frame ----------

const rgb = value => [parseInt(value.slice(1, 3), 16), parseInt(value.slice(3, 5), 16), parseInt(value.slice(5, 7), 16)];
const UI = 2;  // game pixels per HUD pixel
const colors = {
  panel: rgb('#14131a'), edge: rgb('#34323d'), button: rgb('#1b1a22'), buttonEdge: rgb('#2a2832'), hovered: rgb('#4c4957'),
  chosen: rgb('#5cc8cc'), text: rgb('#c9c6cf'), dim: rgb('#7b7886'), stalks: rgb('#5aaa5e'), potatoes: rgb('#c4ad88'), short: rgb('#d8432f'),
  shadow: rgb('#0c0b10'),
};
const iconColors = Object.fromEntries(Object.entries(icons).map(([name, icon]) =>
  [name, Object.fromEntries(Object.entries(icon.colors).map(([letter, value]) => [letter, rgb(value)]))]));

// The frame being drawn into: its pixels and size in game pixels
let out, width, height;

function block(x, y, w, h, color, alpha = 1) {
  const left = Math.max(0, x), right = Math.min(width, x + w), top = Math.max(0, y), bottom = Math.min(height, y + h);
  for (let py = top; py < bottom; py++) for (let px = left; px < right; px++) {
    const index = (py * width + px) * 4;
    out[index] += (color[0] - out[index]) * alpha;
    out[index + 1] += (color[1] - out[index + 1]) * alpha;
    out[index + 2] += (color[2] - out[index + 2]) * alpha;
  }
}

// A one-HUD-pixel frame around a box, all in game pixels
function frameAround(x, y, w, h, color) {
  block(x, y, w, UI, color); block(x, y + h - UI, w, UI, color);
  block(x, y, UI, h, color); block(x + w - UI, y, UI, h, color);
}

// Text at (x, y) in game pixels, each font pixel `size` HUD pixels, with a dark shadow so it reads on the cave
function text(line, x, y, color, size = 1, shadow = false) {
  const unit = UI * size;
  for (const letter of line) {
    const glyph = glyphOf(letter);
    glyph.forEach((row, gy) => [...row].forEach((pixel, gx) => {
      if (pixel !== '#') return;
      if (shadow) block(x + gx * unit + UI, y + gy * unit + UI, unit, unit, colors.shadow);
      block(x + gx * unit, y + gy * unit, unit, unit, color);
    }));
    x += (glyph[0].length + 1) * unit;
  }
}

function icon(name, x, y) {
  const { rows } = icons[name], palette = iconColors[name];
  rows.forEach((row, gy) => [...row].forEach((letter, gx) => {
    if (letter !== '.') block(x + gx * UI, y + gy * UI, UI, UI, palette[letter]);
  }));
}

// Splits a sentence into lines no wider than `limit` HUD pixels
function wrap(sentence, limit) {
  const lines = [];
  let line = '';
  for (const word of sentence.split(' ')) {
    const longer = line ? `${line} ${word}` : word;
    if (line && textWidth(longer) > limit) { lines.push(line); line = word; } else line = longer;
  }
  if (line) lines.push(line);
  return lines;
}

// ---------- Layout, shared by drawing and clicking ----------

export const TOOLS = [
  { tool: 'fire', label: 'Fire', key: '1' }, { tool: 'tent', label: 'Tent', key: '2' },
  { tool: 'pile', label: 'Wood', key: '3' }, { tool: 'field', label: 'Field', key: '4' },
  { tool: 'larder', label: 'Larder', key: '5' }, { tool: 'marker', label: 'Marker', key: '6' },
  { tool: 'remove', label: 'Remove', key: '7' },
];
// Narrow enough for seven buttons and Inspect in a window 1400 pixels wide (700 game pixels)
const BUTTON = { w: 30 * UI, h: 28 * UI }, GAP = 2 * UI, PAD = 3 * UI, STOCK_W = 56 * UI;
const INSPECT_W = (textWidth('Q') + textWidth('Inspect') + 14) * UI;

// Every place on the HUD that answers a click, plus the panel itself, in game pixels
function layout(viewWidth, viewHeight) {
  const panelW = PAD * 2 + STOCK_W + GAP + TOOLS.length * (BUTTON.w + GAP) + INSPECT_W;
  const panel = { x: Math.round((viewWidth - panelW) / 2), y: viewHeight - BUTTON.h - PAD * 2 - 6 * UI, w: panelW, h: BUTTON.h + PAD * 2 };
  let x = panel.x + PAD + STOCK_W + GAP;
  const buttons = TOOLS.map(entry => {
    const button = { ...entry, x, y: panel.y + PAD, w: BUTTON.w, h: BUTTON.h };
    x += BUTTON.w + GAP;
    return button;
  });
  buttons.push({ tool: 'inspect', label: 'Inspect', key: 'Q', x, y: panel.y + PAD, w: INSPECT_W, h: BUTTON.h });
  const newCave = { action: 'new-cave', x: 6 * UI, y: 6 * UI, w: (textWidth('New cave') + 10) * UI, h: 13 * UI };
  const sound = { action: 'sound', x: newCave.x + newCave.w + GAP, y: newCave.y, w: (textWidth('M') + textWidth('Sound off') + 14) * UI, h: newCave.h };
  return { panel, buttons, newCave, sound };
}

const inside = (box, x, y) => x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;

// What is at (x, y) in the frame: { tool }, { action: 'new-cave' or 'sound' }, { panel: true } for the panel's
// background, or null for the cave
export function hudAt(x, y, viewWidth, viewHeight) {
  const { panel, buttons, newCave, sound } = layout(viewWidth, viewHeight);
  if (inside(newCave, x, y)) return newCave;
  if (inside(sound, x, y)) return sound;
  for (const button of buttons) if (inside(button, x, y)) return button;
  return inside(panel, x, y) ? { panel: true } : null;
}

// Draws the HUD into the frame. `state`: { tool, stock, food, costs, hint, sound (on or off), hovered (what hudAt gave, or null) }
export function drawHud(frame, viewWidth, viewHeight, state) {
  out = frame; width = viewWidth; height = viewHeight;
  const { panel, buttons, newCave, sound } = layout(width, height);
  const isHovered = box => state.hovered && state.hovered.x === box.x && state.hovered.y === box.y;

  // New cave, top left
  block(newCave.x, newCave.y, newCave.w, newCave.h, colors.panel, 0.85);
  frameAround(newCave.x, newCave.y, newCave.w, newCave.h, isHovered(newCave) ? colors.hovered : colors.edge);
  text('New cave', newCave.x + 5 * UI, newCave.y + 4 * UI, colors.text);

  // Sound on or off, beside it, with its key
  block(sound.x, sound.y, sound.w, sound.h, colors.panel, 0.85);
  frameAround(sound.x, sound.y, sound.w, sound.h, isHovered(sound) ? colors.hovered : colors.edge);
  text('M', sound.x + 5 * UI, sound.y + 4 * UI, colors.dim);
  text(state.sound ? 'Sound on' : 'Sound off', sound.x + (5 + textWidth('M') + 4) * UI, sound.y + 4 * UI, state.sound ? colors.text : colors.dim);

  // The hint, above the panel, wrapped to the panel's width or the window's
  const lines = wrap(state.hint, Math.min(width, panel.w) / UI - 16);
  lines.forEach((line, k) => {
    const lineY = panel.y - (lines.length - k) * 8 * UI - 2 * UI;
    text(line, Math.round((width - textWidth(line) * UI) / 2), lineY, colors.dim, 1, true);
  });

  // The panel: the stock, then a button per tool
  block(panel.x, panel.y, panel.w, panel.h, colors.panel, 0.88);
  frameAround(panel.x, panel.y, panel.w, panel.h, colors.edge);
  const stockX = panel.x + PAD + 4 * UI;
  text('Stalks', stockX, panel.y + PAD + 5 * UI, colors.dim);
  text(String(state.stock), stockX, panel.y + PAD + 13 * UI, colors.stalks, 2);
  text('Food', stockX + 31 * UI, panel.y + PAD + 5 * UI, colors.dim);
  text(String(state.food), stockX + 31 * UI, panel.y + PAD + 13 * UI, state.food ? colors.potatoes : colors.short, 2);

  for (const button of buttons) {
    const chosen = button.tool === state.tool;
    block(button.x, button.y, button.w, button.h, colors.button);
    frameAround(button.x, button.y, button.w, button.h, chosen ? colors.chosen : isHovered(button) ? colors.hovered : colors.buttonEdge);
    const labelColor = chosen ? colors.chosen : colors.text;
    if (button.tool === 'inspect') {
      const middle = button.y + (button.h - 5 * UI) / 2;
      text(button.key, button.x + 5 * UI, middle, colors.dim);
      text(button.label, button.x + (5 + textWidth(button.key) + 4) * UI, middle, labelColor);
      continue;
    }
    text(button.key, button.x + 3 * UI, button.y + 3 * UI, colors.dim);
    const cost = state.costs[button.tool];
    if (cost !== undefined) {
      const costText = String(cost);
      text(costText, button.x + button.w - (3 + textWidth(costText)) * UI, button.y + 3 * UI, state.stock >= cost ? colors.stalks : colors.short);
    }
    icon(button.tool, button.x + (button.w - 12 * UI) / 2, button.y + 4 * UI);
    text(button.label, button.x + Math.round((button.w - textWidth(button.label) * UI) / 2 / UI) * UI, button.y + 19 * UI, labelColor);
  }
}
