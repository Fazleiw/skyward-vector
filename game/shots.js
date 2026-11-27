// Named, frozen states for screenshots. Each shot picks a mode, an aircraft, a field and a time of
// day, poses the aircraft from world data (runway frames, combat patrols, travel places, heightAt,
// never a hard-coded height), writes its attitude explicitly, puts the mission, combat or travel
// state where the pose implies, and aims a camera. Combat state is reached by running the real
// combat code (rounds fired, hits taken), not by painting numbers. The simulation stays frozen
// while a shot is held, so nothing drifts out of frame.
import { COMBAT, RUNWAY } from './core/config.js';
import { Euler } from './core/vec.js';
import { CITY_SITES } from './core/world.js';
import { chooseNext } from './core/travel.js';
import * as THREE from 'three';

const DEG = Math.PI / 180;

// Pose the aircraft in flight: heading and bank in degrees, flight path angle in degrees.
function pose(game, { x, z, alt, agl, heading, pitch = 2, bank = 0, path = 0, speed, gear = 1, throttle = 0.6 }) {
  const f = game.flight;
  const y = agl !== undefined ? game.world.groundHeight(x, z) + agl + f.f.gearHeight : alt;
  f.pos.set(x, y, z);
  f.quat.setFromEuler(new Euler(pitch * DEG, -heading * DEG, -bank * DEG));
  const h = heading * DEG;
  const g = path * DEG;
  f.vel.set(Math.sin(h) * Math.cos(g), Math.sin(g), -Math.cos(h) * Math.cos(g)).scale(speed);
  f.onGround = false;
  f.gear = f.gearTarget = gear;
  f.throttle = throttle;
  game.input.state.throttle = throttle;
  game.input.state.parkingBrake = false;
  if (f.engine.kind === 'jet') f.n1 = f.engine.idle + (1 - f.engine.idle) * throttle;
  else f.rpm = f.engine.idle + (f.engine.max - f.engine.idle) * throttle;
  f.gLoad = 1;
  f.flex = f.f.flex;
  f.updateDerived();
}

// Short final on threshold 1 of the active runway: `out` metres before the threshold, on the
// 3 degree slope the PAPI defines (it aims at the touchdown point, papiDistance past the
// threshold, so the wheels cross the threshold at about 50 ft), plus `high` metres.
function onFinal(game, out, high = 0, extra = {}) {
  const rw = game.world.runway;
  const p = rw.toWorld(-rw.halfLength - out, extra.across ?? 0);
  const alt = rw.elevation + Math.tan(RUNWAY.glideSlope) * (out + RUNWAY.papiDistance) + game.flight.f.gearHeight + high;
  pose(game, { x: p.x, z: p.z, alt, heading: (rw.heading / DEG + 360) % 360, pitch: 2.5, path: -3, speed: game.flight.f.approachSpeed, gear: 0, throttle: 0.45, ...extra });
}

// Put the sortie in the state a pose implies: which mission, which steps are already done.
function missionState(game, index, done, gateIndex, score) {
  const ms = game.missions;
  ms.index = index;
  ms.score = score;
  ms.gateIndex = gateIndex;
  ms.missions.forEach((m, i) => m.steps.forEach((s) => (s.done = i < index || done.includes(s.id))));
  game.world.course.gates.forEach((g, i) => game.world.course.setState(i, i < gateIndex ? 'done' : i === gateIndex && index === 1 ? 'next' : 'pending'));
  ms.messages.length = 0;
}

function bearing(from, to) {
  return (Math.atan2(to.x - from.x, -(to.z - from.z)) / DEG + 360) % 360;
}

const jakarta = () => CITY_SITES.find((c) => c.id === 'jakarta');

// Put the hop in the state a pose implies: rings flown, the clock, where the lift-off happened.
function hopState(game, ringIndex, time, liftoffAt) {
  const hop = game.hop;
  hop.reset();
  hop.phase = 'airborne';
  hop.time = time;
  hop.liftoffAt = liftoffAt;
  hop.ringIndex = ringIndex;
  hop.threaded = ringIndex;
  hop.course.gates.forEach((g, i) => {
    g.state = i < ringIndex ? 'done' : i === ringIndex ? 'next' : 'pending';
    g.result = i < ringIndex ? 'threaded' : undefined;
  });
  game.hopRings.sync();
  game.missions.messages.length = 0;
}

