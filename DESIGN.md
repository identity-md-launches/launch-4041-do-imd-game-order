# Flopyard design

Describes the interface as built in `index.html` and `src/styles.css`. The tokens are CSS custom properties on `:root`.

## Overview

The yard is the picture. It is bright, daylit and full of moving shapes, so the interface is dark, flat and quiet and sits at the edges. One warm yellow, taken from the hazard stripes in the yard, marks what to press, what is chosen and how much time is left. Nothing else is yellow.

The one playful piece is the wordmark: the four letters of "Flop" have lost their footing while "yard" stands straight.

The yard itself is a Three.js scene in `src/render.ts`: instanced rounded boxes and cylinders with patterns drawn in the shader, one sun with one shadow map, flat blots for paint and one batch of particles. Its colours are in `src/maps.ts` and `src/dummy.ts`.

Words are plain and short. A label says what a control does, a task names its goal and its hint names the tool.

## Colors

Primitives are named by hue and step. Components use roles only, apart from three fixed uses: `--ink-700` for the empty part of a bar, `--ink-800` for the selected tool and `--mist-100` for the stick knob.

| Primitive | Value | Role |
| --- | --- | --- |
| `--ink-950` | `#0d1318` | `--surface-page` |
| `--ink-900` | `#131a20` | `--surface-panel` |
| `--ink-800` | `#1d272f` | `--surface-control` |
| `--ink-700` | `#2b3842` | `--surface-control-hover` |
| `--ink-500` | `#5d6f7c` | `--edge-control` |
| `--mist-300` | `#afbec8` | `--text-secondary` |
| `--mist-100` | `#eef3f5` | `--text-primary`, `--focus` |
| `--saffron-400` | `#ffc53d` | `--accent-solid` |
| `--saffron-300` | `#ffd876` | `--accent-hover` |
| `--saffron-950` | `#221a04` | `--accent-text` |
| `--coral-400` | `#ff8371` | `--danger-text` |
| `--coral-500` | `#f2513b` | `--danger-solid` |

`--surface-hud` is `rgb(13 19 24 / 0.84)`, for anything that lies over the moving yard.

Measured contrast:

| Text | Panel | Control | Hover | HUD over pure white |
| --- | --- | --- | --- | --- |
| Primary | 15.7 | 13.6 | 10.8 | 10.5 |
| Secondary | 9.2 | 8.0 | 6.3 | 6.2 |
| Danger | 7.3 | 6.3 | 5.0 | 4.9 |

Accent text on the accent is 10.9. The control edge against a panel is 3.4.

There is one theme. The interface lies over a lit scene and does not change with the system setting.

## Typography

One family, from the system: `"Avenir Next", Avenir, "Segoe UI Variable Display", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`. No font files are loaded.

| Token | Size | Used for |
| --- | --- | --- |
| `--size-small` | 0.8125rem | Hints, stats, tool names |
| `--size-body` | 0.9375rem | Text, ordinary buttons, the toast on upright phones |
| `--size-strong` | 1.125rem | Task, main button, toast, totals |
| `--size-title` | 1.5rem | Dialog titles |
| `--size-mark` | 3rem | Wordmark |

Selects use 1rem so that phones do not zoom in on them. Weights are 400 for text, 600 for labels and buttons, 700 for titles, the task and numbers. Body line height is 1.5, the task 1.25, titles 1.15. Only the wordmark has tightened spacing (-0.03em). Changing numbers use tabular figures (`.num`). Titles, tasks and toasts balance their lines.

## Layout

Spacing steps are `--s1` 4px, `--s2` 8px, `--s3` 12px, `--s4` 16px, `--s5` 24px and `--s6` 32px. Fixed elements add the safe area of the device (`--safe-t`, `--safe-r`, `--safe-b`, `--safe-l`). The page never scrolls. A panel that is taller than the window scrolls inside.

The start panel is at most 440px wide, dialogs 460px. In play the corners have fixed jobs: task at the top left, sound and menu at the top right with the stats under them, tools at the bottom centre. On touch screens the stick is at the bottom left and the action buttons at the bottom right. The middle stays free for aiming.

| Window | What changes |
| --- | --- |
| Under 560px wide | Start panel sits at the bottom. Tool names are hidden visually but kept for screen readers, their numbers stay. Stats are narrower and drop the health bar. The toast fills the strip between the stats and the crosshair, 16px from both sides |
| Under 560px wide and up to 600px high | FPS and dummy count leave the stats, and the toast ends 12px above the crosshair |
| 560 to 759px wide | Start panel stays at the bottom. Tool names show |
| From 760px wide | Start panel stands at the left, centred in height, with 24px padding |
| Up to 480px high and at least 560px wide | A phone on its side. Start panel has two columns, tools are compact, stats are 124px wide beside the corner buttons. The toast sits between the stick and the action buttons, 72px from the bottom |

