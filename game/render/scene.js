// The three.js scene for a core world: terrain, sea, sky, the four airfields, the three cities,
// forests, the crater's lava, the gate rings of the active sortie and the travel beacons. The core
// world model (core/world.js) decides where everything is; this file only draws it and keeps the
// drawing in step: sync() follows the fine terrain patch and the gate course when they change, and
// setTimeOfDay() switches day and dusk everywhere at once.
import * as THREE from 'three';
import { CITIES, SEED, TIME_OF_DAY, WORLD } from '../core/config.js';
import { createRandom, smoothstep } from '../core/noise.js';
import { AIRFIELDS } from '../core/world.js';
import { createAirport } from './airport.js';
import { createCity } from './city.js';
import { createBeacons, createGateRings } from './gates.js';
import { GLOW_BOOST } from './glow.js';
import { createSea } from './sea.js';
import { createSky } from './sky.js';
import { createTerrain } from './terrain.js';

// Low-poly trees over the green slopes of the islands and the mainland hills.
function createForest(scene, ground) {
  const rand = createRandom(SEED + 23);
  const f = WORLD.forest;
  const total = f.count * 2;
  const forest = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 1, 6).translate(0, 0.5, 0), new THREE.MeshLambertMaterial({ color: 0xffffff }), total);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const dark = new THREE.Color(0x2c4a22);
  const light = new THREE.Color(0x4f7a32);
  const tint = new THREE.Color();
  let placed = 0;
  for (let tries = 0; tries < total * 10 && placed < total; tries++) {
    const mainland = tries % 2 === 1;
    const x = mainland ? (rand() - 0.5) * 21000 : (rand() - 0.5) * 6000;
    const z = mainland ? 5200 + rand() * 6000 : (rand() - 0.5) * 5800;
    const s = ground.weightsAt(x, z);
    if (s.h < f.minHeight || s.h > (mainland ? 900 : f.maxHeight)) continue;
    if (s.crater > 0.05 || s.pad > 0.02 || s.urban > 0.02 || s.paddy > 0.1) continue;
    if (ground.slopeAt(x, z) > f.maxSlope) continue;
    if (ground.weightsAt(x + 40, z).urban > 0.01) continue;
    const height = mainland ? 10 + rand() * 12 : 8 + rand() * 9;
    const width = height * (0.3 + rand() * 0.1);
    q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, rand() * Math.PI * 2);
    m.compose(new THREE.Vector3(x, s.h - 1.5, z), q, new THREE.Vector3(width, height, width));
    forest.setMatrixAt(placed, m);
    forest.setColorAt(placed, tint.copy(dark).lerp(light, rand() * 0.8 + smoothstep(120, 200, s.h) * 0.2));
    placed++;
  }
  forest.count = placed;
  forest.instanceMatrix.needsUpdate = true;
  if (forest.instanceColor) forest.instanceColor.needsUpdate = true;
  forest.computeBoundingSphere();
  forest.name = 'forest';
  scene.add(forest);
  return forest;
}

// A molten pool in the Calder crater floor, so the crater reads from the air at any distance.
function createLavaPool(scene, heightAt) {
  const c = WORLD.crater;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(128, 128, 8, 128, 128, 128);
  g.addColorStop(0, '#fff2a0');
  g.addColorStop(0.35, '#ff9a2a');
  g.addColorStop(0.75, '#d8360e');
  g.addColorStop(1, 'rgba(60, 14, 6, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const rand = createRandom(SEED + 31);
  for (let i = 0; i < 60; i++) {
    ctx.strokeStyle = `rgba(40, 10, 4, ${0.25 + rand() * 0.35})`;
    ctx.lineWidth = 2 + rand() * 5;
    ctx.beginPath();
    const a = rand() * Math.PI * 2;
    ctx.arc(128, 128, 20 + rand() * 80, a, a + 0.4 + rand() * 1.2);
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  let floor = heightAt(c.x, c.z);
  for (let a = 0; a < 12; a++) floor = Math.min(floor, heightAt(c.x + Math.cos(a) * c.rimRadius * 0.35, c.z + Math.sin(a) * c.rimRadius * 0.35));
  const pool = new THREE.Mesh(
    new THREE.CircleGeometry(c.rimRadius * 0.62, 48).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, toneMapped: false }),
  );
  pool.position.set(c.x, floor + 6, c.z);
  pool.renderOrder = 1;
  pool.name = 'lava';
  scene.add(pool);
  return pool;
}

export function createScene(scene, renderer, world, travel) {
  const heightAt = world.heightAt;
  const terrain = createTerrain(scene, world.ground, world.sampler);
  const sea = createSea(scene);
  const sky = createSky(scene, renderer);
  const anisotropy = renderer.capabilities.getMaxAnisotropy();
  const airports = AIRFIELDS.map((f) => createAirport(scene, f, heightAt, anisotropy));
  const cities = CITIES.map((c) => createCity(scene, c, heightAt));
  const forest = createForest(scene, world.ground);
  const lava = createLavaPool(scene, heightAt);
  const rings = createGateRings(scene, world.course);
  const beacons = createBeacons(scene, travel, world.groundHeight);

  return {
    sky,
    sea,
    airports,
    cities,
    rings,
    beacons,
    setQuality(profile) {
      terrain.setQuality(profile);
      sea.setQuality(profile);
      sky.setQuality(profile);
      forest.visible = profile.id !== 'low';
    },
    // Follow the core: a moved terrain patch or a rebuilt course redraws here.
    sync() {
      terrain.sync();
      rings.sync();
    },
    setTimeOfDay(name) {
      sky.setTimeOfDay(name);
      const p = TIME_OF_DAY[name] || TIME_OF_DAY.day;
      sea.setTimeOfDay(p);
      GLOW_BOOST.value = 1 + p.night * 0.8;
      for (const a of airports) a.setNight(p.night);
      for (const c of cities) c.setNight(p.night);
    },
    // showRings and showBeacons say which kind of course the current mode flies.
    update(time, camera, focus, { showRings = true, showBeacons = false } = {}) {
      sky.update(time, camera, focus);
      sea.update(time);
      rings.update(time, showRings);
      beacons.update(time, showBeacons);
      for (const a of airports) a.update(focus);
      lava.material.color.setScalar(0.85 + 0.15 * Math.sin(time * 1.7));
    },
  };
}
