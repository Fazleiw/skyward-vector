// Procedural cities on the mainland coast. Each city is a road-grid ground decal (street lights
// at dusk), instanced buildings on a seeded block grid with towers clustered into skylines and
// heights falling off from the centre, terracotta-roofed sprawl, a waterfront (container port,
// shipyard or resort strip) and original landmarks: a twin-tower pair, an obelisk with a flame,
// a stadium bowl and cable-stayed bridges. One InstancedMesh per material keeps draw calls low.
import * as THREE from 'three';
import { SEED } from '../core/config.js';
import { createRandom } from '../core/noise.js';
import { CITY_SITES, coastZ, distanceToPolyline, inRunwayProtection, landmarkSite } from '../core/world.js';
import { createGlowPoints } from './glow.js';

const BLOCK = 120; // metres between minor roads
const MAJOR = 4; // every 4th road is an avenue
const FACADE_TILE = new THREE.Vector2(32, 57.6); // 8 window bays by 16 floors per texture tile

// Facade texture pair: the daytime wall with windows, and the emissive map of lit windows.
function facadeTextures(style, seed) {
  const W = 256;
  const H = 512;
  const day = document.createElement('canvas');
  const lit = document.createElement('canvas');
  day.width = lit.width = W;
  day.height = lit.height = H;
  const d = day.getContext('2d');
  const e = lit.getContext('2d');
  const rand = createRandom(seed);
  const glass = style === 'glass';
  d.fillStyle = glass ? '#9fb2c0' : style === 'white' ? '#ece8de' : '#b9b0a0';
  d.fillRect(0, 0, W, H);
  e.fillStyle = '#000';
  e.fillRect(0, 0, W, H);
  const cols = 8;
  const rows = 16;
  const cw = W / cols;
  const rh = H / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * cw + (glass ? 2 : 6);
      const y = r * rh + (glass ? 3 : 8);
      const w = cw - (glass ? 4 : 12);
      const h = rh - (glass ? 6 : 14);
      const tone = glass ? 60 + rand() * 40 : 40 + rand() * 25;
      d.fillStyle = glass ? `rgb(${tone * 0.6},${tone * 0.85},${tone + 30})` : `rgb(${tone},${tone + 6},${tone + 14})`;
      d.fillRect(x, y, w, h);
      if (rand() < 0.42) {
        const warm = rand();
        e.fillStyle = warm < 0.6 ? '#ffcf7a' : warm < 0.85 ? '#fff0c8' : '#bfe2ff';
        e.globalAlpha = 0.6 + rand() * 0.4;
        e.fillRect(x, y, w, h);
        e.globalAlpha = 1;
      }
    }
  }
  // Corner texel stays wall-coloured: roofs sample it.
  d.fillStyle = glass ? '#7e8a93' : '#8f887c';
  d.fillRect(0, 0, 3, 3);
  e.fillStyle = '#000';
  e.fillRect(0, 0, 3, 3);
  const make = (cv) => {
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    return t;
  };
  return { map: make(day), emissiveMap: make(lit) };
}

