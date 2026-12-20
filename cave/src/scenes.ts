// The story's scenes, as data: who says what, in order. A scene pauses the game, turns the camera to the speakers and
// shows one line at a time at the foot of the view, letter by letter, in the story's lettering (hud.ts, drawScene);
// a click, Enter or Space shows the whole line or goes on to the next, Escape skips the rest (main.ts).
//
// The lines are Christof's to write; the names of the survivors are placeholders until they have names of their own.
// `pause` holds a line back that many milliseconds before it starts, for a beat of silence.

export interface SceneLine { speaker: string; text: string; pause?: number }

// What the protagonist is called in a scene, until they have a name
export const PROTAGONIST = 'You';
// The two survivors who speak at the dying fire
const FIRST = 'Maren', SECOND = 'Oswin';

// At the survivors' fire, when the protagonist comes with the dead man's donkey
export const AT_THE_FIRE: SceneLine[] = [
  { speaker: FIRST, text: 'What are we going to do? There\'s nothing left to burn.' },
  { speaker: SECOND, text: 'Is that light? Hello?' },
  { speaker: FIRST, text: 'Is that our supplies? Yarrick? Who\'s there?' },
  { speaker: PROTAGONIST, text: 'His light went out. I found the donkey.' },
  { speaker: FIRST, text: 'Yarrick...' },
  { speaker: SECOND, text: 'The fire\'s almost out. Please.', pause: 1400 },
  { speaker: PROTAGONIST, text: 'Then come with me. We\'ll find somewhere safer.' },
];

// Short lines said in passing, over the one who says them, while the game goes on
export const BARKS = {
  // The protagonist, finding the dead man
  dead: 'His light went out...',
  // The survivors, when the protagonist comes to their fire without the donkey
  noDonkey: 'Yarrick went out for fuel with the donkey. He hasn\'t come back.',
};
