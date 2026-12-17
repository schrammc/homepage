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

// ---------- HUD icons, 12 × 12, shown three times as large ----------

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

// Fills every element with a data-icon attribute with its icon
export function drawIcons() {
  for (const element of document.querySelectorAll('[data-icon]')) {
    const { rows, colors } = icons[element.dataset.icon];
    const canvas = sprite(rows, colors, 1);
    canvas.className = 'icon';
    element.replaceWith(canvas);
  }
}
