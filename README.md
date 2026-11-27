# Skyward Vector

A complete, original flight game that runs from static files in a desktop browser. No build
step, no network request, no commercial names or art: every mesh, texture, sound and word here
was written for this entry.

[![make.fun flight game](https://make.fun/badge/best-flight-game-20261126-0057.svg)](https://make.fun/c/best-flight-game-20261126-0057)
[![rank](https://make.fun/badge/best-flight-game-20261126-0057/Fazleiw/skyward-vector/rank.svg)](https://make.fun/c/best-flight-game-20261126-0057)
[![reward](https://make.fun/badge/best-flight-game-20261126-0057/Fazleiw/skyward-vector/reward.svg)](https://make.fun/c/best-flight-game-20261126-0057)

## What it is

You pick a mode, an airframe and a field in the hangar, then fly:

- **Gate sortie**: depart, fly five gates over a recognisable archipelago and coast, then recover
  to the runway. Jakarta's ends on a final into runway 27 with Monas and the skyline ahead.
- **Combat sortie**: depart, then splash three patrol drones and two range targets on the
  airfield with a gun (finite rounds, heat, overheat) and missiles (hold the target in the cone
  to lock), while the drones and a flak launcher shoot back at your hull, engine and controls.
- **Travel**: free flight with no clock across eleven named places, from the Calder crater to
  the Ember Crown volcano; each one you reach stays discovered for the session.

Four aircraft of very different mass and inertia, four fields with their own terrain and runway
length, and a damage and fuel model that turns each sortie into a decision about how hard to push.

The fleet is one parameterised builder driven by a table, so the same code that draws the
light single also draws the four-engine widebody with its upper deck:

| Airframe | Class | Engines | Needs |
| --- | --- | --- | --- |
| SV-2 Kestrel | light single, trainer | 1 prop | 800 m |
| SV-8 Kepodang | twin turboprop, regional | 2 turboprop | 1,200 m |
| SV-9 Alap | narrowbody twin jet | 2 jet | 2,000 m |
| SV-40 Rajawali | widebody, upper deck | 4 jet | 3,000 m |

## Flying it

Open `game/index.html` from any static HTTP server — this repository ships one:

```
node serve.ts
```

`W`/`S` pitch, `A`/`D` roll, `Q`/`E` rudder, `Shift`/`Ctrl` throttle, `G` gear, `B` brakes,
`Space` brakes on the ground and fires the gun in the air, `F` fires a missile, `C` cycles chase,
cockpit and walk, `R` restarts, `H` shows help. In the hangar, `Tab` picks the mode.

The small **GRAPHICS** selector works in the hangar and in flight: Low reduces WebGL resolution
and disables shadows, clouds, sky reflections, water normals and forests; Medium is the balanced
default; High adds 2K soft shadows, finer cloud breakup, stronger sky reflections, water glint and
distance-faded terrain detail. `?quality=low|medium|high` selects a tier directly. The HUD stays at
display resolution and changing the tier does not reload or reset the flight.

The heading-up radar is on the right fighter MFD and at lower right in chase view. It shows only
live training drones (the selected contact is ringed) in combat and the active waypoint in civil
modes. Press `Y` to cycle 2/5/10/20 NM; contacts behind the aircraft or outside range are omitted
and the scope reports when nothing is visible.

Two cameras matter beyond the chase view. **Cockpit** puts you in the pilot's seat with the
glass panel, centre pedestal and overhead live in front of you. **Walk** stands you up inside
the flight deck — `WASD` and the mouse move you around it, `X` crouches, `C` returns you to the
seat — so you can cross the deck and look out of the side windows while the aircraft flies on.

## How it is built

The game is split into a portable simulation and the layer that draws it, so the simulation can
be ported to Luau as-is (see [`game/core/README.md`](game/core/README.md) for the module table and
the translation notes).

`game/core/` is plain JavaScript that imports only itself: no three.js, no page, no frame loop.

| File | Job |
| --- | --- |
| `vec.js` | Vec3, Quat and a YXZ Euler: the maths the core runs on |
| `config.js` | every tuning constant: fleet, fields, cities, sorties, combat, travel, HUD |
| `noise.js` | the seeded PRNG and value noise the world is built from |
| `world.js` | geography, the analytic heightfield, the ground grids, the world model |
| `course.js` | the gate rings of a sortie as data, and the crossing test |
| `flight.js` | the flight model: lift, drag, thrust, gear, damage, fuel, touchdown |
| `missions.js` | the sortie state machine, scoring and the nav target |
| `combat.js` | gun and missiles, drones and range targets, damage both ways |
| `travel.js` | the named places, discovery and the next target |

`game/render/` draws that state with three.js; `game/hud/` is the 2D layer and the DOM.

| File | Job |
| --- | --- |
| `render/scene.js` | assembles terrain, sea, sky, airfields, cities, forest, rings, beacons |
| `render/terrain.js`, `render/sea.js`, `render/sky.js` | the ground meshes, the water, the sky, sun and fog |
| `render/city.js` | Jakarta (Monas, the twin towers, the port), Surabaya and Denpasar |
| `render/airport.js`, `render/runway.js` | aprons, terminals, towers; runway paint, lights and PAPI |
| `render/aircraft.js`, `render/cockpit.js` | the parameterised airframe builder; the flight deck and cabin |
| `render/camera.js` | chase spring, cockpit eye, walk eye, hangar orbit |
| `render/gates.js` | the gate rings and the travel beacons |
| `render/effects.js`, `render/glow.js` | drones, tracers, missiles, smoke and fire; glowing lights |
| `render/audio.js` | synthesised engine, wind and weapon sound |
| `hud/hud.js` | lit primary readouts, tapes, attitude, weapons, target boxes, mission and travel panels |
| `hud/hangar.js`, `hud/input.js` | the hangar screen; keyboard and mouse |
| `main.js`, `shots.js` | boot and the frame loop; named frozen states for the screenshots |

`node tools/core-sim.mjs` runs the core headless (a takeoff, a gun pass at a drone, a travel
discovery) and exits non-zero if any check fails.

three.js r180 is vendored under `game/vendor/` as a minified build; the dossier lists it as
vendored and it is never shown as this entry's source.

## Handing it in

`main.ts` is the entrypoint the grader runs: it copies `game/` and `screenshots/` to the output
directory and writes `dossier.json` with `buildDossier` from `vendor/makefun-game.ts`.

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

The screenshots under `screenshots/` are real renders of this game's own code, taken with
`node tools/shot.mjs <name> --out screenshots --format jpeg`. Add `--quality-tier low|medium|high`
to pass the matching query tier and append it to the output filename; JPEG `--quality` remains the
compression setting.

## License

MIT. See [LICENSE](LICENSE).
