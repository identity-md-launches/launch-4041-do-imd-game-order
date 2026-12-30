# Making a level

A level is one JSON file. No code changes are needed.

1. Copy a file in `levels/` to `levels/<id>.json` and edit it. The file name must match the `id` inside.
2. Check it: `node tools/validate-level.mjs levels/<id>.json`. It prints `ok` and exits with 0, or it names the first problem and exits with 1.
3. Add one entry to `levels/index.json`, in the place where it should appear: `{ "id": "my-level", "name": "My level", "note": "One line about it." }`. The start screen reads only this list, so keep `name` the same as in the level file.
4. Copy both files to `dist/levels/`, or run `npm run build`.

The game runs the same checks when a level starts. It skips a level that fails and plays the next one in the list.

## How the yard is measured

Distances are in metres. `x` runs from left to right and `z` from the far side to the near side, with `[0, 0]` in the middle. Things are placed on the highest surface at their spot, so a place on a roof or on the balcony puts them up there.

| Map | `x` and `z` range | What is there |
| --- | --- | --- |
| `arena` | -18 to 18 | A walled hall. Balcony 4.2 m up along the far wall (z from -20 to -15), tall stairs to it at x 11, z -10 to -15, low platforms in the near corners. |
| `city` | -26 to 26 | Two roads that cross at `[0, 0]`, each 8 m wide. Brick houses with outside stairs at `[-6.8, -5]` and `[5.8, -5]`, taller blocks behind them, and a park around `[14, 17]`. |

## Fields

Every field is required, and unknown fields are refused.

| Field | Allowed | Meaning |
| --- | --- | --- |
| `format` | `1` | Version of this format. |
| `id` | 1 to 40 lowercase letters, digits and single dashes | Name of the file without `.json`. |
| `name` | 1 to 28 characters, no `<` or `>` | Shown at the start of the round. |
| `about` | 1 to 90 characters, no `<` or `>` | One line about the level. |
| `map` | `arena`, `city` | The yard to play in. |
| `light` | `noon`, `golden`, `dusk` | Time of day. |
| `dummies` | whole number, 3 to 12 | How many living dummies the yard keeps. New ones arrive when some are gone. |
| `strikes` | whole number, 1 to 5 | How many missed tasks lose the round. |
| `phases` | list of 1 to 6 | When the mood of the dummies changes. See below. |
| `start` | `[x, z]` inside the map range | Where the player starts, facing the middle. |
| `spawns` | list of 3 to 16 `[x, z]` | Where dummies appear. |
| `ring` | `null`, or an object | The blue ring: `x`, `z` in the map range and `radius` from 1 to 4. |
| `pads` | list of 0 to 8 | Spring pads: `x`, `z` and `power` from 6 to 18. Power 11 throws a dummy about 4 m up, 14 about 7 m. |
| `crusher` | `null`, or an object | The spinning beams: `x`, `z` and `speed` from 0.5 to 5 turns of the arm in radians per second. At least 5 m from `start`. The beams reach 2.3 m from the middle. |
| `crates` | list of 0 to 12 | Stacks of crates: `x`, `z`, `size` from 0.4 to 1.2 and `stack` of 1, 2 or 3. All stacks together hold at most 18 crates. |
| `blocks` | list of 0 to 24 | Extra solid boxes: middle `x`, `z`, underside `y` from 0 to 10, width `w` and depth `d` from 0.3 to 12, height `h` from 0.2 to 6, and `color`: `yellow`, `blue`, `red`, `green`, `white` or `grey`. A block may not cover `start`. |
| `tasks` | list of 5 to 20 | The round, in order. See below. |

### Phases

Each phase is `{ "from": 1, "mode": "passive" }`. `from` is the number of the task where it begins. The first phase starts at 1, and each later one starts at a higher number.

| `mode` | What the dummies do |
| --- | --- |
| `passive` | Stand, wander and run from trouble. |
| `brawl` | Punch, shove and trip each other. |
| `hostile` | Up to three at a time go for the player. |

### Tasks

Each task has a `type`, a `count` and `seconds` (a whole number from 15 to 120). Some also need `meters` or `tool`. The clock runs in real time, also in slow motion. Two tasks in a row may not be the same type with the same tool.

| `type` | `count` | Also needs | The player must |
| --- | --- | --- | --- |
| `knock` | 1 to 8 | `tool` | Knock down that many different dummies. |
| `pop` | 1 to 8 | `tool` | Take off that many limbs. |
| `launch` | 1 to 4 | `meters`, 2 to 8 | Send dummies that far up from where they left the ground or the grab gun. |
| `drop` | 1 to 4 | `meters`, 2 to 8 | Make dummies fall that far. |
| `throw` | 1 to 4 | `meters`, 4 to 20 | Make dummies land that far away. |
| `longshot` | 1 to 6 | `meters`, 6 to 30 | Hit different dummies with the pistol from at least that far. |
| `blast` | 2 to 6, at most `dummies` | | Catch that many dummies with one press of the detonator. |
| `bowl` | 1 to 4 | | Knock down standing dummies by flinging a dummy or a crate at them. |
| `ring` | 1 to 6 | a `ring` in the level | Put dummies in the blue ring. |
| `pad` | 1 to 5 | at least one of `pads` | Bounce dummies on a spring pad. |
| `crush` | 1 to 5 | a `crusher` in the level | Get dummies hit by the crusher. |

`tool` is `any`, `hammer`, `pistol`, `shotgun`, `charge` or `grab` (hit by something flung).

A dummy that walks onto a pad or into the crusher by itself does not count: the player has to set it in motion.

## A good round

- Use 20 tasks. The arcade counts one for each finished task and stops at 20 in a round.
- Start with generous clocks, then raise `count` and `meters` and lower `seconds`.
- Mix the types, and change the mood of the dummies at least twice.
- Try it with the scripted player: `node tests/bot.ts <id>`. It turns fast and never hesitates, so give people about three times the seconds it needs.

## Complete example

```json
{
  "format": 1,
  "id": "warm-up",
  "name": "Warm up",
  "about": "Six short tasks in the arena.",
  "map": "arena",
  "light": "golden",
  "dummies": 6,
  "strikes": 3,
  "phases": [
    { "from": 1, "mode": "passive" },
    { "from": 4, "mode": "brawl" },
    { "from": 6, "mode": "hostile" }
  ],
  "start": [0, 14],
  "spawns": [[-8, 4], [8, 4], [0, 2], [-4, -8], [6, -8]],
  "ring": { "x": -10, "z": 8, "radius": 2.5 },
  "pads": [
    { "x": 9, "z": 8, "power": 12 }
  ],
  "crusher": { "x": 0, "z": -5, "speed": 2 },
  "crates": [
    { "x": 4, "z": 11, "size": 0.8, "stack": 3 }
  ],
  "blocks": [
    { "x": -4, "y": 0, "z": 6, "w": 3, "h": 1, "d": 0.6, "color": "blue" }
  ],
  "tasks": [
    { "type": "knock", "count": 2, "tool": "hammer", "seconds": 50 },
    { "type": "ring", "count": 1, "seconds": 50 },
    { "type": "launch", "count": 1, "meters": 4, "seconds": 45 },
    { "type": "blast", "count": 2, "seconds": 45 },
    { "type": "crush", "count": 1, "seconds": 40 },
    { "type": "longshot", "count": 2, "meters": 12, "seconds": 40 }
  ]
}
```
