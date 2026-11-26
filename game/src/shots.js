// Named, frozen camera states for screenshots. Each shot picks an aircraft, a field and a time of
// day, poses the aircraft from world data (gates, runway frames, heightAt, never a hard-coded
// height), writes its quaternion explicitly, sets the mission state the pose implies, and aims a
// camera. The simulation stays frozen while a shot is held, so nothing drifts out of frame.
import * as THREE from 'three';
import { RUNWAY, UNITS } from './config.js';
import { CITY_SITES } from './geography.js';

const DEG = Math.PI / 180;

// Pose the aircraft in flight: heading and bank in degrees, flight path angle in degrees.
function pose(game, { x, z, alt, agl, heading, pitch = 2, bank = 0, path = 0, speed, gear = 1, throttle = 0.6 }) {
  const f = game.flight;
  const y = agl !== undefined ? game.world.groundHeight(x, z) + agl + f.f.gearHeight : alt;
  f.pos.set(x, y, z);
  f.quat.setFromEuler(new THREE.Euler(pitch * DEG, -heading * DEG, -bank * DEG, 'YXZ'));
  const h = heading * DEG;
  const g = path * DEG;
  f.vel.set(Math.sin(h) * Math.cos(g), Math.sin(g), -Math.cos(h) * Math.cos(g)).multiplyScalar(speed);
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

export const SHOTS = {
  // Cover: the widebody over the Jakarta skyline, gear up, the skyline gate ahead.
  cover: {
    aircraft: 'rajawali', field: 'jakarta', time: 'day', view: 'chase',
    setup(game) {
      missionState(game, 1, ['gate1', 'gate2'], 2, 2250);
      const gate = game.world.course.gates[2];
      const dir = new THREE.Vector3(gate.normal.x, 0, gate.normal.z).normalize();
      const p = gate.centre.clone().addScaledVector(dir, -720);
      pose(game, { x: p.x, z: p.z, alt: gate.centre.y - 12, heading: bearing(p, gate.centre), pitch: 1.5, bank: 6, speed: 128, gear: 1, throttle: 0.72 });
      game.rig.shot = { x: 0.42, y: 0.50, z: 0.86, lookZ: 1.05, lookY: -0.30, fov: 56 };
    },
  },
  // Cockpit: the widebody's flight deck at dusk, displays lit, the city ahead through the glass.
  cockpit: {
    aircraft: 'rajawali', field: 'jakarta', time: 'dusk', view: 'cockpit',
    setup(game) {
      missionState(game, 2, ['turnBack'], 5, 4100);
      const cbd = jakarta();
      const p = { x: cbd.x + 4600, z: cbd.z + 900 };
      pose(game, { x: p.x, z: p.z, alt: 520, heading: bearing(p, cbd) + 4, pitch: 1, bank: -4, speed: 115, gear: 1, throttle: 0.55 });
      game.rig.cockpitLook = { yaw: 0.05, pitch: -0.2 };
    },
  },
  // Walk: standing in the flight-deck doorway looking aft into the upper deck, skyline in the windows.
  walk: {
    aircraft: 'rajawali', field: 'jakarta', time: 'dusk', view: 'walk',
    setup(game) {
      missionState(game, 1, ['gate1'], 1, 1500);
      const cbd = jakarta();
      const p = { x: cbd.x + 900, z: cbd.z + 1500 };
      pose(game, { x: p.x, z: p.z, alt: 470, heading: 2, pitch: 1.5, bank: 0, speed: 120, gear: 1, throttle: 0.6 });
      const d = game.flight.spec.cockpit.deck;
      game.cockpit.placeWalker(0.42, d.back - 0.35, 0.30, -0.12);
    },
  },
  // Approach: short final for Jakarta 09, gear down, threshold bars and edge lights ahead.
  approach: {
    aircraft: 'rajawali', field: 'jakarta', time: 'day', view: 'chase',
    setup(game) {
      missionState(game, 2, ['turnBack', 'gearDown', 'lineUp'], 5, 3650);
      const rw = game.world.runway;
      const out = 820;
      const p = rw.toWorld(-rw.halfLength - out, 0);
      const alt = rw.elevation + Math.tan(RUNWAY.glideSlope) * out + game.flight.f.gearHeight + 3;
      pose(game, { x: p.x, z: p.z, alt, heading: (rw.heading / DEG + 360) % 360, pitch: 2.5, path: -3, speed: game.flight.f.approachSpeed, gear: 0, throttle: 0.45 });
      game.rig.shot = { x: -0.28, y: 1.1, z: 0.85, lookZ: 3.2, lookY: -1.4, fov: 60 };
    },
  },
  // QC shots for the rest of the fleet and the other fields.
  kestrel: {
    aircraft: 'kestrel', field: 'calder', time: 'day', view: 'chase',
    setup(game) {
      missionState(game, 1, ['gate1', 'gate2', 'gate3'], 3, 2250);
      const gate = game.world.course.gates[3];
      const dir = new THREE.Vector3(gate.normal.x, 0, gate.normal.z).normalize();
      const p = gate.centre.clone().addScaledVector(dir, -160);
      pose(game, { x: p.x, z: p.z, alt: gate.centre.y - 4, heading: bearing(p, gate.centre), pitch: 2, bank: 10, speed: 82, gear: 1, throttle: 0.85 });
      game.rig.shot = { x: 0.2, y: 1.2, z: 1, lookZ: 2, lookY: -0.2 };
    },
  },
  kepodang: {
    aircraft: 'kepodang', field: 'surabaya', time: 'day', view: 'chase',
    setup(game) {
      missionState(game, 1, ['gate1'], 1, 1000);
      const gate = game.world.course.gates[1];
      const dir = new THREE.Vector3(gate.normal.x, 0, gate.normal.z).normalize();
      const p = gate.centre.clone().addScaledVector(dir, -400);
      pose(game, { x: p.x, z: p.z, alt: gate.centre.y, heading: bearing(p, gate.centre), pitch: 2, bank: -8, speed: 105, gear: 1, throttle: 0.75 });
      game.rig.shot = { x: -0.3, y: 1.2, z: 1, lookZ: 2, lookY: -0.4 };
    },
  },
  alap: {
    aircraft: 'alap', field: 'denpasar', time: 'day', view: 'chase',
    setup(game) {
      missionState(game, 2, ['turnBack', 'gearDown', 'lineUp'], 5, 3600);
      const rw = game.world.runway;
      const out = 1400;
      const p = rw.toWorld(-rw.halfLength - out, 0);
      const alt = rw.elevation + Math.tan(RUNWAY.glideSlope) * out + game.flight.f.gearHeight;
      pose(game, { x: p.x, z: p.z, alt, heading: (rw.heading / DEG + 360) % 360, pitch: 3, path: -3, speed: game.flight.f.approachSpeed, gear: 0, throttle: 0.45 });
      game.rig.shot = { x: 0.3, y: 1.2, z: 0.9, lookZ: 3, lookY: -1.2 };
    },
  },
  kestrelCockpit: {
    aircraft: 'kestrel', field: 'calder', time: 'day', view: 'cockpit',
    setup(game) {
      missionState(game, 0, ['throttle', 'rotate', 'gearUp'], 0, 0);
      const rw = game.world.runway;
      const p = rw.toWorld(rw.halfLength + 600, 0);
      pose(game, { x: p.x, z: p.z, agl: 160, heading: 0, pitch: 5, path: 3, speed: 70, gear: 1, throttle: 1 });
      game.rig.cockpitLook = { yaw: 0, pitch: -0.12 };
    },
  },
  alapCockpit: {
    aircraft: 'alap', field: 'denpasar', time: 'day', view: 'cockpit',
    setup(game) {
      SHOTS.alap.setup(game);
      game.rig.cockpitLook = { yaw: 0, pitch: -0.15 };
    },
  },
  // The hangar screen, with the selection orbiting behind it.
  hangar: {
    aircraft: 'rajawali', field: 'jakarta', time: 'day', view: 'orbit', hangar: true,
    setup() {},
  },
  // Overviews for checking the cities and airports from the air.
  jakartaOverview: {
    aircraft: 'rajawali', field: 'jakarta', time: 'day', view: 'free',
    setup(game) {
      const c = jakarta();
      game.freeCamera = { pos: new THREE.Vector3(c.x + 3800, 1500, c.z + 3600), look: new THREE.Vector3(c.x, 60, c.z) };
      pose(game, { x: c.x + 2000, z: c.z + 1500, alt: 600, heading: 270, speed: 120 });
    },
  },
  duskOverview: {
    aircraft: 'rajawali', field: 'jakarta', time: 'dusk', view: 'free',
    setup(game) {
      SHOTS.jakartaOverview.setup(game);
    },
  },
};

export function speedText(f) {
  return `${Math.round(f.airspeed * UNITS.KT)} KT`;
}