// Behind a drone of the training range, closing on it, the gun running: the real combat code fires.
function rangeEngagement(game, { back = 150, side = 12, above = 14, speed = 120, bank = 12 } = {}) {
  const cb = game.combat;
  missionState(game, 1, ['kill1'], 0, 1150);
  const prey = cb.targets[2];
  cb.placeOnPatrol(prey, 37);
  cb.damageTarget(cb.targets[0], COMBAT.drone.hp, 'missile');
  cb.targets[0].down = true;
  for (let i = 0; i < 2; i++) cb.hitPlayer(COMBAT.drone.hitDamage, prey);
  const h = prey.heading * DEG;
  const b = { x: -Math.sin(h), z: Math.cos(h) };
  const p = { x: prey.pos.x + b.x * back - b.z * side, z: prey.pos.z + b.z * back + b.x * side };
  pose(game, { x: p.x, z: p.z, alt: prey.pos.y + above, heading: bearing(p, prey.pos), pitch: -3, bank, speed, gear: 1, throttle: 0.97 });
  for (let i = 0; i < 40; i++) cb.update(1 / 60, { gun: i > 8, missile: false });
  game.missions.score = 1150 + cb.score;
  game.missions.messages.length = 0;
  return prey;
}

// QA probes the browser test calls through window.__game.qa. clipReport casts rays from the live
// camera through a grid across the whole frustum against everything drawn of the aircraft and its
// cockpit, and reports the nearest surface: anything under the near plane would be sliced open, so
// extreme head angles are checked against real geometry, not a bounding box.
const ray = new THREE.Raycaster();
export const QA = {
  clipReport(game, steps = 7) {
    const cam = game.camera;
    cam.updateMatrixWorld(true);
    game.model.group.updateMatrixWorld(true);
    const targets = [];
    game.model.group.traverse((o) => {
      if (!o.isMesh) return;
      let visible = true;
      for (let p = o; p; p = p.parent) if (!p.visible) visible = false;
      if (visible) targets.push(o);
    });
    let min = Infinity;
    let hit = '';
    const ndc = new THREE.Vector2();
    for (let i = 0; i < steps; i++) {
      for (let j = 0; j < steps; j++) {
        ndc.set((i / (steps - 1)) * 2 - 1, (j / (steps - 1)) * 2 - 1);
        ray.setFromCamera(ndc, cam);
        ray.near = 0;
        ray.far = 3;
        const h = ray.intersectObjects(targets, false)[0];
        if (!h) continue;
        // Distance along the view axis, which is what the near plane clips.
        const along = h.point.clone().sub(cam.position).dot(cam.getWorldDirection(new THREE.Vector3()));
        if (along < min) {
          min = along;
          hit = `${h.object.geometry.type}${h.object.material?.blending === THREE.AdditiveBlending ? ' (glass)' : ''}`;
        }
      }
    }
    return { nearestAlongView: min === Infinity ? null : min, near: cam.near, nearestKind: hit, fov: cam.fov };
  },
};

