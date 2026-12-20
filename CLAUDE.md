# christof-schramm.net

Christof's personal homepage: a static site in `site/`, deployed to https://christof-schramm.net.
This repository is public, so nothing private or work-related goes in here (see "Content and privacy").

## Workflow

- Commit straight to `master`. No pull requests unless asked for.
- Every push to `master` deploys: `.github/workflows/deploy.yml` type-checks and builds the cave game into `site/cave/`, then
  mirrors `site/` to the web host over SFTP (lftp with `--delete`, so files removed here disappear from the server too).
- Check a deploy with `gh api repos/schrammc/homepage/actions/runs?per_page=1`.
- One commit per change, with a message that says what changed and why.
- When asked for feedback on wording or design, give the feedback first and wait; don't commit it unasked.

## Preview and testing

```sh
python3 -m http.server --directory site 8000
```

The cave game has its own dev server (`cd cave && npm install && npm run dev`, then `/cave/`); the static server
above only shows it after `npm run build` in `cave/`.

Before committing a visual change, look at it: Playwright screenshots at a desktop size (e.g. 1400 × 850)
and a phone size (390 × 844), and check the console for errors. For animations, also check that there
is exactly one animation loop, including after switching tabs back and forth.

## Structure

- `site/index.html` – the homepage: hero with a dot-grid background and a typing subtitle, about me,
  resume (older roles in a collapsible), publications, footer with the ensō.
- `site/haiku/` – hidden haiku pages, reached only by clicking the ensō in the footer.
  `/haiku/` redirects to a random poem; each poem has its own page and scene.
- `cave/` – a hidden game, Dark Cave, served at `/cave/`. Its own project, soon to move into its own repository
  under its own domain: a Vite project with its page, sources in `src/`, checks in `tools/` and notes in
  `cave/CLAUDE.md`. The deploy builds it into `site/cave/`, which is not in git (`.gitignore`). Nothing outside
  `cave/` uses it and it uses nothing outside (it has its own copy of the favicon), so it can be removed in one go
  (the folder, the build step in the deploy workflow, the line in `.gitignore`).
- `site/legal/`, `site/privacy/` – imprint and privacy policy (German law requires them).
- `site/css/`, `site/js/` – one stylesheet and script per page or feature, no shared framework.
- `site/fonts/` – self-hosted fonts (Poppins, Cormorant Garamond). Don't load fonts from Google or other third parties.
- `site/static/img/` – favicon, icons, the ensō, the Open Graph image.
- `site/.htaccess` – `ErrorDocument 404`, and `Cache-Control: no-cache` for HTML.

## Conventions

- No build step, no npm dependencies, no frameworks. Plain HTML, CSS and ES modules. The cave game (`cave/`) is
  the exception: TypeScript with a build (Vite) and its own conventions in `cave/CLAUDE.md`.
- Reference stylesheets and scripts as `/css/name.css?v=ASSET_VERSION`; the deploy replaces `ASSET_VERSION`
  with the commit hash, so browsers never keep stale files. Modules import each other the same way
  (`./world.js?v=ASSET_VERSION`); always with the same suffix, or the browser loads a module twice.
- Names are written out in full: `fireflies`, `buildStatic`, `TENT_LENGTH`, not `ff`, `bs`, `TL`.
- Comments explain why, not what.
- Hidden pages carry `<meta name="robots" content="noindex">` and are not linked from anywhere except where
  stated (the ensō leads to `/haiku/`; `/cave/` is linked from nowhere).

## Design

- Mood: smooth, professional, modern, a technologist's site, with subtle details that breathe
  (the dot grid, the pulsing dot on the current job, the ensō). Calm over flashy.
- Dark background, accent `#5CC8CC`. Body text in Poppins, left-aligned below 1000 px and justified above.
- **Never add sound**, with one exception: the cave game (`cave/`) has sound, on by default.
  Everywhere else on the site: no sound effects, no audio that plays unprompted.
- Respect `prefers-reduced-motion`, pause animations in hidden tabs, cap canvas animations at 30 fps.
- Pixel art (haiku scenes, cave) is drawn at low resolution and scaled up with `image-rendering: pixelated`.
  Snap camera and sprite positions to whole pixels together, or sprites jitter. Ordered (Bayer) dithering
  for gradients and light. Anchor dither and noise patterns to world coordinates, not the screen, in
  anything that scrolls.

## Content and privacy

- Don't name the current employer anywhere on the site. The current role reads
  "Lead Software Engineer – Quantitative investment firm, Munich".
- No work code or anything from work, ever. Work code is confidential and is never put into this repository
  or any cloud tool.
- The postal address appears only on the imprint; `robots.txt` disallows `/legal` and `/privacy`.

## Haiku pages

- They are Christof's writing outlet and mostly for himself. The poem comes first, the scene serves it.
- Only his own poems. Don't use other people's translations unless they're clearly public domain or openly licensed.
- One full-screen scene per poem, the poem revealed letter by letter in Cormorant Garamond (`haiku-reveal.js`,
  lines in `data-lines` separated by `|`), no visible cursor, no italics.
- Scenes share one pixel-art language (see the snow page, `/haiku/in-golden-streetlight/` with `haiku-snow-scene.js`),
  phone-first.
  Each season is a kigo; the summer poem (`/haiku/under-a-far-moon/`) may be redone as a pixel scene to match.
