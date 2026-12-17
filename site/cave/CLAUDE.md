# Cave: an underground colony where light is the territory

A hobby game prototype at `/cave/` (unlinked, `noindex`), and an experiment that may be thrown away.
Everything that belongs to it lives in this folder, `site/cave/`, and nothing outside uses it, so deleting the
folder removes it completely (plus the `cave/tools/` exclusion in `.github/workflows/deploy.yml`).
This file and `tools/` are excluded from the deploy.

- `index.html`, `style.css` – the page.
- `world.js` – the cave and all game state, in one `world` object: generation, tiles, objects, occupancy.
- `light.js` – the light field, for the rules (`lightAt`, whether a tent's spot is lit) and for the picture.
- `simulation.js` – what happens on its own: grass, people.
- `render.js` – all drawing: the static buffer, the light pass, sprites, camera.
- `main.js` – the entry point: tools, input, the main loop.
- `tools/check.js` – snapshot and performance checks, see below.

Only the renderer touches pixels; the simulation reports which tiles changed and the loop hands them over.

## The idea

An underground settlement in a procedurally generated cave. Where it's light, it's safe and things grow;
the dark belongs to the creatures. Expanding means pushing the light into the unknown, and the map reveals
itself that way. Light is not atmosphere here, it's the main mechanic.

- Closer to a colony builder than a classic RTS: you shape and protect a settlement rather than commanding
  armies. Close relatives: *Frostpunk* (heat radius instead of light), *Don't Starve* (darkness kills),
  *Oxygen Not Included* (underground colony).
- A circular economy: light needs fuel or energy, which comes from what you farm or mine, and farming needs light.
- Nothing about it is tied to the haiku pages. The two are separate projects that share a pixel style and
  rendering ideas, not content: the haiku pages are for writing, the cave is for building.

## Decisions so far

- **Desktop browser only.** Mouse, hover, keyboard shortcuts, long sessions, room for overview. No touch UI.
- **Internal resolution 480 × 270**, scaled up by whole numbers. Coarse enough to keep the pixel look and keep
  the art affordable; 800 × 600 was considered and set aside because it needs far more detailed art.
- **Plain JavaScript.** If it ever gets slow, in this order: typed arrays for grids, lighting in a WebGL shader,
  simulation and pathfinding in a Web Worker, and only then WebAssembly.
- **Art:** rock, light, darkness, particles and the cave itself are procedural (code is good at those).
  Characters and detailed objects could come from an image generator, run through a cleanup step:
  snap to the pixel grid, reduce to one shared palette, and ask for flat, evenly lit sprites so the game's
  own light does the shading. Few animation frames; prefer squash, bob and shift over hand-drawn cycles.
- **Working cheaply:** small diffs in this repo rather than long chats, a fresh session per feature,
  and a smaller or local model for routine changes.

## What exists now

- **Map:** 56 × 56 tiles, cellular automaton (46 % rock, five smoothing passes, only the largest cavern kept),
  one or two ponds, stalagmites and glowing fungus near the walls. Isometric tiles of 24 × 12 pixels.
  Walls behind the floor stand tall; walls that would hide floor are cut down to rubble.
- **Rendering:** terrain and objects are drawn once into a large static buffer (`Uint32Array`) by painter's
  order, with a depth buffer for raised things. Each frame copies the visible part, multiplies it by a light
  map quantised into dithered steps, then draws glowing things (fungus, eyes, flames, embers) and people on
  top, depth-tested so tents and walls hide what stands behind them. 30 fps, paused in hidden tabs.
- **Simulation:** fixed steps of 100 ms (ten a second), independent of the display's frame rate; grass every
  tenth step. Its random numbers are seeded from the cave. People are drawn interpolated between their last
  two positions, so they walk smoothly at 30 fps.
- **Light:** every fire lights the area around it with an inverse-fourth falloff over about 4.5 tiles, with a
  slight flicker. One field in world coordinates: the rules read a steady value per tile (`lightAt`, recomputed
  when objects change), the renderer a grid of four samples per tile with flicker, recomputed each frame and
  interpolated per pixel. Render cost per pixel doesn't depend on the number of fires (about 9 ms a frame with
  fifty fires in the check, against about 60 ms before). Shadows go into this field, and rules and picture follow.
- **Tools:** Fire (1), Tent (2), Remove (3), New cave. A tent covers 3 × 2 tiles and needs open floor under all
  of them and enough light at its centre. The hovered footprint is outlined in turquoise (valid) or red.
- **Grass:** grows on lit floor through four stages over about two minutes, dies in the dark or under a tent
  within about half a minute. Only tiles whose stage changes are repainted, on bare floor only.
- **Mushrooms:** the fungus patches glow cyan in the dark. Lit as strongly as grass needs, they turn green over
  about 2 s, stop glowing, take the firelight like everything else and grow one stalk per mushroom over about
  90 s (each patch at its own pace): 8–13 px tall, two pixels thick at the base, with two small leaves.
  A ripe stalk carries a pale 2 × 2 bud. In the dark they turn back within 2 s and
  the stalks wither over 15 s; in between the two thresholds they hold. State per patch in `world.fungus`
  (`green`, `stalks` from 0 to 1, 1 is ripe), ready for harvesting. No grass grows on a mushroom bed, and the
  stalks are a cooler green than grass, which the warm light turns olive, so they stand out.
- **People:** each lit tent sends out a person every 8–16 seconds, up to three. They wander to open, lit spots
  near their tent along straight lines, pause, move on, and walk home and go inside when it gets dark.
- **Watchers:** red eyes in the dark that vanish once light reaches their tile.
- Camera: drag with the mouse, or arrow keys / WASD.
- The seed is in the address (`/cave/?seed=424242`), so a cave can be reloaded or shared.

## Checking changes

`tools/check.js` (Node and Playwright, run from the repository root; not deployed):

- `node site/cave/tools/check.js snapshots <dir>` plays a fixed scenario on seed 424242 (build fires and tents,
  wait 40 s, remove a fire, pan) on Playwright's fake clock with a seeded `Math.random`, and saves the canvas
  at 480 × 270 after each step. The same code always gives the same pixels.
- `node site/cave/tools/check.js compare <dirA> <dirB>` counts differing pixels. A refactor that should change
  nothing must come out identical: take snapshots before and after.
- `node site/cave/tools/check.js performance` measures render time with one fire and with about fifty, and checks
  that there is exactly one animation loop after hiding and showing the tab.

## Known limitations

- Light ignores walls: a fire lights the far side of a rock, and grass grows there.
- People only walk in straight lines; if a wall is in the way, they choose another spot.
- Nothing threatens anyone yet; the watchers only watch.

## Ideas for next steps

- Shadows: light blocked by rock (per-tile visibility from each fire), so the dark behind a rock becomes a mechanic.
- Pathfinding (A*, or shared flow fields like "everyone to the nearest light").
- Fuel: fires burn down and need feeding; the light radius shrinks when they starve.
  Ripe mushroom stalks (`stalks === 1`) are meant to be the first fuel: harvested, they reset to 0.
- Light sources with character: torches (cheap, burn out), glowworm colonies (living, need feeding),
  crystals that redirect light, shafts from the surface that move with the time of day.
- Creatures that treat light differently: most flee it, some are drawn to it, some eat lamps.
- Plants with different needs: grain in strong light, fungus in the half-dark, some only in total darkness.
- Keep it calm to look at: few things on screen at once.