export const SHOTS = {
  // Cover: short final into Jakarta 27 in the widebody, gear down, the runway dead ahead with its
  // threshold, numbers, centreline, edge lights and PAPI, and the skyline with Monas beyond it.
  cover: {
    mode: 'sortie', aircraft: 'rajawali', field: 'jakarta', time: 'day', view: 'chase',
    setup(game) {
      missionState(game, 2, ['turnBack', 'gearDown', 'lineUp'], 5, 3650);
      onFinal(game, 260, 0);
      game.rig.shot = { x: -0.12, y: 1.25, z: 1.0, lookZ: 4, lookY: -2.63, fov: 44 };
    },
  },
  // Cockpit: the widebody's flight deck on a longer final into 27, displays lit, the runway with its
  // lights and the skyline with Monas ahead through the glass.
  cockpit: {
    mode: 'sortie', aircraft: 'rajawali', field: 'jakarta', time: 'day', view: 'cockpit',
    setup(game) {
      missionState(game, 2, ['turnBack', 'gearDown', 'lineUp'], 5, 3650);
      onFinal(game, 950, 0);
      game.rig.cockpitLook = { yaw: 0.02, pitch: -0.2 };
    },
  },
  // Combat: the trainer chasing a patrol drone over the Calder volcano with the gun firing, the drone
  // already hit and smoking, one drone down, the engine hit and the hull dented.
  // The range is the fighter's alone now; this name stays for older tooling and matches `fighter`.
  combat: {
    mode: 'combat', aircraft: 'walet', field: 'calder', time: 'day', view: 'chase',
    setup(game) {
      SHOTS.fighter.setup(game);
    },
  },
  // Travel: the turboprop in free flight over the archipelago, the next place's beacon ahead over the
  // sound, the volcano and the open sea around, three places already found.
  travel: {
    mode: 'travel', aircraft: 'kepodang', field: 'calder', time: 'day', view: 'chase',
    setup(game) {
      const tr = game.travel;
      for (const id of ['westreach', 'saddle', 'monas']) {
        const p = tr.places.find((q) => q.id === id);
        p.discovered = true;
      }
      tr.found = 3;
      const p = { x: -2700, z: 2500 };
      chooseNext(tr, { x: 2000, z: 250 });
      const target = tr.places[tr.next];
      pose(game, { x: p.x, z: p.z, alt: 420, heading: bearing(p, target) - 6, pitch: 1.5, bank: -8, speed: 105, gear: 1, throttle: 0.7 });
      game.rig.shot = { x: 0.35, y: 1.6, z: 1.0, lookZ: 6, lookY: -2.2, fov: 58 };
    },
  },
  // Fighter: the SV-7 Walet closing on a training drone over the Calder volcano, gun running, the
  // drone boxed and hit, one drone already down, light damage on the hull.
  fighter: {
    mode: 'combat', aircraft: 'walet', field: 'calder', time: 'day', view: 'chase',
    setup(game) {
      const prey = rangeEngagement(game, { back: 135, side: 9, above: 12, speed: 115, bank: 14 });
      game.missions.say(`HIT · ${prey.name}`, 'good', 3);
      game.rig.shot = { x: 0.32, y: 1.25, z: 0.9, lookZ: 3.2, lookY: -1.1, fov: 52 };
    },
  },
  // The same engagement from the seat: the conformal HUD on the combiner over the drone.
  fighterCockpit: {
    mode: 'combat', aircraft: 'walet', field: 'calder', time: 'day', view: 'cockpit',
    setup(game) {
      rangeEngagement(game, { back: 260, side: 4, above: 6, speed: 115, bank: 8 });
      game.rig.cockpitLook = { yaw: 0, pitch: -0.12 };
    },
  },
  // Travel deck at sunset: the narrowbody on a long final into Jakarta 27 with the low sun ahead and
  // to the right, the glare on the windscreen, the runway lights and the skyline through the glass.
  deckDusk: {
    mode: 'travel', aircraft: 'alap', field: 'jakarta', time: 'dusk', view: 'cockpit',
    setup(game) {
      const tr = game.travel;
      for (const id of ['crater', 'westreach', 'garam', 'port']) tr.places.find((q) => q.id === id).discovered = true;
      tr.found = 4;
      tr.next = tr.places.findIndex((q) => q.id === 'monas');
      onFinal(game, 1500, 0, { pitch: 2.5 });
      game.rig.cockpitLook = { yaw: 0.06, pitch: -0.13 };
    },
  },
  // Capung hop: the ultralight low over Calder's runway between rings 1 and 2, the next ring and the
  // pylons ahead, the landing box painted on the runway below.
  capung: {
    mode: 'hop', aircraft: 'capung', field: 'calder', time: 'day', view: 'chase',
    setup(game) {
      hopState(game, 1, 15.2, 96);
      const rw = game.world.runway;
      const g = game.hop.course.gates[1];
      const a = game.hop.startAlong + 470;
      const p = rw.toWorld(a, -10);
      pose(game, { x: p.x, z: p.z, agl: g.centre.y - game.world.groundHeight(g.centre.x, g.centre.z) - 2.5, heading: bearing(p, g.centre), pitch: 3, bank: -9, speed: 27, gear: 0, throttle: 0.85 });
      game.rig.shot = { x: 0.42, y: 0.75, z: 0.8, lookZ: 2.2, lookY: -0.3, fov: 56 };
    },
  },
  // From the Capung's seat: the nose, the two-blade prop at idle-plus power and the ring ahead.
  capungCockpit: {
    mode: 'hop', aircraft: 'capung', field: 'calder', time: 'day', view: 'cockpit',
    setup(game) {
      SHOTS.capung.setup(game);
      const f = game.flight;
      f.rpm = f.engine.idle + 600;
      game.rig.cockpitLook = { yaw: 0, pitch: -0.1 };
    },
  },
  // A prop close-up at the field: the Capung parked at the threshold at idle, camera off the nose.
  capungProp: {
    mode: 'hop', aircraft: 'capung', field: 'calder', time: 'day', view: 'free',
    setup(game) {
      const f = game.flight;
      const fwd = new THREE.Vector3(f.forward.x, 0, f.forward.z).normalize();
      const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
      const prop = new THREE.Vector3(f.pos.x, f.pos.y, f.pos.z).addScaledVector(fwd, 2.5);
      game.freeCamera = { pos: prop.clone().addScaledVector(fwd, 3.4).addScaledVector(right, 2.2).add(new THREE.Vector3(0, 0.6, 0)), look: prop.clone().add(new THREE.Vector3(0, -0.2, 0)), fov: 45 };
    },
  },
  // Standing in the regional turboprop's cabin aisle, parked at Calder, looking aft down the rows.
  walkAisle: {
    mode: 'travel', aircraft: 'kepodang', field: 'calder', time: 'day', view: 'walk',
    setup(game) {
      game.cockpit.placeWalker(0, -2, Math.PI, -0.1);
      for (let i = 0; i < 30; i++) game.cockpit.stepWalk({ forward: 0, strafe: 0 }, { x: 0, y: 0 }, false, 1 / 30);
    },
  },
  // Walk: standing in the flight-deck doorway looking aft into the upper deck, skyline in the windows.
  walk: {
    mode: 'sortie', aircraft: 'rajawali', field: 'jakarta', time: 'dusk', view: 'walk',
    setup(game) {
      missionState(game, 1, ['gate1'], 1, 1500);
      const cbd = jakarta();
      const p = { x: cbd.x + 900, z: cbd.z + 1500 };
      pose(game, { x: p.x, z: p.z, alt: 470, heading: 2, pitch: 1.5, bank: 0, speed: 120, gear: 1, throttle: 0.6 });
      const d = game.flight.spec.cockpit.deck;
      game.cockpit.placeWalker(0.42, d.back - 0.35, 0.30, -0.12);
    },
  },
  // Approach: a lower, wider look at the same final, for checking the runway paint and lights.
  approach: {
    mode: 'sortie', aircraft: 'rajawali', field: 'jakarta', time: 'day', view: 'chase',
    setup(game) {
      missionState(game, 2, ['turnBack', 'gearDown', 'lineUp'], 5, 3650);
      onFinal(game, 820, 3);
      game.rig.shot = { x: -0.28, y: 1.1, z: 0.85, lookZ: 3.2, lookY: -1.4, fov: 60 };
    },
  },
  // Live QC: the real frame loop running unfrozen for a few seconds, so combat events, effects on
  // moving targets and travel discovery are exercised in the browser, not only posed.
  liveCombat: {
    mode: 'combat', aircraft: 'walet', field: 'calder', time: 'day', view: 'chase', live: true, frames: 150,
    setup(game) {
      SHOTS.fighter.setup(game);
      game.missions.messages.length = 0;
    },
    controls: (game) => ({ gun: game.combat.gun.heat < 0.8, missile: game.time > 2.5, throttle: 0.95, pitch: 0, roll: 0, yaw: 0 }),
  },
  liveTravel: {
    mode: 'travel', aircraft: 'kepodang', field: 'calder', time: 'day', view: 'chase', live: true, frames: 90,
    setup(game) {
      const tr = game.travel;
      const crater = tr.places.find((p) => p.id === 'crater');
      const p = { x: crater.x - 1100, z: crater.z + 300 };
      pose(game, { x: p.x, z: p.z, alt: 520, heading: bearing(p, crater), pitch: 2, speed: 110, gear: 1, throttle: 0.7 });
      chooseNext(tr, p);
      game.rig.shot = { x: 0.3, y: 1.4, z: 1.0, lookZ: 4, lookY: -1.6, fov: 58 };
    },
    controls: () => ({ throttle: 0.7, pitch: 0.05, roll: 0, yaw: 0 }),
  },
  // QC shots for the rest of the fleet and the other fields.
  kestrel: {
    mode: 'sortie', aircraft: 'kestrel', field: 'calder', time: 'day', view: 'chase',
    setup(game) {
      missionState(game, 1, ['gate1', 'gate2', 'gate3'], 3, 2250);
      const gate = game.world.course.gates[3];
      const dir = new THREE.Vector3(gate.normal.x, 0, gate.normal.z).normalize();
      const p = { x: gate.centre.x - dir.x * 160, z: gate.centre.z - dir.z * 160 };
      pose(game, { x: p.x, z: p.z, alt: gate.centre.y - 4, heading: bearing(p, gate.centre), pitch: 2, bank: 10, speed: 82, gear: 1, throttle: 0.85 });
      game.rig.shot = { x: 0.2, y: 1.2, z: 1, lookZ: 2, lookY: -0.2 };
    },
  },
  kepodang: {
    mode: 'sortie', aircraft: 'kepodang', field: 'surabaya', time: 'day', view: 'chase',
    setup(game) {
      missionState(game, 1, ['gate1'], 1, 1000);
      const gate = game.world.course.gates[1];
      const dir = new THREE.Vector3(gate.normal.x, 0, gate.normal.z).normalize();
      const p = { x: gate.centre.x - dir.x * 400, z: gate.centre.z - dir.z * 400 };
      pose(game, { x: p.x, z: p.z, alt: gate.centre.y, heading: bearing(p, gate.centre), pitch: 2, bank: -8, speed: 105, gear: 1, throttle: 0.75 });
      game.rig.shot = { x: -0.3, y: 1.2, z: 1, lookZ: 2, lookY: -0.4 };
    },
  },
  alap: {
    mode: 'sortie', aircraft: 'alap', field: 'denpasar', time: 'day', view: 'chase',
    setup(game) {
      missionState(game, 2, ['turnBack', 'gearDown', 'lineUp'], 5, 3600);
      onFinal(game, 1400, 0, { pitch: 3 });
      game.rig.shot = { x: 0.3, y: 1.2, z: 0.9, lookZ: 3, lookY: -1.2 };
    },
  },
  kestrelCockpit: {
    mode: 'sortie', aircraft: 'kestrel', field: 'calder', time: 'day', view: 'cockpit',
    setup(game) {
      missionState(game, 0, ['throttle', 'rotate', 'gearUp'], 0, 0);
      const rw = game.world.runway;
      const p = rw.toWorld(rw.halfLength + 600, 0);
      pose(game, { x: p.x, z: p.z, agl: 160, heading: 0, pitch: 5, path: 3, speed: 70, gear: 1, throttle: 1 });
      game.rig.cockpitLook = { yaw: 0, pitch: -0.12 };
    },
  },
  alapCockpit: {
    mode: 'sortie', aircraft: 'alap', field: 'denpasar', time: 'day', view: 'cockpit',
    setup(game) {
      SHOTS.alap.setup(game);
      game.rig.cockpitLook = { yaw: 0, pitch: -0.15 };
    },
  },
  // The hangar screen, with the selection orbiting behind it.
  hangar: {
    mode: 'sortie', aircraft: 'rajawali', field: 'jakarta', time: 'day', view: 'orbit', hangar: true,
    setup() {},
  },
  // Overviews for checking the cities and airports from the air.
  jakartaOverview: {
    mode: 'sortie', aircraft: 'rajawali', field: 'jakarta', time: 'day', view: 'free',
    setup(game) {
      const c = jakarta();
      game.freeCamera = { pos: new THREE.Vector3(c.x + 3800, 1500, c.z + 3600), look: new THREE.Vector3(c.x, 60, c.z) };
      pose(game, { x: c.x + 2000, z: c.z + 1500, alt: 600, heading: 270, speed: 120 });
    },
  },
  duskOverview: {
    mode: 'sortie', aircraft: 'rajawali', field: 'jakarta', time: 'dusk', view: 'free',
    setup(game) {
      SHOTS.jakartaOverview.setup(game);
    },
  },
};
