# Flopyard

A 3D ragdoll test yard for the browser, drawn with [Three.js](https://threejs.org) and moved by its own joint solver. Grab, fling and blast blocky test dummies to finish 20 tasks, each before its clock runs out. The finished site is in `dist/`: one HTML page, its cover, its icon and the level files.

## How to play

1. Pick a level and press Start.
2. The card at the top left names one task and a tool that works for it. Finish it before the bar runs out.
3. Quick finishes and streaks score more. A missed task costs a strike and ends the streak.
4. Finish the last task to win. The round is lost when the strikes run out or hostile dummies knock you out.

Tasks get harder, clocks get shorter and the dummies turn on each other, then on you. The best score for each level stays in the browser.

**Play freely** opens the yard with no tasks and no way to lose. There you choose the map (Testing arena or City block) and the dummies' mood (Calm, Brawl or Hostile) yourself.

## Controls

| Action | Keyboard and mouse | Touch |
| --- | --- | --- |
| Walk | W A S D or arrow keys | Left stick |
| Sprint | Shift | Push the stick all the way |
| Look | Mouse (click the yard to hold the pointer) | Drag anywhere on the yard |
| Use the tool | Left click. Hold it to carry with the grab gun | Grab or Fire button |
| Fling what the grab gun holds, or push with it when it is empty | F or right click | Fling button |
| Set off charges | G | Detonate button |
| Jump | Space | Jump button |
| Choose a tool | 1 to 6, or the wheel | Tap the tool bar |
| Menu and pause | Esc or Tab | Menu button |
| Mute | M, or the speaker button | Speaker button |

Tools: 1 grab gun, 2 sledgehammer, 3 pistol, 4 shotgun, 5 sticky charge, 6 spawn a dummy.

A device with both a mouse and a touch screen can use both in the same round. Whatever was pressed last decides which controls the hints name.

The menu holds restart, leave, the gore slider, slow motion, map, dummy mood, spawn 5 and clear.

### Gore

The slider has Off, Low and Full. It starts at **Off**, where dummies lose white foam stuffing, because the game has to suit all ages. Low and Full add red paint: spray, splats, pools and red caps with pale pegs where a limb came off. Moving back to Off removes all of it at once, also what is still in the air.

## Install, preview and rebuild

You need [Node.js](https://nodejs.org) 22.18 or newer. `npm ci` downloads four pinned packages and what they need: Three.js, which is bundled into the page, and esbuild, TypeScript and the Three.js types, which are only used while building. The finished page loads nothing from other sites.

```sh
npm ci            # installs the pinned packages
npm run preview   # serves dist/ at http://127.0.0.1:4173
npm run build     # rebuilds dist/ from the source
npm test          # level checks and physics checks
npm run bot -- main-street   # a scripted player plays a level without a screen
npm run typecheck # checks the types
```

`dist/` uses relative addresses only, so it works from any folder of any static host. Open it through a server: a page opened straight from disk may not read the level files.

If the game sits in a frame with the `sandbox` attribute, include `allow-same-origin` and `allow-pointer-lock`. Without the first, the browser needs permission from the host to read levels, and best scores are not kept. Without the second, the mouse steers without being held.

## Add a level

Levels are plain data. [LEVELS.md](LEVELS.md) explains every field and has a complete example.

```sh
node tools/validate-level.mjs levels/my-level.json   # needs Node only, no packages
```

It prints `ok`, or names the problem and exits with 1. Then add one entry to `levels/index.json`. The game runs the same checks and skips a level that fails them.

## Where things are

| Path | What it holds |
| --- | --- |
| `index.html`, `src/styles.css` | Page and interface |
| `src/main.ts`, `src/input.ts` | Screens, menu, frame loop, controls |
| `src/game.ts`, `src/tasks.ts` | Tools, player, tasks and scoring |
| `src/physics.ts`, `src/dummy.ts` | Rigid bodies and joints, dummies and their behaviour |
| `src/render.ts`, `src/maps.ts`, `src/fx.ts` | Three.js scenes and shaders, the two maps, particles and decals |
| `src/audio.ts` | Sounds made in code |
| `levels/`, `tools/`, `tests/` | Level data, validator and preview server, checks |
| `build.mjs` | Bundles the source and Three.js into `dist/` with esbuild |
| `DESIGN.md`, `VALIDATION.md` | Design rules, and what was checked |

The page calls `window.PlayToEarn?.start()` when a round starts, `.task()` once for each finished task and `.end()` once when a round is won, lost, restarted or left. Free play never calls it. While a level file is loading nothing is reported, and leaving the screen cancels the load.

## Results of the last checks

Run on 30 December 2026 with Node 24.21 on Linux.

| Command | Result |
| --- | --- |
| `npm ci` in an empty copy, then `npm run build` | Succeeded. 8 files, about 790 kB, identical to the committed `dist/` |
| `npm run typecheck` | Passed with no errors |
| `npm test` | 18 passed, 0 failed |
| `node tools/validate-level.mjs` on each level | `ok` four times |
| Browser play test (keyboard, mouse, touch, menu, win, sandboxed frame) | 27 checks passed in headless Chromium |
| Checks for the twelve review findings, on the old and the new build | All twelve reproduced on the old build, none on the new one |
| Taste probe on `dist/` | 16 of 16 passed |

## Known limits

- Physics is the custom kind the brief allows, not Cannon-es. The solver is in `src/physics.ts`.
- Speed was not measured on a real graphics card or phone. The game draws at most 60 frames per second and lowers its drawing resolution when frames run late.
- Needs a browser with WebGL 2. Without it the start screen says so and the play buttons stay off.
- Windows shorter than 360px held sideways, or 320px wide and shorter than 600px, are too small to keep every notice clear of the task card.

[VALIDATION.md](VALIDATION.md) has the full record. Code and art are original and under the [MIT licence](LICENSE). Three.js is also under the MIT licence, and its notice stays in the built page.