The compact tool bar is 330px wide at most and never wider than the window less 12px on each side. Its tools share the width and shrink evenly, to 44px at 320px. On a phone held sideways it also stays between the stick and the action buttons.

Touch controls show when the main pointer is coarse or when the first touch arrives, and then stay. The `is-touch` class on the page switches them on. The mouse keeps working next to them.

The level list grows to 36% of the window height, at least 150px, and then scrolls, so Start stays in view with any number of levels.

## Elevation & Depth

Flat. Depth comes from surface steps: page, panel, control, hover. Nothing has a drop shadow. Rings drawn with `box-shadow` show state (task done or missed) or the edge of a touch control over the yard. A dialog dims what is behind it with `rgb(13 19 24 / 0.55)`.

## Shapes

- `--round-control`, 10px: buttons, rows, chips, tools, selects.
- `--round-panel`, 18px: panels and dialogs.
- Circles: the stick and the crosshair only.
- Bars are 6px high with round ends.
- Icons are drawn for this game on a 24 by 24 grid, stroke 2 with round ends, in the current text colour.

## Components

| Component | Class | Notes |
| --- | --- | --- |
| Panel | `.panel` | Start screen and both dialogs |
| Button | `.button` | 48px high, 1px edge. `.primary` is 54px, yellow, one per view. Switched off, or with `aria-disabled` while a level loads, it takes the control surface with secondary text and does not react to hover. The loading button says "Loading level…" |
| Level row | `.level` | A real radio button in a label. The chosen row has a yellow edge and shows its note |
| Chip | `.chip` | Base for everything over the yard |
| Task card | `.card` | Counter, time, task, hint, time bar. `.low` turns time coral, `.done` and `.missed` add a ring |
| Stats | `.stats` | Term and value pairs |
| Tool | `.slot` in `.hotbar` | `aria-pressed` marks the one in hand with a yellow edge. The number 1 to 6 is always at the top left. Ammunition is at the top right, or at the bottom right when compact |
| Corner button | `.icon` | 44px square, always with an `aria-label` |
| Touch controls | `.stick`, `.pad` | Action buttons at least 48px high. `.fire` is the large yellow one |
| Dialog | `dialog.panel` | `#menu` and `#end`, native modal dialogs. Focus starts on the main button |
| Field | `.field` | Label, control, optional note. A locked select has a dashed edge |
| Checkbox | `.check` | Whole row is the target, 44px high |
| Totals | `.totals` | Three equal cells on the end screen |
| Toast | `.toast` | One line, `role="status"`, never needed to play |
| Hitmarker | `.cross svg` | Coral cross on a hit, larger on a hard one |

States: focus is a 3px outline in `--focus`, 2px away. Hover steps the surface up and applies only where hover exists. Pressing scales a control to 0.96.

Motion: 120ms for controls, 150ms for the toast, 160ms for the hitmarker and the hurt flash, all `ease-out`. These transitions exist only without a reduced motion setting. With it, camera shake and head bob are also off, and the yard behind the start screen is one still picture.

## Do's and Don'ts

Do:

- Give each view one yellow button.
- Put anything over the yard on `--surface-hud`.
- Name the tool in every task hint, and say "press" for keys and "tap" for touch. The number in a hint is the number on the tool.
- Keep touch targets at 44px or more. Rows on a phone held sideways are the one exception, at 36px, full width.
- Check changes at 320 by 640, 360 by 640, 740 by 360 and 1280 by 800, with a toast showing.

Don't:

- Use yellow or coral for decoration.
- Add a drop shadow, a gradient or a second typeface.
- Show meaning by colour alone. Time also has a number, and misses have a count.
- Cover the middle of the yard during play.
- Load anything from another site.

### Adding one more page

1. Add a `section` or a `dialog class="panel"` to `index.html`, with an `h2` that names it and `aria-labelledby`.
2. Start with one `.button.primary`. Put other actions in `.actions`, which goes from one column to two by itself.
3. Set gaps with `--s3` or `--s4` and colours with roles. Reuse `.field`, `.check`, `.totals` or `.quiet` for the content.
4. Open and close it from `src/main.ts`, move focus to the main button when it opens and let Escape close it.
5. Run `npm run build`, then check the sizes above and the Tab order.