// A Lambert facade material whose texture tiles per building from the instance's scale, with a
// per-building offset so neighbours do not light the same windows. Roofs sample the corner texel.
function facadeMaterial(style, seed) {
  const tex = facadeTextures(style, seed);
  const mat = new THREE.MeshLambertMaterial({ map: tex.map, emissiveMap: tex.emissiveMap, emissive: 0xffffff, emissiveIntensity: 0 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.facadeTile = { value: FACADE_TILE };
    shader.vertexShader = 'uniform vec2 facadeTile;\n' + shader.vertexShader.replace(
      '#include <uv_vertex>',
      `#include <uv_vertex>
      #ifdef USE_INSTANCING
        vec2 bScale = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
        vec2 tileUv = uv * bScale / facadeTile + floor(fract(instanceMatrix[3].xz * 0.0137) * 8.0) / 8.0;
        if (abs(normal.y) > 0.5) tileUv = vec2(0.004, 0.996);
        #ifdef USE_MAP
          vMapUv = tileUv;
        #endif
        #ifdef USE_EMISSIVEMAP
          vEmissiveMapUv = tileUv;
        #endif
      #endif`,
    );
  };
  return mat;
}

// A unit gable roof: footprint x, z in [-0.5, 0.5], ridge along x at y = 1.
function gableGeometry() {
  const v = [
    -0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 1, 0, -0.5, 0, -0.5, 0.5, 1, 0, -0.5, 1, 0,
    -0.5, 1, 0, 0.5, 1, 0, 0.5, 0, 0.5, -0.5, 1, 0, 0.5, 0, 0.5, -0.5, 0, 0.5,
    -0.5, 0, -0.5, -0.5, 1, 0, -0.5, 0, 0.5,
    0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 1, 0,
  ];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.computeVertexNormals();
  return g;
}

function instanced(geometry, material, items, { shadow = false } = {}) {
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(items.length, 1));
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const c = new THREE.Color();
  items.forEach((it, i) => {
    p.set(it.x, it.y, it.z);
    q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, it.rot || 0);
    s.set(it.sx, it.sy, it.sz);
    m.compose(p, q, s);
    mesh.setMatrixAt(i, m);
    if (it.color !== undefined) mesh.setColorAt(i, c.setHex(it.color));
  });
  mesh.count = items.length;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  return mesh;
}

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);

