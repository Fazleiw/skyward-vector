// Visual consequences. Tyre smoke on touchdown and a column of smoke with flickering fire over a
// wreck, so a landing or a crash reads as what happened. And the whole visible side of combat,
// drawn from core/combat.js state: the patrol drones and the range targets (which flash when hit,
// smoke when hurt and burn when killed), gun tracers, hostile fire, missiles with smoke trails and
// fireballs. Puffs come from one pool of sprites, reused.
import * as THREE from 'three';
import { createGlowPoints } from './glow.js';

const DEG = Math.PI / 180;

function puffTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
  g.addColorStop(0, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.45)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// A patrol drone: slim fuselage, long wing, twin fins, a pusher prop and orange bands, drawn about
// 22 m across so it reads in a chase view over sea or land. Nose toward -z, like the player's aircraft.
const DRONE_SCALE = 1.6;
const DRONE_GREY = 0x9aa4ae;

function droneModel(hot) {
  const group = new THREE.Group();
  const grey = new THREE.MeshStandardMaterial({ color: DRONE_GREY, roughness: 0.5, emissive: 0xff6a2a, emissiveIntensity: 0 });
  const stripe = new THREE.MeshStandardMaterial({ color: 0xff7a1a, roughness: 0.5, emissive: 0xff7a1a, emissiveIntensity: 0.25 });
  hot.push(grey);
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.55, 9, 12).rotateX(Math.PI / 2), grey);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.75, 12, 8), grey);
  nose.scale.set(1, 1, 1.8);
  nose.position.z = -4.5;
  const wing = new THREE.Mesh(new THREE.BoxGeometry(14, 0.22, 2.4), grey);
  wing.position.set(0, 0.1, 0.6);
  const band = new THREE.Mesh(new THREE.BoxGeometry(14.05, 0.24, 0.5), stripe);
  band.position.set(0, 0.1, -0.3);
  group.add(body, nose, wing, band);
  for (const side of [-1, 1]) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.9, 1.5), grey);
    fin.position.set(side * 1.6, 0.9, 3.9);
    fin.rotation.z = side * 0.25;
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.26, 1.1), stripe);
    tip.position.set(side * 6.9, 0.12, 0.4);
    group.add(fin, tip);
  }
  const boom = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.16, 0.8), grey);
  boom.position.set(0, 0.2, 4.2);
  const prop = new THREE.Mesh(new THREE.CircleGeometry(1.2, 20), new THREE.MeshBasicMaterial({ color: 0x222222, transparent: true, opacity: 0.35, side: THREE.DoubleSide }));
  prop.position.z = 4.6;
  group.add(boom, prop);
  group.traverse((o) => o.isMesh && (o.castShadow = true));
  const outer = new THREE.Group();
  group.scale.setScalar(DRONE_SCALE);
  outer.add(group);
  return outer;
}

// A range target on the airfield: a radar cabin with a turning dish, or a launcher truck.
function groundModel(kind, hot) {
  const group = new THREE.Group();
  const olive = new THREE.MeshStandardMaterial({ color: 0x5b6440, roughness: 0.8, emissive: 0xff6a2a, emissiveIntensity: 0 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2b2f2a, roughness: 0.9 });
  const marker = new THREE.MeshStandardMaterial({ color: 0xff7a1a, roughness: 0.6, emissive: 0xff7a1a, emissiveIntensity: 0.3 });
  hot.push(olive);
  let spinner = null;
  if (kind === 'radar') {
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(9, 4.5, 6), olive);
    cabin.position.y = 2.25;
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.7, 7, 8), dark);
    mast.position.y = 8;
    spinner = new THREE.Group();
    spinner.position.y = 11.5;
    const dish = new THREE.Mesh(new THREE.BoxGeometry(11, 3.2, 0.5), olive);
    dish.rotation.x = -0.3;
    spinner.add(dish);
    group.add(cabin, mast, spinner);
  } else {
    const truck = new THREE.Mesh(new THREE.BoxGeometry(4, 2.6, 12), olive);
    truck.position.y = 2.1;
    const cab = new THREE.Mesh(new THREE.BoxGeometry(3.8, 2.4, 3), olive);
    cab.position.set(0, 3.1, -5);
    const rails = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.4, 8), dark);
    rails.position.set(0, 5, 1.5);
    rails.rotation.x = 0.5;
    group.add(truck, cab, rails);
    for (let i = -1; i <= 1; i += 2) {
      for (const z of [-3, 1, 4]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 0.6, 12).rotateZ(Math.PI / 2), dark);
        wheel.position.set(i * 2.1, 0.9, z);
        group.add(wheel);
      }
    }
  }
  // A painted ring on the ground around the target, so it reads from the air.
  const ring = new THREE.Mesh(new THREE.RingGeometry(20, 23, 40).rotateX(-Math.PI / 2), marker);
  ring.position.y = 0.3;
  group.add(ring);
  group.traverse((o) => o.isMesh && (o.castShadow = true));
  return { group, spinner };
}

