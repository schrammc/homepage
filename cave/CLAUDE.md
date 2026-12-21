# Cave: an underground colony where light is the territory

A game, Dark Cave, served at `/cave/` on the homepage for now (unlinked, `noindex`), soon to move into its own
repository under its own domain. Everything that belongs to it lives in this folder, `cave/`, and nothing outside
uses it.

## The project

- A Vite project: `npm install` once, then `npm run dev` (dev server, `/cave/` on port 5173), `npm run build`
  (into `../site/cave/`, which the homepage's deploy mirrors; not in git), `npm run typecheck`, `npm run check -- <command>`
  (see Checking changes). Node 22.18 or newer (the first that runs TypeScript files by stripping their types). Playwright for the checks is a dev dependency; its browser comes with
  `npx playwright install chromium`.
- `index.html` (the page, at the root as Vite wants it), `public/` (copied as it is: the favicon), `src/` (the
  game's modules and its stylesheet), `tools/` (the checks; never built or deployed), `vite.config.ts`.
- TypeScript, strict (`tsconfig.json` for the game, `tools/tsconfig.json` for the checks and the Vite config, with
  Node's types). `npm run typecheck` checks both; the deploy runs it before the build and stops on a type error, as
  Vite and Node only strip the types. Only syntax that can be stripped (`erasableSyntaxOnly`: no enums, namespaces or
  parameter properties), so Node runs the checks' `.ts` files as they are, with no build of their own. No `any` and
  no `@ts-ignore`. Imports name the `.ts` file (`./world.ts`), type-only imports say so (`import type`).
- Types live with what they describe: `world.ts` has the `World`, the buildings (`Building`, a union on `type`), goods,
  tiles and footprints; each entity's module has its own (`Person` in `people.ts`, `Lurker`, `Party`, `Caravan`,
  `Newcomer`, `Waypoint` in `paths.ts`). Every field of `world` holds an empty value until `generate` fills it, so
  nothing has to be checked for null; only `world.lurkers` is null until the lurkers are placed.
- Built files carry a hash in their names, so browsers never keep a stale one. Until December 2026 the cave lived in
  `site/cave/` as plain JavaScript files with `?v=ASSET_VERSION` on every import.

## The files

- `src/style.css` – the page's stylesheet.
- `world.ts` – the cave and all game state, in one `world` object: generation, tiles, objects, occupancy.
- `light.ts` – the light field, for the rules (`lightAt`, whether a tent's spot is lit, the thresholds for work and
  growth) and for the picture.
- `simulation.ts` – what happens on its own: fires burning, grass, mushrooms, shore fungus, crops, eating; the starting base.
- `people.ts` – the people: residents coming out of their tents and going home, and the worker's priority list.
- `newcomers.ts` – people coming in from the dark to free beds, and leaving again: arrivals, departures, moving
  house when a campground goes.
- `range.ts` – a settlement's range: the lit ground its people can walk to from its fires.
- `explored.ts` – what the player has seen of the cave: the fog over the unknown.
- `parties.ts` – exploration parties: a donkey, three people and a lantern, walked through the dark to found a
  settlement.
- `protagonist.ts` – the protagonist (the one the player steers: a lantern, health, walking) and the opening laid out
  from the seed (the dead man and his donkey, the survivors at their dying fire).
- `scenes.ts` – the story's scenes and barks, as data: who says what.
- `caravans.ts` – trading posts' caravans: two people, a donkey and a lantern, carrying goods on routes the player
  sets.
- `ruins.ts` – the dwarves' ruins: outposts, settlements or cities laid over the cave from the seed, their buildings,
  paving, columns, windows and what lies about.
- `lurkers.ts` – the creatures of the dark: lurking at the edge of the light, raiding what is left in the dark; the
  brutes that keep to the ruins.
- `blackdamp.ts` – the blackdamp: fissures that breathe a dark fog, its density, the surges, new fissures opening.
- `paths.ts` – finding the way: A* on the tile grid, straightened into waypoints; walking distances and flow fields.
- `tools/colony.ts` – a grown colony for the stress check.
- `static.ts` – the static layer: terrain and objects drawn into a large buffer, full builds and redraws.
- `render.ts` – each frame: the light pass over the static layer, sprites, overlays; the camera.
- `main.ts` – the entry point: the start screen's cave, the story told before a new game, tools, input, the main loop.
- `title.ts` – the menu, over the start screen's cave or a paused game, and Game Over: the title and buttons in a gold blackletter of its own.
- `sound.ts` – the sound, made in code: fires, lurkers, fissures, the ruins' drone, building, the story's drum.
- `save.ts` – saving and loading: the game as plain JSON and back.
- `groups.ts` – tool groups on the HUD: one button for several tools, their stack, the key that steps through it and
  the wait that chooses.
- `hud.ts` – everything over the cave: the HUD drawn into the frame (pixel font, icons, layout and hit testing)
  and the stick cursor.
- `tools/check.ts` – snapshot and performance checks, see below.

Only static.ts and render.ts touch pixels (and hud.ts and title.ts, the HUD's and the menu's); the simulation reports which tiles changed and the loop hands them over.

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

## How it plays

**The player does two things: lays down infrastructure and assigns roles.** Everything else the people do on
their own, inside that frame. Every new feature is checked against this: is it infrastructure or a role? If it
needs a third kind of action (clicking to harvest, steering a soldier, selling by hand), it doesn't fit.

Exceptions are made on purpose and named here; there will probably be others. **The exploration party**
(December 2026) is steered by hand: the player walks it through the dark and says where it founds a new
settlement. Settlements are meant to stay small and apart, and something has to carry a new one out into the dark. **The
protagonist** (December 2026, a prototype) is steered by hand too: they carry the story, meet people and lead them
(see Protagonist and opening).

- **Infrastructure** is everything built or taken away: fires (light is what you build), campgrounds (room for people,
  not people), stockpiles, fields,
  trading posts, mines, forges, later guard posts. Building costs stalks and is only possible in the light. Removing a fire is a decision too.
- **Roles:** people start as workers and harvest (stalks now, food later). The player can give them other roles
  (soldier, trader, …). Soldiers and traders don't get commands either: you assign them and build the frame they
  act in, such as a guard post at the dark edge or a trading post.
- **People stay in their camp's light** and do what is needed there. They follow a short priority list per role,
  for example for a worker: dark around me → go home; carrying stalks → feed the hungriest fire of my camp;
  a ripe patch in the light → harvest it; otherwise wander.
- **Watching is the third, unspoken activity**, so it has to be readable: flame size shows fuel, people visibly
  carry what they harvested, roles show on the sprite, hovering a tent or fire tells its state.
- **Few, predictable rules.** The player plans by predicting what people will do; simple priority lists beat
  clever behaviour.
- **Trouble builds slowly.** With indirect control the player needs time to react by building or reassigning:
  a fire shrinks visibly over a minute or two rather than dying in ten seconds.
- **The economy:** fires burn fuel, ripe mushroom stalks are the first fuel, and mushrooms only grow stalks in
  the light. Mushrooms grow at the walls, so placing a fire trades room (open ground, space for tents) against
  fuel (walls, mushroom beds). Stalks are also the building material. In stalks per minute: a fire burns 2.5,
  a bed gives size × pace, 2.3 to 6.3 and 4 on average, so one average bed keeps one fire alive with some to
  spare (it was size × pace × 0.67 until stalks grew in 60 s instead of 90, as waiting for them felt long). Building comes from beds beyond the first per fire: the economy rewards fires that
  light several beds, and a fire without a bed has to be fed from elsewhere. A fire that has gone out can be
  fed again from within a neighbouring fire's light, so a network of fires holds itself up and a lone outpost
  can die.
- **Food:** everyone eats a potato every three minutes from a stockpile of potatoes within their camp's range, so a
  full campground eats one a minute; potatoes grow on fields in the light.
  A field gives 4 potatoes every two minutes or so (about 1.6 a minute with the walking), so one lit field feeds
  four or five people. Food is also what grows a camp: people come in from the dark to free beds while there is food
  to spare, and leave when it runs out (see Residents and newcomers). Light feeds the crops as well as the people,
  so a fire that goes out now also empties the tents around it.
- **Pause and speed controls** fit a game that is mostly watched; the fixed simulation step makes them cheap.
  There are both now: the menu pauses (Escape), F doubles the speed.

## Plan

1. ~~Fuel on fires~~ (done).
2. ~~Pathfinding~~ (done).
3. ~~Permanent residents~~ (done, December 2026: a campground has three beds, each held by one person with their own
   looks, who goes inside and comes out again as the same person; roles are still to come).
4. ~~Worker jobs~~ (done).
5. Tuning with a fast-forward check: the check exists (`balance`, see Checking changes); the tuning doesn't yet.
6. Costs, to be adjusted (decided, not designed yet):
   - A new fire starts full, so 2 stalks buy about 4 minutes of light, while 2 stalks fed to a fire are only
     about 14 %. Building and fuel should be priced consistently.
   - The stock is one shared pool: any stockpile pays for any build, however far away. Probably the cost should
     come from piles near the build, or be carried there by workers.

Assigning roles (click a tent, see its three residents, set their roles) comes once a second role is worth
choosing: soldiers once there is something to defend against, traders once there is someone to trade with.
Roles are assigned per tent, not by clicking a 3 × 7 pixel person.

## Decisions so far

- **Desktop browser only.** Mouse, hover, keyboard shortcuts, long sessions, room for overview. No touch UI;
  on a phone the HUD is wider than the screen.
- **Pixel size, not resolution, is fixed:** a game pixel is 2 device pixels (4 on a high-density screen), and the
  picture fills the window, so a larger window shows more of the cave (960 × 540 game pixels in a 1920 × 1080
  window). It started at a fixed 480 × 270 scaled up, which made the pixels huge and the view narrow. The art
  stays as coarse as before (tiles of 24 × 12); only the field of view grew. Past the static buffer's size
  (1392 × 822) the pixels grow instead.
- **TypeScript, no framework.** Plain JavaScript until December 2026; TypeScript as the game grows and moves into a
  project of its own, for the types of the world's state more than anything. If it ever gets slow, in this order: typed arrays for grids, lighting in a WebGL shader,
  simulation and pathfinding in a Web Worker, and only then WebAssembly. The cave grew to three times its first width
  (168 × 168) and runs with about 80 people without any of these (see the stress check); what it needed was doing less work: redrawing
  only what changed, lighting only what is on screen, and searching only where people may go.
- **Art** (see Art style): rock, light, darkness, particles and the cave itself are procedural (code is good at those).
  Characters and detailed objects could come from an image generator, run through a cleanup step:
  snap to the pixel grid, reduce to one shared palette, and ask for flat, evenly lit sprites so the game's
  own light does the shading. Few animation frames; prefer squash, bob and shift over hand-drawn cycles.
- **Working cheaply:** small diffs in this repo rather than long chats, a fresh session per feature,
  and a smaller or local model for routine changes.

## Art style

The rules every picture in the cave follows, gathered from what is drawn. The site-wide rules in the root
`CLAUDE.md` (Design) come first: pixel art at low resolution scaled up with `image-rendering: pixelated`, camera and
sprites snapped to whole pixels together, ordered (Bayer 4 × 4) dithering for gradients and light, dither and noise
fixed to the world, not the screen, calm over flashy, `prefers-reduced-motion` respected.

**Mood.** A small warm light held against a large cold dark. The dark is not black emptiness to be filled but the
cave's own: it has depth (dim rock at the ambient light), and things live in it (eyes, fungus, the blackdamp's seams).
Loss and scarcity carry the dark tone, not gore: a candle going out in an empty tent, a fire shrinking, a lantern
moving off into the black, bleached bones in a ruined street. Few things move on screen at once.

**Colour language.** Colour says what something is before its shape does:
- *Warm (amber, orange, gold) is people's:* firelight, embers, candles, lanterns, the forge's mouth, the title's gold.
  Everything people made glows warm or is lit warm. Fire `#d9542b` → `#f29a38` → `#ffd166` → `#fff3c4`; embers
  `#ffb85c`; candles `#ffa847` with a `#ffe7a3` core; lanterns `#ffd27a`.
- *Red is the deep earth and the threat:* magma `#8a1e08` → `#ffd27a` with a `#ff5a1e` glow; lurkers' eyes
  `#d8432f`, the same red as refused placements and a hungry tent's bar, so red always means danger or no.
- *Cold blue and cyan are the cave's own, uncanny life:* glowing fungus `#5fe0cf` (it turns ordinary green once lit,
  `#5fae58`: tamed by the light); the fissures' seams, bluer and colder, `#0b2436` → `#1f97c8` → `#e6f9ff`; the
  blackdamp's ripples `#3cb4d8`. Nothing of the player's is blue, except the HUD's turquoise.
- *Turquoise `#5CC8CC` is the interface:* the site's accent, for what the player chooses (valid placements, the
  chosen tool, outlines of range). Never used for a thing in the world.
- *Everything else is muted and mid-toned,* so light and the glowing accents carry the colour: rock in cool greys
  (`#5b5662` top, `#3d3943` and `#4a4651` sides), floor in warm grey-brown (`#4d4741`, `#454039`), soil dark brown
  (`#3b2c21`), water a dark blue-green (`#142a37`, `#2a4a57`), wood brown (`#5c3a22`, `#7a5a3a`), canvas in four
  dull shades (`#8c7656` and others). Stronger colours are kept for small things that must read: the trading
  post's red and cream awning, stalks' green, goods on piles. Greens meant to stay green in firelight are cool and bluish (stalks `#3f8a4c`, the
  moss on barren ground `#336f48`), as the warm tint turns any yellow-green yellow.
