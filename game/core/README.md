# game/core: the simulation

Everything that decides what happens in Skyward Vector, and nothing that draws it. These modules
import only each other: no renderer, no browser page, no frame scheduler. `render/` and `hud/` read
this state and draw it; `main.js` steps it. `node tools/core-sim.mjs` runs the core alone in plain
Node (a takeoff, a gun pass at a drone, a travel discovery), which is the proof that it stands on
its own and the starting point for the Luau port.

Units are metres, seconds and radians throughout, with x east, y up and z south (north is -z). A
body's nose points down -z. Knots and feet exist only in the HUD.

| Module | Owns | Luau translation |
| --- | --- | --- |
| `vec.js` | `Vec3`, `Quat`, a YXZ `Euler`, compass bearing helpers | `Vec3` becomes `Vector3`; `Quat` becomes the rotation part of a `CFrame`; `Euler` maps to `CFrame.fromEulerAnglesYXZ` and `CFrame:ToEulerAnglesYXZ`. Mutating methods become functions that return a new value, since `Vector3` is immutable. |
| `config.js` | every tuning constant: world, fields, cities and landmarks, the fleet, sorties, palette, lighting, camera, HUD, score, modes, combat, travel | one ModuleScript returning nested tables; hex colours become `Color3.fromHex` at the point of use |
| `noise.js` | the seeded PRNG, 2D value noise, fbm, ridged noise, `smoothstep`, `clamp`, `lerp` | a ModuleScript of pure functions; `Math.imul` becomes `bit32` multiply-and-mask; `createRandom` can wrap `Random.new(seed)` if bit-exact terrain is not needed |
| `world.js` | geography (coastline, airfields and runway frames, cities, landmark and travel sites), the analytic heightfield, the sampled ground grids and `heightAt`, and the world model the simulation asks (`groundHeight`, `surfaceAt`, `runwayAt`, the active field) | a ModuleScript; the grids become flat arrays of numbers (or `buffer`); the drawn terrain on the Roblox side is a `Terrain:WriteVoxels` pass or an `EditableMesh` built from the same grids, so `heightAt` keeps agreeing with what is drawn |
| `course.js` | the gate rings of a sortie as data: centre, facing, radius, state, and the segment-crossing test | a ModuleScript; each gate is a table; a ring Part on the Roblox side reads `centre` and `normal` |
| `flight.js` | the flight model: lift with a stall break, drag, prop and jet engines, fuel, gear, ground roll, structural limits, the touchdown judge, and the `systems` combat damages | a ModuleScript exposing `FlightModel.new(world, spec)`; the instance is a table with a metatable; the 120 Hz sub-step loop runs from `RunService.Heartbeat` on the server |
| `missions.js` | the sortie state machine (departure, gate run or intercept, recovery), scoring, messages, the nav target | a ModuleScript class; messages go to the client over a `RemoteEvent` instead of being drawn here |
| `combat.js` | the gun (rounds, heat, overheat), missiles (cone lock, homing), drones on patrol, range targets, hits on the player, kills and penalties | a ModuleScript class run on the server; `events` replicate to clients for tracers and explosions |
| `travel.js` | the named places, discovery, the next target, distance flown | a ModuleScript of functions over one table per player, kept for the session (a `DataStore` if it should outlast it) |

## Rules

- No module here reaches outside `core/`. A grep of this directory for the renderer's name, the page
  object, the browser global or the frame scheduler must find nothing.
- Every function is pure or takes its state as an argument. Instances (`FlightModel`, `Missions`,
  `Combat`) hold their own state and are handed the world they act in; there are no globals and no
  singletons.
- Events, not calls: flight, combat and travel push plain event objects into an `events` list that
  the caller drains each frame. That is what a Luau port replicates.
- Randomness is seeded (`createRandom`), so the same inputs replay the same sortie.
