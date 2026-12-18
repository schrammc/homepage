// The cave's sound, made in code with the Web Audio API, so there are no files: fires crackle as loud as
// they burn, lurkers at the edge of the light snarl now and then, building thuds. Everything is placed by
// where it is on screen (louder near the middle, panned left or right), so what is heard is what is seen,
// and sound tells what the eye might miss: a crackle growing quiet, a snarl at the edge of the light.
//
// Sound is on by default, but browsers only allow it after a click or a key, so it starts with the first
// one. M or the button top left turns it off, and the choice is remembered. It stops in a hidden tab.

import { world, fires, seededRandom } from './world.js?v=ASSET_VERSION';
import { fireStrength } from './light.js?v=ASSET_VERSION';
import { iso } from './static.js?v=ASSET_VERSION';
import { camera, VIEW_W, VIEW_H } from './render.js?v=ASSET_VERSION';

// Its own random numbers: Math.random is seeded in the snapshot check, and sound must not change the picture
const random = seededRandom(Date.now() % 2147483647);
const between = (low, high) => low + random() * (high - low);

const STORED = 'cave-sound';
let on = localStorage.getItem(STORED) !== 'off';
let context = null, master = null, noise = null;
let crackleBed = null, cracklePan = null, rumble = null;
let lastUpdate = 0;
const lastState = new WeakMap();
let nextSnarl = 0;

export const soundOn = () => on;

// Called on every click and key: the first one is allowed to start audio
export function startSound() {
  if (!on || document.hidden) return;
  if (!context) build();
  if (context.state === 'suspended') context.resume();
}

export function toggleSound() {
  on = !on;
  localStorage.setItem(STORED, on ? 'on' : 'off');
  if (on) startSound();
  else if (context) context.suspend();
}

document.addEventListener('visibilitychange', () => {
  if (!context) return;
  if (document.hidden) context.suspend();
  else if (on) context.resume();
});

function build() {
  context = new AudioContext();
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -12; limiter.ratio.value = 6;
  master = context.createGain();
  master.gain.value = 0.6;
  master.connect(limiter).connect(context.destination);

  // Two seconds of white noise, the raw material of crackle, rumble, breath and dust
  noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
  const samples = noise.getChannelData(0);
  for (let k = 0; k < samples.length; k++) samples[k] = random() * 2 - 1;

  // The fire's steady part: a soft hiss and a low roar, as loud as the fires in view burn
  cracklePan = context.createStereoPanner();
  cracklePan.connect(master);
  crackleBed = context.createGain(); crackleBed.gain.value = 0;
  crackleBed.connect(cracklePan);
  const hiss = loopedNoise();
  const hissBand = filter('bandpass', 2500, 0.6);
  const hissLevel = context.createGain(); hissLevel.gain.value = 0.05;
  hiss.connect(hissBand).connect(hissLevel).connect(crackleBed);
  rumble = context.createGain(); rumble.gain.value = 0;
  const roar = loopedNoise();
  roar.connect(filter('lowpass', 220, 0.8)).connect(rumble).connect(cracklePan);
}

function filter(type, frequency, q = 1) {
  const node = context.createBiquadFilter();
  node.type = type; node.frequency.value = frequency; node.Q.value = q;
  return node;
}

function loopedNoise() {
  const source = context.createBufferSource();
  source.buffer = noise; source.loop = true;
  source.start(0, random() * 2);
  return source;
}

// A short piece of the noise, starting at `time`, through `chain` (a list of nodes), ending in `out`
function burst(time, length, chain, out) {
  const source = context.createBufferSource();
  source.buffer = noise;
  let node = source;
  for (const next of chain) node = node.connect(next);
  node.connect(out);
  source.start(time, random() * 1.5, length + 0.05);
  return source;
}

// How a sound at (x, y) in the static buffer is heard: loudness and pan, from where it is on screen.
// Things just off screen are still faintly heard, so a fire doesn't fall silent the moment it leaves the view.
function hearing(x, y) {
  const middleX = camera.x + VIEW_W / 2, middleY = camera.y + VIEW_H / 2;
  const reach = Math.hypot(VIEW_W, VIEW_H) * 0.65;
  const distance = Math.hypot(x - middleX, (y - middleY) * 1.5);
  const near = Math.max(0, 1 - distance / reach);
  return { gain: near * near, pan: Math.max(-1, Math.min(1, (x - middleX) / (VIEW_W / 2))) * 0.7 };
}

