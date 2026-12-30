# Validation

Checked on 30 December 2026, on Linux with Node 24.21 and headless Chromium drawing in software. Everything below describes the final source and the `dist/` built from it, unless a line says otherwise.

## Scope

- Views: start screen, play, pause menu, end screen, level loading error, free play.
- Windows looked at: 320 by 568, 320 by 640, 320 by 700, 360 by 640, 390 by 844, 390 by 700, 412 by 915, 568 by 320, 640 by 360, 667 by 375, 740 by 360, 844 by 390, 932 by 430, 960 by 600, 1280 by 720, 1280 by 800, 1440 by 900.
- Input: keyboard, mouse, touch.
- Guide: Better Interface, all six domains.

## Commands and results

| Check | Result |
| --- | --- |
| `npm ci` in an empty copy of the source, then `npm run build` | Succeeded, and the output is identical to the committed `dist/` |
| `npm run typecheck` | Passed, no errors (TypeScript 5.9.3 on `src/`) |
| `npm test` | 18 passed, 0 failed (5 on levels, 13 on physics, dummies, effects and hints) |
| `node tools/validate-level.mjs` on the four levels | `ok` four times |
| `npm run bot` on the four levels | See below |
| Browser play test | 27 checks passed. Three touch checks (the Swing label, throwing a charge, setting it off) first failed because the script waited too short a time for software drawing. They passed when it waited for the result |
| Review findings, old build against new build | See the next section |
| Taste probe on `dist/` | 16 of 16 checks passed |

The browser checks and the probe ran from scripts outside this repository, because they need a browser that the project does not depend on. Checks that read the state of the game used the same source with a test handle added (`node build.mjs --test <folder>`). The handle is not in `dist/`.

The play test used real key, mouse and touch input: silence before the first press, start by keyboard, pointer lock, walking and shooting, menu focus, stopped clock, gore slider, restart, leave, free play, city map, spawn 5, a won round with one start, 20 tasks and one end, best score, tool bar, Fire, Detonate, walking and looking with two fingers, and play inside a sandboxed frame. There was no page error and no request to another host.

## Review findings of 30 December 2026

Each was reproduced on the previous build first, then checked the same way on this one.

| Finding | Before | Now | Where |
| --- | --- | --- | --- |
| Several loads at once | Two requests on a double click. Free play was replaced by the level when it arrived | One request, one start. Free play, another level or leaving cancels the load | `src/main.ts:68`, `:143` |
| Start without WebGL 2 | Error vanished, arcade got a start | Error stays, both buttons are off, no arcade call. Buttons return with the graphics | `src/main.ts:74` |
| Gore Off | 16 red particles left, 14 new splats | 0 and 0 on the first frame, foam still works | `src/fx.ts:28` |
| Notices over task, stats and crosshair | Overlap at 360 by 640 and 740 by 360 | None from 320 by 640 to 412 by 915 upright and 640 by 360 to 932 by 430 sideways, for 20 tasks with five notices each | `src/styles.css:163`, `:179` |
| Validator took `["knock"]` | `ok` | Names `tasks[0].type`, the game skips the file | `tools/validate-level.mjs:106` |
| No Three.js | Own WebGL code | Three.js 0.188 draws every pass. Same seed, same picture as before | `src/render.ts:200` |
| One tap switched the mouse off | No aim, no shot | Mouse and touch both work. A tap on the yard does not count as a click | `src/input.ts:52` |
| Frame pacing | 65, 45 and 48 per second at 65, 90 and 144 Hz | 60 at every rate from 60 to 240 Hz | `src/main.ts:307` |
| Clear left a charge in the world | 1 body | 0 | `src/game.ts:196` |
| Hints named hidden numbers | No number on touch | 1 to 6 always show, and touch hints say "Tap 2" | `src/tasks.ts:34`, `src/styles.css:159` |
| Reduced motion | Yard kept moving | Same pixels after 6 seconds. Redrawn on resize and when the setting changes | `src/main.ts:343` |
| Tool bar at 320px | 5px cut off on both sides | 12 to 308 of 320 | `src/styles.css:156` |

Other defects found and fixed on the way: the tool bar lay over Jump at 667 by 375 (`src/styles.css:181`), the browser refusing pointer capture during pointer lock stopped the Fire button from steering (`src/input.ts:13`), and losing the graphics context on the start screen left Start active.

### Can the levels be won?

A scripted player (`tests/bot.ts`) plays the real game code without a screen. It aims better than most people and plans worse, so it shows that tasks are possible, not how hard they feel.

| Level | Tasks done, by run |
| --- | --- |
| First shift | 20 and 20, both won |
| Main street | 20, 20 and 20, all won |
| Rush order | 17 (lost) and 19 (won) |
| Last train | 19 (won), 20 (won) and 15 (lost) |

These runs are from the first version. The physics did not change since: with the same random numbers, 24 rounds of First shift gave identical results on the old and the new source, 23 of them won. A physics step took 0.4 to 1.3 ms on average and up to 61 ms at worst while other work ran on the machine. A player who does nothing among hostile dummies is knocked out after 11 to 18 seconds.

