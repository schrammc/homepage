// The menu: the start screen, drawn over a cave of its own (main.js keeps its fire burning), and the same screen
// over a game, which Escape opens and pauses. The title, Dark Cave, and a column of buttons: Resume (over a game),
// New game, Load game and Save game (grayed out until saving is part of the game) and Settings, which has the
// sound and Back. When a game is lost, Game Over in place of the title, over the last of the cave, with Main Menu.
//
// The lettering is a blackletter of our own, drawn as pixel rows like everything else, so no font is loaded:
// heavy two-pixel stems with pointed tops and diamond feet, angular bowls, thin hairlines. Capitals only, and
// only the letters the screen needs; add one when a new word needs it. Drawn in gold: a gradient from pale at
// the top to bronze at the bottom, a light rim along the top edges, a dark outline and a drop shadow.

// A color as its red, green and blue, 0 to 255
type Color = number[];
const rgb = (value: string): Color => [parseInt(value.slice(1, 3), 16), parseInt(value.slice(3, 5), 16), parseInt(value.slice(5, 7), 16)];

const LETTERS: Record<string, string[]> = {
  D: ['.#####....', '##.##.#...', '...##..#..', '...##..##.', '...##..##.', '...##..##.', '...##..##.', '...##..##.', '...##..#..', '..###.#...', '.#.###....'],
  A: ['....#.....', '...###....', '..#.##....', '..#.##....', '.#..##....', '.#..##....', '.#####....', '#...##....', '#...##....', '#...##.#..', '##..####..'],
  R: ['.#####....', '##.##.#...', '...##..#..', '...##..#..', '...##.#...', '...####...', '...##.#...', '...##..#..', '...##..#..', '..###..##.', '.#.##...#.'],
  K: ['.##...#...', '##.#.#....', '...##.....', '...##.#...', '...####...', '...##.....', '...##.#...', '...##..#..', '...##..#..', '..###..##.', '.#.##...#.'],
  C: ['....####..', '..##...#..', '.##.......', '##........', '##........', '##........', '##........', '##........', '.##.......', '..##...#..', '....###...'],
  V: ['.##...#...', '##.#.#.#..', '...##..#..', '...##..#..', '...##..#..', '...##..#..', '...##..#..', '...##.#...', '...##.#...', '...###....', '...##.....'],
  E: ['...#####..', '..##...#..', '.##.......', '##........', '##........', '######....', '##........', '##........', '.##.......', '..##...#..', '...####...'],
  N: ['.#......#.', '##......#.', '.##.....#.', '.###....#.', '.#.##...#.', '.#..##..#.', '.#...##.#.', '.#....###.', '.#.....##.', '.#......#.', '##......#.'],
  W: ['##...#...##', '.##..#..##.', '.##..#..##.', '.##.###.##.', '..#.#.#.#..', '..#.#.#.#..', '..###.###..', '..##...##..', '...#...#...', '...#...#...', '...#...#...'],
  G: ['....####..', '..##...#..', '.##.......', '##........', '##........', '##..####..', '##....##..', '##....##..', '.##...##..', '..##..##..', '....###...'],
  M: ['.##.##.#..', '##.#.##.#.', '...#.##.#.', '...#.##.#.', '...#.##.#.', '...#.##.#.', '...#.##.#.', '...#.##.#.', '...#.##.#.', '..##.##.##', '.#.#.#..#.'],
  L: ['.##.......', '##.#......', '...##.....', '...##.....', '...##.....', '...##.....', '...##.....', '...##.....', '...##...#.', '..#######.', '.#........'],
  O: ['...####...', '..##..##..', '.##....##.', '##.....##.', '##.....##.', '##.....##.', '##.....##.', '##.....##.', '.##....##.', '..##..##..', '...####...'],
  U: ['.#.....#..', '##....##..', '.##....#..', '.##....#..', '.##....#..', '.##....#..', '.##....#..', '.##....#..', '.##...##..', '..##.#.#..', '...##..##.'],
  T: ['.#######..', '#...##..#.', '....##....', '....##....', '....##....', '....##....', '....##....', '....##....', '....##....', '...###....', '..#.##....'],
  I: ['.##.......', '##.#......', '...##.....', '...##.....', '...##.....', '...##.....', '...##.....', '...##.....', '...##.....', '..###.....', '.#.##.....'],
  B: ['.#####....', '##.##.#...', '...##..#..', '...##..#..', '...##.#...', '...####...', '...##..#..', '...##..##.', '...##..##.', '..###.##..', '.#.####...'],
  F: ['...#####..', '..##...#..', '.##.......', '##........', '##........', '######....', '##........', '##........', '##........', '##........', '.#........'],
  ':': ['...', '...', '...', '.#.', '###', '.#.', '...', '...', '.#.', '###', '.#.'],
  S: ['...####...', '..##...#..', '..##......', '...##.....', '....##....', '.....##...', '......##..', '......##..', '#.....##..', '.#...##...', '..####....'],
};
const LETTER_HEIGHT = 11, SPACE = 5, SPACING = 1;
// Each letter as its columns of ink, trimmed of the empty columns on its right
const glyphs = Object.fromEntries(Object.entries(LETTERS).map(([letter, rows]) => {
  const width = Math.max(...rows.map(row => row.lastIndexOf('#') + 1));
  return [letter, { width, rows }];
}));

