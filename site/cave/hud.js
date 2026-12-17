// The pixel art around the cave: the mouse cursor and the icons of the HUD. Drawn here from rows of letters,
// like the people in render.js, so there are no image files to keep in step with the code.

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
