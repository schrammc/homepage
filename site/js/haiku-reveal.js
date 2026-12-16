// Shared by the haiku pages: the poem appears letter by letter like ink, then
// the credit (if the page has one) fades in. The lines come from the poem's
// data-lines attribute, separated by "|". With prefers-reduced-motion
// everything is shown at once.

const poem = document.querySelector('.poem');
const credit = document.querySelector('.credit');
const lines = poem.dataset.lines.split('|');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

const lineLetters = lines.map(text => {
  const line = document.createElement('span');
  line.className = 'poem-line';
  line.setAttribute('aria-hidden', 'true');
  const letters = [...text].map(character => {
    const letter = document.createElement('span');
    letter.className = 'letter';
    letter.textContent = character;
    line.append(letter);
    return letter;
  });
  poem.append(line);
  return letters;
});

async function reveal() {
  if (reducedMotion) {
    lineLetters.flat().forEach(letter => letter.classList.add('on'));
    credit?.classList.add('shown');
    return;
  }
  await wait(1400);
  for (const letters of lineLetters) {
    for (const letter of letters) {
      letter.classList.add('on');
      await wait(80 + Math.random() * 60 + (letter.textContent === ' ' ? 60 : 0));
    }
    await wait(1000);
  }
  await wait(600);
  credit?.classList.add('shown');
}

reveal();