function placed(x, y, level) {
  const { gain, pan } = hearing(x, y);
  if (gain < 0.02) return null;
  const panner = context.createStereoPanner(); panner.pan.value = pan;
  const volume = context.createGain(); volume.gain.value = gain * level;
  volume.connect(panner).connect(master);
  return volume;
}

// ---------- Each frame: the fires' crackle and the lurkers' snarls ----------

export function updateSound() {
  if (!context || !on || context.state !== 'running') return;
  const now = context.currentTime;
  const elapsed = Math.min(now - lastUpdate, 0.2);
  lastUpdate = now;

  // All fires in hearing add up to one crackle; it saturates, so ten fires aren't ten times as loud
  let heard = 0, panSum = 0;
  for (const fire of fires()) {
    const strength = fire.fuel > 0 ? fireStrength(fire.fuel) : 0;
    if (strength <= 0) continue;
    const [x, y] = iso(fire.i, fire.j);
    const { gain, pan } = hearing(x, y);
    heard += strength * gain;
    panSum += strength * gain * pan;
  }
  const loudness = 1 - Math.exp(-heard * 1.5);
  const pan = heard > 0 ? panSum / heard : 0;
  crackleBed.gain.setTargetAtTime(loudness, now, 0.3);
  rumble.gain.setTargetAtTime(loudness * 0.35, now, 0.3);
  cracklePan.pan.setTargetAtTime(pan, now, 0.3);

  // Pops, at random like real crackle, more of them the louder the fire
  let pops = loudness * 9 * elapsed;
  while (pops > 0) {
    if (random() < pops) pop(now + 0.03 + random() * elapsed, loudness, pan);
    pops -= 1;
  }

  // A lurker snarls, sometimes, when it settles at the edge of the light, and when it goes for a building or for a
  // party whose lantern has gone out
  if (world.lurkers) for (const lurker of world.lurkers) {
    const before = lastState.get(lurker);
    lastState.set(lurker, lurker.state);
    if (before === undefined || before === lurker.state || now < nextSnarl) continue;
    const settles = lurker.state === 'lurk' && random() < 0.5;
    const attacks = lurker.state === 'feed' || lurker.state === 'hunt';
    if (!settles && !attacks) continue;
    const [x, y] = iso(lurker.i, lurker.j);
    if (snarl(x, y, attacks ? 1 : 0.7)) nextSnarl = now + between(4, 9);
  }
}

function pop(time, loudness, pan) {
  const panner = context.createStereoPanner(); panner.pan.value = pan + between(-0.15, 0.15);
  const envelope = context.createGain();
  const length = between(0.004, 0.025);
  const peak = loudness * between(0.15, 0.6);
  envelope.gain.setValueAtTime(peak, time);
  envelope.gain.exponentialRampToValueAtTime(0.001, time + length);
  envelope.connect(panner).connect(master);
  burst(time, length, [filter('highpass', between(1200, 4000), 0.7)], envelope);
}

// A growl: a buzzing low voice with a wavering pitch, rough like a throat, and breath over it
function snarl(x, y, level) {
  const out = placed(x, y, level);
  if (!out) return false;
  const time = context.currentTime + 0.02, length = between(1.1, 1.9), base = between(70, 105);
  const end = time + length + 0.1;

  const envelope = context.createGain();
  envelope.gain.setValueAtTime(0.0001, time);
  // Swells, holds, and dies away only at the end
  envelope.gain.exponentialRampToValueAtTime(0.9, time + 0.25);
  envelope.gain.linearRampToValueAtTime(0.6, time + length * 0.75);
  envelope.gain.exponentialRampToValueAtTime(0.0001, time + length);
  envelope.connect(out);

  const voice = context.createOscillator();
  voice.type = 'sawtooth';
  voice.frequency.setValueAtTime(base * 0.8, time);
  voice.frequency.linearRampToValueAtTime(base * 1.2, time + length * 0.3);
  voice.frequency.linearRampToValueAtTime(base * 0.7, time + length);
  // The pitch wavers with slow noise
  const waver = context.createGain(); waver.gain.value = base * 0.2;
  burst(time, length, [filter('lowpass', 30)], waver);
  waver.connect(voice.frequency);

  // Roughness: the voice's loudness throbs thirty times a second
  const throat = context.createGain(); throat.gain.value = 0.5;
  const throb = context.createOscillator();
  throb.type = 'triangle'; throb.frequency.value = between(24, 38);
  const throbDepth = context.createGain(); throbDepth.gain.value = 0.45;
  throb.connect(throbDepth).connect(throat.gain);

  // Shaped by two resonances, like a mouth, and kept dark
  const shaped = context.createGain(); shaped.gain.value = 1.2;
  voice.connect(throat);
  throat.connect(filter('bandpass', between(380, 520), 3)).connect(shaped);
  throat.connect(filter('bandpass', between(900, 1200), 4)).connect(shaped);
  shaped.connect(filter('lowpass', 1600)).connect(envelope);

  const breath = context.createGain(); breath.gain.value = 0.12;
  burst(time, length, [filter('bandpass', 650, 1.2)], breath);
  breath.connect(envelope);

  for (const source of [voice, throb]) { source.start(time); source.stop(end); }
  return true;
}

