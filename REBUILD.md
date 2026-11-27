# Skyward Vector — rebuild for the flight-game bounty

You are rebuilding an existing, working browser flight game. It is at `27df324`. Read the
code before you change it. Do not throw away working systems.

## Why this rebuild exists

The entry is ranked 2488 of 13,681 with a judge win rate of 56.8%. The field around it is
eleven clones within 0.024% of each other, so incremental polish moves nothing. The judge
sees ONE contact sheet (the cover large on top, three smaller beneath) plus a short source
outline. The cover is most of the verdict.

The judge's first criterion is the gate, and it is decided before any other:

> 1. A complete flight game, shown in screenshots of the game itself: a cockpit or chase view
> over recognisable terrain, the aircraft in frame with instruments lit, a runway or a target
> ring ahead, and altitude, speed and heading on the HUD. An entry that is not a playable game
> loses to one that is.

Read that sentence as four separate, checkable facts. Today the cover fails two of them:
the terrain is an anonymous grid of identical boxes (delete the word "JAKARTA" and it is
Anycity), and there is no runway anywhere in frame. The instruments are flat translucent
panels with no luminosity, which is a third near-miss.

The second reason: this repository becomes the basis of a Roblox game. The simulation must
be separable from the renderer so it can be ported to Luau as-is.

## What to build

### 1. Split the game into a portable core and a renderer

New layout under `game/`:

```
game/core/      pure logic, imports nothing but itself and core/vec.js
  vec.js        a tiny Vec3/Quat/Euler implementation (add, scale, cross, dot, normalize,
                length, clone, applyQuaternion, setFromEuler, slerp, lerp)
  config.js     every tuning constant (already exists, move it, keep the comments)
  noise.js      deterministic PRNG and value noise (already exists, move it)
  flight.js     the flight model, on core/vec.js instead of three
  missions.js   the sortie state machine, on core/vec.js instead of three
  combat.js     NEW: weapons, damage, target state
  travel.js     NEW: free-flight travel mode with waypoints and discovery
  world.js      the analytic heightfield sampler and geography (the maths only, no meshes)
game/render/    the three.js layer, consumes core/
  terrain.js, sky.js, sea.js, city.js, airport.js, gates.js, effects.js, glow.js,
  aircraft.js, cockpit.js, camera.js, hangar.js, runway.js
game/hud/       hud.js and the DOM overlays
game/main.js    boot and the frame loop
game/index.html
```

Rules for `core/`:
- It must not import `three`, `../render/`, or anything from the DOM. Only `core/vec.js` and
  its siblings. A grep for `three`, `document`, `window`, `requestAnimationFrame` inside
  `core/` must return nothing.
- Every function is pure or takes its state as an argument. No globals, no singletons.
- Units are metres, seconds, radians. Convert to knots and feet only in the HUD.
- Write a `core/README.md`: a table of each module, what it owns, and the Luau translation
  note (what becomes a ModuleScript, what becomes a table, what a Vector3 maps to).