- *The background is `#0c0b10`* everywhere (the unknown, the page, the HUD's shadow), never pure black.

**Light does the shading.** Objects and sprites are drawn flat and evenly lit in their own colours; the frame's light
multiplies them: an ambient of `[0.09, 0.10, 0.15]` (the dark is faintly blue) plus the light level times a warm tint
`[1.0, 0.72, 0.42]`, quantised into six dithered steps. So the same canvas is olive by the fire and blue-grey at its
edge, and nothing needs drawing twice. Mid-tones vanish into the floor's brown in firelight; what must stand out is
drawn darker or lighter than the floor (the blackened brazier, the light grey donkey with a dark outline). What glows
(flames, embers, eyes, fungus, candles, seams, magma) is drawn after the light pass, so it glows in the dark and lights
nothing the rules see; only `light.ts` decides what is lit. Glows are dithered halos, not soft gradients.

**Scale and detail.** Tiles are 24 × 12, isometric; tall rock about 20 pixels and more. People 3 × 7 (hair, skin, an
outfit colour, dark trousers and boots, nothing else), a lurker 8 × 5, the donkey 10 × 8, a campground's tents
about 13 pixels high. Detail goes where the eye should go and is a pixel or two, not a texture: a ripe stalk's 2 × 2 bud, a
lantern on a pole, a pennant's colour, the fill of a pile. A thing is recognised by silhouette and colour at that
size, so a new object first gets a clear shape, then one or two accents.

**Procedural first.** Rock, floor, soil, water, light, fog, particles and the cave itself are made in code, with noise
fixed to the world. Objects and sprites are small pixel arrays or drawing code in `static.ts` and `render.ts`. Should
sprites ever come from an image generator: snapped to the grid, reduced to these colours, flat and evenly lit.

**Motion.** Few frames: bob, squash and shift instead of drawn walk cycles (two leg frames, a dip of the head, a bend
for work). Slow, breathing rhythms for what is alive or uncanny (a fissure breathes every 5.5 s, the blackdamp drifts,
flames flicker a little). Nothing flashes or shakes. With reduced motion everything that moves on its own stands
still; people still walk.

**Interface.** The HUD is drawn into the frame in pixels twice the cave's (`UI`), a 3 × 5 font of capitals
(`GLYPHS`), dark panels (`#14131a`, edge `#34323d`), text `#c9c6cf`, dim text `#7b7886`, the turquoise for what is
chosen, green `#5aaa5e` for what can be paid, red `#d8432f` for what can't. The title and the menu are the one place for
ornament: a gold blackletter (nine golds from `#fff0b0` to `#7f4c1e`) on dark stone slabs with bronze edges. The story's
text is warm parchment `#d8ccb0` on `#08070b`.

**Readable at a glance.** The picture is also the game's state: flame size shows fuel, candles show who lives there,
piles show their fill, grass shows where things grow, ghosts (grey fill, white outline) show what rock hides. A new
thing should say what state it is in without hovering it.

**Dither against the cave.** Every dither pattern is indexed by position in the cave (screen position plus the
camera), never by screen position alone, or its grain slides over the ground while the view pans. Until December 2026
the light pass, the halos around flames and the tent candles dithered against the screen.

## What exists now

- **Map:** 168 × 168 tiles (`MAP`; it was 56 × 56 until December 2026), cellular automaton (46 % rock, five
  smoothing passes, only the largest cavern kept, about 60 % floor), one or two ponds per 56 × 56 tiles, stalagmites and glowing fungus near the walls. Isometric tiles of 24 × 12 pixels.
  Walls behind the floor stand tall; walls that would hide floor are cut down to rubble.
- **Soil** (`world.soil`, `generateSoil` in `world.ts`, `drawSoil` in `static.ts`): fields grow only on soil: a few
  plots of dark, crumbly earth in open ground, 4 to 6 on the cave of 168 × 168 (`SOIL_PATCHES`), ovals with a
  rough edge (`SOIL_RADII`), 23–39 tiles with room for 4 to 8 fields each, at least 32 tiles apart where that can
  be had (`SOIL_APART`), and only where most of the oval is open ground. Never on a mushroom bed, a stalagmite or
  beside water; crumbs of fewer than 8 tiles that the rough edge cuts off are dropped. One field feeds four or five people, so
  the soil sets how big a settlement can grow and where one is worth founding, and finding it is a reason to
  explore. Until December 2026 there were 8 to 14 small patches of 1 to 5 fields: a camp could be founded beside
  almost any of them, which made sprawl easy, and there was no room for farming to grow into. It is a layer over
  the floor, not a tile of its own: walking, building and light treat it as floor, and it follows from the seed, so
  saves don't store it. Nothing promises soil near the start (the first fire once always had a small patch beside
  it): the game begins with an exploration party, and finding a plot to found the first camp by is its first task
  (8–42 tiles from the start on eleven caves; its lantern lasts for about 210 tiles of walking). The starting base
  keeps off soil unless nothing else fits. Drawn like the shore: soil blended between tile centres plus
  noise fixed to the world, dithered into the floor, in two shades with crumbs and clods; in the dark it shows as a
  darker blob.
- **Magma vents** (`world.vents`, `generateVents` in `world.ts`, December 2026): one to three cracks in the floor
  where the cave runs hot, at least 20 tiles from the start and 30 apart, in open floor (a 5 × 5 of floor, no soil,
  stalagmite or mushroom bed within a tile). They follow from the seed (their own random numbers, so adding them
  changed nothing else), and saves don't store them. A vent glows for ever, a light of 0.8 of a fire's radius
  without flicker or fuel (`VENT_LIGHT`, in `lightSources`), so the lurkers keep out of it and grass and mushrooms
  near it grow; nothing can be built on the vent itself, nor walked over. Its glow doesn't reveal the fog: the
  player finds a vent by lighting it with a fire or a party's lantern (`litByThePlayer` in `light.ts`, used by
  `explored.ts`). Drawn as a crack 19 × 9 pixels with a dark rim in the static layer (`ventPixels`), and per frame
  molten pixels that seethe, a wide red glow, embers and smoke (`drawVent` in `render.ts`). A forge built over a
  vent burns no coal (see Mines and forges); its crack stays open, the forge's hearth.
- **Ruins** (`ruins.ts`, December 2026): what is left of the dwarves the story tells of. Each cave has one kind, chosen
  from random numbers of its own (`STYLE_CHANCES`): several outposts (about half the caves, 3–5 sites of 11 × 11), one or
  two settlements (a third, 19 × 19) or one or two cities (the rest, 31 × 31), at least 26 tiles from the first fire and
  14 apart, where there is no water or soil and enough floor already (`SITES`). A site is cut out of the rock as open
  floor (a little past its edge where noise says), its stalagmites and mushroom beds gone, the natural walls around it
  cut down as everywhere. An outpost is a watchtower and a house or two round a patch of paving with a few columns; a
  settlement two streets crossing at a plaza with a column at each corner and a statue in the middle, a smaller hall (5 × 5, roofless) behind the
  plaza facing it, and 6–10 houses along the streets, a path of paving from each door; a city a ring wall (30 px, a
  tile fallen here and there) with a gate between two towers on its +i side, towers at most corners, an avenue from the
  gate to a great hall (6 × 6, roofless) with statues along it, cross streets and houses in the blocks. Outposts have no
  hall (Christof: a smaller hall only in the settlements, the great one only in the cities). They are meant to feel
  ominous and imposing, so the dwarves built big: a person is 7 px, a house 24–28, the city's wall 30, a tower 50–58,
  the settlements' hall 40–44 and the great hall 58–62 (`fullHeight`; until December 2026 towers were 34–40, the hall
  32–38 and the wall 19). The static layer's redraws reach 90 px up for them (`TALLEST`). Very few buildings stand whole: a house is intact 8 % of the time, roofless 52 % and only foundations 40 %; towers
  15 / 60 / 25 %. Buildings are rock to every rule: WALL tiles (`world.ruins`, `world.ruinAt`) as high as the walls on
  them stand (`raise`), the floor inside a roofless building 2 px, so they block, cast shadows from 20 px, and the light
  reads their faces by tile; explored.ts sees a building whole once one of its walls is seen. The larger ones without
  their roof can be entered (`enterable`: a house, tower or the hall, roofless or down to its foundations, 3 × 3 and
  more; 1–8 a cave on fifteen caves): the floor inside their walls and the tile of their door are floor to the rules
  (`openInside`, height 0), the walls round them still rock, so anyone walks in through the door, the lurkers too, and
  the walls keep the light out (a party's lantern lights the inside; a fire before the door only the doorway). Every
  enterable inside was reachable from the start on fifteen caves. Nothing is built in a doorway (`roomFor`), and no
  fissure opens inside (`riftAllowed`). The small houses and the roofed ones stay closed. Columns are stalagmites
  to the rules (in `world.spires`, kinds in `world.columns`), the hall's two rows in its nave too. Paving is floor (`world.paving`: paved, paved with a
  fallen drum, or rubble); vents and fissures keep off it and ore and coal off the buildings. All from the seed, nothing
  saved.
  Drawn in the static layer tile by tile as one building (`drawRuinBlock`): each tile draws its share of a design for
  the whole, so courses, trim and windows run on and nothing changes from one tile to the next. The first version drew
  every tile as a block of its own height and shade, and Christof found the buildings looked like collections of
  wall-columns. A building still whole is solid (`drawSolidRuin`): one height, a plinth, a band of trim under the top,
  a flat roof behind a parapet, merlons on a tower; the city's wall is drawn on its own (`drawCityWall`), a tile
  at a time in four slices along the way it runs: whole, it is crenellated, merlons 3 px high on every other slice
  along both its sides with the walk between (two along each edge at a corner); where the stretch beside it has fallen,
  its end breaks off in a step or two. A stretch fallen to a stump (a fifth of them; 7 % more are gone to rubble) has
  a ragged top, a few pixels up and down from slice to slice, with cracks and loose blocks on it, and rises toward a
  whole stretch beside it, as the stones came down in a slope. At its foot rubble (`RUBBLE` on six tiles in ten beside
  it) and merlons that fell with it (debris `merlon`, on 45 %). Until December 2026 a stump was a neat low box with a
  flat top and its trim, and Christof asked what those squares were. One without its roof, or only
  its foundations, is four thin walls (`WALL_THICKNESS`, 0.3 of a tile) round its floor (`drawWalledRuin`,
  `wallStretch`): the façades toward +i and +j, the back walls' insides in shadow. How high each wall still stands comes
  from `wallTop` in ruins.ts, in quarters of a tile, which the rules' heights read too: nearly whole and a little broken,
  the corners highest, and on most walls one stretch fallen in (more often at the front, so one looks in, never at the
  door); the foundations a course of 4–7 px. The roofless hall has two rows of columns in its nave. An enterable
  building's floor is drawn as its own (`drawFloor` hands it to `drawRuinFloor`, so the grass's repaint keeps it), and
  its door tile draws the walls on it over that and then puts back what lay in the doorway before (`drawRuinDoorway`),
  so the doorway is a real opening: the floor inside, the far wall and anyone in there show through it, framed in trim.
  Where the wall over a door has fallen too low, or only foundations are left, there is a gap in the wall instead. Slate in a dark,
  cold grey that eats the firelight (`#3a3e49` top, `#23262d` and `#2c3038` sides, trim `#5d6371`; it was lighter,
  `#4a4f5c`, with bright trim, which looked tidy and friendly) in courses. The windows are arrow slits, a pixel wide and
  seven tall with a ring of trim, a row along each façade, one to a tile (`ruinWindows`, `WINDOW_ROWS`; a row every
  12 px up from 14 as high as the wall stands, so up to four on a tower; every other tile on a hall); they were hexagons of 5 × 9 at first, which read as ovals, and Christof wanted
  them much narrower, like slits in a castle. The door is a hexagon with a flat top and bottom (`doorRows`), much bigger than the
  people who use it now: 7 × 14 on a house, 9 × 20 on a tower or a hall (as wide as a tile's face allows). A hall's
  door is in the middle of its façade.
  Openings are near black and sheared onto the face. Hexagonal paving stones on a grid fixed to the cave, each its own
  shade, a few missing, laid where a stone's middle lies on a paved tile, so the edge follows the stones
  (`drawPaving`). Columns of hexagonal section on a plinth under a capital, 28–32 px, or broken stumps (`drawColumn`).
  **Monuments** (December 2026, for the ominous and imposing): statues of dwarves line the city's avenue, one every
  three tiles either side from the hall's steps to the gate, and one stands in the middle of a settlement's plaza:
  a dwarf about 25 px tall on a plinth of 8 (`drawStatue`, the sprite `STATUE`), broad shoulders, a pale beard down
  its chest, both hands on an axe held head down, and no head on any of them, only the stump of its neck. A quarter
  have toppled: the plinth with the boots and hem on it, the body and pieces lying before it. To the rules they are
  columns (`world.columns`: `statue`, `toppled`). The city's gate is a screen of stone 46 px high over the front of
  the opening, higher than the wall, with a pointed arch through it (`world.gates`, `drawGate`); a tile deep, the
  inside of its jamb filled the arch and it looked bricked up. A hall has wide steps up to its door, three slabs over
  the three tiles before it (`world.stairs`, `drawStairs`, at depth 1 like debris, so people walk over them), and
  buttresses against its façades on the tiles without a window, stepped piers with sloping tops, drawn by the floor
  tile before the wall (`drawButtress`), so two flank the door. Only for the eye, from the layout, nothing saved.
  **Hints** (December 2026) of what happened, never told: a third of the buildings that can't be entered and still
  stand have their door bricked up from the outside (`bricked` in ruins.ts, `drawBrickedDoor`): rough blocks of a
  paler, browner stone than the slate (`#4a463f`, `#3c3933`, mortar `#26241f`) in courses with staggered joints, with
  claw marks on them, and nothing goes in or out, the lurkers neither (`isDen` leaves them out). Claw marks low on the
  façades of one tile in six, three or four pale strokes side by side (`drawScratches`). Before a city's great hall,
  on the avenue past its steps, a sealed pit: a round slab of dark stone in a ring of trim, an iron ring riveted all
  round, a boss in the middle and a crack (`world.pits`, `drawPit`); it was in the hall's middle at first, where the
  hall's own walls hid it. And one fissure opens in the ruins at the start, through the paving of a street, the stones
  it broke gone (`crackTheRuins`, from random numbers of its own, so nothing else moved; 1.4–4 tiles from a building on
  seven caves), never where it would cut the ground round it in two (`splits`; on seed 1042 one first shut a
  building's door off).
  **Looming out of the dark** (December 2026): a tower or hall stands in the unknown as a silhouette once seen ground
  comes within 24 tiles of it (`LOOMS_WITHIN`, `updateLooming` and `drawFog` in render.ts): its wall pixels (by
  `ownerOf`) fade not to the background but to the background plus a faint trace of their own colour (`LOOM_TRACE`,
  0.16), so a dark shape a shade lighter than the dark, its faces and slits just told apart. So the player knows
  something huge waits out there before seeing what; on seed 7 a hall shows from the first moment, 32 tiles off.
  **What lies about** (`world.debris`, `strewDebris` and `DEBRIS_CHANCES` in ruins.ts, `drawDebris` in static.ts): the
  leavings of a people that fell, only for the eye, from hashes alone. Skeletons lying on their backs (skull with its
  sockets, ribs either side of the spine, an arm flung out, the legs apart; 18 × 7, a dwarf's big head), now and then
  with a helmet fallen beside it, skulls and scattered long bones, splintered planks fallen across each other (light
  top, dark edge, paler fibres where they broke), staved-in barrels (their hoops in the dirt, staves over them) and
  cart wheels fallen flat with a stretch of rim gone, and merlons fallen off the city's wall. Inside the buildings there is more wood (the roofs came down) and
  more of the dead, who hid there; never on a column, a fallen drum or a door's tile. On the floor at depth 1, like a
  field, so people walk over it. Bone `#bdb6a2` and `#8a8474`, pale but not white, so it reads in the firelight
  without glowing; wood `#6b4b2e`, `#3f2c1b`, splinters `#9c7a4e`. Bleached bone, no gore (see Mood). On seed 424242's two
  cities about 70 pieces of wood and 30 of the dead, on seed 7's settlement about 20 and 15.
  Lurkers rest in the ruins (see Lurkers, Dens). The
  static layer's full build took about the same on four caves with and without them (the machine was too noisy to
  tell; a few tens of ms at most); the render check with the doorways and debris stayed at 16 ms a frame with one fire
  and 31 ms with 1051. Salvage from the ruins and faster walking on the streets are ideas for later.
- **Iron ore** (`world.ore`, `generateOre` in `world.ts`, `drawOre` in `static.ts`, December 2026): veins in the
  rock, four to seven clusters of a few tall wall tiles each (8–19 tiles on ten caves), always walls that show a face
  to the floor, so someone can stand in front of them. At least 40 tiles from every vent (relaxed step by step where
  that can't be had; 42–96 on ten caves), so a forge by a vent needs its iron carried there (a coal forge can stand
  by the mine), and at least 12 from the first fire. From the vents' random numbers, after them. Drawn as clumps of rust-coloured specks with a glint now
  and then on the faces and the top. A mine is built beside it (see Mines and forges).
- **Coal** (`world.coal`, `generateCoal` in `world.ts`, December 2026): seams in the rock like the ore, five to eight
  clusters of three to six wall tiles that show a face to the floor, at least 12 tiles from the first fire and 3 from
  any ore. From the same random numbers, after the ore, so nothing generated before it moved (the balance check came
  out the same). Drawn with `drawOre` in near-black lumps with a cold sheen. A mine beside a seam digs coal, beside
  ore iron (`besideVein`, iron first where both touch; `mine.yields`).
- **Iron braziers** (December 2026): the second light, Lamp (9) in the HUD ("Brazier" is 27 pixels, as wide as the
  button). A bowl on three legs, 1 × 1, 4 stalks and 2 tools (`TOOL_COSTS`, tools from the settlement's stockpiles
  like stalks). It burns coal only: 30 minutes from full to out (`BRAZIER_BURNS_SECONDS`), a lump is 20 %
  (`FUEL_PER_COAL`), so about 0.17 coal a minute, and one coal mine keeps three braziers burning. It burned 8
  minutes at first (twice a fire), 0.6 coal a minute, which took all one mine with a small crew dug. At 30 minutes,
  on seeds 99 and 1, a camp beside a seam kept three braziers between 0.8 and 0.93 for an hour: 52 coal mined,
  27 burned, the mine and its pile full part of the time. Its light reaches two tiles further than a fire's: the radius is
  `BRAZIER_LIGHT` (about 1.31) times a fire's, so ground is lit 0.2 about 8.4 tiles out instead of 6.4 (8.25 against
  6.32 measured on seed 424242, with rock around), and its sight is worked out to `BRAZIER_REACH` (18 tiles). It
  counts as a fire everywhere a fire does (`fires()` lists both, with `kind`): range, building beside the light
  (it may stand 2.25 tiles beyond it like a fire), shrinking below half, the lurkers (150 s to gnaw down), sound.
  It keeps 11 tiles from another settlement's light instead of 9, as its light reaches two further. Workers fill it
  from a coal pile (`stoke`), carry coal from a mine straight to it when it is below 75 % (else to a coal forge that
  wants it, else to a pile), and harvest no stalks for it. The braziers come first: a coal forge gets coal only once
  every brazier in reach is above 75 %. Drawn as blackened iron in the static layer (`drawBrazier`; plain iron gray vanished into
  the floor in its own glow), with the glowing coal and a flame in its bowl each frame.
- **Ponds** (`drawShore` in `static.ts`): water is a tile rule, but the tiles at a pond are drawn pixel by pixel
  from how wet each point looks: the tiles' water blended smoothly between their centres (rounding the corners)
  plus a little noise fixed to the world, so the shore is round and wanders instead of a staircase of diamonds.
  A strip of damp earth dithered in around it, a solid strip of shallow water at the edge, deep water dithered in
  further out, a dark line where the back bank shades the water, and one faint glint per open-water tile. A floor
  tile's corner can show water and an inner corner earth; walking and building still follow the tiles, and grass
  and pebbles keep out of the water that shows. No measurable cost (a full static build 17.6 ms either way, on the cave of 56 × 56).
- **Rendering:** terrain and objects are drawn once into a large static buffer (`Uint32Array`) by painter's
  order, with a depth buffer for raised things. When an object comes, goes or changes its look (a stockpile's stock, a mine's lumps), only the rectangle it can draw into is redrawn (`world.redraw`, `redrawAreas`):
  cleared, then every tile that reaches into it drawn again back to front, clipped to it, so the result is the
  same as a full build (0.5–0.8 ms instead of about 250 ms for a full build, which only a new cave needs). Each frame copies the visible part, multiplies it by a light
  map quantised into dithered steps, then draws glowing things (fungus, eyes, flames, embers) and people on
  top, depth-tested so tents and walls hide what stands behind them. 30 fps, paused in hidden tabs.
- **Simulation:** fixed steps of 100 ms (ten a second), independent of the display's frame rate; grass every
  tenth step. Its random numbers are seeded from the cave. People are drawn interpolated between their last
  two positions, so they walk smoothly at 30 fps. While the game is paused (the menu over it, the story, a scene)
  how far between them stands still: until December 2026 it kept growing and was thrown away every 100 ms, so
  everything that had been moving jumped back and forth by a pixel three times a second.
- **Light:** every fire and brazier lights the area around it (and every exploration party's lantern, travelling
  caravan's and newcomer's, each a smaller light, and every magma vent) with an inverse-fourth falloff over about 4.5
  tiles, with a slight flicker. Tall rock blocks it: what lies behind rock is in shadow (see Shadows). Blackdamp
  swallows part of it where it lies, for the rules and the picture alike (see Blackdamp). One field in world coordinates: the rules read a steady value per tile (`lightAt`, recomputed
  when the light changes, `world.lightChanges`), the renderer a grid of four samples per tile with flicker, recomputed each frame for
  the part of the cave on screen (`visibleSamples`) and interpolated per pixel. Render cost per pixel doesn't depend on the number of fires (about 7 ms a frame with
  about ninety fires in the check on the cave of 56 × 56; it was about 60 ms with fifty before the light grid).
  On the cave of 168 × 168 a frame takes about 14 ms with one fire and 34 ms with a fire on every fourth tile
  (1025 fires).