// ---------- Building and taking away ----------

// A thud where something is built, with dust; a tent's cloth flaps, a fire catches with a whoosh
export function playBuild(type, i, j) {
  if (!context || !on) return;
  const [x, y] = iso(i, j);
  const out = placed(x, y, 1);
  if (!out) return;
  const time = context.currentTime + 0.01;
  thud(time, out, 1);
  dust(time, out, 0.25);
  if (type === 'tent') { flap(time + 0.05, out); flap(time + 0.17, out); }
  if (type === 'fire' || type === 'brazier') whoosh(time + 0.05, out);
}

// Taking something away: a quieter, falling scrape
export function playRemove(i, j) {
  if (!context || !on) return;
  const [x, y] = iso(i, j);
  const out = placed(x, y, 0.8);
  if (!out) return;
  const time = context.currentTime + 0.01;
  const sweep = filter('bandpass', 1400, 1.5);
  sweep.frequency.setValueAtTime(1400, time);
  sweep.frequency.exponentialRampToValueAtTime(300, time + 0.35);
  const envelope = context.createGain();
  envelope.gain.setValueAtTime(0.0001, time);
  envelope.gain.exponentialRampToValueAtTime(0.4, time + 0.04);
  envelope.gain.exponentialRampToValueAtTime(0.0001, time + 0.35);
  envelope.connect(out);
  burst(time, 0.35, [sweep], envelope);
  thud(time + 0.25, out, 0.4);
}

function thud(time, out, level) {
  const body = context.createOscillator();
  body.type = 'sine';
  body.frequency.setValueAtTime(110, time);
  body.frequency.exponentialRampToValueAtTime(45, time + 0.18);
  const envelope = context.createGain();
  envelope.gain.setValueAtTime(0.0001, time);
  envelope.gain.exponentialRampToValueAtTime(0.8 * level, time + 0.008);
  envelope.gain.exponentialRampToValueAtTime(0.0001, time + 0.22);
  body.connect(envelope).connect(out);
  body.start(time); body.stop(time + 0.25);
}

function dust(time, out, level) {
  const envelope = context.createGain();
  envelope.gain.setValueAtTime(level, time);
  envelope.gain.exponentialRampToValueAtTime(0.0001, time + 0.15);
  envelope.connect(out);
  burst(time, 0.15, [filter('lowpass', 900)], envelope);
}

function flap(time, out) {
  const envelope = context.createGain();
  envelope.gain.setValueAtTime(0.0001, time);
  envelope.gain.exponentialRampToValueAtTime(0.3, time + 0.015);
  envelope.gain.exponentialRampToValueAtTime(0.0001, time + 0.08);
  envelope.connect(out);
  burst(time, 0.08, [filter('bandpass', 1800, 0.9)], envelope);
}

function whoosh(time, out) {
  const sweep = filter('bandpass', 250, 1);
  sweep.frequency.setValueAtTime(250, time);
  sweep.frequency.exponentialRampToValueAtTime(1800, time + 0.45);
  const envelope = context.createGain();
  envelope.gain.setValueAtTime(0.0001, time);
  envelope.gain.exponentialRampToValueAtTime(0.5, time + 0.2);
  envelope.gain.exponentialRampToValueAtTime(0.0001, time + 0.6);
  envelope.connect(out);
  burst(time, 0.6, [sweep], envelope);
}
