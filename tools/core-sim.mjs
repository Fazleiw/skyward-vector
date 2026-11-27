// Run the game's core with no renderer and no browser (Node 22+, standard library only): the proof
// that game/core/ stands on its own, which is what the Luau port needs. It flies a takeoff in the
// trainer from Jakarta with the real flight model, checks the departure steps tick, puts the same
// aircraft behind a drone and fires the gun at it, and discovers a travel place. Exits non-zero on
// any failed check.
//
//   node tools/core-sim.mjs
import { COMBAT, FLEET } from '../game/core/config.js';
import { Combat } from '../game/core/combat.js';
import { FlightModel } from '../game/core/flight.js';
import { Missions } from '../game/core/missions.js';
import { createTravel, chooseNext, travelTarget, updateTravel } from '../game/core/travel.js';
import { Euler } from '../game/core/vec.js';
import { createWorldModel, travelSites } from '../game/core/world.js';

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` · ${detail}` : ''}`);
  if (!ok) failed++;
}

const t0 = Date.now();
const world = createWorldModel('jakarta');
const spec = FLEET.kestrel;
world.setActiveField('jakarta', spec.wing.semiSpan * 2);
check('world builds headless', world.ground.fine !== null, `${Date.now() - t0} ms, ${world.course.gates.length} gates`);

// Takeoff: full power, rotate at Vr toward a 10 degree attitude (what the trainer's wing needs at
// Vr) and hold it, gear up.
const flight = new FlightModel(world, spec);
const missions = new Missions(world, flight, 'sortie');
const dt = 1 / 60;
let liftoff = null;
const climbPitch = (10 * Math.PI) / 180;
for (let i = 0; i < 60 * 90; i++) {
  const t = i * dt;
  const hold = Math.max(-0.5, Math.min(1, (climbPitch - flight.pitch) * 6 - flight.omega.x * 1.2));
  const pitch = flight.onGround && flight.airspeed < spec.flight.rotateSpeed ? 0 : hold;
  flight.update(dt, { pitch, roll: 0, yaw: 0, throttle: 1, brake: false });
  for (const e of flight.drainEvents()) {
    missions.onEvent(e);
    if (e.type === 'liftoff') liftoff = { t, speed: e.speed };
  }
  if (!flight.onGround && flight.agl > 15 && flight.gearTarget === 0) flight.toggleGear();
  missions.update(dt);
}
check('aircraft lifts off', liftoff !== null, liftoff ? `at ${liftoff.t.toFixed(1)} s, ${(liftoff.speed * 1.944).toFixed(0)} kt` : '');
check('aircraft climbs', flight.agl > 100 && !flight.crashed, `AGL ${flight.agl.toFixed(0)} m, hull ${flight.hull.toFixed(0)}%`);
const dep = missions.missions[0].steps.filter((s) => s.done).map((s) => s.id);
check('departure steps tick from flight state', ['throttle', 'rotate', 'gearUp', 'climb'].every((s) => dep.includes(s)), dep.join(', '));

// Combat: sit behind drone 3 and hold the trigger.
flight.reset(); // a clean airframe for the combat checks, whatever happened above
const combat = new Combat(world, flight);
combat.active = true;
const prey = combat.targets[2];
const h = (prey.heading * Math.PI) / 180;
flight.pos.set(prey.pos.x + Math.sin(h) * 120, prey.pos.y, prey.pos.z - Math.cos(h) * 120);
const toPrey = Math.atan2(prey.pos.x - flight.pos.x, -(prey.pos.z - flight.pos.z));
flight.quat.setFromEuler(new Euler(0, -toPrey, 0));
flight.vel.set(Math.sin(toPrey) * 60, 0, -Math.cos(toPrey) * 60);
flight.onGround = false;
flight.updateDerived();
for (let i = 0; i < 30; i++) combat.update(dt, { gun: true, missile: false });
const events = combat.drainEvents();
check('gun fires and heats', combat.shots > 0 && combat.gun.heat > 0, `${combat.shots} rounds, heat ${(combat.gun.heat * 100).toFixed(0)}%, ${combat.gun.rounds} left`);
check('rounds hit the drone', prey.hp < prey.maxHp, `${prey.name} hp ${prey.hp}/${prey.maxHp}, ${events.filter((e) => e.type === 'hit').length} hits`);
const before = combat.score;
const away = new Combat(world, flight);
away.active = true;
flight.quat.setFromEuler(new Euler(0, -toPrey + Math.PI, 0));
flight.updateDerived();
away.update(dt, { gun: true, missile: false });
check('trigger with no target in the cone costs points', away.score === -COMBAT.dryPenalty, `score ${away.score} (was ${before} on the hot pass)`);
for (let i = 0; i < 4; i++) combat.hitPlayer(COMBAT.drone.hitDamage, prey);
check('hits on the player cost hull', flight.hull < 100, `hull ${flight.hull.toFixed(0)}%, engine ${flight.systems.engine}, roll bias ${flight.systems.rollBias}`);

// Travel: fly over the next place and discover it.
const travel = createTravel(travelSites());
chooseNext(travel, { x: -350, z: 950 });
const goal = travel.places[travel.next];
const nav = travelTarget(travel, { x: -350, z: 950 }, world.groundHeight);
updateTravel(travel, { x: goal.x, y: 300, z: goal.z }, dt, 60, 0);
check('travel discovers a place and moves on', goal.discovered && travel.found === 1 && travel.next !== -1, `${goal.name} at ${(nav.distance / 1000).toFixed(1)} km, next ${travel.places[travel.next].name}`);

console.log(failed ? `${failed} check(s) failed` : 'core runs headless: all checks passed');
process.exit(failed ? 1 : 0);