const textWidth = (line: string): number => [...line.toUpperCase()].reduce((sum, letter, k) =>
  sum + (k ? SPACING : 0) + (letter === ' ' ? SPACE : glyphs[letter].width), 0);

// From pale gold at the top of a letter to bronze at its foot
const GOLD = ['#fff0b0', '#ffe08a', '#f6c865', '#e8b04c', '#d6973d', '#c08033', '#aa6d2b', '#955c24', '#7f4c1e'].map(rgb);
const DULL = ['#8a8478', '#7e786c', '#736d62', '#696358', '#5f5a50'].map(rgb);  // a grayed-out button's letters
const colors = {
  outline: rgb('#2a1606'), shadow: rgb('#050407'),
  slab: rgb('#16120e'), slabTop: rgb('#2c241b'), slabBottom: rgb('#0b0907'),
  edge: rgb('#5a4320'), edgeHovered: rgb('#d9a845'), edgeDull: rgb('#2c2822'),
};

let out: Uint8ClampedArray, width: number, height: number;
function put(x: number, y: number, color: Color, alpha = 1) {
  if (x < 0 || y < 0 || x >= width || y >= height) return;
  const index = (y * width + x) * 4;
  out[index] += (color[0] - out[index]) * alpha;
  out[index + 1] += (color[1] - out[index + 1]) * alpha;
  out[index + 2] += (color[2] - out[index + 2]) * alpha;
}

// A line of lettering at (x, y), each letter pixel `scale` × `scale` game pixels. `glint`, from 0 to 1, is where a
// slow band of light crossing the letters stands (null for none).
function letters(line: string, x: number, y: number, scale: number, palette: Color[], glint: number | null = null) {
  const lineWidth = textWidth(line) * scale, lineHeight = LETTER_HEIGHT * scale;
  // The ink as a mask, so outline and shadow can be found around it
  const mask = new Uint8Array(lineWidth * lineHeight);
  let left = 0;
  for (const letter of line.toUpperCase()) {
    if (letter === ' ') { left += SPACE + SPACING; continue; }
    const { width: letterWidth, rows } = glyphs[letter];
    rows.forEach((row, rowIndex) => {
      for (let column = 0; column < letterWidth; column++) {
        if (row[column] !== '#') continue;
        for (let a = 0; a < scale; a++) for (let b = 0; b < scale; b++) mask[(rowIndex * scale + a) * lineWidth + (left + column) * scale + b] = 1;
      }
    });
    left += letterWidth + SPACING;
  }
  const inked = (px: number, py: number) => px >= 0 && py >= 0 && px < lineWidth && py < lineHeight && mask[py * lineWidth + px] === 1;
  const outline = Math.max(1, scale >> 1), drop = Math.max(1, scale >> 1);
  for (let py = -outline; py < lineHeight + outline + drop; py++) for (let px = -outline; px < lineWidth + outline + drop; px++) {
    if (inked(px, py)) continue;
    let near = false;
    for (let a = -outline; a <= outline && !near; a++) for (let b = -outline; b <= outline; b++) if (inked(px + b, py + a)) { near = true; break; }
    if (near) put(x + px, y + py, colors.outline);
    else if (inked(px - drop - outline, py - drop - outline) || inked(px - drop, py - drop)) put(x + px, y + py, colors.shadow, 0.6);
  }
  for (let py = 0; py < lineHeight; py++) for (let px = 0; px < lineWidth; px++) {
    if (!inked(px, py)) continue;
    let color = palette[Math.min(palette.length - 1, Math.floor(py / lineHeight * palette.length))];
    if (!inked(px, py - 1)) color = color.map(channel => Math.min(255, channel + 40));
    else if (!inked(px, py + 1)) color = color.map(channel => channel * 0.75);
    put(x + px, y + py, color);
    if (glint !== null) {
      // A band leaning like the letters' cuts, a few pixels wide
      const across = (px + (lineHeight - py) * 0.6) / (lineWidth + lineHeight * 0.6);
      const distance = Math.abs(across - glint) * lineWidth;
      if (distance < 3 * scale) put(x + px, y + py, [255, 250, 225], 0.55 * (1 - distance / (3 * scale)));
    }
  }
}