// Road-grid ground decal: avenues and streets, parks, transparent over water and off the flat plain.
function groundDecal(city, heightAt, rand) {
  const size = city.radius * 2;
  const S = 1024;
  const canvas = document.createElement('canvas');
  const glow = document.createElement('canvas');
  canvas.width = canvas.height = glow.width = glow.height = S;
  const ctx = canvas.getContext('2d');
  const gtx = glow.getContext('2d');
  const k = S / size;
  const x0 = city.x - city.radius;
  const z0 = city.z - city.radius;
  ctx.fillStyle = '#8d877a';
  ctx.fillRect(0, 0, S, S);
  gtx.fillStyle = '#000';
  gtx.fillRect(0, 0, S, S);
  for (let i = 0; i < 9000; i++) {
    const g = 110 + Math.floor(rand() * 40);
    ctx.fillStyle = `rgba(${g},${g - 6},${g - 16},0.5)`;
    ctx.fillRect(rand() * S, rand() * S, 2 + rand() * 4, 2 + rand() * 4);
  }
  // Parks: soft green patches.
  for (let i = 0; i < 26; i++) {
    ctx.fillStyle = 'rgba(78, 116, 52, 0.85)';
    const px = rand() * S;
    const pz = rand() * S;
    ctx.fillRect(px, pz, (60 + rand() * 120) * k, (60 + rand() * 120) * k);
  }
  const lines = Math.ceil(size / BLOCK);
  for (let i = 0; i <= lines; i++) {
    const major = i % MAJOR === 0;
    const w = (major ? 24 : 9) * k;
    const pos = i * BLOCK * k;
    ctx.fillStyle = major ? '#3d3f43' : '#55575a';
    ctx.fillRect(pos - w / 2, 0, w, S);
    ctx.fillRect(0, pos - w / 2, S, w);
    gtx.fillStyle = major ? 'rgba(255, 190, 110, 0.95)' : 'rgba(255, 175, 90, 0.55)';
    const lw = Math.max(1.5, (major ? 5 : 2.5) * k);
    gtx.fillRect(pos - lw / 2, 0, lw, S);
    gtx.fillRect(0, pos - lw / 2, S, lw);
  }
  // Mask: keep the decal only on the flat city plain, above water and outside runway areas.
  const M = 192;
  const mask = document.createElement('canvas');
  mask.width = mask.height = M;
  const mtx = mask.getContext('2d');
  const img = mtx.createImageData(M, M);
  for (let j = 0; j < M; j++) {
    for (let i = 0; i < M; i++) {
      const x = x0 + ((i + 0.5) / M) * size;
      const z = z0 + ((j + 0.5) / M) * size;
      const d = Math.hypot(x - city.x, z - city.z) / city.radius;
      const h = heightAt(x, z);
      const keep = d < 0.78 && Math.abs(h - city.elevation) < 0.6 && !inRunwayProtection(x, z, 300, 400, 200);
      img.data[(j * M + i) * 4 + 3] = keep ? 255 : 0;
    }
  }
  mtx.putImageData(img, 0, 0);
  for (const c of [ctx, gtx]) {
    c.globalCompositeOperation = 'destination-in';
    c.imageSmoothingEnabled = true;
    c.drawImage(mask, 0, 0, S, S);
    c.globalCompositeOperation = 'source-over';
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const emissiveMap = new THREE.CanvasTexture(glow);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshLambertMaterial({
    map, emissiveMap, emissive: 0xffffff, emissiveIntensity: 0, alphaTest: 0.5, transparent: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2), material);
  mesh.position.set(city.x, city.elevation + 0.2, city.z);
  mesh.receiveShadow = true;
  mesh.name = `city-ground-${city.id}`;
  return mesh;
}

// Tower clusters: the CBD and two satellite clusters, so the skyline reads in clumps.
function towerField(city, x, z) {
  const R = city.radius;
  const clusters = [
    [city.x, city.z, 0.2 * R, 1.0],
    [city.x + 0.42 * R, city.z + 0.3 * R, 0.11 * R, 0.75],
    [city.x - 0.38 * R, city.z + 0.42 * R, 0.1 * R, 0.65],
  ];
  let f = 0;
  for (const [cx, cz, r, w] of clusters) f = Math.max(f, w * Math.exp(-(((x - cx) ** 2 + (z - cz) ** 2) / (r * r))));
  return f;
}

function bridge(parts, a, b, deckY, width, pylonHeight, color = 0xe9e7e1) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len = Math.hypot(dx, dz);
  const rot = Math.atan2(dx, dz);
  const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
  parts.push({ x: mid.x, y: deckY - 1.5, z: mid.z, sx: width, sy: 2.4, sz: len, rot, color: 0xcfcac0 });
  const pylons = len > 500 ? [0.33, 0.67] : [0.5];
  for (const t of pylons) {
    const px = a.x + dx * t;
    const pz = a.z + dz * t;
    for (const side of [-1, 1]) {
      const ox = Math.cos(rot) * side * (width / 2 + 1.5);
      const oz = -Math.sin(rot) * side * (width / 2 + 1.5);
      parts.push({ x: px + ox, y: 0, z: pz + oz, sx: 3.5, sy: deckY + pylonHeight, sz: 3.5, rot, color });
      // Fan of stay cables either side of the pylon.
      for (let c = 1; c <= 6; c++) {
        for (const dir of [-1, 1]) {
          const reach = (c / 6) * Math.min(len * 0.3, 220);
          // Anchored on the deck at the reach, leaning back to the pylon head.
          const cx = px + ox + Math.sin(rot) * dir * reach;
          const cz = pz + oz + Math.cos(rot) * dir * reach;
          const h = deckY + pylonHeight * (0.55 + 0.4 * (c / 6));
          const run = Math.hypot(reach, h - deckY);
          parts.push({ x: cx, y: deckY, z: cz, sx: 0.35, sy: run, sz: 0.35, rot, color, tilt: -Math.atan2(reach, h - deckY) * dir });
        }
      }
    }
  }
}

function bridgeMesh(parts) {
  const mesh = new THREE.InstancedMesh(UNIT_BOX, new THREE.MeshLambertMaterial({ color: 0xffffff }), parts.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const c = new THREE.Color();
  parts.forEach((p, i) => {
    e.set(p.tilt || 0, p.rot, 0, 'YXZ');
    q.setFromEuler(e);
    m.compose(new THREE.Vector3(p.x, p.y, p.z), q, new THREE.Vector3(p.sx, p.sy, p.sz));
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, c.setHex(p.color));
  });
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  return mesh;
}

// Find where a line from a (land) to b first meets water and where it next reaches land again.
function spanAcrossWater(heightAt, a, b) {
  let enter = null;
  let leave = null;
  for (let t = 0; t <= 1.0001; t += 0.005) {
    const x = a.x + (b.x - a.x) * t;
    const z = a.z + (b.z - a.z) * t;
    const wet = heightAt(x, z) < 1;
    if (wet && !enter) enter = t;
    if (!wet && enter && !leave) leave = t;
  }
  if (enter === null) return null;
  leave = leave ?? 1;
  const pad = 0.02;
  const ta = Math.max(0, enter - pad);
  const tb = Math.min(1, leave + pad);
  return [
    { x: a.x + (b.x - a.x) * ta, z: a.z + (b.z - a.z) * ta },
    { x: a.x + (b.x - a.x) * tb, z: a.z + (b.z - a.z) * tb },
  ];
}