- **Exploration** (`explored.ts`): the cave beyond what the light has shown is unknown and drawn as nothing,
  the plain background. `world.seen` holds a level per tile, 0 to 255: full within 10 steps of walking from ground
  lit 0.2 (`SEES_INTO_DARK`; through anything but rock, so across a pond), fading out over 3 more steps
  (`FADES_OVER`), and walls as seen as the ground beside them. Seen stays seen once the fire is out. Only tiles lit
  for the first time start a new walk, so while fires burn low and nothing new is lit an update is a scan of the
  tile light (about 0.2 ms); a whole cave lit at once takes about 20 ms, once. The renderer reads it on the light's
  sample grid, interpolated between tile centres, in four dithered steps fixed to the cave, and fades every pixel
  toward the background by it after the sprites and ghosts, so eyes and glowing mushrooms in the unknown are hidden
  too; skipped when everything on screen is seen. About 3 ms a frame with one fire (9 → 12 ms in a render loop
  without the game's own loop running). Only for the picture: no rule reads it; it is saved.
- **Shadows:** a fire lights a point only if the straight line to it crosses no tall rock (20 px and more; the
  rubble cut down in front of the floor is lower than the flames and casts none). The side of a rock facing the
  fire is lit, what stands behind it is in shadow. In shadow a fire gives 15 % of its light, bounced off the
  rock: visible, but below the 0.2 that work, building and grass need, so the rules treat it as dark. What a
  fire can see is worked out once per spot (about 4 ms) and cached, for the rule grid per tile and for the
  picture per sample. Walls and stalagmites remember which tile drew each pixel (`ownerOf`), and their light
  is read within that tile: read as if everything lay flat, a wall's face would take the light of the ground
  behind it, which is where its shadow falls.
- **Start screen** (`title.ts`, its cave in `main.ts`): the game is called Dark Cave. The page opens on the
  title over a cave of its own: seed 1042 (`TITLE_SEED`), chosen from a search for a first fire in front of tall
  rock with mushroom beds and open ground in front, not far from the middle of the map. Its fire is kept full and nothing
  is built; the simulation runs ahead two minutes before it shows (`TITLE_HEAD_START`, about 0.25 s; with the cave's
  first build the start screen shows after about 0.8 s), so grass
  has grown in the firelight and the lurkers' eyes wait at its edge. Then it plays on like the game: flicker,
  grass, lurkers coming and going, the fire's crackle once sound has started. Over it the title, Dark Cave, and
  the menu: New game, Load game and Save game (grayed out until saving can be reached) and Settings. The
  lettering is a blackletter drawn as pixel rows (only the capitals the screen needs): two-pixel stems with
  pointed tops and diamond feet, angular bowls, hairlines; in gold, a gradient from pale to bronze, a light top
  rim, a dark outline and a drop shadow. The title scales with the window (about half its width) and a band of
  light crosses it every eight seconds (not with reduced motion). The buttons are dark stone slabs with a
  bronze edge and cut corners; hovering one lights the edge gold. Edges darkened with a dithered vignette.
  The menu is the one place for what isn't building: Escape in a game opens it over the game, paused (dimmed, the
  simulation stopped; flicker and sound go on) with Resume first; Escape or Resume goes back. Settings holds the
  sound (Sound: on / off) and Back. Enter chooses the first enabled button (New game on the start screen, Resume
  over a game), N starts a new game, M still turns the sound on or off. The first game takes the seed in the
  address, if there is one; New game after that a random cave. Until December 2026 New cave and the sound sat as
  two buttons at the top left of the HUD, and Escape went back to inspecting (now Q alone).
  **The story** (December 2026): every new game opens on a second of black and silence (`STORY_SILENCE`), then a
  single beat of a deep drum in a vast cave, and the text fades in over 3 s (`STORY_FADE`, eased) as the black lifts to
  the new game's cave, dimmed and paused (`STORY` and `storyFaded` in `main.ts`, drawn by `drawIntro` in `hud.ts` in
  the HUD's pixel font, twice its size in a window 560 game pixels wide and more): "It is the year 1038 of the Second
  Era. The last stronghold of the dwarves has fallen to the dark that rose from below. The survivors wander the
  caverns, hiding, searching for light. This is the story of one who is alone in the dark." (It said "a party" until the protagonist.) It explains why
  people wander in from the dark. "Click to skip" fades in below it, then reads "Click to begin". A click or any key
  but M starts the game at any moment. With reduced motion the text is there at once with the drum. The cave's own
  sounds wait through the black and come in with the fade (`storySound` in `sound.ts` holds `master` at nothing and
  ramps it up; skipping brings them back at once, `storyOver`). Revised from Christof's first draft (light instead of
  hope, alone instead of stranded). The people are drawn as humans for now, which the story doesn't explain yet.
  **Game Over** (December 2026): the game is lost when the protagonist dies, or, once the survivors have joined them,
  when nobody is left and nobody can come (`anyoneLeft` in
  `newcomers.ts`): no one living in a camp or on the way in, no exploration party, and no camp that could still take
  someone in (a free lit bed and food to spare; nobody eats in an empty camp, so it waits until its light goes out or
  the lurkers eat its potatoes). Caravans don't count. Three seconds later (`GAME_OVER_AFTER`, so a party taken or the
  last one leaving is seen first) the menu opens on its own page: Game Over in the title's gold blackletter in place
  of Dark Cave, the cave behind dimmed more than when paused and stopped, and one button, Main Menu (Enter), which
  goes back to the start screen and its cave. Escape doesn't go back into a lost game. A camp left without food is
  over after 21 minutes on three caves. Until then the hint said "nothing is left" and the player had to find New game.
