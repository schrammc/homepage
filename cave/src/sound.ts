// The cave's sound, made in code with the Web Audio API, so there are no files: fires crackle as loud as
// they burn, lurkers at the edge of the light growl now and then and snarl at what they raid, fissures hum and
// exhale their blackdamp, the dwarves' ruins drone, building thuds. Everything is placed by
// where it is on screen (louder near the middle, panned left or right), so what is heard is what is seen,
// and sound tells what the eye might miss: a crackle growing quiet, a snarl at the edge of the light.
//
// Sound is on by default, but browsers only allow it after a click or a key, so it starts with the first
// one. M or Settings in the menu turns it off, and the choice is remembered. It stops in a hidden tab.

import { world, fires, seededRandom, tileOf, keyOf } from './world.ts';
import type { BuildingType } from './world.ts';
import type { Lurker, LurkerState } from './lurkers.ts';
import { isBrute } from './lurkers.ts';
import { fireStrength } from './light.ts';
import { iso } from './static.ts';
import { stirring } from './blackdamp.ts';
import { camera, VIEW_W, VIEW_H } from './render.ts';

// Its own random numbers: Math.random is seeded in the snapshot check, and sound must not change the picture
const random = seededRandom(Date.now() % 2147483647);
const between = (low: number, high: number): number => low + random() * (high - low);

const STORED = 'cave-sound';
const MASTER_LEVEL = 0.6;
let on = localStorage.getItem(STORED) !== 'off';
let context: AudioContext | null = null;
// Made by build() along with the context, before anything reads them: everything that does runs only once the
// context is there
let master: GainNode, noise: AudioBuffer, drumLimiter: DynamicsCompressorNode;
let crackleBed: GainNode, cracklePan: StereoPannerNode, rumble: GainNode, crackleTone: BiquadFilterNode;
let ruinDrone: GainNode, hallDrone: GainNode, ruinWind: GainNode, ruinPan: StereoPannerNode, windBand: BiquadFilterNode;
let dampHum: GainNode, dampExhale: GainNode, dampShimmer: GainNode, dampPan: StereoPannerNode, exhaleBand: BiquadFilterNode;
let lastUpdate = 0;
const lastState = new WeakMap<Lurker, LurkerState>();
let nextSnarl = 0;
// When each gnawing lurker strikes next, in cave time, so nothing is heard while the game is paused
const nextHit = new WeakMap<Lurker, number>();
// What is made of iron rings when it is struck; everything else knocks like wood
const IRON = new Set<string>(['brazier', 'forge']);

// The context, for what is only ever called once build() has made it
const built = (): AudioContext => context!;

export const soundOn = (): boolean => on;

// Called on every click and key: the first one is allowed to start audio
export function startSound(): void {
  if (!on || document.hidden) return;
  if (!context) build();
  if (built().state === 'suspended') built().resume();
}