function buildLandmarks(city, group, heightAt, exclusions, bridgeParts, glass, night, glowLights) {
  const R = city.radius;
  const gold = new THREE.MeshLambertMaterial({ color: 0xd9b24a, emissive: 0xffc04a, emissiveIntensity: 0.25 });
  const stone = new THREE.MeshLambertMaterial({ color: 0xe6e1d4 });
  night.push(gold);
  for (const name of city.landmarks) {
    if (name === 'twinTowers') {
      // Two stepped towers on a 45-degree plan joined by a skybridge, each with a spire.
      const spec = city.twinTowers;
      const site = landmarkSite(city, 'twinTowers');
      const bx = site.x;
      const bz = site.z;
      exclusions.push([bx, bz, 170]);
      const towerMat = glass.clone();
      towerMat.onBeforeCompile = glass.onBeforeCompile;
      night.push(towerMat);
      const items = [];
      const tiers = [[56, 0.42], [49, 0.24], [41, 0.17], [31, 0.1], [18, 0.07]];
      for (const side of [-1, 1]) {
        const x = bx + side * 58;
        let y = city.elevation;
        for (const [w, frac] of tiers) {
          const h = frac * spec.height;
          items.push({ x, y, z: bz, sx: w, sy: h, sz: w, rot: Math.PI / 4, color: 0xd6e4f2 });
          y += h;
        }
        const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 3.2, spec.spire, 8), stone);
        spire.position.set(x, y + spec.spire / 2, bz);
        group.add(spire);
        glowLights.push([x, y + spec.spire + 1, bz]);
      }
      items.push({ x: bx, y: city.elevation + spec.height * 0.5, z: bz, sx: 76, sy: 8, sz: 11, rot: 0, color: 0xeeeeee });
      group.add(instanced(UNIT_BOX, towerMat, items));
    } else if (name === 'obelisk') {
      // The national monument: a white tapered obelisk on a cup-shaped pedestal in a green square,
      // with a gilded flame at the top that burns at any time of day.
      const spec = city.obelisk;
      const site = landmarkSite(city, 'obelisk');
      const ox = site.x;
      const oz = site.z;
      exclusions.push([ox, oz, 380]);
      const lawn = new THREE.Mesh(new THREE.PlaneGeometry(640, 640).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({
        color: 0x4f8f3c, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      }));
      lawn.position.set(ox, city.elevation + 0.3, oz);
      lawn.receiveShadow = true;
      const paths = new THREE.Mesh(new THREE.RingGeometry(150, 168, 4, 1).rotateX(-Math.PI / 2).rotateY(Math.PI / 4), new THREE.MeshLambertMaterial({
        color: 0xd8d0bc, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
      }));
      paths.position.set(ox, city.elevation + 0.4, oz);
      const white = new THREE.MeshLambertMaterial({ color: 0xf4f1e8, emissive: 0xf4f1e8, emissiveIntensity: 0.12 });
      const plaza = new THREE.Mesh(new THREE.BoxGeometry(90, 4, 90), stone);
      plaza.position.set(ox, city.elevation + 2, oz);
      const cupH = spec.plinth * 2;
      const W = spec.width;
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(W * 3, W * 1.6, cupH, 4).rotateY(Math.PI / 4), white);
      cup.position.set(ox, city.elevation + 4 + cupH / 2, oz);
      const shaftBase = city.elevation + 4 + cupH;
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(W * 0.6, W, spec.shaft, 4).rotateY(Math.PI / 4), white);
      shaft.position.set(ox, shaftBase + spec.shaft / 2, oz);
      const crown = new THREE.Mesh(new THREE.BoxGeometry(W * 1.5, 8, W * 1.5), white);
      crown.position.set(ox, shaftBase + spec.shaft + 4, oz);
      const gilt = new THREE.MeshBasicMaterial({ color: 0xffc23a, toneMapped: false });
      const flame = new THREE.Mesh(new THREE.ConeGeometry(W * 0.75, spec.flame, 10), gilt);
      flame.position.set(ox, shaftBase + spec.shaft + 8 + spec.flame / 2, oz);
      const tongue = new THREE.Mesh(new THREE.SphereGeometry(W * 0.8, 12, 8), gilt);
      tongue.scale.set(1, 0.7, 1);
      tongue.position.set(ox, shaftBase + spec.shaft + 10, oz);
      for (const m of [cup, shaft, crown]) m.castShadow = true;
      group.add(lawn, paths, plaza, cup, shaft, crown, flame, tongue);
      glowLights.push([ox, shaftBase + spec.shaft + 8 + spec.flame, oz]);
    } else if (name === 'stadium') {
      const sx = city.x - 1500;
      const sz = city.z + 1450;
      exclusions.push([sx, sz, 230]);
      const profile = [[95, 0], [128, 0], [130, 30], [124, 34], [96, 6], [95, 0]].map(([r, y]) => new THREE.Vector2(r, y));
      const bowl = new THREE.Mesh(new THREE.LatheGeometry(profile, 48), new THREE.MeshLambertMaterial({ color: 0xd8d4cb, side: THREE.DoubleSide }));
      bowl.scale.set(1, 1, 1.3);
      bowl.position.set(sx, city.elevation, sz);
      const pitch = new THREE.Mesh(new THREE.CircleGeometry(96, 40).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x3f8f3a }));
      pitch.scale.set(1, 1, 1.3);
      pitch.position.set(sx, city.elevation + 0.4, sz);
      const track = new THREE.Mesh(new THREE.RingGeometry(78, 94, 40).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0xb2523a }));
      track.scale.set(1, 1, 1.3);
      track.position.set(sx, city.elevation + 0.5, sz);
      group.add(bowl, pitch, track);
      for (let i = 0; i < 4; i++) {
        const a = Math.PI / 4 + (i * Math.PI) / 2;
        glowLights.push([sx + Math.cos(a) * 140, city.elevation + 45, sz + Math.sin(a) * 182]);
      }
    } else if (name === 'bridge' && city.river) {
      // A cable-stayed bridge across the river just above its mouth.
      const p = city.river[0];
      const q = city.river[1];
      const t = 0.22;
      const cx = p.x + (q.x - p.x) * t;
      const cz = p.z + (q.z - p.z) * t;
      const dx = q.x - p.x;
      const dz = q.z - p.z;
      const len = Math.hypot(dx, dz);
      const nx = -dz / len;
      const nz = dx / len;
      const span = spanAcrossWater(heightAt, { x: cx - nx * 300, z: cz - nz * 300 }, { x: cx + nx * 300, z: cz + nz * 300 });
      if (span) bridge(bridgeParts, span[0], span[1], city.elevation + 14, 26, 70);
    } else if (name === 'strait-bridge') {
      const from = { x: city.x - 900, z: coastZ(city.x - 900) + 60 };
      const to = { x: city.x - 900, z: coastZ(city.x - 900) - 1600 };
      const span = spanAcrossWater(heightAt, from, to);
      if (span) bridge(bridgeParts, span[0], span[1], 42, 30, 95);
    }
  }
}

