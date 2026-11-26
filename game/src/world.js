// The world: assembles terrain, sea, sky, the four airfields, the three cities, forests, the
// crater's lava and the active gate course, and is the one place the rest of the game asks about
// the ground (heightAt, groundHeight, surfaceAt). setActiveField() moves the fine terrain patch
// and rebuilds the course; setTimeOfDay() switches day and dusk everywhere at once.
import * as THREE from 'three';
import { CITIES, PALETTE, SEED, SORTIES, TIME_OF_DAY, WORLD } from './config.js';
import { createAirport } from './airport.js';
import { createCity } from './city.js';
import { createCourse } from './gates.js';
import { AIRFIELDS, airfieldById, mainRunway } from './geography.js';
import { GLOW_BOOST } from './glow.js';
import { createRandom, smoothstep } from './noise.js';
import { createSky } from './sky.js';
import { createHeightSampler, createTerrain, spineSide } from './terrain.js';

// A tileable ripple normal map built from integer-frequency waves, so the tiling never shows a seam.
function createRippleNormals(size = 128) {
  const data = new Uint8Array(size * size * 4);
  const waves = [[3, 1, 0.9, 0.0], [-2, 4, 0.7, 1.3], [5, -3, 0.45, 2.1], [1, 7, 0.35, 4.0], [-7, -2, 0.3, 5.2], [9, 5, 0.18, 0.7]];
  const n = new THREE.Vector3();
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let dx = 0;
      let dy = 0;
      for (const [kx, ky, amp, ph] of waves) {
        const c = Math.cos(Math.PI * 2 * ((kx * x) / size + (ky * y) / size) + ph) * amp;
        dx += c * kx;
        dy += c * ky;
      }
      n.set(-dx * 0.06, -dy * 0.06, 1).normalize();
      const i = (y * size + x) * 4;
      data[i] = Math.round((n.x * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round((n.y * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round((n.z * 0.5 + 0.5) * 255);
      data[i + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

function createSea(scene) {
  const normals = createRippleNormals();
  normals.repeat.set(1100, 1100);
  const material = new THREE.MeshPhongMaterial({
    color: PALETTE.sea, specular: 0x9fb4c4, shininess: 80, normalMap: normals,
    normalScale: new THREE.Vector2(0.5, 0.5), transparent: true, opacity: 0.8,
  });
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(120000, 120000).rotateX(-Math.PI / 2), material);
  sea.position.y = WORLD.seaLevel;
  sea.receiveShadow = true;
  sea.name = 'sea';
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(120000, 120000).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: PALETTE.seabed }));
  floor.position.y = WORLD.seabed - 1.5;
  floor.name = 'seabed';
  scene.add(floor, sea);
  return { sea, normals };
}

// Low-poly trees over the green slopes of the islands and the mainland hills.
function createForest(scene, terrain) {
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
    const s = terrain.weightsAt(x, z);
    if (s.h < f.minHeight || s.h > (mainland ? 900 : f.maxHeight)) continue;
    if (s.crater > 0.05 || s.pad > 0.02 || s.urban > 0.02 || s.paddy > 0.1) continue;
    if (terrain.slopeAt(x, z) > f.maxSlope) continue;
    if (terrain.weightsAt(x + 40, z).urban > 0.01) continue;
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

export function createWorld(scene, renderer, fieldId) {
  let field = airfieldById(fieldId);
  const sampler = createHeightSampler(SEED);
  const terrain = createTerrain(scene, sampler, mainRunway(field));
  const heightAt = terrain.heightAt;
  const { sea, normals } = createSea(scene);
  const sky = createSky(scene, renderer);
  const anisotropy = renderer.capabilities.getMaxAnisotropy();
  const airports = AIRFIELDS.map((f) => createAirport(scene, f, heightAt, anisotropy));
  const cities = CITIES.map((c) => createCity(scene, c, heightAt));
  createForest(scene, terrain);
  const lava = createLavaPool(scene, heightAt);
  const course = createCourse(scene, heightAt);
  const allRunways = AIRFIELDS.flatMap((f) => f.runways);

  // What a wheel or the camera would rest on: terrain, or the sea surface over water.
  function groundHeight(x, z) {
    return Math.max(heightAt(x, z), WORLD.seaLevel);
  }
  function surfaceAt(x, z) {
    for (const r of allRunways) if (r.contains(x, z)) return 'runway';
    if (heightAt(x, z) < WORLD.seaLevel + 0.05) return 'water';
    return 'ground';
  }
  function runwayAt(x, z) {
    return allRunways.find((r) => r.contains(x, z)) || null;
  }

  const world = {
    sampler,
    terrain,
    heightAt,
    groundHeight,
    surfaceAt,
    runwayAt,
    spineSide,
    airports,
    cities,
    course,
    sky,
    get field() {
      return field;
    },
    get runway() {
      return mainRunway(field);
    },
    get sortie() {
      return SORTIES[field.sortie];
    },
    // Make a field active: fine terrain around it, and its sortie's gates sized to the aircraft.
    setActiveField(id, span) {
      field = airfieldById(id);
      const rw = mainRunway(field);
      terrain.setPatch(rw.x, rw.z);
      const out = rw.toWorld(rw.halfLength + 2500, 0);
      course.build(SORTIES[field.sortie], rw, span, new THREE.Vector3(out.x, rw.elevation + 400, out.z));
    },
    setTimeOfDay(name) {
      sky.setTimeOfDay(name);
      const p = TIME_OF_DAY[name] || TIME_OF_DAY.day;
      sea.material.color.setHex(p.seaColor);
      GLOW_BOOST.value = 1 + p.night * 0.8;
      for (const a of airports) a.setNight(p.night);
      for (const c of cities) c.setNight(p.night);
    },
    update(time, camera, focus) {
      sky.update(time, camera, focus);
      course.update(time);
      for (const a of airports) a.update(focus);
      normals.offset.set(time * 0.004, time * 0.0025);
      lava.material.color.setScalar(0.85 + 0.15 * Math.sin(time * 1.7));
    },
  };
  return world;
}
