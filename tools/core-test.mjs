// Deterministic tests of game/core with no browser (Node 22+, standard library only). Covers what
// the cockpit/Capung branch added: role routing (fighter vs civil, the hop), walk permission,
// propeller ground clearance from the specs, a Capung short-field take-off, a full hop run flown by
// a scripted pilot through the real flight model, the walk from deck to last row and back in every
// airliner, keys held across a mode change (the real input module on a bare EventTarget), the
// departure objective after an early rotation, URL mode precedence, the walk autopilot holding an
// airliner level without touching throttle or gear, the fighter's take-off, and the best-score
// rule. Every check prints; any failure exits 1. Browser-side input: tools/input-check.mjs.
//
//   node tools/core-test.mjs
import { CAMERA, FLEET, FLEET_ORDER, HOP, MODES, UNITS } from '../game/core/config.js';
import { engageHold, holdControls } from '../game/core/autopilot.js';
import { FlightModel } from '../game/core/flight.js';
import { Hop, isNewBest } from '../game/core/hop.js';
import { Missions } from '../game/core/missions.js';
import { allowedModes, modeAllows, route, routeRequest, walkAllowed } from '../game/core/roles.js';
import { Euler } from '../game/core/vec.js';
import { clampWalk, standingStart, walkPlan } from '../game/core/walk.js';
import { createWorldModel } from '../game/core/world.js';
import { createInput } from '../game/hud/input.js';

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` · ${detail}` : ''}`);
  if (!ok) failed++;
}
const DEG = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap = (d) => ((d + 540) % 360) - 180;

// --- routing -----------------------------------------------------------------------------------
check('every airframe has a category', FLEET_ORDER.every((id) => ['civil', 'fighter'].includes(FLEET[id].category)));
check('only the fighter flies the range', FLEET_ORDER.filter((id) => modeAllows('combat', FLEET[id])).join() === 'walet');
check('the fighter never flies travel or the hop', !modeAllows('travel', FLEET.walet) && !modeAllows('hop', FLEET.walet), allowedModes(FLEET.walet).join());
check('the hop belongs to the Capung', FLEET_ORDER.filter((id) => modeAllows('hop', FLEET[id])).join() === 'capung');
check('every mode has at least one airframe', MODES.every((m) => FLEET_ORDER.some((id) => modeAllows(m, FLEET[id]))));
const r1 = route('walet', 'travel', 'aircraft');
check('fighter + travel keeps the fighter and moves to the range', r1.aircraft === 'walet' && r1.mode === 'combat' && r1.changed);
const r2 = route('rajawali', 'combat', 'mode');
check('picking the range in a widebody swaps to the fighter', r2.aircraft === 'walet' && r2.mode === 'combat');
const r3 = route('capung', 'nonsense');
check('unknown mode falls back to the airframe default', r3.aircraft === 'capung' && r3.mode === 'hop');
check('a valid pair is untouched', !route('kepodang', 'travel').changed);
const same = (r, a, m) => r.aircraft === a && r.mode === m;
check('URL ?mode=combat flies the Walet', same(routeRequest(null, 'combat'), 'walet', 'combat'));
check('URL explicit mode wins over a mismatched aircraft', same(routeRequest('rajawali', 'combat'), 'walet', 'combat') && routeRequest('walet', 'travel').mode === 'travel' && FLEET[routeRequest('walet', 'travel').aircraft].category === 'civil');
check('URL aircraft alone keeps the aircraft', same(routeRequest('walet', null), 'walet', 'combat') && same(routeRequest('capung', null), 'capung', 'hop') && same(routeRequest('alap', null), 'alap', 'sortie'));
check('URL with nothing is the default sortie', same(routeRequest(null, null), 'rajawali', 'sortie'));

// --- geometry ----------------------------------------------------------------------------------
for (const id of FLEET_ORDER) {
  const s = FLEET[id];
  for (const e of s.engines) {
    if (e.kind !== 'nose-prop') continue;
    const clearance = s.flight.gearHeight - e.propRadius;
    check(`${s.name} prop tip clears the ground`, clearance >= 0.12, `${clearance.toFixed(2)} m`);
  }
}
check('Capung is not labelled open while glazed', !/open/i.test(FLEET.capung.role) && FLEET.capung.body.canopy === 'pod');
check('Capung has two blades', FLEET.capung.engines[0].blades === 2);

// --- walk permission ---------------------------------------------------------------------------
const world = createWorldModel('calder');
world.setActiveField('calder', FLEET.capung.wing.semiSpan * 2);
const parked = { onGround: true, stopped: true, crashed: false, agl: 0 };
check('cannot walk in the fighter', !walkAllowed(FLEET.walet, parked, CAMERA.walkMinAglFt, UNITS.FT).ok, walkAllowed(FLEET.walet, parked, CAMERA.walkMinAglFt, UNITS.FT).reason);
check('can walk a parked airliner', walkAllowed(FLEET.kepodang, parked, CAMERA.walkMinAglFt, UNITS.FT).ok);
check('cannot walk a rolling airliner', !walkAllowed(FLEET.kepodang, { ...parked, stopped: false }, CAMERA.walkMinAglFt, UNITS.FT).ok);
check('cannot walk an airliner low in the air', !walkAllowed(FLEET.kepodang, { onGround: false, agl: 50, crashed: false }, CAMERA.walkMinAglFt, UNITS.FT).ok);

// --- Capung short-field take-off ---------------------------------------------------------------
const dt = 1 / 60;
{
  const f = new FlightModel(world, FLEET.capung);
  const rw = world.runway;
  const a0 = rw.toLocal(f.pos.x, f.pos.z).along;
  let liftoff = null;
  for (let i = 0; i < 60 * 20 && !liftoff; i++) {
    const pitch = f.airspeed > f.f.rotateSpeed ? clamp((8 * DEG - f.pitch) * 5, -0.5, 1) : 0;
    f.update(dt, { pitch, roll: 0, yaw: 0, throttle: 1, brake: false });
    for (const e of f.drainEvents()) if (e.type === 'liftoff') liftoff = { t: i * dt, along: rw.toLocal(f.pos.x, f.pos.z).along - a0, speed: e.speed };
  }
  check('Capung lifts off inside the hop line', liftoff && liftoff.along < HOP.liftoffLine, liftoff ? `${liftoff.along.toFixed(0)} m, ${liftoff.t.toFixed(1)} s, ${(liftoff.speed * UNITS.KT).toFixed(0)} kt` : `never: ${(f.airspeed * UNITS.KT).toFixed(0)} kt, pitch ${(f.pitch / DEG).toFixed(1)}°, ${f.crashed ? f.crashCause : 'on ground'}`);
  const gearBefore = f.gearTarget;
  f.toggleGear();
  check('fixed gear refuses to retract', f.gearTarget === gearBefore && f.drainEvents().some((e) => e.type === 'gearFixed'));
}

// --- a full hop, flown by a scripted pilot -----------------------------------------------------
// Steer for the next ring, then a teardrop past the far end and back down the runway to the spot.
function flyHop(world) {
  const f = new FlightModel(world, FLEET.capung);
  const hop = new Hop(world, f);
  const rw = world.runway;
  const a0 = hop.startAlong;
  const last = HOP.rings[HOP.rings.length - 1].along;
  const turn = rw.toWorld(a0 + last + 90, 90);
  const back = rw.toWorld(a0 + last - 120, 30);
  const final = rw.toWorld(hop.spotAlong + 280, 0);
  const spot = rw.toWorld(hop.spotAlong, 0);
  const legs = [{ p: turn, y: 28 }, { p: back, y: 24 }, { p: final, y: 9 }, { p: spot, y: 0 }];
  let leg = 0;
  let maxBank = 0;
  const trace = [];
  for (let i = 0; i < 60 * 180 && hop.phase !== 'done' && hop.phase !== 'failed'; i++) {
    const ground = world.groundHeight(f.pos.x, f.pos.z);
    let target;
    let ty;
    const ring = hop.course.gates[hop.ringIndex];
    if (ring) {
      target = ring.centre;
      ty = ring.centre.y;
    } else {
      const L = legs[leg];
      target = L.p;
      ty = world.groundHeight(L.p.x, L.p.z) + L.y;
      // A waypoint is done when it is close, or abeam and falling behind (a turn wider than the
      // capture circle must not orbit it).
      const d = Math.hypot(L.p.x - f.pos.x, L.p.z - f.pos.z);
      const off = Math.abs(wrap(Math.atan2(L.p.x - f.pos.x, -(L.p.z - f.pos.z)) / DEG - f.heading));
      if (leg < legs.length - 1 && (d < 50 || (d < 220 && off > 95))) leg++;
    }
    const brg = Math.atan2(target.x - f.pos.x, -(target.z - f.pos.z)) / DEG;
    const err = wrap(brg - f.heading);
    const wantBank = clamp(err * 1.4, -38, 38) * DEG;
    let roll = clamp((wantBank - f.bank) * 3 + f.omega.z * 0.6, -1, 1);
    let throttle = ring || leg < 2 ? 1 : 0.32;
    let wantVs = clamp((ty - f.pos.y) * 0.6, -2.6, 3.5);
    let pitch;
    if (f.onGround) {
      pitch = f.airspeed > f.f.rotateSpeed && ring ? 0.8 : 0;
      roll = 0;
      if (!ring) throttle = 0;
    } else {
      const agl = f.pos.y - f.f.gearHeight - ground;
      if (!ring && leg === legs.length - 1 && agl < 4) {
        wantVs = -0.5;
        throttle = 0;
        roll = clamp(-f.bank * 3, -1, 1);
      }
      pitch = clamp((wantVs - f.verticalSpeed) * 0.22 - f.omega.x * 0.6 + 0.1, -1, 1);
    }
    maxBank = Math.max(maxBank, Math.abs(f.bank));
    if (i % 30 === 0) {
      const l = rw.toLocal(f.pos.x, f.pos.z);
      trace.push(`  t ${(i * dt).toFixed(1)} along ${(l.along - a0).toFixed(0)} across ${l.across.toFixed(0)} agl ${(f.pos.y - f.f.gearHeight - world.groundHeight(f.pos.x, f.pos.z)).toFixed(1)} kt ${(f.airspeed * 1.944).toFixed(0)} hdg ${f.heading.toFixed(0)} bank ${(f.bank / DEG).toFixed(0)} ring ${hop.ringIndex} leg ${leg} ${hop.phase}`);
    }
    const brake = f.onGround && !ring;
    f.update(dt, { pitch, roll, yaw: 0, throttle, brake });
    for (const e of f.drainEvents()) hop.onEvent(e);
    hop.update(dt);
  }
  return { hop, f, maxBank, trace };
}
{
  const { hop, f, maxBank, trace } = flyHop(world);
  const r = hop.result;
  if (hop.phase !== 'done') console.log(trace.join('\n'));
  check('scripted hop finishes', hop.phase === 'done', `phase ${hop.phase}${f.crashed ? `, crash ${f.crashCause}` : ''}, max bank ${(maxBank / DEG).toFixed(0)}°`);
  check('hop threads the rings', hop.threaded >= 3, `${hop.threaded} threaded, ${hop.missed} missed`);
  check('hop takes about a minute', r && r.time > 30 && r.time < 120, r ? `${r.time.toFixed(1)} s` : '');
  check('hop scores', r && r.score > 0, r ? `score ${r.score} (spot ${r.spot}, ${r.spotMiss?.toFixed(0)} m off; soft ${r.soft}; lift-off ${r.liftoff}; time −${r.timePenalty})` : '');
  const again = flyHop(world);
  check('hop replays identically from the same inputs', again.hop.result?.score === r?.score && again.hop.result?.time === r?.time);
  hop.reset();
  check('hop reset clears the run', hop.phase === 'ready' && hop.ringIndex === 0 && hop.result === null && hop.course.gates[0].state === 'next');
}
check('best score rule', isNewBest(null, { score: 1 }) && isNewBest({ score: 5 }, { score: 6 }) && !isNewBest({ score: 6 }, { score: 6 }));

// --- walking the deck and the cabin ------------------------------------------------------------
// Walk straight aft from where the pilot stands up (and from both deck corners) at walking pace in
// 60 Hz steps: every airliner must reach the last row, then walk straight forward back to the deck.
for (const id of FLEET_ORDER) {
  const boxes = FLEET[id].cockpit.walk;
  if (!boxes?.length) continue;
  const plan = walkPlan(boxes);
  const aisle = plan[plan.length - 1];
  const s = standingStart(plan, boxes);
  check(`${FLEET[id].name} stands up inside the aisle width`, s.x >= aisle.x0 && s.x <= aisle.x1, `x ${s.x.toFixed(2)} in [${aisle.x0}, ${aisle.x1}]`);
  const step = CAMERA.walkSpeed * dt;
  for (const [label, x0] of [['the stand-up spot', s.x], ['the left deck corner', plan[0].x0], ['the right deck corner', plan[0].x1]]) {
    let p = clampWalk(plan, x0, s.z);
    for (let i = 0; i < 60 * 40; i++) p = clampWalk(plan, p.x, p.z + step);
    const aft = p;
    for (let i = 0; i < 60 * 40; i++) p = clampWalk(plan, p.x, p.z - step);
    check(`${FLEET[id].name} walks aft from ${label} to the last row and back`, aft.z >= aisle.z1 - 1e-6 && aft.area === aisle.i && p.area === 0 && p.z <= plan[0].z0 + 1e-6, `aft z ${aft.z.toFixed(2)} (end ${aisle.z1}), back z ${p.z.toFixed(2)} area ${p.area}`);
  }
}

// --- keys held across a mode change ------------------------------------------------------------
// The real input module on a bare EventTarget: W held while walking must not pitch the aircraft
// when C drops back to flight, and the throttle lever and the parking brake survive the change.
{
  globalThis.document ??= {};
  const target = new EventTarget();
  const key = (type, code) => target.dispatchEvent(Object.assign(new Event(type), { code, repeat: false, preventDefault() {} }));
  const input = createInput(target);
  input.setMode('flight');
  key('keydown', 'ShiftLeft');
  for (let i = 0; i < 24; i++) input.update(dt); // below 0.3, where the lever releases the brake
  key('keyup', 'ShiftLeft');
  const lever = input.state.throttle;
  input.state.parkingBrake = true;
  input.setMode('walk');
  key('keydown', 'KeyW');
  for (let i = 0; i < 12; i++) input.update(dt);
  const walking = input.walk().move.forward;
  input.setMode('flight');
  let c;
  for (let i = 0; i < 20; i++) c = input.update(dt);
  check('W held through walk → flight does not pitch', walking === 1 && Math.abs(c.pitch) < 1e-9, `walk forward ${walking}, pitch ${c.pitch}`);
  check('mode change keeps the throttle lever and the parking brake', c.throttle === lever && lever > 0.15 && c.brake === true, `lever ${lever.toFixed(2)} → ${c.throttle.toFixed(2)}, brake ${c.brake}`);
  key('keyup', 'KeyW');
  key('keydown', 'KeyW');
  for (let i = 0; i < 20; i++) c = input.update(dt);
  check('a fresh W press after release flies again', c.pitch < -0.5, `pitch ${c.pitch.toFixed(2)}`);
  key('keyup', 'KeyW');
  key('keydown', 'KeyS');
  input.setMode('walk');
  check('S held from flight into walk does not walk', input.walk().move.forward === 0);
  key('keyup', 'KeyS');
  key('keydown', 'KeyS');
  check('a fresh S press walks aft', input.walk().move.forward === -1);
}

// --- departure objective after an early rotation -----------------------------------------------
// Hold full back stick from the start so the Capung balloons off below Vr, then fly level: the
// rotate step must still tick once it is plainly flying, and the departure must carry on.
{
  const w = createWorldModel('jakarta');
  w.setActiveField('jakarta', FLEET.capung.wing.semiSpan * 2);
  for (const early of [true, false]) {
    const f = new FlightModel(w, FLEET.capung);
    const m = new Missions(w, f, 'sortie', null);
    let liftKt = null;
    for (let i = 0; i < 60 * 40; i++) {
      const pitch = f.onGround ? (early || f.airspeed > f.f.rotateSpeed ? 1 : 0) : clamp((8 * DEG - f.pitch) * 5, -0.6, 1);
      f.update(dt, { pitch, roll: 0, yaw: 0, throttle: 1, brake: false });
      for (const e of f.drainEvents()) {
        if (e.type === 'liftoff' && liftKt === null) liftKt = e.speed * UNITS.KT;
        m.onEvent(e);
      }
      m.update(dt);
    }
    const steps = Object.fromEntries(m.missions[0].steps.map((s) => [s.id, s.done]));
    check(`Capung departure after ${early ? 'an early' : 'a normal'} rotation ticks rotate and climb`, steps.rotate && steps.climb && !f.crashed, `lift-off ${liftKt?.toFixed(1)} kt (Vr ${(f.f.rotateSpeed * UNITS.KT).toFixed(0)}), agl ${(f.agl * UNITS.FT).toFixed(0)} ft, ${JSON.stringify(steps)}`);
  }
}

// --- walk autopilot ----------------------------------------------------------------------------
{
  const w = createWorldModel('jakarta');
  w.setActiveField('jakarta', FLEET.kepodang.wing.semiSpan * 2);
  const f = new FlightModel(w, FLEET.kepodang);
  f.pos.set(-3000, 900, 2000);
  f.quat.setFromEuler(new Euler(2 * DEG, -90 * DEG, -12 * DEG));
  f.vel.set(105, 0, 0);
  f.onGround = false;
  f.gear = f.gearTarget = 1;
  f.updateDerived();
  const hold = engageHold(f);
  const throttle = 0.62;
  for (let i = 0; i < 60 * 40; i++) f.update(dt, { ...holdControls(hold, f), throttle });
  check('autopilot levels the wings', Math.abs(f.bank) < 3 * DEG, `bank ${(f.bank / DEG).toFixed(1)}°`);
  check('autopilot holds altitude', Math.abs(f.altitude - hold.altitude) < 40, `${(f.altitude - hold.altitude).toFixed(1)} m drift, VS ${f.verticalSpeed.toFixed(2)} m/s`);
  check('autopilot leaves throttle and gear alone', f.throttle === throttle && f.gearTarget === 1);
}

// --- fighter take-off --------------------------------------------------------------------------
{
  const f = new FlightModel(world, FLEET.walet);
  let liftoff = null;
  for (let i = 0; i < 60 * 40 && !liftoff; i++) {
    const pitch = f.airspeed > f.f.rotateSpeed ? clamp((10 * DEG - f.pitch) * 5, -0.5, 1) : 0;
    f.update(dt, { pitch, roll: 0, yaw: 0, throttle: 1, brake: false });
    for (const e of f.drainEvents()) if (e.type === 'liftoff') liftoff = { t: i * dt, speed: e.speed };
  }
  check('fighter lifts off on the Calder strip', !!liftoff && !f.crashed, liftoff ? `${liftoff.t.toFixed(1)} s, ${(liftoff.speed * UNITS.KT).toFixed(0)} kt` : 'never');
}

console.log(failed ? `${failed} check(s) failed` : 'core tests: all checks passed');
process.exit(failed ? 1 : 0);