// Container port: a pier of stacked containers, gantry cranes along the quay, moored ships.
function buildPort(city, cfg, heightAt, rand, items) {
  const cz = coastZ(cfg.x);
  const colours = [0xb8402e, 0x2f5f9a, 0x2f8a55, 0xd9832a, 0x8a8f94, 0xe0c23a, 0x6b3f8a];
  for (let x = cfg.x - cfg.width / 2 + 40; x < cfg.x + cfg.width / 2 - 40; x += 15) {
    for (let z = cz - cfg.reach + 70; z < cz + 120; z += 6) {
      if (rand() < 0.25 || heightAt(x, z) < 3) continue;
      const stack = 1 + Math.floor(rand() * 4);
      items.containers.push({ x, y: 3.5, z, sx: 12, sy: 2.6 * stack, sz: 2.4, rot: Math.PI / 2, color: colours[Math.floor(rand() * colours.length)] });
    }
  }
  const quayZ = cz - cfg.reach;
  for (let i = 0; i < 7; i++) {
    const x = cfg.x - cfg.width / 2 + 80 + i * ((cfg.width - 160) / 6);
    const color = i % 2 ? 0xd2452e : 0xe08a2a;
    items.cranes.push({ x: x - 9, y: 3.5, z: quayZ + 20, sx: 2.5, sy: 48, sz: 2.5, color });
    items.cranes.push({ x: x + 9, y: 3.5, z: quayZ + 20, sx: 2.5, sy: 48, sz: 2.5, color });
    items.cranes.push({ x: x - 9, y: 3.5, z: quayZ + 48, sx: 2.5, sy: 48, sz: 2.5, color });
    items.cranes.push({ x: x + 9, y: 3.5, z: quayZ + 48, sx: 2.5, sy: 48, sz: 2.5, color });
    items.cranes.push({ x, y: 51.5, z: quayZ + 10, sx: 22, sy: 4, sz: 110, color });
  }
  for (let i = 0; i < 3; i++) {
    const x = cfg.x - cfg.width / 2 + 150 + i * 300;
    items.hulls.push({ x, y: -3, z: quayZ - 26, sx: 230, sy: 14, sz: 34, rot: Math.PI / 2, color: i % 2 ? 0x2b3a4f : 0x7a2b25 });
    items.hulls.push({ x: x + 95, y: 11, z: quayZ - 26, sx: 22, sy: 18, sz: 30, color: 0xeeeeea });
    for (let k = -80; k < 70; k += 13) items.containers.push({ x: x + k, y: 11, z: quayZ - 26, sx: 12, sy: 2.6 * (2 + (k % 3 === 0 ? 1 : 0)), sz: 26, rot: 0, color: colours[(i * 3 + k) & 7] || 0x8a8f94 });
  }
}