// The edges of the screen darkened, so the eye goes to the fire and the corners of the map don't show. In steps
// with ordered dithering, like the light in the cave; fixed to the screen, which doesn't move here.
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(value => (value + 0.5) / 16);
const VIGNETTE_STEPS = 6;
function vignette() {
  const middleX = width / 2, middleY = height * 0.45;
  const reach = Math.hypot(width / 2, height * 0.55);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const distance = Math.hypot((x - middleX) / reach, (y - middleY) / reach * 1.25);
    const dark = Math.min(1, Math.max(0, (distance - 0.45) / 0.55)) ** 1.5 * 0.9;
    if (dark <= 0) continue;
    const stepped = Math.floor(dark * VIGNETTE_STEPS + BAYER[(y & 3) * 4 + (x & 3)]) / VIGNETTE_STEPS;
    if (stepped > 0) put(x, y, colors.shadow, Math.min(1, stepped));
  }
}

// ---------- Layout, shared by drawing and clicking ----------

export type MenuPage = 'main' | 'settings' | 'over';
export interface MenuState { page: MenuPage; inGame: boolean; sound: boolean }
export type MenuAction = 'main-menu' | 'sound' | 'back' | 'resume' | 'new-game' | 'load-game' | 'save-game' | 'settings';
export interface MenuButton { action: MenuAction; label: string; enabled: boolean }
// A button where it stands in the frame, in game pixels
export interface PlacedButton extends MenuButton { scale: number; x: number; y: number; w: number; h: number }
interface Box { x: number; y: number; w: number; h: number }

// The buttons of a page. `state`: { page ('main', 'settings' or 'over', when the game is lost), inGame (a game is
// paused behind), sound (on or off) }. The first enabled button is what Enter chooses.
export function menuButtons({ page, inGame, sound }: MenuState): MenuButton[] {
  if (page === 'over') return [{ action: 'main-menu', label: 'Main Menu', enabled: true }];
  if (page === 'settings') return [
    { action: 'sound', label: sound ? 'Sound: on' : 'Sound: off', enabled: true },
    { action: 'back', label: 'Back', enabled: true },
  ];
  return [
    ...(inGame ? [{ action: 'resume', label: 'Resume', enabled: true } satisfies MenuButton] : []),
    { action: 'new-game', label: 'New game', enabled: true },
    { action: 'load-game', label: 'Load game', enabled: false },
    { action: 'save-game', label: 'Save game', enabled: false },
    { action: 'settings', label: 'Settings', enabled: true },
  ];
}
// All buttons are as wide as the widest label any page has, so they don't change size from page to page
const WIDEST = Math.max(...['Resume', 'New game', 'Load game', 'Save game', 'Settings', 'Sound: off', 'Back', 'Main Menu'].map(textWidth));