## Coverage by domain

| Domain | What was reviewed | Outcome |
| --- | --- | --- |
| Accessibility | Names, roles, focus order and return, visible focus, keyboard use, target sizes, reduced motion, live regions | Findings 1 to 4 fixed. Limits below |
| Layout | Nine window sizes, safe areas, long level lists, overlap in play | Findings 5 to 8 fixed |
| Writing | Labels, hints, errors, notes, end screen | Findings 9 and 10 fixed |
| Typography | Families, weights, sizes, figures, line breaks | Finding 11 fixed |
| Colors | Roles, contrast, meaning without colour | No open finding. Contrast is in [DESIGN.md](DESIGN.md) |
| UI | States, depth, corners, icons, motion | Finding 12 fixed |

## Interface findings

| # | Severity | Where | Finding | Fix |
| --- | --- | --- | --- | --- |
| 1 | High | `src/input.ts:139` | A quick tap or click between two frames did nothing | A press is remembered until the next frame reads it. `src/game.ts:447` also keeps it for 0.22 s during a cooldown |
| 2 | High | `src/input.ts:67` | The view jumped when the pointer was first held | The first two mouse events after the lock are ignored |
| 3 | High | `src/main.ts:271` | Submitting a form does nothing in a sandboxed frame, so Start was dead there | Plain buttons, and Enter on a level starts it |
| 4 | Medium | `src/main.ts:300` | Shake and the orbiting start screen ignored reduced motion | Both are off with that setting |
| 5 | High | `src/styles.css:67` | Task card and stats overlapped at 360 and 390 px | The card leaves room for the stats |
| 6 | Medium | `src/styles.css:163` | The toast covered the stats on phones | It sits below them |
| 7 | Medium | `src/styles.css:169` | On a phone held sideways the stats covered Detonate | They moved beside the corner buttons |
| 8 | Medium | `src/styles.css:53` | A long level list pushed Start out of view | The list scrolls inside. Checked with 14 levels at 390 by 700 and 1280 by 720 |
| 9 | Medium | `src/tasks.ts:34` | Hints named keys on touch screens, and phones had no hint | Hints name the touch button and show at every size |
| 10 | Low | `index.html:53` | Nothing in play said why dummies had started to fight | The stats show the mood, in the same words as the menu |
| 11 | Low | `src/styles.css` | Four font weights | Three: 400, 600 and 700 |
| 12 | Medium | `src/fx.ts:66` | The fireball was dull and often missing | Smoke is drawn first and fire over it |

## Game findings

| Where | Finding | Fix |
| --- | --- | --- |
| `src/render.ts:32` | No particle was ever drawn in the browser, because the bundler kept only the first name of a double export | Exports split. The build now uses esbuild, which stops on a missing export |
| `src/dummy.ts:393` | Fallen dummies found no floor and could not stand up | The floor lookup depends on how far the dummy leans |
| `src/dummy.ts:279` | Hostile dummies tripped while running and seldom reached the player. The limit of three attackers was also miscounted | The stumble check allows for running speed, and only dummies that are fighting count |
| `src/physics.ts:268` | Stacked crates sank into each other and fell | Resting bodies count as immovable and contact forces carry over between steps. The test covers five crate sizes |

## Taste probe

16 of 16 passed on the final build: render, layout, targets, contrast, casing, tracking, eyebrows, type sizes, type faces, glyphs, slogans, repetition, copy budget, chrome, motion and share data. The first run failed on type faces (finding 11).

The probe noted two things it could not settle:

- Four controls are under 44 px. They are the radio buttons of the level list, each inside a full-width label that is 44 px high, or 36 px on a phone held sideways.
- It could not measure 28 text boxes over the canvas. For text on HUD chips the worst case was calculated instead, with pure white behind the chip: 10.5 for primary, 6.2 for secondary and 4.9 for danger text.

## Limitations

- Physics is a custom solver, which the brief allows, and has had far less use than Cannon-es.
- At 568 by 320 the stats touch Detonate and notices touch the task card. At 320 by 568 a notice can touch a five-line task card.
- The WebGL 2 failure was simulated by making the browser refuse the context. Losing and restoring a context was tried with the browser's own test extension.
- Not tested on a real graphics card or phone, so 60 frames per second is a cap and a target, not a measurement. Software drawing reached 8 to 13 in this run, on a shared machine. Drawing a frame there took as long as with the previous renderer (about 110 ms at 640 by 400), and handing it to the browser took 0.7 ms instead of 0.4 ms.
- Not tested in Firefox or Safari, with a screen reader, at 200% browser zoom or in a right-to-left language.
- Aiming in a moving 3D view needs sight and quick reactions. There is no option for longer clocks. Free play has none.
- In a sandboxed frame without `allow-same-origin`, levels load only if the host allows it. Otherwise an error says so and free play still works.
- Sounds were checked for when they start and that they mute, not by ear.
- Passing checks do not show that there are no defects left.

## Status

Usable and playable from start to end in the tested browser. No known interface finding is open apart from the smallest windows above.