This split is criterion 5 ("the outline shows the game's own source split into files with one
clear job each, named for what they do") and it is the Roblox port.

### 2. Make the cover win criterion 1 outright

Change the `cover` shot to a short-final approach into Jakarta's main runway, with the city
behind it. The frame must contain, unambiguously, at the same time:

- **The aircraft**, in chase view, large enough that its silhouette reads at 240 px wide.
  It must separate from the sky: give it a rim light or a darker sky behind it. Today it is
  a white speck on a pale sky and it disappears when shrunk.
- **A runway dead ahead**: threshold markings, a centreline, edge lights, a PAPI on the
  left, and the numbers on the threshold. It must be close enough to read as a runway and
  far enough to leave the aircraft visible. This is the single most valuable change.
- **Recognisable terrain**: Jakarta must be identifiable without reading a label. Monas (the
  obelisk landmark already in `city.js`) must be visible and legible, with the twin towers
  and the coastline. Put the city off to one side so the runway and the skyline share the
  frame. Raise the landmark heights if they are lost at this distance.
- **Instruments lit**: the HUD numbers must glow. Add a text-shadow or a bloom pass to the
  primary readouts so "lit" is defensible. Bigger type for the three primary numbers.
- **Altitude, speed, heading** in the HUD, large and readable at 240 px wide.

The other three screenshots: a cockpit view on approach with the runway through the glass,
a combat shot with a target in frame and damage on the HUD, and a travel shot showing a
waypoint and open terrain. All four must be real renders of the game's own code.

Add a shot named `combat` and one named `travel` to `shots.js`, and register them in
`tools/shot.mjs`'s `ALL` list and in `shots.json`.

### 3. Sea and sky

Replace the sea's `MeshLambertMaterial` with a material that reads as water at a glance:
`MeshStandardMaterial` with low roughness, a sun specular highlight that tracks the light,
and the existing ripple normal map at a finer scale. Add a fresnel-ish tint (deeper colour
near the horizon, brighter near the shore) if it can be done without a custom shader; if you
do write a shader, keep it small and under `render/sea.js`. The sea must be visible in at
least the cover or the travel shot — right now it is a sliver on the right edge.

### 4. Combat

New `core/combat.js`. A sortie may be a combat sortie:
- Two weapon types: a gun with a limited round count and a heat build-up, and a missile
  with a lock that needs the target held inside a cone for a moment.
- Targets: slow drone aircraft that fly a patrol and can be damaged and destroyed, and
  ground targets at the airfield.
- Damage on the player: a hull percentage that already exists in the HUD, a damaged-engine
  state that cuts thrust, and a damaged-control state that biases the roll.
- Score events for a kill, and a penalty for firing with no target in the cone.

Keep the state in `core/combat.js` and the meshes and tracers in `render/effects.js`.

### 5. Travel mode

New `core/travel.js`. A free-flight mode with no mission clock: a list of named waypoints
across the archipelago, a distance-to-next readout, and a "discovered" flag per waypoint
that persists for the session. This is the mode the travel screenshot comes from.

## Constraints you must not break

- `game/` is plain static files, no build step. No network request of any kind: every asset
  is a file under `game/` or a `data:` URI. A grep of `game/` for `http://`, `https://` and
  `//` inside a `src` or `href` must be clean.
- `vendor/three.module.min.js` and `vendor/three.core.min.js` stay byte for byte. Do not
  touch `vendor/makefun-game.ts`.
- At most 993 files and directories in `game/`, at most 48 MiB. Currently 26 files, 1.0 MiB,
  so there is room but do not sprawl.
- `game/index.html` at most 1 MiB.
- Screenshots: 3 or 4 files, PNG or JPEG, each at most 256 KiB, long side at most 1280,
  short side at least 480.
- `main.ts` at the root copies `game/` and `screenshots/` to `/output` and writes
  `dossier.json` with `buildDossier`. Keep it working.
- Write every line yourself with Write/Edit. Never copy code from a file, a download or a
  paste. Do not commit, do not push, do not run any make.fun command.
- Original names, art and music only. No commercial game's names, characters or levels.

## How to verify your own work

1. `node tools/shot.mjs all --out /tmp/shots --format jpeg --quality 84` and read every
   console error it prints.
2. Look at the cover at full size, then at 240 px wide. If the aircraft, the runway and the
   three HUD numbers are not all legible at 240 px, it is not finished.
3. Confirm `grep -rn "three\|document\|window" game/core/` returns nothing.
4. `MAKEFUN_OUTPUT_DIR=/tmp/out node main.ts` exits 0 and writes a dossier under 1.5 MiB.

Work through the stages in order and do not stop early to ask: foundation (the core/render
split), core project (flight, missions, combat, travel in core/), detail (cover, sea, HUD
glow), error check, QC, final. Report at the end what you changed, what you verified, and
anything you could not finish.