// A line-segment buffer for tracers: each segment is a head and a tail, rewritten every frame.
function tracerLines(count, color, opacity) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 6), 3));
  geometry.setDrawRange(0, 0);
  const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
    color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false,
  }));
  lines.frustumCulled = false;
  lines.renderOrder = 6;
  return lines;
}

export function createEffects(scene) {
  const tex = puffTexture();
  const pool = [];
  for (let i = 0; i < 260; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, color: 0xffffff }));
    s.visible = false;
    s.userData = { life: 0, ttl: 1, vel: new THREE.Vector3(), grow: 1, fire: false };
    scene.add(s);
    pool.push(s);
  }
  let next = 0;
  let wreck = null;
  let emit = 0;

  function spawn(pos, { ttl, vel, size, grow, color, opacity, fire = false }) {
    const s = pool[next];
    next = (next + 1) % pool.length;
    s.visible = true;
    s.position.set(pos.x, pos.y, pos.z);
    s.scale.setScalar(size);
    s.material.color.setHex(color);
    s.material.opacity = opacity;
    s.material.blending = fire ? THREE.AdditiveBlending : THREE.NormalBlending;
    Object.assign(s.userData, { life: 0, ttl, grow, fire, opacity });
    s.userData.vel.copy(vel);
  }

  const jitter = (k) => (Math.random() - 0.5) * k;
  function smoke(pos, k, dark = true) {
    spawn({ x: pos.x + jitter(3 * k), y: pos.y + 1, z: pos.z + jitter(3 * k) }, {
      ttl: 5, vel: new THREE.Vector3(1.5 + Math.random(), 6 + Math.random() * 3, jitter(1)), size: 5 * k, grow: 6 * k, color: dark ? 0x2a2624 : 0x8a8682, opacity: 0.7,
    });
  }
  function fire(pos, k) {
    spawn({ x: pos.x + jitter(2 * k), y: pos.y + 0.5, z: pos.z + jitter(2 * k) }, {
      ttl: 0.7, vel: new THREE.Vector3(0, 4, 0), size: 3 * k, grow: 1.5 * k, color: 0xff7a22, opacity: 0.9, fire: true,
    });
  }

  // --- combat visuals -------------------------------------------------------------------------
  const combatRoot = new THREE.Group();
  combatRoot.name = 'combat';
  scene.add(combatRoot);
  const hot = [];
  const visuals = new Map(); // target -> { group, spinner, hot }
  const rounds = tracerLines(400, 0xffd060, 0.95);
  const hostile = tracerLines(40, 0xff4a2a, 0.9);
  const trails = tracerLines(400, 0xd8d8d8, 0.55);
  combatRoot.add(rounds, hostile, trails);
  const missileHeads = createGlowPoints(new Array(24).fill(0), new Array(24).fill(1), { size: 3, minPixels: 4, maxPixels: 26, fadeFar: 12000 });
  // Lines draw one pixel wide in WebGL, so every round also gets a glowing head that reads.
  const roundHeads = createGlowPoints(new Array(400 * 3).fill(0), new Array(400 * 3).fill(0), { size: 1.4, minPixels: 5, maxPixels: 16, fadeFar: 4000 });
  combatRoot.add(missileHeads, roundHeads);
  const seenBlasts = new WeakSet();
  let smokeTimer = 0;

  function visualFor(t) {
    let v = visuals.get(t);
    if (v) return v;
    const mats = [];
    if (t.kind === 'drone') v = { group: droneModel(mats), spinner: null };
    else v = groundModel(t.model, mats);
    v.hot = mats;
    v.group.name = `target-${t.id}`;
    combatRoot.add(v.group);
    visuals.set(t, v);
    return v;
  }

  function writeSegments(lines, list, head, tail) {
    const arr = lines.geometry.attributes.position.array;
    const max = arr.length / 6;
    let n = 0;
    for (const item of list) {
      if (n >= max) break;
      const a = head(item);
      const b = tail(item);
      arr.set([a.x, a.y, a.z, b.x, b.y, b.z], n * 6);
      n++;
    }
    lines.geometry.setDrawRange(0, n * 2);
    lines.geometry.attributes.position.needsUpdate = true;
  }

  // Draw a combat state: null hides everything combat left behind.
  function syncCombat(combat, dt, time) {
    combatRoot.visible = !!combat;
    if (!combat) return;
    smokeTimer += dt;
    const puff = smokeTimer > 0.12;
    if (puff) smokeTimer = 0;
    for (const t of combat.targets) {
      const v = visualFor(t);
      v.group.position.set(t.pos.x, t.pos.y, t.pos.z);
      if (t.kind === 'drone') {
        const bank = t.alive ? 22 * DEG : 0.9;
        v.group.rotation.set(t.alive ? 0 : -0.5, -t.heading * DEG, bank, 'YXZ');
        v.group.visible = !t.down;
      } else {
        v.group.rotation.set(0, -t.heading * DEG, 0, 'YXZ');
        if (v.spinner && t.alive) v.spinner.rotation.y = time * 1.6;
      }
      const flash = t.hitFlash > 0 ? 1.4 : 0;
      for (const m of v.hot) {
        m.emissiveIntensity = flash;
        m.color.setHex(t.alive ? (t.kind === 'drone' ? DRONE_GREY : 0x5b6440) : 0x1d1a18);
      }
      // Hurt targets smoke; killed ones burn; a falling drone trails fire.
      if (puff) {
        const k = t.kind === 'drone' ? 0.8 : 1.4;
        if (!t.alive) {
          smoke(t.pos, k);
          fire(t.pos, k);
        } else if (t.hp < t.maxHp * 0.6) smoke(t.pos, k * 0.7, t.hp < t.maxHp * 0.3);
      }
    }
    writeSegments(rounds, combat.rounds, (r) => r.pos, (r) => ({ x: r.pos.x - r.vel.x * 0.035, y: r.pos.y - r.vel.y * 0.035, z: r.pos.z - r.vel.z * 0.035 }));
    const rp = roundHeads.geometry.attributes.position;
    const rc = roundHeads.geometry.attributes.color;
    for (let i = 0; i < rp.count; i++) {
      const r = combat.rounds[i];
      if (r) rp.setXYZ(i, r.pos.x, r.pos.y, r.pos.z);
      rc.setXYZ(i, r ? 1 : 0, r ? 0.78 : 0, r ? 0.3 : 0);
    }
    rp.needsUpdate = true;
    rc.needsUpdate = true;
    writeSegments(hostile, combat.incoming, (s) => s.from, (s) => s.to);
    const trailSegs = [];
    for (const m of combat.missiles) for (let i = 1; i < m.trail.length; i++) trailSegs.push([m.trail[i - 1], m.trail[i]]);
    writeSegments(trails, trailSegs, (s) => s[0], (s) => s[1]);
    const heads = missileHeads.geometry.attributes.position;
    const headCols = missileHeads.geometry.attributes.color;
    for (let i = 0; i < 8; i++) {
      const m = combat.missiles[i];
      if (m) heads.setXYZ(i, m.pos.x, m.pos.y, m.pos.z);
      headCols.setXYZ(i, m ? 1 : 0, m ? 0.8 : 0, m ? 0.5 : 0);
    }
    heads.needsUpdate = true;
    headCols.needsUpdate = true;
    for (const b of combat.blasts) {
      if (seenBlasts.has(b)) continue;
      seenBlasts.add(b);
      for (let i = 0; i < 14; i++) {
        spawn({ x: b.pos.x + jitter(b.size * 0.4), y: b.pos.y + jitter(b.size * 0.4), z: b.pos.z + jitter(b.size * 0.4) }, {
          ttl: 0.9 + Math.random() * 0.5, vel: new THREE.Vector3(jitter(18), 6 + Math.random() * 10, jitter(18)), size: b.size * 0.35, grow: b.size * 0.6, color: i % 3 ? 0xffa040 : 0xfff0b0, opacity: 0.95, fire: true,
        });
      }
      for (let i = 0; i < 6; i++) smoke(b.pos, b.size / 14);
    }
  }

  return {
    syncCombat,
    touchdown(pos, sink, scale = 1) {
      const n = Math.min(10, 3 + Math.round(sink * 2));
      for (let i = 0; i < n; i++) {
        spawn({ x: pos.x + jitter(2 * scale), y: pos.y + 0.3, z: pos.z + jitter(2 * scale) }, {
          ttl: 1.6, vel: new THREE.Vector3(jitter(2), 1 + Math.random(), jitter(2)),
          size: 2 * scale, grow: 2.5 * scale, color: 0xd8d8d8, opacity: 0.6,
        });
      }
    },
    crash(pos, scale = 1) {
      wreck = { pos: { x: pos.x, y: pos.y, z: pos.z }, scale };
    },
    clear() {
      wreck = null;
      for (const s of pool) s.visible = false;
      for (const v of visuals.values()) combatRoot.remove(v.group);
      visuals.clear();
    },
    update(dt) {
      if (wreck) {
        emit += dt;
        while (emit > 0.08) {
          emit -= 0.08;
          smoke(wreck.pos, wreck.scale);
          if (Math.random() < 0.6) fire(wreck.pos, wreck.scale);
        }
      }
      for (const s of pool) {
        if (!s.visible) continue;
        const u = s.userData;
        u.life += dt;
        if (u.life >= u.ttl) {
          s.visible = false;
          continue;
        }
        s.position.addScaledVector(u.vel, dt);
        s.scale.addScalar(u.grow * dt);
        s.material.opacity = u.opacity * (1 - u.life / u.ttl);
      }
    },
  };
}
