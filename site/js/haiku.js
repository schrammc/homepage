// Haiku page: the poem appears letter by letter like ink, then the credit fades
// in. A few fireflies glow in the lower half, each on its own random schedule.
// With prefers-reduced-motion everything is shown at once and the fireflies stay off.

const lines = ['Under a far moon', 'evening primrose blossoms open', 'sitting on the grass'];
const poem = document.querySelector('.poem');
const credit = document.querySelector('.credit');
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
    credit.classList.add('shown');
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
  credit.classList.add('shown');
}

function fireflies() {
  const canvas = document.querySelector('.fireflies');
  const context = canvas.getContext('2d');
  let width = 0, height = 0;

  function resize() {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  const flies = Array.from({ length: 7 }, () => ({
    x: Math.random(),
    y: 0.45 + Math.random() * 0.5,
    angle: Math.random() * Math.PI * 2,
    speed: 0.00004 + Math.random() * 0.00004,
    // A short glow, then a random dark pause, re-rolled after every flash
    nextFlash: performance.now() + Math.random() * 7000,
    flashLength: 900 + Math.random() * 700,
  }));

  let last = performance.now();
  function frame(now) {
    const delta = Math.min(now - last, 100);
    last = now;
    context.clearRect(0, 0, width, height);
    for (const fly of flies) {
      fly.angle += (Math.random() - 0.5) * 0.08;
      fly.x += Math.cos(fly.angle) * fly.speed * delta;
      fly.y += Math.sin(fly.angle) * fly.speed * delta * 0.6;
      if (fly.x < 0.03 || fly.x > 0.97) fly.angle = Math.PI - fly.angle;
      if (fly.y < 0.4 || fly.y > 0.97) fly.angle = -fly.angle;

      const into = now - fly.nextFlash;
      if (into > fly.flashLength) {
        fly.nextFlash = now + 2500 + Math.random() * 7500;
        fly.flashLength = 900 + Math.random() * 700;
      }
      if (into < 0 || into > fly.flashLength) continue;
      const glow = Math.sin(Math.PI * into / fly.flashLength) ** 2;

      const x = fly.x * width, y = fly.y * height;
      const halo = context.createRadialGradient(x, y, 0, x, y, 10);
      halo.addColorStop(0, `rgba(214,232,150,${0.35 * glow})`);
      halo.addColorStop(1, 'rgba(214,232,150,0)');
      context.fillStyle = halo;
      context.fillRect(x - 10, y - 10, 20, 20);
      context.fillStyle = `rgba(236,244,190,${0.7 * glow})`;
      context.beginPath();
      context.arc(x, y, 1.3, 0, Math.PI * 2);
      context.fill();
    }
    if (!document.hidden) requestAnimationFrame(frame);
  }

  new ResizeObserver(resize).observe(canvas);
  resize();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { last = performance.now(); requestAnimationFrame(frame); }
  });
  requestAnimationFrame(frame);
}

reveal();
if (!reducedMotion) fireflies();