export function toggleSound(): void {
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

function build(): void {
  context = new AudioContext();
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -12; limiter.ratio.value = 6;
  master = context.createGain();
  master.gain.value = MASTER_LEVEL;
  master.connect(limiter).connect(context.destination);
  // The story's drum goes past `master`, which is hushed while the story is told
  drumLimiter = limiter;

  // Two seconds of white noise, the raw material of crackle, rumble, breath and dust
  noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
  const samples = noise.getChannelData(0);
  for (let k = 0; k < samples.length; k++) samples[k] = random() * 2 - 1;

  // The fire's steady part: a soft hiss and a low roar, as loud as the fires in view burn
  cracklePan = context.createStereoPanner();
  cracklePan.connect(master);
  crackleBed = context.createGain(); crackleBed.gain.value = 0;
  // Opened up, or closed down to a muffle when the fires heard burn inside the ruins' walls
  crackleTone = filter('lowpass', 12000, 0.7);
  crackleBed.connect(crackleTone).connect(cracklePan);
  const hiss = loopedNoise();
  const hissBand = filter('bandpass', 2500, 0.6);
  const hissLevel = context.createGain(); hissLevel.gain.value = 0.05;
  hiss.connect(hissBand).connect(hissLevel).connect(crackleBed);
  rumble = context.createGain(); rumble.gain.value = 0;
  const roar = loopedNoise();
  roar.connect(filter('lowpass', 220, 0.8)).connect(rumble).connect(cracklePan);
  buildDamp();
  buildRuins();
}

// The dwarves' ruins: a low drone, two tones a beat apart that slowly throb against each other, and air moving
// through empty halls, noise in a narrow band that wanders; at a hall a deeper drone under it, a low A and its fifth
// on triangle waves, whose overtones carry it on small speakers. Kept apart from the fissures' hum (38, 53.7, 79 Hz).
function buildRuins(): void {
  const context = built();
  ruinPan = context.createStereoPanner();
  ruinPan.connect(master);
  const low = filter('lowpass', 240, 0.6);
  low.connect(ruinPan);
  ruinDrone = context.createGain(); ruinDrone.gain.value = 0;
  ruinDrone.connect(low);
  for (const [frequency, level] of [[44, 0.5], [44.7, 0.5], [66.3, 0.12]]) {
    const tone = context.createOscillator(), toneLevel = context.createGain();
    tone.frequency.value = frequency; toneLevel.gain.value = level;
    tone.connect(toneLevel).connect(ruinDrone);
    tone.start();
  }
  hallDrone = context.createGain(); hallDrone.gain.value = 0;
  hallDrone.connect(low);
  for (const [frequency, level] of [[27.5, 0.6], [41.2, 0.3]]) {
    const tone = context.createOscillator(), toneLevel = context.createGain();
    tone.type = 'triangle'; tone.frequency.value = frequency; toneLevel.gain.value = level;
    tone.connect(toneLevel).connect(hallDrone);
    tone.start();
  }
  ruinWind = context.createGain(); ruinWind.gain.value = 0;
  windBand = filter('bandpass', 320, 6);
  loopedNoise().connect(windBand).connect(ruinWind).connect(ruinPan);
}

// The fissures: a very low hum that breathes in and out, two tones that don't fit each other; at a surge a long,
// hollow exhale of noise through a slowly moving band, and a faint shimmer of high tones that are no harmonics of
// anything. No voices. As loud as the fissures in hearing are stirred up.
function buildDamp(): void {
  const context = built();
  dampPan = context.createStereoPanner();
  dampPan.connect(master);
  dampHum = context.createGain(); dampHum.gain.value = 0;
  // The breathing: a slow swell of the hum's loudness, about every five and a half seconds
  const breath = context.createOscillator(), breathDepth = context.createGain();
  breath.frequency.value = 0.18; breathDepth.gain.value = 0.5;
  breath.connect(breathDepth);
  const swell = context.createGain(); swell.gain.value = 0.6;
  breathDepth.connect(swell.gain);
  for (const [frequency, level] of [[38, 0.5], [53.7, 0.32], [79.1, 0.1]]) {
    const tone = context.createOscillator(), toneLevel = context.createGain();
    tone.frequency.value = frequency; toneLevel.gain.value = level;
    tone.connect(toneLevel).connect(swell);
    tone.start();
  }
  breath.start();
  swell.connect(filter('lowpass', 160, 0.7)).connect(dampHum).connect(dampPan);
  dampExhale = context.createGain(); dampExhale.gain.value = 0;
  exhaleBand = filter('bandpass', 260, 1.8);
  loopedNoise().connect(exhaleBand).connect(filter('lowpass', 900, 0.5)).connect(dampExhale).connect(dampPan);
  dampShimmer = context.createGain(); dampShimmer.gain.value = 0;
  for (const frequency of [1873, 2441, 3127, 3989]) {
    const tone = context.createOscillator(), wobble = context.createOscillator(), wobbleDepth = context.createGain();
    tone.frequency.value = frequency;
    wobble.frequency.value = 0.3 + random() * 0.5; wobbleDepth.gain.value = frequency * 0.004;
    wobble.connect(wobbleDepth).connect(tone.frequency);
    tone.connect(dampShimmer);
    tone.start(); wobble.start();
  }
  dampShimmer.connect(dampPan);
}

// ---------- The story ----------

// The story opens on silence: the cave's own sounds wait `silence` seconds, the drum is struck out of it, and the
// cave comes in over `fade` seconds as the text does. The drum goes past `master`, so it isn't hushed with the rest.
export function storySound(silence: number, fade: number): void {
  if (!context) return;
  const time = context.currentTime;
  master.gain.cancelScheduledValues(time);
  master.gain.setValueAtTime(0, time);
  master.gain.setValueAtTime(0, time + silence);
  master.gain.linearRampToValueAtTime(MASTER_LEVEL, time + silence + fade);
  playDrum(silence);
}

// Skipping the story brings the cave's sounds back at once
export function storyOver(): void {
  if (!context) return;
  const time = context.currentTime;
  master.gain.cancelScheduledValues(time);
  master.gain.setValueAtTime(master.gain.value, time);
  master.gain.linearRampToValueAtTime(MASTER_LEVEL, time + 0.3);
}

// A single beat of a deep drum in a vast cave, `delay` seconds from now: a big skin struck once, its pitch sagging as
// it rings, a soft slap of the beater and a breath of air pushed out, heard dry and then as the cave throws it back.
function playDrum(delay: number): void {
  if (!context || !on) return;
  const time = context.currentTime + delay;
  const out = context.createGain(); out.gain.value = 0.32;
  out.connect(drumLimiter);
  const hall = context.createConvolver();
  hall.buffer = vastCave();
  const wet = context.createGain(); wet.gain.value = 0.85;
  const dry = context.createGain(); dry.gain.value = 0.55;
  out.connect(dry).connect(drumLimiter);
  out.connect(hall).connect(wet).connect(drumLimiter);
  // The skin: a low fundamental and two of a membrane's inharmonic modes, which die away faster
  for (const [ratio, level, rings] of [[1, 1, 2.6], [1.59, 0.35, 1.1], [2.14, 0.16, 0.6]]) {
    const skin = context.createOscillator(), envelope = context.createGain();
    skin.frequency.setValueAtTime(58 * ratio, time);
    skin.frequency.exponentialRampToValueAtTime(41 * ratio, time + 0.9);
    envelope.gain.setValueAtTime(0.0001, time);
    envelope.gain.exponentialRampToValueAtTime(level, time + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.0001, time + rings);
    skin.connect(envelope).connect(out);
    skin.start(time); skin.stop(time + rings + 0.05);
  }
  // The beater on the skin, felted, so dull rather than a click
  const slap = context.createGain();
  slap.gain.setValueAtTime(0.5, time);
  slap.gain.exponentialRampToValueAtTime(0.0001, time + 0.07);
  slap.connect(out);
  burst(time, 0.07, [filter('lowpass', 700, 0.7)], slap);
  // Air pushed out of the drum's body: a low, rounded puff
  const air = context.createGain();
  air.gain.setValueAtTime(0.0001, time);
  air.gain.exponentialRampToValueAtTime(0.7, time + 0.02);
  air.gain.exponentialRampToValueAtTime(0.0001, time + 0.5);
  air.connect(out);
  burst(time, 0.5, [filter('lowpass', 140, 0.9)], air);
}

// The cave's answer, made once: seven seconds of noise dying away, darkening as it goes (rock swallows the highs
// first), after a pause the size of the hall, with a few late echoes off far walls, a little different left and right
let caveEcho: AudioBuffer | null = null;
function vastCave(): AudioBuffer {
  if (caveEcho) return caveEcho;
  const context = built();
  const rate = context.sampleRate, length = Math.round(rate * 7);
  caveEcho = context.createBuffer(2, length, rate);
  const before = Math.round(rate * 0.09);
  for (let channel = 0; channel < 2; channel++) {
    const samples = caveEcho.getChannelData(channel);
    let smooth = 0;
    for (let k = before; k < length; k++) {
      const seconds = (k - before) / rate;
      // Darker with time: a one-pole lowpass whose cut-off sinks
      const keep = Math.min(0.995, 0.55 + seconds * 0.09);
      smooth = smooth * keep + (random() * 2 - 1) * (1 - keep);
      samples[k] = smooth * Math.exp(-seconds / 1.6) * 3;
    }
    for (const [seconds, level] of [[0.43, 0.5], [0.71, 0.32], [1.18, 0.22], [1.9, 0.12]]) {
      const at = Math.round(rate * (seconds + channel * 0.023));
      for (let k = 0; k < rate * 0.05 && at + k < length; k++) samples[at + k] += level * (random() * 2 - 1) * Math.exp(-k / (rate * 0.012)) * 0.4;
    }
  }
  return caveEcho;
}

function filter(type: BiquadFilterType, frequency: number, q = 1): BiquadFilterNode {
  const context = built();
  const node = context.createBiquadFilter();
  node.type = type; node.frequency.value = frequency; node.Q.value = q;
  return node;
}

function loopedNoise(): AudioBufferSourceNode {
  const context = built();
  const source = context.createBufferSource();
  source.buffer = noise; source.loop = true;
  source.start(0, random() * 2);
  return source;
}

// A short piece of the noise, starting at `time`, through `chain` (a list of nodes), ending in `out`
function burst(time: number, length: number, chain: AudioNode[], out: AudioNode): AudioBufferSourceNode {
  const context = built();
  const source = context.createBufferSource();
  source.buffer = noise;
  let node: AudioNode = source;
  for (const next of chain) node = node.connect(next);
  node.connect(out);
  // From anywhere in the two seconds of noise that leaves room for the whole burst
  source.start(time, random() * Math.max(0, 1.95 - length), length + 0.05);
  return source;
}

// How a sound at (x, y) in the static buffer is heard: loudness and pan, from where it is on screen.
// Things just off screen are still faintly heard, so a fire doesn't fall silent the moment it leaves the view.
function hearing(x: number, y: number): { gain: number; pan: number } {
  const middleX = camera.x + VIEW_W / 2, middleY = camera.y + VIEW_H / 2;
  const reach = Math.hypot(VIEW_W, VIEW_H) * 0.65;
  const distance = Math.hypot(x - middleX, (y - middleY) * 1.5);
  const near = Math.max(0, 1 - distance / reach);
  return { gain: near * near, pan: Math.max(-1, Math.min(1, (x - middleX) / (VIEW_W / 2))) * 0.7 };
}

function placed(x: number, y: number, level: number): GainNode | null {
  const context = built();
  const { gain, pan } = hearing(x, y);
  if (gain < 0.02) return null;
  const panner = context.createStereoPanner(); panner.pan.value = pan;
  const volume = context.createGain(); volume.gain.value = gain * level;
  volume.connect(panner).connect(master);
  return volume;
}

// ---------- Each frame: the fires' crackle and the lurkers' snarls ----------

export function updateSound(): void {
  // Taken even when nothing is heard, or they would pile up and all crash at once when the sound comes on
  const fallen = world.fallen.splice(0);
  if (!context || !on || context.state !== 'running') return;
  const now = context.currentTime;
  const elapsed = Math.min(now - lastUpdate, 0.2);
  lastUpdate = now;

  // All fires in hearing add up to one crackle; it saturates, so ten fires aren't ten times as loud. A fire inside
  // the walls of a ruin is heard muffled, through them: the more of what is heard comes from inside, the duller
  let heard = 0, panSum = 0, walled = 0;
  for (const fire of fires()) {
    const strength = fire.fuel > 0 ? fireStrength(fire.fuel) : 0;
    if (strength <= 0) continue;
    const [x, y] = iso(fire.i, fire.j);
    const { gain, pan } = hearing(x, y);
    heard += strength * gain;
    panSum += strength * gain * pan;
    if (world.ruinAt.has(keyOf(fire.i, fire.j))) walled += strength * gain;
  }
  const muffled = heard > 0 ? walled / heard : 0;
  const loudness = (1 - Math.exp(-heard * 1.5)) * (1 - 0.4 * muffled);
  const pan = heard > 0 ? panSum / heard : 0;
  crackleTone.frequency.setTargetAtTime(12000 * Math.pow(700 / 12000, muffled), now, 0.3);
  crackleBed.gain.setTargetAtTime(loudness, now, 0.3);
  rumble.gain.setTargetAtTime(loudness * 0.35, now, 0.3);
  cracklePan.pan.setTargetAtTime(pan, now, 0.3);

  // The fissures in hearing, as stirred up as they are
  let fissuresHeard = 0, stirredHeard = 0, fissurePan = 0;
  for (const fissure of world.fissures ?? []) {
    const [i, j] = tileOf(fissure.tiles[0]);
    const { gain, pan: towards } = hearing(...iso(i + 0.5, j + 0.5));
    if (gain <= 0) continue;
    const stirred = stirring(fissure);
    fissuresHeard += gain; stirredHeard += gain * stirred; fissurePan += gain * towards;
  }
  const humLevel = 1 - Math.exp(-fissuresHeard * 2), stirredLevel = 1 - Math.exp(-stirredHeard * 2);
  dampHum.gain.setTargetAtTime(humLevel * (0.22 + 0.25 * stirredLevel), now, 0.8);
  dampExhale.gain.setTargetAtTime(stirredLevel * stirredLevel * 0.5, now, 1.5);
  dampShimmer.gain.setTargetAtTime(stirredLevel * 0.006, now, 1.5);
  exhaleBand.frequency.setTargetAtTime(200 + 160 * Math.sin(now * 0.25), now, 0.5);
  if (fissuresHeard > 0) dampPan.pan.setTargetAtTime(fissurePan / fissuresHeard, now, 0.5);

  // The ruins in hearing: the bigger the building, the more it adds; the halls their own deeper drone
  let ruinsHeard = 0, hallsHeard = 0, ruinsPan = 0;
  for (const ruin of world.ruins) {
    const weight = ruin.kind === 'hall' ? 1 : ruin.kind === 'tower' ? 0.6 : ruin.kind === 'house' ? 0.25 : 0.05;
    const { gain, pan: towards } = hearing(...iso(ruin.i + ruin.length / 2, ruin.j + ruin.depth / 2));
    if (gain <= 0) continue;
    ruinsHeard += gain * weight; ruinsPan += gain * weight * towards;
    if (ruin.kind === 'hall') hallsHeard += gain;
  }
  const ruinLevel = 1 - Math.exp(-ruinsHeard * 0.8), hallLevel = 1 - Math.exp(-hallsHeard * 2.5);
  ruinDrone.gain.setTargetAtTime(ruinLevel * 0.16, now, 1.5);
  hallDrone.gain.setTargetAtTime(hallLevel * 0.22, now, 1.5);
  ruinWind.gain.setTargetAtTime(ruinLevel * 0.05, now, 1.5);
  windBand.frequency.setTargetAtTime(320 + 140 * Math.sin(now * 0.13) + 60 * Math.sin(now * 0.31), now, 0.5);
  if (ruinsHeard > 0) ruinPan.pan.setTargetAtTime(ruinsPan / ruinsHeard * 0.6, now, 0.8);

  // Pops, at random like real crackle, more of them the louder the fire; few from fires inside walls
  let pops = loudness * 9 * elapsed * (1 - 0.7 * muffled);
  while (pops > 0) {
    if (random() < pops) pop(now + 0.03 + random() * elapsed, loudness, pan);
    pops -= 1;
  }

  // A lurker growls, sometimes, when it settles at the edge of the light, and when it goes for a party whose lantern
  // has gone out. Going for a building, or charging a caravan with its pack, it snarls: shorter, higher, baring its
  // teeth.
  if (world.lurkers) for (const lurker of world.lurkers) {
    const before = lastState.get(lurker);
    lastState.set(lurker, lurker.state);
    const [x, y] = iso(lurker.i, lurker.j);
    if (lurker.state === 'feed') strike(lurker, x, y);
    if (before === undefined || before === lurker.state || now < nextSnarl) continue;
    if (lurker.state === 'feed' || lurker.state === 'strike') { if (snarl(x, y, 1)) nextSnarl = now + between(2, 4); continue; }
    const settles = lurker.state === 'lurk' && random() < 0.5;
    if (!settles && lurker.state !== 'hunt') continue;
    if (growl(x, y, settles ? 0.7 : 1, isBrute(lurker))) nextSnarl = now + between(4, 9);
  }

  // A building brought down: one of three crashes, at random. A caravan struck by a pack: blows on the donkey's
  // load; a caravan brought down: the load folding up under them.
  for (const { type, i, j } of fallen) {
    const [x, y] = iso(i, j);
    const out = placed(x, y, 1);
    if (!out) continue;
    const time = context.currentTime + 0.02;
    // People coming and going make no sound of their own; someone taken on the way, a snarl and a blow
    if (type === 'came' || type === 'left' || type === 'rest' || type === 'rift' || type === 'surge') continue;
    if (type === 'newcomer') { if (snarl(x, y, 0.9)) nextSnarl = now + between(2, 4); thud(time + 0.15, out, 0.7); continue; }
    if (type === 'struck') { knock(time, out, 1); thud(time + 0.12, out, 0.8); knock(time + between(0.25, 0.4), out, 0.7); continue; }
    if (type === 'caravan') { tearingFold(time, out, false); continue; }
    [timberCrash, tearingFold, rubbleCollapse][Math.floor(random() * 3)](time, out, IRON.has(type));
  }
}

// A lurker at a building strikes it every second or so: a knock on wood or a clang on iron, now and then another
// snarl. Eating potatoes out of a stockpile is quieter work and isn't heard.
function strike(lurker: Lurker, x: number, y: number): void {
  const context = built();
  const object = lurker.prey === null ? undefined : world.objects.get(lurker.prey);
  if (!object || (object.type === 'pile' && object.potatoes > 0)) return;
  const due = nextHit.get(lurker);
  if (due === undefined) { nextHit.set(lurker, world.time + between(150, 500)); return; }
  if (world.time < due) return;
  nextHit.set(lurker, world.time + between(800, 1600));
  const out = placed(x, y, 0.8);
  if (!out) return;
  const time = context.currentTime + 0.01;
  if (IRON.has(object.type)) clang(time, out, between(0.5, 0.8)); else knock(time, out, between(0.6, 1));
  if (random() < 0.12 && context.currentTime >= nextSnarl && snarl(x, y, 0.8)) nextSnarl = context.currentTime + between(3, 6);
}

function pop(time: number, loudness: number, pan: number): void {
  const context = built();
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
// A brute's growl is deeper and longer
function growl(x: number, y: number, level: number, brute = false): boolean {
  const context = built();
  const out = placed(x, y, level);
  if (!out) return false;
  const time = context.currentTime + 0.02, length = between(1.1, 1.9) * (brute ? 1.4 : 1), base = between(70, 105) * (brute ? 0.6 : 1);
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

// A snarl: a lurker baring its teeth as it goes for a building. Shorter and higher than the growl, starting at once,
// the pitch jerking up and falling, harsh with a rattle in the throat and a hiss of breath through the teeth
function snarl(x: number, y: number, level: number): boolean {
  const context = built();
  const out = placed(x, y, level);
  if (!out) return false;
  const time = context.currentTime + 0.02, length = between(0.55, 0.85), base = between(140, 190);
  const end = time + length + 0.1;

  const envelope = context.createGain();
  envelope.gain.setValueAtTime(0.0001, time);
  envelope.gain.exponentialRampToValueAtTime(1, time + 0.04);
  envelope.gain.setValueAtTime(1, time + length * 0.35);
  envelope.gain.exponentialRampToValueAtTime(0.0001, time + length);
  envelope.connect(out);

  const voice = context.createOscillator();
  voice.type = 'sawtooth';
  voice.frequency.setValueAtTime(base * 0.9, time);
  voice.frequency.exponentialRampToValueAtTime(base * 1.6, time + 0.08);
  voice.frequency.exponentialRampToValueAtTime(base * 0.8, time + length);
  const waver = context.createGain(); waver.gain.value = base * 0.3;
  burst(time, length, [filter('lowpass', 60)], waver);
  waver.connect(voice.frequency);

  // A faster, deeper rattle than the growl's
  const throat = context.createGain(); throat.gain.value = 0.45;
  const rattle = context.createOscillator();
  rattle.type = 'square'; rattle.frequency.value = between(45, 60);
  const rattleDepth = context.createGain(); rattleDepth.gain.value = 0.45;
  rattle.connect(rattleDepth).connect(throat.gain);

  // An open mouth: the resonances higher than the growl's, and brighter
  const shaped = context.createGain(); shaped.gain.value = 1.3;
  voice.connect(throat);
  throat.connect(filter('bandpass', between(700, 900), 3)).connect(shaped);
  throat.connect(filter('bandpass', between(1700, 2200), 5)).connect(shaped);
  shaped.connect(filter('lowpass', 3200)).connect(envelope);

  // Breath hissing through bared teeth
  const hiss = context.createGain(); hiss.gain.value = 0.3;
  burst(time, length, [filter('bandpass', 3500, 1.5)], hiss);
  hiss.connect(envelope);

  for (const source of [voice, rattle]) { source.start(time); source.stop(end); }
  return true;
}

// ---------- Lurkers striking, and what they bring down ----------

// Wood struck hard: a short hollow knock, the crack of the blow and a dull thud behind it
function knock(time: number, out: AudioNode, level: number): void {
  const context = built();
  const envelope = context.createGain();
  envelope.gain.setValueAtTime(0.0001, time);
  envelope.gain.exponentialRampToValueAtTime(0.7 * level, time + 0.003);
  envelope.gain.exponentialRampToValueAtTime(0.0001, time + 0.09);
  envelope.connect(out);
  burst(time, 0.09, [filter('bandpass', between(500, 800), 4)], envelope);
  const crack = context.createGain();
  crack.gain.setValueAtTime(0.4 * level, time);
  crack.gain.exponentialRampToValueAtTime(0.0001, time + 0.02);
  crack.connect(out);
  burst(time, 0.02, [filter('highpass', 2500)], crack);
  thud(time, out, 0.5 * level);
}

// Iron struck: a dull clang, a few inharmonic partials ringing out over half a second
function clang(time: number, out: AudioNode, level: number): void {
  const context = built();
  const base = between(380, 460);
  for (const [ratio, loudness, ring] of [[1, 0.25, 0.5], [2.76, 0.12, 0.3], [5.4, 0.06, 0.15]]) {
    const partial = context.createOscillator();
    partial.type = 'sine'; partial.frequency.value = base * ratio;
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0.0001, time);
    envelope.gain.exponentialRampToValueAtTime(loudness * level, time + 0.002);
    envelope.gain.exponentialRampToValueAtTime(0.0001, time + ring);
    partial.connect(envelope).connect(out);
    partial.start(time); partial.stop(time + ring + 0.05);
  }
  const hit = context.createGain();
  hit.gain.setValueAtTime(0.35 * level, time);
  hit.gain.exponentialRampToValueAtTime(0.0001, time + 0.03);
  hit.connect(out);
  burst(time, 0.03, [filter('bandpass', 1800, 1)], hit);
}

// Small pieces tumbling: `count` little knocks spread over `over` seconds, thinning out and growing quieter
function debris(time: number, out: AudioNode, count: number, over: number, level: number, iron: boolean): void {
  const context = built();
  for (let k = 0; k < count; k++) {
    const at = time + over * Math.pow(random(), 1.6), fade = 1 - (at - time) / (over * 1.2);
    const envelope = context.createGain();
    const length = between(0.01, 0.04);
    envelope.gain.setValueAtTime(level * fade * between(0.3, 1), at);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + length);
    envelope.connect(out);
    burst(at, length, [filter('bandpass', iron ? between(1800, 3200) : between(600, 2000), iron ? 8 : 2)], envelope);
  }
}

// One: timber gives way. A few splintering cracks, faster and faster, then the heavy fall and pieces bouncing.
function timberCrash(time: number, out: AudioNode, iron: boolean): void {
  const context = built();
  let at = time;
  for (let k = 0; k < 4; k++) {
    const crack = context.createGain();
    crack.gain.setValueAtTime(0.5 + k * 0.1, at);
    crack.gain.exponentialRampToValueAtTime(0.0001, at + 0.06);
    crack.connect(out);
    burst(at, 0.06, [filter('highpass', between(1500, 3000)), filter('peaking', 2400, 2)], crack);
    at += between(0.18, 0.3) * (1 - k * 0.2);
  }
  thud(at, out, 1.2);
  dust(at, out, 0.5);
  if (iron) clang(at, out, 0.8);
  debris(at + 0.05, out, 14, 0.9, 0.35, iron);
}

// Two: it folds up. A long tearing rip, falling in pitch and catching as it goes, poles clattering, a soft thump.
function tearingFold(time: number, out: AudioNode, iron: boolean): void {
  const context = built();
  const length = 0.7;
  const sweep = filter('bandpass', 2600, 2);
  sweep.frequency.setValueAtTime(2600, time);
  sweep.frequency.exponentialRampToValueAtTime(500, time + length);
  const envelope = context.createGain();
  envelope.gain.setValueAtTime(0.0001, time);
  envelope.gain.exponentialRampToValueAtTime(0.45, time + 0.05);
  envelope.gain.exponentialRampToValueAtTime(0.0001, time + length);
  // The rip catches and jerks: its loudness flutters
  const flutter = context.createGain(); flutter.gain.value = 1;
  const jerk = context.createOscillator(); jerk.type = 'square'; jerk.frequency.value = between(14, 22);
  const jerkDepth = context.createGain(); jerkDepth.gain.value = 0.6;
  jerk.connect(jerkDepth).connect(flutter.gain);
  jerk.start(time); jerk.stop(time + length + 0.05);
  flutter.connect(envelope).connect(out);
  burst(time, length, [sweep], flutter);
  const fall = time + length * 0.8;
  for (let k = 0; k < 3; k++) (iron ? clang : knock)(fall + k * between(0.09, 0.16), out, 0.7 - k * 0.15);
  thud(fall + 0.4, out, 0.8);
  dust(fall + 0.4, out, 0.4);
}

// Three: it caves in. A low rumble swelling up, a crash, and rubble rattling down long after, then settling dust.
function rubbleCollapse(time: number, out: AudioNode, iron: boolean): void {
  const context = built();
  const rumbleLength = 1.4;
  const envelope = context.createGain();
  envelope.gain.setValueAtTime(0.0001, time);
  envelope.gain.exponentialRampToValueAtTime(0.9, time + 0.35);
  envelope.gain.exponentialRampToValueAtTime(0.0001, time + rumbleLength);
  envelope.connect(out);
  burst(time, rumbleLength, [filter('lowpass', 160, 1.2)], envelope);
  thud(time + 0.3, out, 1.3);
  if (iron) clang(time + 0.3, out, 0.6);
  debris(time + 0.32, out, 22, 1.6, 0.3, iron);
  const settle = context.createGain();
  settle.gain.setValueAtTime(0.0001, time + 0.4);
  settle.gain.exponentialRampToValueAtTime(0.12, time + 0.8);
  settle.gain.exponentialRampToValueAtTime(0.0001, time + 2.2);
  settle.connect(out);
  burst(time + 0.4, 1.8, [filter('bandpass', 1200, 0.5)], settle);
}

// ---------- Building and taking away ----------

// A thud where something is built, with dust; a tent's cloth flaps, a fire catches with a whoosh
export function playBuild(type: BuildingType | 'party', i: number, j: number): void {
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
export function playRemove(i: number, j: number): void {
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

function thud(time: number, out: AudioNode, level: number): void {
  const context = built();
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

function dust(time: number, out: AudioNode, level: number): void {
  const context = built();
  const envelope = context.createGain();
  envelope.gain.setValueAtTime(level, time);
  envelope.gain.exponentialRampToValueAtTime(0.0001, time + 0.15);
  envelope.connect(out);
  burst(time, 0.15, [filter('lowpass', 900)], envelope);
}

function flap(time: number, out: AudioNode): void {
  const context = built();
  const envelope = context.createGain();
  envelope.gain.setValueAtTime(0.0001, time);
  envelope.gain.exponentialRampToValueAtTime(0.3, time + 0.015);
  envelope.gain.exponentialRampToValueAtTime(0.0001, time + 0.08);
  envelope.connect(out);
  burst(time, 0.08, [filter('bandpass', 1800, 0.9)], envelope);
}

function whoosh(time: number, out: AudioNode): void {
  const context = built();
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