- **HUD:** drawn into the canvas, in pixels twice the cave's (`UI`), so the whole tab is the game. Along the
  bottom the stalk and food stock (two rows, a small icon and the number each) and a button for each thing to build, Fire (1), Tent (2, a campground), Pile (3, a stockpile,
  which has a menu of its own), Field (4), Remove (5), Party (6, an exploration party; the buttons were
  narrowed from 30 to 27 HUD pixels for it), Trade (7, a trading post, which has a menu of its own, see Trading posts; the stock went from side by side to two rows
  for it, so nine buttons fit a window 1400 pixels wide), Mine (8, a group: the mine and the forge, see Tool groups),
  Lamp (9, an iron brazier),
  with
  icon, key and cost (green, red when the stock is short; the party's 20 also when the potatoes are short), then a column of two half-height buttons: Inspect (Q)
  over the speed (F, "Speed 1x" or "Speed 2x", lit turquoise while fast). With the Tent tool, R turns the campground.
  Before the first camp there is nothing to build with, so the panel holds only Inspect and the speed: no stock, no
  tools, and their keys do nothing (`building` in `HudState`; the hint keeps the full panel's width).
  **Tool groups** (`groups.ts`, December 2026): a button can stand for several tools, so the bar doesn't grow with
  every one (a tenth button wouldn't fit 1400 pixels). A group is an entry in `TOOLS` (`hud.ts`) with `group`, its
  label, key and icon, and its `tools`; nothing else names its tools. Clicking the button or pressing its key opens
  it: its tools stand in a stack above the button on a panel of their own, the first nearest the button and
  highlighted. The key again moves the highlight up the stack and round; resting the pointer on one highlights it.
  After 2.5 s with no press (`GROUP_CHOOSES_AFTER`, page time) the highlighted tool is chosen, shown by a turquoise
  line filling along the foot of its button; a click on one chooses it at once. Escape, the button again, or any
  other tool (its key or button) closes the group without choosing, and so does opening the menu. Choosing through
  a group never puts the tool away, unlike choosing a chosen tool's own button. While open the hint is for the
  highlighted tool and stands above the stack. The button shows a caret where a tool's cost would be, lights while
  the group is open or one of its tools is chosen, and then wears that tool's icon and label. The first group is the
  mine and the forge, under Mine (8); until December 2026 one Iron tool built a forge near a vent and a mine
  anywhere else. At 2x the simulation takes twice the
  steps per frame (at most five in one, as a gap of more than 250 ms isn't made up for); the camera keeps its
  pace and the menu still pauses. The step costs 0.2–1.6 ms, so doubling it fits the frame easily. Inspect is the default and comes back
  with Q, or by choosing the active tool again (click or key). Above the panel a line of hints, wrapped to
  its width. Nothing else: the rest is in the menu (Escape). Text is in a 3 × 5 pixel font of capitals (`GLYPHS`, lowercase is shown
  as capitals). One `layout` serves drawing and clicking (`hudAt`), so they can't drift apart; a click on the
  HUD never reaches the cave, and hovering it shows no footprint. About 0.7 ms a frame. There are no HTML
  controls, so the keys are listed in the canvas's `aria-label`.
- **Building:** everything is built only in the light: open floor under the whole footprint, every tile lit at
  least 0.2 (`BUILD_NEEDS_LIGHT`, as much as people need to work). A fire's light reaches that far about 6.4 tiles
  out. A fire is the exception: it may stand up to half a fire's radius beyond that, 2.25 tiles from ground lit 0.2
  (`FIRE_BEYOND_LIGHT`, `nearLight`), so a new fire can stand about 8.5 tiles from the last one instead of 6.3 and
  pushes the light out further (on five starting bases, 40–50 more spots for a fire). That lit ground has to be a
  settlement's range: a fire stands within 2.25 tiles of it. A campground (the Tent tool) covers 3 × 2 tiles (2 × 3 turned, R) and needs
  more light at its centre (0.45, about 4.7 tiles from a fire). A stockpile covers 2 × 2; removing it loses what it holds.
- **Settlements** (December 2026): every object belongs to one (`object.settlement`, a number), and settlements
  stay apart, so the player runs several small bases rather than one sprawl. Each has its own stock (its stockpiles), one range shared by all its tents (`range.ts`: its light, see Range),
  and its tents eat only from its own stockpiles; its people feed only its own fires and use
  only its own stockpiles and fields. Building takes the settlement whose range covers the spot
  (`settlementCovering`; where two reach, the one with a tent nearest), which pays and owns it; outside every
  range nothing can be built ("Out of reach"), so a settlement grows by its light: by fires, which cost fuel for as
  long as they burn. They keep apart: a fire may not stand within 9 tiles of another settlement's lit ground
  (`APART`, `tooCloseToAnother`; a fire lights ground enough to work in about 6.4 tiles out, and the edges of two
  add up), and neither may a party found a camp there. While a build tool is chosen, that settlement's range is outlined. A settlement
  without a campground has no range (one whose people have all left keeps it, and may fill up again). The HUD shows the stock of the settlement under the pointer, else the last one, and a
  plaque top left names it (see Camp names) with its people and beds beside a small figure ("3/6": living there, beds in
  all its campgrounds; red at none). New settlements are founded (the starting base is settlement 1, numbered
  by `newSettlementId`) by exploration parties; they never grow together, even where their ranges would touch.
  **Camp names** (December 2026): a camp is named when a party founds it. Enter founds it and opens a box in the middle
  of the view offering a name (`suggestName` in `world.ts`: a thing of the cave and a word for a small place, Mossnook,
  Emberdell, Flintcroft; never one that sounds like a town, never one taken; from `Math.random`, so the seeded game
  plays the same whatever is offered), marked, so the first letter typed replaces it; up to 14 letters, digits,
  spaces, ' and -. Enter keeps it, Escape the name offered, a click anywhere keeps what is typed. While the box is
  open every key is the name's; the game runs on behind it. Names are kept by settlement in `world.names` and saved;
  `campName` gives one, and every hint, menu and the plaque use it. The camp's trading post goes by the camp's name,
  and its menu's Rename renames the camp. A camp founded without a party (the checks' starting bases) goes by its
  number, "Camp 1". Until December 2026 camps were only numbered and each trading post was named when it was built.
 On the stress colony each starting base is its own settlement; the step
  time stayed the same (median 0.20 ms, 99th percentile 1.8 ms).
- **Costs:** a fire costs 2 stalks, a campground 4, a field 2, a trading post 6, a mine 8, a forge 12, an iron brazier 4 and
  2 tools, a stockpile nothing,
  an exploration party 20 stalks, 10 potatoes and three of the camp's people (`COSTS`, `FOOD_COSTS`, potatoes from the settlement's stockpiles, nearest first). They are taken at once from the
  settlement's stockpiles, nearest to the build first (a pile being cleared of that kind before all others); its piles together are its stock, shown in the HUD. Removing
  gives nothing back. A new fire still starts full.
- **Exploration parties** (`parties.ts`, December 2026): a donkey carrying provisions, three people, and one of them
  holding a lantern on a pole. The game starts with one and nothing built, where the first fire would have stood
  (generate() still picks that spot, by mushroom beds; soil may be far) and chosen, so the first click sends it.
  The opening hint says that fields need soil and to lead the party to some.
  Since the protagonist (see Protagonist and opening) the game starts with them alone instead; the first party is the
  one that follows them after the opening, and founds the first camp the same way (Enter, with the protagonist chosen).
  A settlement equips more with the Party tool (6): 20 stalks, 10 potatoes and three of its people (`takeResidents`,
  the last beds first; refused while it has fewer than three living there), set out from a lit tile in its range. The
  game's first party is three people from nowhere.
  Click a party to choose it (or let go of it), click a tile to send it there: it finds its own way, through the dark
  as through the light, at 0.9 tiles a second (a lurker hunts at 1; 0.6 until December 2026, which felt slow). Enter founds a camp where it stands
  (`foundCamp` in `simulation.ts`): a fire on the best open tile within two of it (open ground, beds near, as close
  as that allows, off soil), then a campground where the party's three people live, a stockpile with its 14 stalks and
  another with its 10 potatoes, placed as the starting base (`buildStartingBase` with `supplies` and `residents`); the
  other 6 stalks are the campground and the fire.
  The party is gone into the camp. It is refused, and nothing changes, where the camp doesn't fit, where it would
  stand within 9 tiles of another settlement's light (`tooCloseToAnother`: settlements stay apart), or in the dark.
  Its lantern burns 4 minutes in the dark (`PARTY_LIGHT_SECONDS`), a light of 0.6 of a fire's radius (`PARTY_LIGHT`) that dims as
  a fire does. Standing in the light of a fire or a vent (0.2, the light to work in, from those alone: `inPlaceLight`
  in `light.ts` leaves every lantern out, or two parties side by side would never run out) it burns nothing and fills
  up twice as fast as it burns (`PARTY_REFILLS`, December 2026): two minutes from out to full. A lantern that went
  out in such light lights again, so the party can rest at a camp or a vent between stretches of dark. Its light is enough to keep the lurkers about four tiles off and to show the cave around it (`lightSources` in
  `light.ts` adds it to the fires; the rules' light is worked out again each time it enters another tile, about 4 ms
  for each tile it hasn't lit from before). When it is out the party stops; in the dark the three lurkers nearest to it,
  from however far, hunt it down and it is lost (26–33 s after the lantern went out on three caves); standing in a
  settlement's light it is safe. Hovering a party, or having one chosen, shows a bar for its lantern and says how long
  it has left in the dark, or in the light how long until it is full; the chosen one's tile and where it goes are outlined. Drawn as a light gray donkey with a dark outline
  (the lantern turns anything mid-toned the floor's brown) and a pack, a person on its far side, one behind and the
  leader in front with the lantern, glowing while it burns. The hint says when the lurkers took a party; when that
  was the last of the game, Game Over follows (see Start screen). A camp holds 10 minutes on the party's
  potatoes, so the first field is the first job (the starting base had 15).
- **Protagonist and opening** (`protagonist.ts`, `scenes.ts`, December 2026; a first prototype of "A protagonist"
  below, without powers or path choices). The game starts with the protagonist alone where the first fire would have
  stood, chosen: a click sends them, through the dark as through the light (1.2 tiles a second alone, a party's 0.9
  with followers, 0.48 groping with their lantern out). Their lantern is a party's (4 minutes in the dark, filling in a
  fire's or vent's light). With it out in the dark the lurkers hunt them like a lost party, but a catch is a blow, not
  the end: a quarter of their health (`PROTAGONIST_STRUCK`), the hunters run off, and no lurker strikes again for 15 s
  (`STRUCK_GAP`); health comes back in place light over two minutes. Four blows kill: standing still in the dark,
  about 70 s after the lantern went out on three caves. Their death ends the game. Drawn as a person a pixel taller in
  a hooded moss-green cloak, holding the lantern out on the side they face; hovering or choosing them shows bars for
  the lantern and health. E centres the view on them and chooses them (with Inspect), wherever the player has
  been looking. They don't gather, carry or build, and stay a unit of their own after founding.
  **The opening** (`placeOpening`, from random numbers of its own, so nothing else moved): the survivors' fire on open
  floor 22–32 steps of walking from the start (`FIRE_AT`), and on the way there, 8–12 steps out, a dead man on his side
  with his lantern out, his donkey beside him (`DEAD_AT`). The fire burns at 0.16 (`OPENING_FIRE_FUEL`), a small circle
  of light the lurkers close round, and never goes out before the scene; its glow doesn't reveal the fog, but a speck
  of it shows through the unknown from the start (`drawFireThroughFog`). Reaching the dead man (`FINDS_WITHIN`) the
  protagonist says "His light went out..." (a bark, over them for 4.5 s) and the donkey follows them from then on: a
  party with no people and `follows`, which walks to them when more than 1.5 tiles off and shares their lantern (it is
  no light of its own). Reaching the fire without the donkey, the survivors say once that Yarrick went out with it.
  With it, a scene plays (`AT_THE_FIRE` in scenes.ts): the game paused, the camera on the fire, a dark band at the
  foot of the view with the speaker's name in gold and the line in the story's parchment, letter by letter (32 a
  second, a line can wait a beat first), a click, Enter or Space for the whole line or the next, Escape to skip.
  Afterwards the three join the donkey's party (`survivorsJoin`), the fire dies out over 45 s, and Enter with the
  protagonist chosen founds the first camp (not within a second of the scene's end, so Enter pressed through the
  lines doesn't found it). A cave with no room for the opening starts the protagonist with their party. The survivors'
  names (Maren, Oswin) and the protagonist's label ("You") are placeholders.
- **Trading posts** (`caravans.ts`, December 2026): a stall of planks under an awning striped red and cream, 2 × 2,
  6 stalks, one to a settlement ("Mossnook has its trading post already"). It goes by its camp's name (see Camp
  names), so routes read from camp to camp.
  Clicking a post (or one of its caravans) opens its menu at the top left: the camp's name with Rename and X, and for each
  caravan what it is doing and its route, three values that change with a click (the left half of a value steps
  back, the right half forward): the post it goes to (Nowhere, or another post by name), what it takes there and what
  it brings back (Nothing or one of the goods). "+ New caravan" adds one, up to two to a post (`CARAVANS_PER_POST`),
  for 10 stalks and 10 potatoes (`CARAVAN_COSTS`) from the post's camp, nearest to the post first (the button says
  so, in red while the camp is short; the post's first caravan comes with it). Two caravans stand side by side where the view is wide enough (1400 pixels), else one above the other;
  a caravan's part has a fixed height (three lines of status), so a status that grows never moves the buttons under
  the pointer. Escape, X or choosing a tool closes it; the game runs on behind it.
  A caravan (two people, a donkey and a lantern) rests beside its post and is a role in the post's frame: it is given
  a route, not steered. Every 5 s at home it looks (`plan`): it sets out only if there is something to carry one way
  or the other. A camp gives up to 20 of a kind (`STACK`), never so much that it keeps fewer than 10 (`KEEPS`), and
  never more than the other end has room for (its stockpiles for that kind). Only stalks and potatoes are kept
  back (`KEEPS` per kind); coal, iron, swords and tools go as they come. It loads what it takes
  there from its own stores (nearest to its post first), walks at a party's pace (0.9 tiles a second) through the
  dark as through the light, unloads into the other camp's stores (nearest to that post first), loads what it brings
  back by the same rules, and unloads at home. So it carries two kinds on one tour, one each way. What doesn't fit
  stays on the donkey, comes home with it, and goes in as soon as there is room; until then it doesn't set out. The
  route is read when it sets out (`trip`), so a change counts from the next tour. Its lantern burns only while it
  travels (a party's full light, `lightSources`) and never runs out, so the lurkers keep their distance, but packs of
  them strike it in the dark (see Caravan raids). Removing a post (or lurkers bringing it down) takes its caravans with it; one whose goal goes turns back.
  Drawn like an exploration party with two people. The menu and hovering say what a caravan is doing or why it waits
  (no post to go to, nothing chosen to carry, nothing to carry by the rules, goods that don't fit, no way there).
  `world.tally.traded` counts what was carried. Until the routes (December 2026) a caravan fetched potatoes on its
  own while its camp had no field; the routes replaced that.
- **Starting base** (now how a party lays out its camp, and what the balance, roundtrip and stress checks start
  from): one fire in open ground towards the middle and beside mushroom beds (up to three beds
  within 4 tiles weigh as much as the most open ground; without that, the cave of 168 × 168 put 6 of 10 first fires
  in the middle of a hall with no bed in reach), a campground in its light with three people living there, a stockpile with 7 stalks
  (half full) and a full stockpile of potatoes (15, a quarter of an hour of food; no field) within the camp's range, each placed where the most tiles around it stay open and about three tiles
  from the fire, never right next to a mushroom bed (a bed at a wall may have only one open side), and never so
  that the tent's door opens into a pocket closed off from the fire: from the door there must be a lit way to the
  fire within 14 steps (one cave shut its people in with tent, a stockpile, a pond and rock). On ten test caves every
  base now lights 2–5 beds and keeps its fire until the food runs out; with one field, 9 of 10 hold 30 minutes.
- **Placing:** the hovered footprint is outlined and shaded in turquoise (valid) or red: the shade is every other
  pixel in a checkerboard fixed to the cave, so it doesn't shimmer as it moves. Remove only outlines.
- **Inspect:** hovering a fire shows a fuel bar above it, turquoise while the fire has full reach, amber while its
  light shrinks, red when little is left (the same thresholds as the three flame sizes). Hovering a tent outlines
  it and draws a line around its settlement's range (`rangeTiles`, the rule the workers use).
  Hovering a stockpile shows a bar for how full it is (in the colour of what lies in it), a field how far its crop has grown, a hungry tent
  a red bar for the time left before its people leave. The hint line describes whatever is hovered, in words.
- **Fuel:** a fire burns from full to out in 4 minutes (`FIRE_BURNS_SECONDS`), faster under blackdamp (see Blackdamp). Its light keeps full reach while it
  has more than half its fuel, then shrinks steadily (`fireStrength`); the flame comes in three sizes. A fire
  that is out leaves coals and no light, and stays in place so it can be fed again.
- **Grass:** grows on lit soil through four stages over about two minutes, dies in the dark or under a tent
  within about half a minute. The rest of the floor is barren: grass grows there five times slower, on only 40 % of
  the tiles, and no further than the first stage (`BARREN_GRASS`), and it is drawn as moss, not blades (`drawMoss`:
  low, flat clumps of a cool green, `#24503a` to `#4f9462`, a few pixels each; the yellow-green blades it had turned
  yellow in the firelight), so where things grow can be seen at a glance. Barren
  ground is drawn with grit and sand (thicker in some stretches, a slow noise fixed to the cave), pebbles, and on
  about one tile in nine a small stone, lit on top with a dark line in front (`drawBarren`); decoration only,
  walkable like any floor. Grass is only for the eye; no rule reads it. Only tiles whose stage changes are repainted, on bare floor only.
- **Mushrooms:** the fungus patches glow cyan in the dark. Lit as strongly as grass needs, they turn green over
  about 2 s, stop glowing, take the firelight like everything else and grow one stalk per mushroom over about
  60 s (each patch at its own pace, `STALKS_GROW_SECONDS`): 8–13 px tall, two pixels thick at the base, with two small leaves.
  A ripe stalk carries a pale 2 × 2 bud. In the dark they turn back within 2 s and
  the stalks wither over 15 s; in between the two thresholds they hold. State per patch in `world.fungus`
  (`green`, `stalks` from 0 to 1, 1 is ripe), ready for harvesting. No grass grows on a mushroom bed, and the
  stalks are a cooler green than grass, which the warm light turns olive, so they stand out.
- **Shore fungus** (December 2026, only for the eye; no rule reads it): small red horns on the floor beside the ponds,
  the other way round from the mushrooms: it grows in the dark and in twilight and dies only in full light, above 0.6
  (`SHORE_FUNGUS_DIES_ABOVE` in `light.ts`, about four tiles from a fire's middle), so a fire by a pond clears the
  shore near it and leaves the fungus at the edge of its light. On about two shore tiles in three (`SHORE_FUNGUS_ON`;
  floor 8-adjacent to water, not a stalagmite, mushroom bed, vent or rift; 111–155 tiles on two caves), 3–6 horns each
  crowding toward the water, curling one way or the other (`flip`), about a third of them larger; horns that would
  stand on the water a tile's corner shows are left out (`wetness` from `static.ts`). From hashes only
  (`generateShoreFungus` in `world.ts`), so nothing else in the cave moved; a new cave starts with it grown
  (0.6–1). `world.shoreTiles` lists the tiles and their caps, `world.shoreFungus` how far each has grown (0 to 1).
  On the grass's tick (`growShoreFungus` in `simulation.ts`) it grows back over about three minutes, each tile at
  its own pace (0.7–1.3), and dies over 30 s in full light, under anything built or on a rift that opened over it.
  Horns come up one after another as a tile grows: a two-pixel sprout, a small horn three pixels tall, and the larger
  ones above 0.8 a curved trumpet five tall with a mouth four wide (`SHORE_HORNS` in `render.ts`, rows of a coral rim
  `#d08a6a`, the mouth's dark inside, a rust body `#a04c3a` and a darker foot). Drawn each frame after the light pass
  (`drawShoreFungus`), flat and lit like everything else: it doesn't glow, so in the dark it is barely seen and shows
  in the twilight at the edge of a fire's light, where it lives. Rust and coral, browner than the threat's red. The first
  version glowed pale blue like the mushrooms; Christof wanted it plain, reddish and horn-shaped. Saved as one number
  per shore tile, in their order.
- **Campgrounds** (December 2026; before, one big ridge tent stood on the 3 × 2 tiles): three small tents
  (`CAMP_TENTS` in `world.ts`, `drawCampground` in `static.ts`), two on the right with their doors at the +i end and
  one along the left, turned, with its door at the +j end, so no door faces another tent. R turns the campground
  while placing it, from 3 × 2 to 2 × 3 and back, and the choice is kept for the next one (`tent.turned`; `footprint`
  gives its size, `campTentsOf` its tents, mirrored across the diagonal, and `doorSpots` where its people come out,
  mirrored the same way). Starting bases and the camps parties found are never turned. Each is one of four kinds
  (`TENT_MODELS`), chosen by its place (`campTentModel`, not stored, so redraws, loaded games and the candles agree): a
  ridge tent of canvas with a seam and poles; a wall tent, low walls under a pitched fly with a dark hem and a guy line;
  a round tent of dark hides sewn together, with a paler patch or two and poles crossed over its door; and a lean-to,
  a tarp sloping from a ridge pole on two posts down to the ground, open at its end. Canvas in four dull shades, hides
  in three darker browns. The tents are drawn back to front: until December 2026 the left one was drawn last and,
  standing furthest back, cut into the one in front of it. Each is a bed (`tent.beds`, bed k is tent k): the looks of
  who lives there, or null for a free one, marked `arriving` while a newcomer is on the way in.
- **Tent candles** (December 2026, only for the eye): a candle burns in each small tent where someone lives, seen
  through its door as a warm glow (the door's shape for each kind from `campTentDoor`), brightest low down where the candle stands, with a speck of flame and a faint
  warmth on the ground in front, flickering a little (not with reduced motion). It lights nothing the rules see. In the
  dark (the campground's centre below 0.2) or once its bed is empty it burns down over a minute
  (`CANDLE_GOES_OUT_SECONDS`), the last third as a dim red ember, and goes out; back in the light, or with someone
  moved in, it is lit again within 3 s. So how full a camp is shows at a glance. Drawn per frame after the light pass
  (`drawCandles` in `render.ts`), so it glows in a dark camp; its levels are kept per campground in the renderer and
  moved on with cave time, so they wait while the game is paused and aren't saved. A wall right beside a
  campground's +i side can hide the doors of its two right-hand tents.
- **People** (residents since December 2026; before, each lit tent sent out up to three people of new looks, who
  vanished when they went in): each resident comes out of their lit campground (one every 8–16 seconds per
  campground) as the same person, `person.bed` naming their bed, with their looks (`newLooks`: hair, skin and an
  outfit colour, nothing more). They wander to open, lit spots near their tent (at most 8 tiles' walk), pause, move
  on, and walk home and go inside when it gets dark; inside they aren't simulated, their bed keeps them.
- **Residents and newcomers** (`newcomers.ts`, December 2026): a camp grows by food and room, not by building people.
  A settlement takes in a newcomer when it has a free bed in a lit campground, food to spare (its stockpiles hold 2
  potatoes for each of its people, the newcomer counted: `FOOD_PER_HEAD`, food for six minutes, so a full stockpile
  is enough for seven; at 3 a head one stockpile held a camp at four), nobody else on the way in, and its time has
  come: 60–120 s after the last set out (`COMES_EVERY`; a new camp waits as long first). The newcomer appears in the
  dark 20–30 steps of walking from the camp's light (`COMES_FROM`; in the unknown where there is such a tile, so a
  small lantern comes out of nowhere), with a lantern of 0.3 of a fire's radius (`NEWCOMER_LIGHT`), and walks in at
  0.7 tiles a second to the first free bed there is a way to (a door can open into a pocket closed off by other
  buildings); the bed is kept for them meanwhile, and they eat once they arrive. Someone leaves when the food runs
  out: a campground that has found no potatoes for two minutes loses one of its people (`FIRST_LEAVES_AFTER`), and
  the camp one more every 90 s after (`NEXT_LEAVES_AFTER`), one at a time in the whole camp however many of its
  campgrounds go hungry. Arriving needs food to spare, leaving none at all, so a camp doesn't flicker. A campground
  taken down moves its people into free beds of the camp first (`rehome`; the ones outside walk home to their new
  tent), and only those who find none leave; one brought down by lurkers loses those asleep inside, and those still
  out move or leave the same way. Someone leaving walks out of the camp into the dark, 20–30 steps, and is gone.
  On the way in or out, lurkers can take them (see Caravan raids); on four caves, with food kept up, 1 of 24 was
  taken on the way in and 4 of 28 on the way out. On four caves with a second empty campground and food kept up,
  a camp of three grew to seven in 8–13 minutes (one full stockpile caps it there), and once the food stopped, four
  had left 8 minutes later, one every 90 s. Drawn as a person with a small lantern held out at their side
  (`drawNewcomer`). The hint says when someone came, left and why, or was taken; `world.tally` counts `came`,
  `left`, `newcomersTaken` and `peopleLost` (asleep in a campground brought down).
- **Work:** everyone is a worker for now, with this priority list (the stockpile adds to it, see below):
  dark around me → go home; carrying stalks → take them to the hungriest fire within the camp's range that has
  room for a stalk, even one that is out, as long as the tile beside it is lit, and put in only what fits (the
  rest goes on to another fire or a stockpile); a fire near the tent below 90 % → walk to the nearest ripe, lit bed nobody else is on the way to and
  harvest it (1.5 s), which sets its stalks back to 0; otherwise wander. A stalk is 10 % of a full fire
  (`FUEL_PER_STALK`), so a bed of 3–5 gives 30–50 %. People bob while they work and carry a bundle over the
  shoulder. Who is on the way to which bed isn't stored; it is read from everyone's task each time.
- **No crowding on one job** (December 2026): a worker choosing what to do counts what others of the settlement
  already have on its way. A fire counts as filled by the stalks someone carries to it, and by those others are
  about to harvest or fetch (given to the hungriest fires first). A stockpile counts as filled by what is
  carried to it, and its room has to hold what others are about to harvest or dig up before one more worker sets out
  to fill it. A stockpile counts as emptied by those on the way to fetch from it or clear it. So once one worker is on the way
  with enough to fill a fire, nobody else starts for it. Before, up to eight workers of a settlement with four tents
  walked stalks to the same low fire, and most carried them on elsewhere. Now it is never more than one, with the
  same stalks burned and less carried in and out of the stockpiles. Beds and fields already took one worker each. A
  new job should follow the same rule: count what is on its way.
- **Stockpile** (December 2026; before, woodpiles held stalks and larders potatoes, and every new kind of goods
  would have needed a building and a button of its own): 2 × 2, free, holds up to 15 (`PILE_HOLDS`) of one kind of
  goods, `holds`: stalks, potatoes, coal, iron, swords or tools (`GOODS`). A pennant on its back post shows the kind it takes (green for
  stalks, tan for potatoes); stalks are stacked like logs (5, 4, 3, 2, 1), potatoes heaped 3 × 3, 2 × 2 and 2, so
  the fill shows without hovering. Clicking one opens its menu: the trading post's menu with one value, Stores,
  and a line on what it holds. It opens by itself when a pile is built. Switched to another kind while it still
  holds goods, the pile takes no more of the old kind: workers carry what is left to other piles of that kind, up
  to 4 at a time (the `clear` job, after planting and before harvesting stalks for the stock), and it takes the
  new kind once it is empty (`accepts`, `roomIn`, `toClear` in `world.ts`; 19–30 s for 10 potatoes on three
  caves). Meanwhile tents still eat from it and workers still fetch stalks from it for the fires, and building
  takes from it before any other pile. With nowhere for the old goods to go it stays as it is. Part of the static
  buffer, redrawn when its contents change.
  Stalks are a buffer: when every fire near a worker's tent has at least 75 % (`WELL_FED`), stalks go
  to a pile instead of a fire, and harvesting goes on while a pile in range has room. When a fire drops below
  75 % and no ripe bed is in reach, a worker fetches what the hungriest fire can take, up to 4 stalks
  (`FETCH_AT_ONCE`), from a pile. Workers use a pile within their camp's range that has a lit
  tile beside it.
- **Mines and forges** (December 2026): the first goods beyond fuel and food. Both are in the Mine group (8, see Tool groups): the Forge
  tool builds anywhere in the light, and snaps its footprint over a magma vent when the pointer is within a tile of one
  (`forgeTarget` in `main.ts`; `roomFor(target, true)` allows the vent under it); the Mine tool needs a tile of ore
  right beside its footprint (`besideVein`; beside coal it digs coal, see Coal). Both 2 × 2, a mine 8 stalks, a forge 12, built in the light like
  anything else. The goods are coal, iron, swords and tools (`GOODS`); a stockpile can be set to store any of them, and a
  caravan carries any of them.
  A mine digs only while its whole crew of three stands at it (`MINE_CREW`), a forge works only with its crew of two
  (`FORGE_CREW`): a mine gives an iron bar every 20 s of crew work and holds up to 10 (`MINE_HOLDS`); a forge turns 2
  iron and a coal into a sword or a set of tools every 30 s and holds up to 6 iron, 4 coal (`FORGE_HOLDS_COAL`) and
  6 pieces. **Two models** (December 2026, `forge.vent`, set when it is built): a coal forge, anywhere, burns a coal
  for each piece (`COAL_PER_PIECE`, counted in `coalBurned`); a forge built over a vent burns none and takes none, the
  vent's heat is its fire. Until then a forge could only stand over a vent, and as ore lies far from the vents and
  vents are few, most camps had no use for iron or coal. Coal for a forge comes after the braziers: carried from a
  mine to it only when the braziers in reach are well fed, and fetched from a pile (`supply`, after `stoke`) only once
  no brazier below 75 % is waiting for it. What it makes is chosen in its menu (click it; it opens when one is built): tools or swords, and
  changing it starts the piece in hand anew. Crew is a job in the work order, after the fires and food: a worker joins
  a mine or forge in reach that can work and lacks people, as long as the settlement has enough people out to
  complete the crew (two would otherwise stand at a mine for ever waiting for a third), and stays for a shift of 30 s
  before choosing again, so a dying fire still gets fed. `updateWorks` (each step, after the people) moves on what
  is fully manned. Others haul: iron from a mine to a stockpile for iron (or straight to a forge in reach that
  wants it; coal the same way once the braziers are fed), iron and coal from a stockpile to a forge (`supply`, iron
  first), and what a forge made to a stockpile for it, each up to 4
  at a time and counted as on its way like any other job. Someone holding goods that can't go anywhere (a pile in
  range but no lit way to it) carries them back where they came from and leaves that kind alone for a minute
  (`giveBack`, `stuck`); before that, one worker with an iron bar took no other work for the rest of the game.
  Ore lies 40 tiles and more from the vents, so iron for a vent forge usually travels between camps by caravan: on
  seed 424242 a mine camp and a forge camp with a route for iron mined 52 bars in 24 minutes, the caravan carried 45
  and the forge made 16 swords, which filled a stockpile. A coal forge with its coal fed in at a mine's pace (3 a
  minute) made 21 tools in 20 minutes on seed 99, its two braziers kept between 0.73 and 0.9; with coal at 0.5 a
  minute every lump went to the braziers and the forge made nothing. Tools build iron braziers; swords are only goods yet.
  Drawn in the static layer: a mine is a shaft in a collar of timber cribbing, its rock walls dithered down into the dark,
  under a windlass on two braced posts, with a spoil heap at its left corner and ore lumps at the front (`drawMine`,
  geometry in `MINE_SHAFT`; until December 2026 a black square under four posts). Its rope, bucket, crank and lantern
  are drawn each frame (`drawMineWork` in `render.ts`): while the whole crew is there and it has room, the bucket goes
  down the shaft, fading into the dark below the rim, and comes up with a lump of iron or coal about every 4 s
  (`MINE_CYCLE`), the crank winding with the rope, dust drifting up out of the mouth and the lantern on the back post
  lit; short of hands, or full, the bucket hangs still under the drum and the lantern is dark. With reduced motion a
  working mine's bucket hangs half way down with the lantern lit; a coal forge is a smithy, a hut of planks under a roof of boards with a stone chimney at its back, the
  hearth's opening in its left face and an anvil before it (`drawCoalForge`); a vent forge no building at all, the
  crack left open and beside it an anvil on a block of stone on the tile across from the vent, a rack of tongs and a
  hammer and a quench barrel on the other two (`drawVentForge`, `forgeAnvil`). Per frame (`drawForgeWork` in
  `render.ts`) a coal forge's hearth glows while it has coal, brighter while its crew works, and smokes; a vent
  forge has the vent's own glow; sparks fly from the anvil while the crew works. Until December 2026 the forge was a
  stone furnace over the vent with the vent's glow in its mouth. A stockpile shows what lies in it: iron as ingots, tools heaped, swords laid across. Hovering
  either says who is at work, what it holds and why it waits; a bar shows a mine's iron and a forge's piece in hand.
  `world.tally` counts `mined` and `smithed` (and `coalMined`, `coalBurned`).
- **Fields:** 2 × 2 tiles of dug soil in furrows, only where all four tiles are soil, with a `crop` (only `potato` so far, see `CROPS`, so other crops
  can follow). A worker plants a bare field (2.5 s) once it is lit for growing (0.35, as grass); seed potatoes come
  from the last harvest, so replanting is free. The crop grows over 120 s in the light, holds in the half-light,
  and withers back over 30 s in the dark; once gone the field is bare again. Drawn per frame on top of the soil,
  in four sizes: sprouts, small and full bushes, and the full bush in flower when ripe. A ripe field is dug up
  (2.5 s) into a sack of 4 potatoes, carried over the shoulder to a stockpile for potatoes.
  Anyone walks across a field (people, lurkers, parties), and a camp's range reaches over it; only building on it is
  refused. Until December 2026 a field blocked like anything built, and on the small soil patches a few fields side
  by side cut off the range behind them (on five bases, one field alone took 2–6 tiles off the range). People still
  don't pick a field as a spot to wander to.
- **Eating:** each person eats one potato every three minutes (`EATS_EVERY`): a campground eats one every three
  minutes divided by its residents, from the nearest stockpile of potatoes whose centre is within its range, without
  anyone walking there. An empty one eats nothing. Finding none, it is hungry and tries every step; after two minutes
  its people start to leave (see Residents and newcomers). Hovering it shows a red bar for the time left. Campgrounds
  eat in the dark as well. Until December 2026 a tent ate a potato a minute however many lived in it, and one without
  food for three minutes was abandoned for good, drawn faded to gray.
- **Work order, with food:** deliver what you carry (stalks to a fire or stockpile, potatoes to a stockpile, iron to
  a forge that wants it or else a stockpile, coal to a brazier below 75 %, else a coal forge that wants it, else a
  stockpile, other goods to a stockpile); goods from a mine, forge or stockpile that
  can't be delivered go back where they came from; harvest
  stalks if a fire near the tent is below 90 %; fetch from a stockpile if a fire is below 75 % and nothing is ripe; fetch coal for a brazier below 75 %;
  dig up a ripe field if a stockpile for potatoes has room; plant a bare field; clear a stockpile switched to
  another kind; haul what a mine or forge made; supply a forge with iron, or coal, from a stockpile; join a mine's or forge's
  crew; harvest stalks for a stockpile with room; wander.
  Light first, then food, then the stock of stalks. A field, like a stockpile, is only worked by people whose
  camp's range covers it and who can stand on a lit tile beside it.
- **Range** (`range.ts`; by light since December 2026): a settlement's range is its light. From its fires (a fire
  that is out too: it is fed from beside, in another's light) a flood over the walkable tiles lit 0.2 by fires and
  vents (`placeLitAt` in `light.ts`: lanterns don't count, or a caravan leaving a camp would carry the camp's reach
  with it), in eight directions but never squeezing diagonally between two blocked tiles, plus what stands right
  beside those tiles (fires, stockpiles, tents, fields are worked from beside). A vent's glow that joins a camp's
  light is the camp's, so a forge at a vent belongs to the camp whose light reaches it. Everyone in a camp reaches
  everything in it; a settlement with no campground has no range. A 2 × 2 object counts if any of its tiles is in
  range (`footprintInRange`). Everything uses it: work, stockpiles, fields, eating, building, and the outlines,
  which are exactly the rule.
  It is worked out again when objects change or the edge of the lit ground moves anywhere (`placeLitVersion`: the
  light changes every step while a fire below half shrinks, its edge less often); a flood costs a few hundredths of
  a millisecond. On the stress colony (27 camps) the step's median went from 0.25 to 0.54 ms, the 99th percentile
  from 2.3 to 3.3 ms; frames stayed the same. Keeping each camp's range until the edge moved near it saved nothing,
  as a camp's own shrinking fire moves its edge nearly every step.
  Until December 2026 the range was what a tent's people reached on foot (8 steps of walking from the tent,
  `WORK_RANGE`), stretched by markers: a pole with a lantern, 3 stalks, which added 5 steps of walking from itself,
  two hops at most. They were taken out: they added reach without light, against the idea that light is the
  territory, so the player had two maps to read (where it is lit, where the range reaches); they made sprawl cheap,
  3 stalks once against a fire's fuel for as long as it burns; and their rule couldn't be guessed by looking. Saves
  from before lost their markers. Before the walk, the range was a circle of 9 tiles around the tent, which reached
  through rock; that is long gone. The balance check came out the same each time.
- **Ghosts:** whatever part of a person, tent, fire pit or stockpile is covered by a wall or by another object in
  front is drawn as a gray fill with a white outline, so nothing built or working disappears behind rock. Objects
  record their depth per pixel when the static layer is built (`objectDepth`); a pixel is hidden where the depth
  buffer ends up further forward. People mark their hidden pixels while they are drawn. One pass per frame then
  fills and outlines them (`drawGhosts`); the outline only goes on pixels outside every entity.
- **Seeing through rock** (December 2026): rock thins out around what stands behind it, so buildings, people,
  fungus and flames behind tall rock show through it instead of as ghosts. The static layer keeps, for every pixel
  rock is drawn over, what the first rock covered and how far forward it stood (`behindBuffer`, `behindDepth` in
  `static.ts`). Each frame a sprite hidden by nothing but rock is drawn into a layer of that (`behindLit`, what lies
  behind lit as the ground there; `put` in `render.ts`), and a building's part hidden by rock counts the same; around
  every such pixel the rock is mixed with that layer, 65 % within 2 pixels (`SEE_THROUGH`, `SEE_THROUGH_FULL`) and
  fading out 7 pixels away (`SEE_THROUGH_REACH`), in dithered steps fixed to the cave (`seeThroughRock`, after the
  sprites, before the blackdamp and the ghosts). Faint halos show through where the rock has thinned but open no
  window of their own. Something hidden by a tent or another building still shows as a ghost, and the lurkers stay
  hidden behind rock (`throughRock`), as before. Only 8 × 8 blocks of the screen near something hidden are worked:
  about 0.7 ms a frame with one fire (one box around everything hidden took 3 ms, as the mushroom beds behind rock
  are spread over the view), 2.6 ms with a fire on every fourth tile. Until December 2026 people and buildings behind
  rock showed only as ghosts, and mushrooms and flames there not at all.
- **Paths:** A* over walkable tiles in eight directions, never diagonally between two walls; the tile path is
  then straightened wherever the straight line is clear. People follow it as a list of waypoints. Work and
  wandering keep to tiles lit at least 0.2, the light below which people turn back and go home (checked on the
  tile they stand on), and to the camp's range, where everything they work on is anyway, so a search that finds
  nothing gives up after a few hundred tiles; only the way home may cross the dark and leave the range.
  Walkability is a flat grid rebuilt with the occupancy (`world.blocked`), the heap keeps priorities and keys in
  two arrays, and A* reuses scratch arrays stamped with a search number: on a cave of 168 × 168 a search across
  it takes 0.5 ms (4 ms at worst), five times less than before.
- **Flow fields** (`walkingDistances` from many goals at once, followed with `downhill`): one field, about 4 ms on
  a cave of 168 × 168, leads any number of walkers to the nearest goal. The lurkers walk by two, so that each
  doesn't search the whole cave on its own (and by more while there is a reason: see Lurkers and Caravan raids); the
  stress check's stand-ins for hostiles use one too.
- **Lurkers** (`lurkers.ts`): four-legged creatures, black with glowing red eyes, one per 300 open tiles and at
  least three, placed at the start anywhere in the dark, at least 10 steps from the light. They never step on
  ground lit 0.2 or more (the light people work in). One caught in the light (a fire built beside it) runs for
  the dark at once, at 2 tiles a second, across the light by a third field (from the dark over open floor, up to
  30 steps, worked out only while one is caught), then withdraws as after lurking; it used to stand still, as
  withdrawing only steps from dark tile to dark tile and deep in new light there are none. A
  lurker that senses light (within 15 steps of its edge) cycles: rest in the dark (15–45 s), prowl up to the
  edge of the light, lurk there (10–25 s), withdraw eight steps into the dark. One further away goes about its
  business: it roams 3–8 steps, mostly straight on and never back, rests 6–20 s, and roams again, until it
  wanders close enough to a light to come and look. Until December 2026 they all started within 40 steps of the
  light and came for it, so at the start every lurker in the cave converged on the first fire; now 2–3 are at a
  fire at a time. A building is in the
  dark when none of its tiles is lit 0.2; any lurker within 25 steps then goes for it: it eats the potatoes in a
  stockpile (one every 4 s each), then gnaws at the building, whatever it is (fire pit, tent, stockpile,
  field, trading post, mine, forge), until it falls: 180 s for one lurker at a tent or forge, 150 at a mine, 120 at a fire pit or trading post, 90 at a stockpile,
  60 at a field; two take half as long. A fallen building is gone, with what it held and, for a campground,
  the people asleep inside (anyone still out finds another bed or leaves). The light is the only defence: nothing fights them, they can't die, and gnawing isn't repaired.
  They walk by flow fields shared by all: to the edge of the light (within 15 steps of it) and to the buildings in
  the dark, worked out again every 2 s and whenever objects change; while there is a reason, also out of the light
  for one caught in it, to a party whose lantern went out, and from the place light for newcomers' safe ground
  (see Caravan raids). Drawn as an 8 × 5 silhouette
  facing the way it walks, legs moving, head dipping while it feeds; in the dark only the eyes show, at the
  edge of the light the body does too. Hidden behind walls, without a ghost (it isn't the player's). Inspecting
  a gnawed building says how far it is gone. They replaced the watchers, eyes that only watched. On a base
  whose fire goes out, the lurkers have eaten the potatoes and brought down fire, tent and stockpiles about
  two minutes later; while the fire still glows, they already raid whatever its shrinking light has left.
  An exploration party whose lantern has gone out in the dark draws the three lurkers nearest to it, by a field over
  the whole dark cave worked out with the others while such a party exists; they come at 1 tile a second and take it
  (`hunt`), and growl as they set off.
  **Dens** (December 2026): the ruins are the lurkers' territory. A lurker done resting near a ruined house, tower or
  hall that still stands (intact or roofless, not foundations; `isDen` in `ruins.ts`) goes in four times in five
  (`GOES_IN`): it walks to the doorstep by a field from the dark doorsteps of buildings with room (`toDen`, 20 steps
  out, `DEN_REACH`), and inside (state `den`, the building in `lurker.den`) it stays 60–180 s (`DEN_SECONDS`), two to
  a house, three to a tower, four to a hall (`denHolds`), then roams off. Some start the game inside, over and above
  the usual count: in about 60 % of them, two in a hall, sixteen at most (`MOST_IN_DENS`): 16 of 73 lurkers on seed
  424242's two cities, 10 of 65 on seed 7, 5 of 61 on seed 99's outposts. Until December 2026 they came from 12
  steps, one time in two, for 40–120 s, two to any building and ten at most at the start; the change made no
  difference to the balance check on four caves, as the ruins lie 26 tiles and more from the start. Inside, it is seen only by one eye in one of the
  house's arrow slits (`drawEyesInWindow` in `render.ts`; a slit is a pixel wide), a different one about every eight
  seconds, blinking like the others, in the doorway where the house has no window; with reduced motion it keeps to one.
  When anyone walks within 10 tiles of the house (`WATCHES_WITHIN`: a party, caravan, newcomer or resident), it
  watches them: the eye goes to the window nearest them and follows them from window to window. Everything else still
  reaches it there: light on the doorstep sends it running, a building in the dark or a caravan draws it out.
  **Brutes** (December 2026): the settlements and cities (not the outposts) have a bigger kind of lurker, two to a
  settlement and three to a city (`BRUTES_IN`), placed in the dark of their site at the start over and above the
  rest: half as big again (12 × 7, a hump, horns, a heavy head carried low and a thick tail, wider glowing eyes, a
  slower gait; `bruteRows` in render.ts), a deeper, longer growl. They do twice the harm (`harmOf`): they gnaw a
  building down and eat potatoes twice as fast, and a caravan they strike loses 68 % of its health and 60 % of its
  goods. But they never leave their site (`lurker.home`, an index into `world.ruinSites`; `mayGo`, `within`): not to
  raid, hunt a lost party, stalk or strike a caravan, or flee the light; at its edge (one tile past the site, where it
  was cut wider) they stop and wait, and none is sent after a party lost outside it. So a ruined city is dangerous
  ground, and a camp outside it is safe from them. In a test with a dead fire just inside and just outside each site,
  on three caves over ten minutes, no brute stood outside its site once and every fire inside fell; the balance check
  came out the same on four caves. They rest in the ruins like the others. Saves keep `home` with the lurker
  (`SAVE_VERSION` 18).
- **Caravan raids** (`lurkers.ts`, December 2026): a caravan travelling over ground not lit 0.2 by fires and vents
  (`placeLitAt`; its own lantern doesn't count) draws lurkers within 14 steps of it (`STALKS_WITHIN`): they stalk it
  through the dark, keeping out of its lantern, a little faster than it walks. Once three or more stalkers are within
  6 tiles of it (`PACK`, `PACK_CLOSE`), they all charge (`strike`, snarling), through its light; the first to reach
  it strikes, and every charger within 12 tiles runs off and leaves caravans alone for 60–120 s (`CALM_SECONDS`).
  A charge that hasn't reached it in 8 s gives up. A strike takes 34 % of its health (`STRIKE_HARM`; 25 % until the
  rest stops, which made caravans all but safe) and 30 % of
  each kind it set out with (`STRIKE_TAKES`, of `setOutWith`, as far as it still has them), and no pack strikes it
  again for 20 s (`STRUCK_GAP`). At no health it is gone, with its goods. It heals in a camp's or a vent's light like
  a party's lantern refills, two minutes from nothing to full (`HEALS_SECONDS`), and a hurt caravan doesn't set out
  from home until it has healed (`why: 'healing'`), so it dies only of three strikes between two camps. The hint says when a
  caravan is struck (and how much was taken) or lost; its status shows its health.
  **Rest stops** (December 2026): struck down to half its health or less on the way (`REST_BELOW`), a caravan turns
  aside to the nearest lit ground of a camp that is no more than 12 steps of walking out of its way (`REST_DETOUR`:
  the walk there and on to its goal at most that much longer than the walk to its goal; about 13 s more through the
  dark), puts out its lantern there, heals to full and goes on with the leg it broke off (`restStop`, `turnAside`,
  `goOn` in `caravans.ts`; `state: 'resting'`, `rest` names the camp and the leg). It keeps its goods: nothing is
  unloaded at a rest stop. Any camp will do, the one it just left too, when that is still within the detour. Where
  the nearest such camp is the one it is going to, it doesn't turn aside: at the other post it heals before it sets
  out for home, at home as before. If the light it rests in goes out, it goes on as it is. The hint says when a
  caravan turns aside, and its status where it heals and how long it has left.
  The point is to reward way stations and keep the dark threatening, not to make caravans safe: a camp along a long
  route is what keeps its caravans alive. With strikes of 25 % the rest stops made them safe everywhere (no caravan
  lost on routes of 78–106 steps with no camp between), so strikes went up to 34 %: three now kill, and the rest
  stop comes after the second.
  Tuned at the old pace of 0.6 tiles a second (at 0.9 a caravan spends a third less time in the dark, so the numbers below are now high) with a test that runs a caravan for 40 minutes between two camps, replacing it when lost, on four caves, with
  and without a third camp founded about half way: with no camp between, routes of 30–58 steps lost nothing
  (up to four strikes a round trip), 78–82 steps 7 of 30 round trips (0–60 % by cave), 99–106 steps 11 of 25 (0–71
  %); with a camp half way, none on any route. Strikes grow more frequent over a run, as the lurkers along a route
  gather near it. Before the rest stops, with strikes of 25 %, 3–4 of 7–8 round trips were lost on the long routes of
  three of the caves; before the wait for healing and the longer calm (20 s → 60–120 s), 40–83 %.
  Newcomers walking in from the dark or out into it are struck the same way, but it takes a pack of four
  (`NEWCOMER_PACK`), one strike takes them, and within 10 steps of a camp's or vent's light they are left alone
  (`NEWCOMERS_SAFE_WITHIN`, by a field from the place light worked out with the others while anyone walks): the
  lurkers rest about that far out after lurking at the edge, and with a pack of two and no safe ground they took about
  one newcomer in three, nearly all there. (The lurkers' own distance to the light wouldn't do: it counts the
  newcomer's lantern.)
- **Blackdamp** (`blackdamp.ts`, December 2026): the cave's own pressure on the player, growing over a game. A dark
  fog breathes out of fissures in the floor and drowns the light; it is a threat above all to small camps, as more
  fires closer together hold it back. Not the fog over the unknown (`explored.ts`), which is only for the picture.
  **Fissures** (`world.fissures`, `growFissure` and `generateFissures` in `world.ts`): jagged, branching rifts of
  4–9 floor tiles (a line that keeps roughly to one direction, a branch or two of 2–3 tiles), never on soil, a mushroom
  bed, a stalagmite, a vent or anything built; nobody walks or builds on one (`world.rifts`, in `blocked` and
  `roomFor`) and no grass grows there. Three to five at the start, at least 30 tiles from the first fire, 24 apart and 8
  from a vent, from random numbers of their own, so nothing else in the cave moved; each surges first 3–9 minutes in. More open as the game goes on:
  every 10–15 minutes (the first after 10–15), one opens in the dark 10–22 steps of walking from some camp's place
  light, 12 tiles from every other fissure, at most 14 in all (`openFissure`), so the pressure comes to the player;
  its first surge comes 2–5 minutes later. The hint says "A rift has opened in the dark."
  **The damp** (`world.damp`, a density from 0 to 1 per tile, worked out once a second, `spreadDamp`): each fissure
  breathes out a haze, 0.6 at the rift and gone 3 steps out (`HAZE`, `HAZE_REACH`), and now and then a surge: it gathers
  for 25 s (nothing comes out yet; the rift glows brighter and smokes more), swells outward over 60 s, holds 30 s and
  ebbs over 60 s (`surgeOf`). A surge is thick most of the way out and thins at its edge (1.4 × √(1 − d / front),
  capped at 1). How far it reaches grows from 6 steps to 15 over the first hour (`surgeReach`), and the quiet between
  two surges of a fissure shrinks from 6–10 minutes to 3–5. Steps count walking through anything but rock (over water,
  under tents), worked out once per fissure (`spreadOf`); only the tiles some fissure can reach are looked at. The
  density follows what the fissures breathe out at 0.15 a second rising and 0.06 clearing (`RISES`, `CLEARS`), and
  every unit of fire, brazier and vent light on a tile (before the damp drowned any: `holdingLight` in `light.ts`)
  thins it by 0.1 a second (`THINS`): one fire's middle, about 1, barely holds back a surge; two fires overlapping
  do. A camp hears of a surge that can reach within 4 steps of its light when it starts to gather: "Blackdamp is
  rising near Mossnook" (the camp's name).
  **Big camps draw it on** (December 2026, Christof): many fires close together held off any surge, so a big camp
  was safe for good. Now a surge that starts to gather near a camp (lit ground within its reach and the warning's 4
  steps) burning more than 10 fires and braziers (`PUSH_ABOVE`) is pushed by one for each past ten, at most 20
  (`PUSH_MOST`): each reaches 3 % further (`REACH_PER_FIRE`) and rolls in 5 % faster (`RISE_PER_FIRE`, against the
  light's thinning), fixed for that surge in `fissure.surge.push` and worked out again at the next one. Where camps
  meet, the one burning most pushes. Its warning says so: "drawn on by its 16 fires". With a camp 9 steps from a
  fissure at full reach, its fires kept full, on seed 424242 the surge took 69, 73 and 67 lit tiles from camps of
  12, 16 and 20 fires, against 63, 49 and 37 without the push, so a bigger camp no longer loses less; on seed 7 47
  and 54 against 34 and 17; on seed 99 rock kept the surge from reaching further either way.
  **What it does:** where it lies, 0.75 × its density of the summed light is gone (`DAMP_SWALLOWS` in `light.ts`,
  subtracted in `updateTileLight` and `inPlaceLight` and for the picture in `drownFrameLight`), so a tile counts as lit
  for every rule (work, building, growing, range, tents' 0.45, the lurkers' ground, a party's lantern filling) only if
  enough is left. Subtracted rather than scaled, so more fires, closer together, hold it: under a full surge a lone
  fire still lights its middle, but its edge and its tents' light are gone, and the damp rolls in toward the fire.
  Lanterns fail in it (a party's, a caravan's, a newcomer's light falls to nothing where it is 0.4 thick:
  `LANTERN_FAILS_AT`). Fires and braziers burn faster under it, 1 + 3 × density (`smothering`): four times in the
  thickest, and they can go out. The lurkers walk in it, as it is dark to them too.
  Tuned with a test that founds a camp beside a fissure and keeps its fire fed: 6 steps from it, at 37 minutes a
  surge took a lone fire's lit ground from 71 tiles to 44 and its tent's light, and the fire burned 3.5 times as fast;
  with three more fires 5 tiles off, the lit ground went from 276 to 218 tiles, the damp never reached the fires and
  the tent stayed lit. In the balance check every base holds 30 minutes as before; over 60 minutes, one camp of five
  (424242) was lost after 50 minutes, which keeps its camp to the end with the blackdamp switched off.
  **The picture:** the rift is drawn in the static layer (`riftPixels` in `static.ts`: a crack widest in the middle and
  thinning to nothing at the ends, zigzagging a few pixels off the line, a dark raw edge, a deep rift and a seam down
  its middle; on the floor only), and each frame (`drawFissure` in `render.ts`), lighting nothing. Quiet, it is nearly
  still: the seam lies dark, small icy sparks jump off it and fall back (about 0.7 a tile, each every 1.6–4.2 s), a
  few motes of its cold glow drift up off it (0.5 a tile, `MOTES_QUIET`; up to 3 a tile at the height of a surge), and
  every six seconds or so a short flash runs along a stretch of it with a blue halo (`flashOf`: a chance of 0.11 in
  each 0.7 s, lasting 0.38 s). While a surge gathers and is out the seam glows an icy blue with a near-white core,
  breathing faster (5.5 s down to 1.8 s) and brighter as it stirs, with a brighter pulse running along it, a faint
  blue halo here and there along it, and black motes and wisps of smoke rising off its whole length; all of that
  grows with how stirred it is, from nothing when quiet. Until December 2026 a quiet fissure breathed, glowed and
  smoked too, which made the cave busy. Bluer and colder than the mushrooms' cyan, and a line rather than dots. The fog (`drawBlackdamp`, after the people, before the ghosts and
  the unknown's fog) is two layers of slow noise fixed to the cave, drifting at different speeds and directions, over
  the density, so banks of it roll over each other, thick at the core and fraying at the edge; the crests catch a
  little cold grey, so it shows in the dark; blue ripples spread out through it from the rifts (`rippleSources`, `rippleAt`): a wave that
  roughly follows the rift's shape, leaving its edge and widening at about 1.3 tiles a second (each wave its own pace,
  0.7–1.3 times that, and strength) as it fades over 4.4 s, bent by slow noise fixed to the cave, differently for
  each wave, so it runs ahead in one place and lags in another; one with each flash of a quiet fissure and, while a
  surge stirs it (0.3 and more), one at a random moment in each 2.6 s, skipping a quarter of them; they show only
  where the fog is thick enough. Until December 2026 they went at 2.6 tiles a second over 2.6 s, every 1.8 s like a
  clock, and Christof found them too fast. Until December 2026 they were small rings at random places in the fog, which looked like drips. In dithered steps fixed to the cave. Only the samples and
  screen rows near tiles with damp are worked: a frame with a full surge on screen took the same 13–14 ms, and the
  stress check's frames stayed at 15–16 ms. With reduced motion the fog stands still, doesn't ripple and the seam
  doesn't breathe, spark, flash, shed motes or smoke. Hovering a fissure says what it is doing (quiet, gathering, surging and how far, ebbing),
  hovering ground under the damp how thick it is, and a fire or brazier under it how much faster it burns.
- **Sound** (`sound.ts`): the cave is the one place on the site with sound, on by default (browsers start it
  only with the first click or key); M or Settings in the menu turns it off, remembered in
  `localStorage`, and it stops in a hidden tab. All made in code with the Web Audio API from two seconds of
  noise and a few oscillators, no files. Placed by where things are on screen: louder near the middle of the
  view, fading out just past its edge, panned left or right. Fires: a soft hiss, a low roar and random pops,
  as loud as the fires in hearing burn (`fireStrength`), summed and saturating, so a dying fire is heard
  growing quiet and ten fires aren't ten times as loud. Lurkers: a growl (a sawtooth voice with wavering
  pitch, throbbing at about 30 Hz for roughness, through two mouth-like resonances, with breath), half the
  time when one settles at the edge of the light and when one sets off after a lost party, at most one every
  4–9 s. Going for a building it snarls instead (`snarl`, December 2026): shorter and higher, at full loudness at
  once, the pitch jerking up and falling, a faster rattle in the throat, brighter resonances and breath hissing
  through the teeth. While it gnaws it strikes the building about once a second (in cave time, so nothing is heard
  while paused): a hollow knock with a crack and a thud on wood, a dull ringing clang on iron (brazier, forge), and
  now and then another snarl; eating potatoes isn't heard. A building brought down plays one of three crashes at
  random (`destroy` in `lurkers.ts` notes it in `world.fallen`, which the sound takes each frame, as the simulation
  runs in Node without it): timber giving way (splintering cracks, faster and faster, a heavy fall and pieces
  bouncing), folding up (a long rip that catches as it falls in pitch, poles clattering, a soft thump), or caving
  in (a low rumble swelling, a crash, rubble rattling down for a second and a half, settling dust); iron rings in
  each. A caravan struck by a pack: a snarl as the pack charges, then blows (knock, thud, knock); a caravan brought
  down folds up like a tent; someone taken on the way, a snarl and a thud. People coming and going make no sound.
  Fissures (December 2026): a very low hum of three tones that don't fit each other (38, 53.7 and 79 Hz, low-passed),
  breathing in and out about every five and a half seconds; while a fissure gathers and surges, a long hollow exhale
  of noise through a slowly moving band, and a faint shimmer of four high tones that are no harmonics of anything. No
  voices. As loud as the fissures in hearing are stirred up, placed like the fires.
  The ruins (December 2026, `buildRuins`): a low drone near them, two tones a beat apart (44 and 44.7 Hz, a fifth
  above faintly) throbbing slowly against each other, and air moving through empty halls, noise in a narrow band that
  wanders; at a hall a deeper drone under it, 27.5 and 41.2 Hz on triangle waves, whose overtones carry it on small
  speakers. As loud as the ruins in hearing are big (a hall counts 1, a tower 0.6, a house 0.25, a stretch of wall
  0.05), placed like the fires; kept apart from the fissures' tones. Recorded at the great hall of seed 424242 it
  is twice as loud as from the edge of the map, the 27.5 Hz tone the strongest. A fire inside a ruin's walls is heard
  muffled through them: the crackle's lowpass closes from 12 kHz to 700 Hz with the share of what is heard that
  burns inside, 40 % quieter, with fewer pops.
  The story's drum (`playDrum`, December 2026): a big skin struck once, three membrane modes (58 Hz and two
  inharmonic ones above it) sagging in pitch as they ring, a felted beater and a puff of air from the body, heard dry
  and through a convolver whose seven-second answer is made in code (`vastCave`: noise dying away and darkening, after
  a pause the size of the hall, with a few late echoes off far walls, slightly different left and right). It goes past
  `master`, straight into the limiter, so hushing the cave doesn't hush it. Peaks about 0.7 at the output.
  Building: a thud with dust; a tent's cloth flaps twice, a fire catches with a rising whoosh;
  removing scrapes and thuds softly. It has its own random numbers, so the seeded snapshots stay the same.
  Sounds are checked by recording the page's output in Playwright (a tap on the destination) and looking at
  a spectrogram; how they sound in the end is a matter for ears.
- **Saving** (`save.ts`, not yet reachable in the game): `saveGame(extra)` turns the game into a plain object for
  JSON, `loadGame(saved)` puts it back and returns `extra` (for what belongs with a game but isn't the world's, like
  the camera). The cave follows from the seed (rock, heights, mushroom beds, soil, vents, ore and coal), so a save
  holds only what changes: the clock, the simulation's random state (`seededRandom` can give and take its state),
  the grass (base64 of the typed arrays), each mushroom bed's green and stalks, the shore fungus on each shore tile, the objects in their order (with
  their settlement, a campground's beds, what a stockpile, mine or forge holds), the people (a person's bed as its
  index), the exploration parties, the caravans (routes, goods, health), the newcomers and when the next is due,
  the lurkers (their calm included), the fissures (new ones open during a game) with when the next opens, the
  blackdamp on every tile, the camps' names, the tally and what has been seen; about 390 KB, nearly all of it grass and blackdamp. Derived
  things (occupancy, light, ranges, the lurkers' fields, the static layer) are worked out again. A save names its
  format (`dark-cave`) and version (`SAVE_VERSION`, 21 since a surge's push; 20 brought the forge's `coal` and `vent`, 19 the protagonist and
  the opening, which are saved as they are). Since December 2026 only a save of the current version loads:
  saves aren't kept anywhere yet, so a change to the state raises `SAVE_VERSION` without steps to bring older saves
  up to date (until then there were such steps, from version 1 to 11). A save that isn't one, is of another
  version, or is for another cave size is refused before anything is touched ("This game was saved by an older
  version, which this one can't read."). The lurkers work out their fields on a clock of cave time (every 2 s, half a
  second off the grass's whole seconds, so the two don't add up in one step) so a loaded game goes on step for step
  like the one saved.
- **Cursor:** a little wooden stick over the cave, its whittled tip the hotspot; drawn in `hud.ts` at two sizes
  (`image-set`, sharp on high-density screens) and handed to the stylesheet as `--stick-cursor`.
- Camera: drag with the mouse, or arrow keys / WASD.
- The seed is in the address (`/cave/?seed=424242`), so a cave can be reloaded or shared.

## Lore and three paths (working hypothesis)

Christof's working hypothesis of the plot, from a discussion in December 2026, kept here so later sessions start from
it. Nothing of it is in the game's text yet: the ruins' hints carry it without saying it (see Ruins, Hints). Read it
as a direction, not a spec. It has two layers: what happened, which only the designers know and the game never
states, and what the player sees and chooses.

**What happened (never told in the game).**
- The dwarves opened a portal to another plane of existence and drew the power of magic from it. The only way to draw
  on that magic was ritual sacrifice. Why it demanded ever more is left open. In the end they made a sacrifice so
  horrific that it dragged a part of the being on the other side into this world. The sacrifice is never named, not
  even here: what is left unsaid is worse than any act. The sealed pit before the great hall is the portal, shut by
  the dwarves (see Ruins, Hints).
- The being on the other side wants to be left alone. There is no enemy over there: the dwarves were the aggressors.
- The fragment here is the blackdamp. More an animal than a mind: it has no voice and sends no messages. It hates
  magic, which tore it here; light thins it (`THINS`) because it isn't of this world. It wants to go home. The
  existing rules can be read as its straining: surges that grow over a game, new rifts opening.
- The dwarves' last stronghold fell to it (the opening story's "dark that rose from below"). The bricked doors are
  perhaps dwarves walling in their own who were changed.
- **The humans are caught in the middle.** That is why the people are drawn as humans. Perhaps they were the dwarves'
  workers, or, darker, the stock kept for the sacrifices, and the survivors wandering the caverns are the escaped
  victims and their children. The surface is half a myth to them.
- The lurkers' red eyes hint that they were once people the fragment changed, and the brutes what is left of the
  dwarves. Never stated.

**Never confirmed.** The game shows pieces only: the pit, the bricked doors, the headless statues, the red eyes, the
surges growing. A player who thinks hard can get close but never be sure. The pit stays a little unknowable.

**The paths are beliefs, not facts.** Each is a reading of what the dark is, and the game confirms none: fire takes
it for weather, a hazard to push back; magic for an enemy to master; symbiosis for something alive that can be lived
with.

**Three paths**, three answers to the question the game keeps asking, what to do about the dark, each changing the
relationship to light (the core idea), each a tech tree that unlocks infrastructure and roles (see How it plays; the
protagonist below is the narrow exception). Salvage from the ruins would be the shared way in. **The darker the path,
the easier it plays**, so the temptation is felt, not told: magic is the strongest, symbiosis the most comfortable,
fire the hardest. The only ending that is good for the humans is the hard way, clinging to the light, which is the
core mechanic itself.

- **Fire and technology: push the dark back.** The hard, honest path and the one the game has now: braziers, coal,
  iron and the forge are its first steps; further ones could be better lamps, mirrors and lenses, light that lasts
  longer. No power from elsewhere, no bargain: coal, iron, people and supply lines. The damp doesn't hate it; people
  are only in its way, and it in theirs. Its enemy stays the lurkers. Looks: warm, square, wood and iron, bright pools
  of light with hard edges.
- **Dark magic and ritual: master the dark.** The dwarves' road, repeated, every ritual a new trespass. Power without
  light (holding ground, keeping lurkers off, burning the fissures' power), fed by sacrifice. Its enemy is the cave
  striking back: every ritual draws surges, fissures open near it, the brutes and in the end the pit stir. Looks:
  angular and geometric, the dwarves' hexagons and slits, cold blue with an accent of its own that nothing else uses (a
  sickly violet, not in the palette yet), hard, concentrated light with a ring of shadow round it, as if it drew the
  light in; stillness, then jerks. A magic camp hardens over a game toward the look of the ruins.
- **Dark symbiosis: live with the dark.** To those on it, it feels like an understanding with the blackdamp: the
  people learn to live in it and to see in the dark. In truth it is possession: the fragment uses the protagonist's mind as a tool to get home,
  and the player is never sure whether they choose or are steered. The people who follow are changed until they are no
  longer human. The existing rules turned round: the damp is the territory (where it lies thick is the range, as light
  is now) and the defence (lanterns already fail in it, `LANTERN_FAILS_AT`), the fissures are what a camp settles round,
  a surge is the territory growing, and light is the problem (in it the people stop working and withdraw). The lurkers
  tolerate such a camp. Its enemy is the survivors of the light, who fear the people in the fog, and are not wrong;
  most of the lurkers' logic (stalking, waiting at the edge, striking in packs) could serve them with light and dark
  swapped. Looks: grown and round, hardly any light, faint cyan-green threads and dots in the floor; the damp the same
  blue but calmer, slow even pulses, no flashes. **Toward the end the followers' eyes turn red**, the lurkers' red:
  first a faint warm glint in the dark, then dim red, at last full red, the protagonist's own last. In the dark only
  eyes show, so the player can no longer tell their people from the lurkers. Nothing says what it means; the hover
  text stays as it was. Seen through a "dark vision" inside the damp: no warm light, cold faint shapes, the outsiders'
  lanterns blinding. A symbiosis camp all but vanishes into the cave.

**One rule for the damp:** it reacts to what the player does. Fire pushes it back a little, magic provokes it, symbiosis
calms it. Its surges, their reach and where new fissures open would follow from one value, how disturbed it is. Few,
predictable rules (see How it plays).

**How the paths should differ to the eye,** in this order of strength: shape (grown against cut against built),
how the light behaves (soft and spread, hard with a shadow ring, warm pools), movement (slow growth, stillness and
jerks, flicker), colour (the fungus's cyan-green `#5fe0cf`, never the interface's turquoise; the fissures' blue toward
white with a violet accent; the fires' amber), and over a whole game what becomes of the camp (overgrown, hardened,
as now). The people could take on the look of their path.

**Three endings.** Each is a triumph seen from inside, with its cost underneath, and one image that undercuts it a
little. The game never judges and never says "you chose wrong"; the player sees what became of their people. Every
ending is complete and worth seeing, a tragedy rather than a fail screen. The directions: up, shut, down.
- **Fire: "We made it home."** Back to the surface. It could begin with a thin shaft of daylight found deep in the
  cave (see Ideas for next steps); the way up might be one the dwarves sealed, through the city's gate or the great
  hall. It tests what the path depends on: a lit road from the camps to the way out, held long enough to bring the
  people up. Infrastructure, not a cutscene. The cost: the wound below is left open. The last scene: caravans of
  humans come out into a lush forest, in a palette the player has never seen (daylight green, sky, sun-warm instead of
  fire-warm). Dusk takes it away step by step until the screen is back in the game's own colours. Night falls, red
  eyes glint from the underbrush, and they light a fire: a party alone in the dark again, as the story began, but
  under stars. Wolves, lurkers that followed, or a dark that was never only the cave's: not said. Fire never ends the
  dark, it holds it back. Hopeful, not naive.
- **Magic: "The cave is ours."** The player seals the rifts, the pit last, and succeeds where the dwarves failed:
  humans, once their workers or worse, rule where their masters fell. The cost: the sacrifices, the settlements raided
  for them, and a being that only wanted to be left alone forced shut a second time. The wound is held shut with iron,
  not healed; the dwarves' seal held too, for a while. The last image: new statues in the stronghold, of the new
  rulers, standing whole, with their heads. Everyone has walked past rows of headless ones.
- **Symbiosis: "The damp is gone."** Tragic and bleak, not a reconciliation. The fragment, through the protagonist, goes home,
  and the portal is shut and scarred over. The protagonist and those who followed go with it, or after it, to an
  uncertain fate, never shown. Left behind are the humans who turned away, stranded in the cave: no blackdamp any
  more, but they haven't found the way out, and there is only the plain, forlorn dark. The dwarves are gone. The last image: red eyes walking
  into the rift, the screen black; then the dwarves' ruins with all the blue gone (no seams, no fog, no glowing
  fungus, no red eyes), standing in a dark that is only dark, and silence. No fire of the player's anywhere.
- **The dilemma:** fire brings the humans home and leaves the wound open; symbiosis closes the wound and leaves the
  humans stranded and the player's own people lost; magic is a victory that makes the player the dwarves. Magic is
  easy and evil, symbiosis comfortable, tragic and bleak, fire hard and good.
- **The long middle is the game.** The endings give it a direction, not a replacement. Each is built from what the
  player already does (lit roads and supply lines, calmed ground and followers, a stronghold and its raids), with no
  end-game minigame. The goal shows early (a shaft of daylight, the pit, a rift that is somehow different) and takes
  most of a game to reach. It waits and doesn't push: a player who only wants to keep building can. Every feature is
  still judged by whether it makes the colony more interesting to run. The places the endings need (a shaft or a
  sealed stair, the pit or one special rift) would come from the seed like the ruins, far from the start.

**A protagonist (being considered, not decided; a first prototype without powers exists, see Protagonist and
opening).** A character the player controls, who carries the story. Their
weight is access, not strength: only they can talk to certain people, make certain choices and learn certain things.
The colony stays the core of the game, and the protagonist gives it meaning.

- **The party leader.** The protagonist is the party: they take a few people out and say "start camp here". Walking
  first. Fast travel only if the walking becomes a chore, perhaps along lit ground.
- **Very hard to kill, but their death ends the game.** That makes them careful and leaves the risky, slow work to the
  colony.
- **The protagonist opens, the colony holds.** They find places, start camps and talk to people. Keeping places lit,
  fed and defended stays with the colony. They don't gather, carry or build. If a camp needs them present to survive,
  the balance has tipped. The test is attention: there should be long stretches where the right move is to leave them
  at a camp and work on the economy. This is the one exception to "no actions by hand" (see How it plays), and it
  should stay narrow.
- **The choice is made through people, not a menu.** Each path has a character who opens it, met in the world: a dwarf
  survivor who knows the old rites (magic), someone who lived in the damp and came back changed (symbiosis), a smith
  or engineer who keeps the fires going (fire and technology). Who the player trusts is how they choose. Short scenes,
  a few lines each, a handful of characters, each wanting something of their own from the protagonist: not a dialogue
  system.
- **A want of their own.** The protagonist still needs a person behind the role: who they were before, what they want
  beyond survival (for example, that their parents told them of the sky, which ties into the fire ending).
- **Each path has its own loss.**
  - **Symbiosis: the camps turn on you.** Choosing it splits the colony. Only some people follow the protagonist into
    the damp; the rest become the hostile survivors of the light. They know the player's roads and fires. The split is
    announced first (muttering, the damp creeping closer), then decided once by the protagonist, with no way back.
    Each camp decides on its own, by how long it has lived near the dark, how well fed it is and how close the damp
    is, so earlier play shapes who follows. Afterwards the game is almost a different one (hiding, leading, maybe
    raiding), perhaps only as this path's late game, with the early game the same for everyone. The possession shows
    only in small things: the view in the dark growing colder, the protagonist's lines growing shorter and stranger,
    the HUD's warm colours fading, the eyes. Nothing is stated.
  - **Magic: one settlement is kept.** The protagonist turns one settlement to their side; the others turn away
    because of what is done there. Unlike the symbiosis split, the player decides this, and the blame is theirs.
    Sacrificing their own people shrinks the stronghold, a slow trap, so the people come from outside: raids on the
    settlements that turned away. The stronghold preys on its former friends. Shown indirectly, as the rest of the
    game is: a small figure walks into the pit's light, a cold flash, one fewer person. No gore. The power should be
    strong enough to tempt. It escalates: every seal makes the remaining rifts surge harder (the one value, how
    disturbed the damp is), and bigger and later seals cost more sacrifices. The ruins warn about this path the whole
    game.
  - **Fire and technology:** quieter. Nothing dramatic is lost, but the path is bound to the economy: if the supply
    lines fail, so does it.
- **Powers, if any, come later and stay few.** Ideas so far, at most one per path to start: magic, the protagonist
  casts (costs disturbance); symbiosis, a pack of lurkers follows them (costs light: the pack scatters in it); fire,
  the protagonist carries light where there is none, such as flares or a lamp's flash (costs goods). All three prices
  are paid by the colony.
- **Order, if pursued:** first the protagonist without powers (leads parties, walks, can die), played until it's
  clear the colony still matters; then the characters and the choice; powers last, and only if the game asks for them.

**Open questions**
- Is the choice final (one path per game, the deeper steps of the others shut), or mixed? Per game is clearer.
- When does it come? Probably after the first ruin is found and salvaged, so magic is offered once the player has seen
  what it did. A moment of text like the opening story when it is chosen.
- How does a symbiosis camp grow, beyond those who followed? People taken from the dark, or changed by it?
- The lurkers: the fragment's creatures (then they vanish in the symbiosis ending and leave a symbiosis camp alone),
  or a party of their own?
- Familiar bones, to keep in mind: dwarves who dug too deep (Moria), three endings shaped like destroy, control and
  synthesis (Mass Effect 3, criticised as a menu at the end). The cure for both is the specific and the played: the
  endings built from the middle, the humans' story, the images.
- Scope: symbiosis is a second rule set (territory, threat and picture), by far the largest. A suggested order:
  salvage, the fire tree, the magic tree, then symbiosis after a design of its own.

## Checking changes

`tools/check.ts` (Node and Playwright, run from `cave/`, `node tools/check.ts <command>` or `npm run check -- <command>`;
the checks that open the page start Vite's dev server on a free port and import the game's modules in the page from
`/cave/src/`; those in Node import them from `src/`):

- Every check that opens the page presses Enter to get past the start screen, then Space to get past the story;
  the snapshot check seeds its fake `Math.random` again at the Enter, so the game draws the same numbers whatever
  the start screen's cave used (Space, not a second Enter, as Enter reseeds it).
- `node tools/check.ts snapshots <dir>` plays a fixed scenario on seed 424242 (build fires and tents,
  wait 40 s, remove a fire, pan) on Playwright's fake clock with a seeded `Math.random`, and saves the canvas
  at its own size (700 × 425 in the check's 1400 × 850 window) after each step. The game starts with an
  exploration party, so the scenario first lets the three survivors join the protagonist where they stand (skipping
  the opening), then presses Enter to found the camp (`1-founded`, with the box to name it), then
  Enter again to keep the name offered. The same code always gives the same pixels.
- `node tools/check.ts compare <dirA> <dirB>` counts differing pixels. A refactor that should change
  nothing must come out identical: take snapshots before and after.
- `node tools/check.ts balance [field] [minutes] [seed ...]` runs the simulation alone in Node (no browser, no
  frames: ten caves × 30 minutes in about 28 s on the cave of 168 × 168, mostly the lurkers' fields) from each cave's starting base, with nothing built, and reports
  the beds in reach and their yield, the fire's fuel, the stock, and where the stalks went (`world.tally`:
  harvested, burned, wasted by overfilling, stored, fetched, carried inside), and the food: potatoes dug and eaten,
  and the people: living there at the end, came, left, taken on the way, and when the camp was empty (until
  December 2026, when the tent was abandoned), and what the lurkers ate and brought down. With `field`, the check first adds one field where the light is best within
  the tent's range, without closing a passage (a lit-tile count from beside the tent may only drop by the field).
  The results below are from the cave of 56 × 56. First result (10 seeds, 30 minutes, 10 % per stalk): caves whose base lights 2–3 beds (4–9 stalks a minute)
  keep the fire between 0.7 and 1.0 and end with 4–15 stalks; one bed of 1.6–1.9 a minute dies after 9–12
  minutes, a bed of 2.9 holds; 3 of 10 bases light no bed and die after about 6 minutes. Where there is a
  surplus, 30–40 % of the harvest is wasted overfilling fires, and stored and fetched are about equal: workers
  carry the same stalks in and out of the pile.
  Feeding only what fits (December 2026, cave of 168 × 168, with a field): nothing is wasted any more (6–39
  stalks a cave before), fires burn 74 stalks in 30 minutes instead of about 100, and the base with one bed
  (424242, 3.1 a minute), whose fire went out after 24.5 minutes, keeps it to the end. The rest end with a full
  stockpile of stalks, as before.
  Soil (December 2026): the check's field now goes on soil, and never where it would cut the tent's walk so
  that a stockpile fell out of range (on one cave the brightest soil did, the tent never ate, and the
  lurkers got the potatoes). With that, all ten bases hold 30 minutes with one field, everyone fed.
  Larger, fewer plots (December 2026): soil is no longer promised at the start, so the check moves the first fire
  before it builds, as a player leads the party: to open ground by mushroom beds with room for two fields on soil
  within 3.5 tiles, the nearest such spot to the start (`fireBySoil`). All ten bases hold 30 minutes, everyone fed;
  two light only one bed (3.3–3.4 stalks a minute) and keep their fire at 0.8.
  With food (10 seeds, 30 minutes): left alone, every tent is abandoned after 19 minutes (15 potatoes, then
  three hungry minutes). With one field, tents whose fire lasts are fed (24–36 potatoes dug, 30 eaten); where the
  fire dies, the crop withers with it and the tent is abandoned after 23–27 minutes. The first check placed the
  field in the brightest spot and so sealed off a stockpile and a bed beside the fire: placement matters.
- `node tools/check.ts stress [size]` builds a cave of 168 × 168 (or `size`; it was three times the
  game's cave when it was written, and is the game's size now) with a grown colony
  (`tools/colony.ts`: 27 fires each with a starting base, a field per tent, about 80 people; fires are topped up
  once low, so they keep shrinking below half as in play) and 40 stand-ins for hostiles, which don't exist yet:
  half search their own way to a random tile every 3 s (A*), half follow a shared flow field to the light. It
  reports simulation step times in Node over ten minutes, then in the browser the static layer's build and
  redraw times and how often redraws are asked for, and frame times. The cave's size is a constant
  (`MAP`); the check rewrites that line in the world.ts it serves (a Vite plugin) or copies, so the game has no test hook.
  Before and after the fixes it led to (168 × 168): the step's median 0.42 → 0.18 ms and 99th percentile
  3.7 → 1.6 ms; hostile searches 3.2 → 0.15 ms median, 56 → 11 ms at worst; a static rebuild about once a
  second at 130–150 ms became a redraw of 0.8 ms, and the slowest frame went from 153 to 17 ms. With a fire
  on every fourth tile of that cave, a frame took 58 ms and now takes 27 ms (light only for what is on
  screen). On the cave of 56 × 56 nothing got slower.
- `node tools/check.ts roundtrip` saves five games (with the protagonist sent off into the dark and the opening laid
  out) after 4 minutes, plays each on for 4 more, then plays
  another cave, loads the save and plays the same 4 minutes: both must end the same, down to every number (they
  do, a lost base included; leaving out the random state is caught). Each game also sends an exploration party into
  the dark, whose lantern goes out as the game is saved, so the lurkers hunt it across the save, and founds a second camp about
  30 tiles away, named, with a trading post in each, with routes both ways for goods the camps have beyond their reserve, so
  the caravans carry goods across it, and an empty campground in the first camp, turned, so newcomers come (none happened
  to be walking at the save on the five caves; a scratch test with one walking came out the same). On loading, the lurkers' fields are
  worked out from the loaded state at once (`refreshFields`): left to the next step, a caravan's lantern had moved on
  and one cave of five came out different. Also checks that broken, newer and
  wrong-size saves are refused and leave the world alone.
- `node tools/check.ts performance` measures render time with one fire and with a fire on every fourth
  tile (placed directly, as the build tools only work in the light), and checks that there is exactly one
  animation loop after hiding and showing the tab.

## Known limitations

- Sound: nothing is heard when someone comes or leaves, and no sound marks people working. The growl is synthetic and may need tuning by ear.
- Shadows ignore height beyond "tall or not": the top of a tall rock behind another is as dark as the floor
  behind it, and a rock's face toward the camera is lit by a fire behind the rock.
- Lurkers can't be fought, don't die, and nobody repairs what they gnaw: light is the only defence. Soldiers and
  a guard post (roles) are the next step; a second species drawn to light could follow.
- Lurkers don't harm people at work: people go home in the dark anyway. They take newcomers on the way, and those
  asleep in a campground they bring down.
- Blackdamp: fissures lie on the floor only (the design had them run up rock faces too), the fog reads its density
  as if everything lay flat (a rock face takes its own tile's, which is none), and its pace is tuned by one test camp
  and the balance check, not by play.
- Not tuned beyond one bed per fire (plan step 5). A bed's pace can't be seen; only its size can be counted.
- Stalks someone carries go inside with them, and are gone.
- People carrying potatoes with no stockpile for potatoes in range that has room keep carrying them and wander.
- Campgrounds eat without anyone carrying food to them.
- A campground whose door opens into a pocket closed off by other buildings gets no newcomers, and nothing says why.
- A stockpile in a one-tile passage blocks it: workers can't get past, and beds behind it can't be harvested.
  Nothing warns about that yet.
- Walls are only cut down when they stand directly in front of floor; taller ones further forward still hide
  floor, which the rock thinning out around what is behind it works around. Behind two rocks one sees through both
  to what lies behind the first.

## Ideas for next steps

- Light sources with character: torches (cheap, burn out), glowworm colonies (living, need feeding),
  crystals that redirect light, shafts from the surface that move with the time of day.
- Creatures that treat light differently: most flee it, some are drawn to it, some eat lamps.
- Plants with different needs: grain in strong light, fungus in the half-dark, some only in total darkness.
- Keep it calm to look at: few things on screen at once.