const titleOf = (state: MenuState) => state.page === 'over' ? 'Game Over' : 'Dark Cave';

function layout(viewWidth: number, viewHeight: number, state: MenuState) {
  const text = titleOf(state);
  const titleScale = Math.max(2, Math.min(6, Math.floor(viewWidth * 0.55 / textWidth(text))));
  const title = { text, scale: titleScale, x: Math.round((viewWidth - textWidth(text) * titleScale) / 2), y: Math.round(viewHeight * 0.1) };
  const scale = viewWidth >= 560 ? 2 : 1;
  const w = (WIDEST + 16) * scale, h = (LETTER_HEIGHT + 7) * scale, gap = 3 * scale;
  const list = menuButtons(state), stack = list.length * (h + gap) - gap;
  // Below the fire on the start screen where there is room; higher where a longer column would run off the bottom,
  // but never into the title
  const top = Math.max(title.y + (LETTER_HEIGHT + 4) * titleScale, Math.min(Math.round(viewHeight * 0.62), viewHeight - stack - Math.round(viewHeight * 0.06)));
  const buttons = list.map((button, k): PlacedButton => ({ ...button, scale, x: Math.round((viewWidth - w) / 2), y: top + k * (h + gap), w, h }));
  return { title, buttons };
}

const inside = (box: Box, x: number, y: number) => x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;

// The button at (x, y) in the frame, or null. Grayed-out buttons count too, so a click on one does nothing
// rather than reaching what lies behind.
export function menuAt(x: number, y: number, viewWidth: number, viewHeight: number, state: MenuState): PlacedButton | null {
  return layout(viewWidth, viewHeight, state).buttons.find(button => inside(button, x, y)) ?? null;
}

// A slab of dark stone with a bronze edge and cut corners
function slab(button: PlacedButton, hovered: boolean) {
  const { x, y, w, h, scale } = button;
  const edge = !button.enabled ? colors.edgeDull : hovered ? colors.edgeHovered : colors.edge;
  for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
    const corner = Math.min(px, w - 1 - px) + Math.min(py, h - 1 - py);
    if (corner < scale) continue;                       // the cut corners
    const rim = px < scale || py < scale || px >= w - scale || py >= h - scale || corner < 2 * scale;
    let color = colors.slab;
    if (rim) color = edge;
    else if (py < 2 * scale) color = colors.slabTop;     // light catching the slab's upper edge
    else if (py >= h - 2 * scale) color = colors.slabBottom;
    put(x + px, y + py, color, rim ? 1 : 0.88);
  }
}

// What drawMenu takes: what menuButtons takes, and hovered (what menuAt gave, or null), now, still (no glint)
export interface MenuDrawState extends MenuState { hovered: MenuButton | null; now: number; still: boolean }

// Draws the menu into the frame. `state`: what menuButtons takes, and hovered (what menuAt gave, or null), now,
// still (no glint)
export function drawMenu(frame: Uint8ClampedArray, viewWidth: number, viewHeight: number, state: MenuDrawState) {
  out = frame; width = viewWidth; height = viewHeight;
  const { title, buttons } = layout(width, height, state);
  // Over a game the whole cave is dimmed a little as well: it is paused. A lost game more, it is over.
  const dim = state.page === 'over' ? 0.6 : state.inGame ? 0.4 : 0;
  if (dim) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) put(x, y, colors.shadow, dim);
  vignette();
  // The glint crosses the title in two seconds, then rests for six
  const cycle = (state.now % 8000) / 2000;
  const glint = state.still || cycle > 1 ? null : cycle * 1.3 - 0.15;
  letters(title.text, title.x, title.y, title.scale, GOLD, glint);
  for (const button of buttons) {
    const hovered = button.enabled && state.hovered?.action === button.action;
    slab(button, hovered);
    const textX = button.x + Math.round((button.w - textWidth(button.label) * button.scale) / 2);
    const textY = button.y + Math.round((button.h - LETTER_HEIGHT * button.scale) / 2);
    letters(button.label, textX, textY, button.scale, button.enabled ? GOLD : DULL);
  }
}
