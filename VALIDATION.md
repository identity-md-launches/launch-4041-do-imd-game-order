# Validation

Checked on 30 December 2026, on Linux with Node 24.21 and headless Chromium drawing in software. Everything below describes the final source and the `dist/` built from it, unless a line says otherwise.

## Scope

- Views: start screen, play, pause menu, end screen, level loading error, free play.
- Windows looked at: 320 by 640, 360 by 640, 390 by 844, 390 by 700, 740 by 360, 960 by 600, 1280 by 720, 1280 by 800, 1440 by 900.
- Input: keyboard, mouse, touch.
- Guide: Better Interface, all six domains.

## Commands and results

| Check | Result |
| --- | --- |
| `npm run build` | Succeeded. Validates every level, fails on an import that is not exported, and checks the syntax of the bundle |
| `npm test` | 15 passed, 0 failed (5 on levels, 10 on physics and dummies) |
| `node tools/validate-level.mjs` on the four levels | `ok` four times |
| `npm run bot` on the four levels | See below |
| Browser play test | 44 of 44 checks passed |
| Taste probe on `dist/` | 16 of 16 checks passed |
| `npm run typecheck` | **Not run.** Every attempt to download TypeScript failed because the build machine had no working network |

The browser play test and the probe ran from scripts outside this repository, because they need a browser that the project does not depend on. The play test used a build of the same source with a test handle added (`node build.mjs --test <folder>`). The handle is not in `dist/`.

### What the browser play test covered

- Silence before the first click, start by keyboard, walking, jumping, all six tools by key and wheel, pointer lock, looking, firing on a quick click, throwing and setting off a charge, mute.
- Menu: opens with Tab, takes focus, stops the clock, locks map and mood in a level. Gore slider by keyboard, spawn 5, clear, Escape, restart.
- Round: a finished task reports once, the end screen shows the count, the best score is saved and shown again, Enter plays again. Restarting reports an end and then a start. Leaving reports one end. Free play reports nothing.
- Touch: stick, looking while walking, tool bar, Fire, Detonate, Jump and menu at 360 by 640.
- A broken level file is skipped. The game runs in a sandboxed frame without storage or pointer lock.
- No page scroll, no request to another host and no error in the console, apart from the browser's own notice when a frame forbids pointer lock.

### Can the levels be won?

A scripted player (`tests/bot.ts`) plays the real game code without a screen. It aims better than most people and plans worse, so it shows that tasks are possible, not how hard they feel.

| Level | Tasks done, by run |
| --- | --- |
| First shift | 20 and 20, both won |
| Main street | 20, 20 and 20, all won |
| Rush order | 17 (lost) and 19 (won) |
| Last train | 19 (won), 20 (won) and 15 (lost) |

The first two runs of Main street and Last train were made before the last physics fix, the third ones after it. A physics step took 0.4 to 1.3 ms on average and up to 61 ms at worst while other work ran on the machine. A player who does nothing among hostile dummies is knocked out after 11 to 18 seconds.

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
| 1 | High | `src/input.ts:131` | A quick tap or click between two frames did nothing | A press is remembered until the next frame reads it. `src/game.ts:442` also keeps it for 0.22 s during a cooldown |
| 2 | High | `src/input.ts:58` | The view jumped when the pointer was first held | The first two mouse events after the lock are ignored |
| 3 | High | `src/main.ts:160` | Submitting a form does nothing in a sandboxed frame, so Start was dead there | Plain buttons, and Enter on a level starts it |
| 4 | Medium | `src/main.ts:267` | Shake and the orbiting start screen ignored reduced motion | Both are off with that setting |
| 5 | High | `src/styles.css:66` | Task card and stats overlapped at 360 and 390 px | The card leaves room for the stats |
| 6 | Medium | `src/styles.css:161` | The toast covered the stats on phones | It sits below them |
| 7 | Medium | `src/styles.css:163` | On a phone held sideways the stats covered Detonate | They moved beside the corner buttons |
| 8 | Medium | `src/styles.css:52` | A long level list pushed Start out of view | The list scrolls inside. Checked with 14 levels at 390 by 700 and 1280 by 720 |
| 9 | Medium | `src/tasks.ts:34` | Hints named keys on touch screens, and phones had no hint | Hints name the touch button and show at every size |
| 10 | Low | `index.html:53` | Nothing in play said why dummies had started to fight | The stats show the mood, in the same words as the menu |
| 11 | Low | `src/styles.css` | Four font weights | Three: 400, 600 and 700 |
| 12 | Medium | `src/fx.ts:58` | The fireball was dull and often missing | Smoke is drawn first and fire over it |

## Game findings

| Where | Finding | Fix |
| --- | --- | --- |
| `src/render.ts:32` | No particle was ever drawn in the browser, because the bundler kept only the first name of a double export | Exports split. `build.mjs:26` now stops on a missing export |
| `src/dummy.ts:393` | Fallen dummies found no floor and could not stand up | The floor lookup depends on how far the dummy leans |
| `src/dummy.ts:279` | Hostile dummies tripped while running and seldom reached the player. The limit of three attackers was also miscounted | The stumble check allows for running speed, and only dummies that are fighting count |
| `src/physics.ts:268` | Stacked crates sank into each other and fell | Resting bodies count as immovable and contact forces carry over between steps. The test covers five crate sizes |

## Taste probe

16 of 16 passed on the final build: render, layout, targets, contrast, casing, tracking, eyebrows, type sizes, type faces, glyphs, slogans, repetition, copy budget, chrome, motion and share data. The first run failed on type faces (finding 11).

The probe noted two things it could not settle:

- Four controls are under 44 px. They are the radio buttons of the level list, each inside a full-width label that is 44 px high, or 36 px on a phone held sideways.
- It could not measure 28 text boxes over the canvas. For text on HUD chips the worst case was calculated instead, with pure white behind the chip: 10.5 for primary, 6.2 for secondary and 4.9 for danger text.

## Limitations

- **Types are unchecked.** Node removes the types without checking them, so type errors may be present.
- **No Three.js or Cannon-es.** They could not be downloaded. The renderer and the physics were written for this game and have had far less use than those libraries.
- Not tested on a real graphics card or phone, so 60 frames per second is a cap and a target, not a measurement. Software drawing showed 51 to 60 in the windows above.
- Not tested in Firefox or Safari, with a screen reader, at 200% browser zoom or in a right-to-left language.
- Aiming in a moving 3D view needs sight and quick reactions. There is no option for longer clocks. Free play has none.
- In a sandboxed frame without `allow-same-origin`, levels load only if the host allows it. Otherwise an error says so and free play still works.
- Sounds were checked for when they start and that they mute, not by ear.
- Passing checks do not show that there are no defects left.

## Status

Usable and playable from start to end in the tested browser. No known interface finding is open. The type check is outstanding.