// Shipyard: dry docks with hulls on the stocks and two goliath gantries.
function buildShipyard(cfg, rand, items) {
  const cz = coastZ(cfg.x);
  for (let i = 0; i < 3; i++) {
    const x = cfg.x - cfg.width / 2 + 180 + i * 320;
    items.docks.push({ x, y: 1.5, z: cz - 40, sx: 70, sy: 2.4, sz: 300, color: 0x3a3d40 });
    items.hulls.push({ x, y: 3, z: cz - 40, sx: 34, sy: 16, sz: 220, color: i === 1 ? 0x9a3b2a : 0x5d6770 });
    items.cranes.push({ x: x - 42, y: 3.5, z: cz - 40, sx: 5, sy: 70, sz: 5, color: 0xd8d8d0 });
    items.cranes.push({ x: x + 42, y: 3.5, z: cz - 40, sx: 5, sy: 70, sz: 5, color: 0xd8d8d0 });
    items.cranes.push({ x, y: 73.5, z: cz - 40, sx: 96, sy: 7, sz: 8, color: i % 2 ? 0xc8402e : 0xd8d8d0 });
  }
}

export function createCity(scene, cityCfg, heightAt) {
  const city = CITY_SITES.find((c) => c.id === cityCfg.id);
  const rand = createRandom(SEED + city.x);
  const group = new THREE.Group();
  group.name = `city-${city.id}`;
  scene.add(group);

  const ground = groundDecal(city, heightAt, rand);
  group.add(ground);

  const glass = facadeMaterial('glass', SEED + 1);
  const concrete = facadeMaterial('concrete', SEED + 2);
  const white = facadeMaterial('white', SEED + 3);
  const night = [ground.material, glass, concrete, white];
  const exclusions = [];
  const bridgeParts = [];
  const glowLights = [];
  buildLandmarks(city, group, heightAt, exclusions, bridgeParts, glass, night, glowLights);

  const items = { towers: [], mid: [], resort: [], low: [], roofs: [], containers: [], cranes: [], hulls: [], docks: [], palms: [], crowns: [] };
  if (city.port) buildPort(city, city.port, heightAt, rand, items);
  if (city.shipyard) buildShipyard(city.shipyard, rand, items);

  const R = city.radius * 0.78;
  const blocked = (x, z) => {
    if (Math.abs(heightAt(x, z) - city.elevation) > 0.6) return true;
    if (inRunwayProtection(x, z, 480, 1500, 200)) return true;
    if (city.river && distanceToPolyline(x, z, city.river) < 120) return true;
    if (city.port && Math.abs(x - city.port.x) < city.port.width / 2 + 60 && z < coastZ(x) + 260) return true;
    for (const [ex, ez, er] of exclusions) if (Math.hypot(x - ex, z - ez) < er) return true;
    return false;
  };

  // Glass in several tints and stone in several creams, so the skyline does not read as one box repeated.
  const towerTints = [0xffffff, 0xd2e8ff, 0xc4ece2, 0xf6dcc0, 0xdcdcee, 0xb8d4ea];
  const midTints = [0xffffff, 0xf4e8d2, 0xe2eaf0, 0xf6dccb, 0xe9e2c8];
  const roofColours = [0xb5532f, 0xa34a2a, 0xc2643a, 0x8f3f26, 0x9a5a3a];
  const lowColours = [0xe8dfcc, 0xd9cdb5, 0xefe9da, 0xcfc4ad, 0xe2d2b8];
  const steps = Math.ceil(R / BLOCK);
  for (let bz = -steps; bz < steps; bz++) {
    for (let bx = -steps; bx < steps; bx++) {
      const cx = city.x + bx * BLOCK + BLOCK / 2;
      const cz = city.z + bz * BLOCK + BLOCK / 2;
      const dn = Math.hypot(cx - city.x, cz - city.z) / R + (rand() - 0.5) * 0.12;
      if (dn > 1) continue;
      const tf = towerField(city, cx, cz);
      const lot = BLOCK - (bx % MAJOR === 0 || bz % MAJOR === 0 ? 30 : 16);
      if (tf > 0.3 && city.towers > items.towers.length && rand() < tf * 1.1 * city.density) {
        const n = rand() < 0.4 ? 2 : 1;
        for (let k = 0; k < n; k++) {
          const w = 26 + rand() * 20;
          const x = cx + (n === 2 ? (k - 0.5) * lot * 0.5 : (rand() - 0.5) * (lot - w) * 0.6);
          const z = cz + (rand() - 0.5) * (lot - w) * 0.6;
          if (blocked(x, z)) continue;
          const h = city.towerHeight * (0.3 + 0.7 * tf) * (0.55 + 0.45 * rand());
          const tint = towerTints[Math.floor(rand() * towerTints.length)];
          items.towers.push({ x, y: city.elevation, z, sx: w, sy: h, sz: w * (0.8 + rand() * 0.4), color: tint });
          if (rand() < 0.5) items.crowns.push({ x, y: city.elevation + h, z, sx: w * 0.6, sy: 4 + rand() * 10, sz: w * 0.6, color: 0x7d8a94 });
          if (h > 120) glowLights.push([x, city.elevation + h + 2, z]);
        }
      } else if (dn < 0.62 && rand() < 0.85 * city.density + 0.1) {
        for (let k = 0; k < 4; k++) {
          if (rand() < 0.3) continue;
          const w = 20 + rand() * 18;
          const x = cx + (k % 2 - 0.5) * lot * 0.5;
          const z = cz + (Math.floor(k / 2) - 0.5) * lot * 0.5;
          if (blocked(x, z)) continue;
          const h = city.midHeight * (0.35 + 0.65 * rand()) * (1.15 - dn * 0.6);
          const list = city.resort && rand() < 0.5 ? items.resort : items.mid;
          list.push({ x, y: city.elevation, z, sx: w, sy: Math.max(h, 8), sz: w * (0.8 + rand() * 0.4), color: midTints[Math.floor(rand() * midTints.length)] });
        }
      } else {
        for (let k = 0; k < 9; k++) {
          if (rand() < 0.25) continue;
          const w = 9 + rand() * 9;
          const x = cx + ((k % 3) - 1) * lot * 0.32 + (rand() - 0.5) * 4;
          const z = cz + (Math.floor(k / 3) - 1) * lot * 0.32 + (rand() - 0.5) * 4;
          if (blocked(x, z)) continue;
          const h = 3.5 + rand() * 5;
          const rot = rand() < 0.5 ? 0 : Math.PI / 2;
          items.low.push({ x, y: city.elevation, z, sx: w, sy: h, sz: w * 0.8, rot, color: lowColours[Math.floor(rand() * lowColours.length)] });
          items.roofs.push({ x, y: city.elevation + h, z, sx: w * 1.08, sy: w * 0.3, sz: w * 0.88, rot, color: roofColours[Math.floor(rand() * roofColours.length)] });
        }
      }
    }
  }

  // Denpasar's resort strip: white blocks and palms along the beach.
  if (city.resort) {
    for (let x = city.resort.from; x < city.resort.to; x += 55) {
      const cz = coastZ(x);
      for (let d = 30; d < 400; d += 6) {
        const z = cz + d;
        const h = heightAt(x, z);
        if (h > 0.3 && h < 3.4 && rand() < 0.5) items.palms.push({ x: x + (rand() - 0.5) * 30, y: h, z, sx: 1, sy: 8 + rand() * 6, sz: 1 });
        if (h > 4 && rand() < 0.22) {
          items.resort.push({ x: x + (rand() - 0.5) * 20, y: h, z: z + 20, sx: 24 + rand() * 20, sy: 7 + rand() * 12, sz: 16 + rand() * 10 });
          break;
        }
      }
    }
  }

  const add = (mesh, name) => {
    mesh.name = name;
    group.add(mesh);
  };
  if (items.towers.length) add(instanced(UNIT_BOX, glass, items.towers), 'towers');
  if (items.crowns.length) add(instanced(UNIT_BOX, new THREE.MeshLambertMaterial({ color: 0xffffff }), items.crowns), 'tower-crowns');
  if (items.mid.length) add(instanced(UNIT_BOX, concrete, items.mid), 'mid-rise');
  if (items.resort.length) add(instanced(UNIT_BOX, white, items.resort), 'resort');
  if (items.low.length) add(instanced(UNIT_BOX, new THREE.MeshLambertMaterial({ color: 0xffffff }), items.low), 'houses');
  if (items.roofs.length) add(instanced(gableGeometry(), new THREE.MeshLambertMaterial({ color: 0xffffff }), items.roofs), 'roofs');
  const plain = new THREE.MeshLambertMaterial({ color: 0xffffff });
  if (items.containers.length) add(instanced(UNIT_BOX, plain, items.containers), 'containers');
  if (items.cranes.length) add(instanced(UNIT_BOX, plain, items.cranes), 'cranes');
  if (items.hulls.length) add(instanced(UNIT_BOX, plain, items.hulls), 'hulls');
  if (items.docks.length) add(instanced(UNIT_BOX, plain, items.docks), 'docks');
  if (items.palms.length) {
    add(instanced(new THREE.CylinderGeometry(0.25, 0.4, 1, 5).translate(0, 0.5, 0), new THREE.MeshLambertMaterial({ color: 0x7a5a3a }), items.palms), 'palm-trunks');
    const crowns = items.palms.map((p) => ({ x: p.x, y: p.y + p.sy - 1, z: p.z, sx: 4, sy: 2.2, sz: 4 }));
    add(instanced(new THREE.ConeGeometry(1, 1, 7).rotateX(Math.PI), new THREE.MeshLambertMaterial({ color: 0x3f7a2c }), crowns), 'palm-crowns');
  }
  if (bridgeParts.length) add(bridgeMesh(bridgeParts), 'bridges');

  // Red aviation lights on the tall towers and landmarks.
  if (glowLights.length) {
    const colors = [];
    for (let i = 0; i < glowLights.length; i++) colors.push(1, 0.16, 0.08);
    const pts = createGlowPoints(glowLights.flat(), colors, { size: 3, minPixels: 2, maxPixels: 18, fadeFar: 16000 });
    pts.name = 'aviation-lights';
    group.add(pts);
  }

  return {
    city,
    group,
    counts: { towers: items.towers.length, mid: items.mid.length, low: items.low.length },
    setNight(n) {
      for (const m of night) m.emissiveIntensity = m === ground.material ? n * 1.3 : n * 1.1;
    },
  };
}
