// Typing subtitle in the hero: "Software Engineer // <phrase>".
//
// On load one phrase, chosen at random, is typed out and stays, with a
// blinking cursor. Hovering the subtitle with the mouse or tapping it types the
// next phrase. With prefers-reduced-motion the phrase appears without typing.

const phrases = [
  'Building data-heavy systems',
  'End-to-end ownership',
  'From frontend to bare metal',
  'A decade of engineering',
  'Software that works for you',
];

const subtitle = document.querySelector('.hero-header-content .subtitle');
const typed = subtitle.querySelector('.typed');
const line = subtitle.querySelector('.subtitle-line');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// Keep the reserved width in step with the longest phrase
const longest = Math.max(...phrases.map(phrase => phrase.length));
line.style.minWidth = `calc(${longest}ch + 0.5em + 5px)`;

const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
let current = Math.floor(Math.random() * phrases.length);
let busy = false;

async function typeOut(text) {
  for (const character of text) {
    typed.textContent += character;
    await wait(60 + Math.random() * 50);
  }
}

async function erase() {
  while (typed.textContent) {
    typed.textContent = typed.textContent.slice(0, -1);
    await wait(25);
  }
}

async function showNext() {
  if (busy) return;
  busy = true;
  current = (current + 1) % phrases.length;
  if (reducedMotion) {
    typed.textContent = phrases[current];
  } else {
    await erase();
    await wait(250);
    await typeOut(phrases[current]);
  }
  busy = false;
}

if (reducedMotion) {
  typed.textContent = phrases[current];
} else {
  busy = true;
  wait(1200).then(() => typeOut(phrases[current])).then(() => { busy = false; });
  subtitle.addEventListener('mouseenter', showNext);
}
subtitle.addEventListener('click', showNext);
subtitle.style.cursor = 'pointer';
