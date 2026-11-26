// The heightfield: one analytic sample() for the whole 24 km world (archipelago, spine, crater,
// mainland coast and volcanoes, Jakarta's river, the port pier, shipyard quay, flattened cities,
// Denpasar's terraces and every runway pad), drawn as a coarse 75 m mesh with a fine 18.75 m
// patch around the active field cut into it. heightAt() interpolates the very triangles that are
// drawn at that spot, so wheels, camera, AGL and gate clearance agree with what is on screen.
import * as THREE from 'three';
import { CITIES, PALETTE, RUNWAY, SEED, WORLD } from './config.js';
import { AIRFIELDS, CITY_SITES, coastZ, distanceToPolyline } from './geography.js';
import { clamp, createNoise, lerp, smoothstep } from './noise.js';

// Signed distance across the spine's axis, positive on the north side.
export function spineSide(x, z) {
  const s = WORLD.spine;
  const dx = s.bx - s.ax;
  const dz = s.bz - s.az;
  return -(dx * (z - s.az) - dz * (x - s.ax)) / Math.hypot(dx, dz);
}

export function createHeightSampler(seed = SEED) {
  const noise = createNoise(seed);
  const detail = createNoise(seed * 7 + 3);
  const runways = AIRFIELDS.flatMap((f) => f.runways);
  const cityById = Object.fromEntries(CITY_SITES.map((c) => [c.id, c]));
  const out = { h: 0, crater: 0, pad: 0, urban: 0, paddy: 0, mainland: 0 };

  function coast(L, beach) {
    if (L <= 0) return lerp(WORLD.shelfDepth, WORLD.seabed, smoothstep(0, 0.2, -L));
    return lerp(WORLD.shelfDepth, 3.2, smoothstep(0, 1, L / beach));
  }

  function islandHeight(L, height, rough, x, z) {
    const beach = WORLD.beachWidth;
    if (L < beach) return coast(L, beach);
    const k = (L - beach) / (1 - beach);
    const hills = Math.pow(k, 1.1) * height * (0.75 + 0.5 * noise.fbm(x * 0.0016 + 5, z * 0.0016 - 3, 4));
    const crags = noise.ridged(x * 0.0042, z * 0.0042, 4) * 55 * rough * smoothstep(0, 0.35, k);
    return 3.2 + hills + crags;
  }

  function mainlandHeight(x, z) {
    const m = WORLD.mainland;
    const inland = z - coastZ(x) + noise.fbm(x * 0.0011 + 70, z * 0.0011, 3) * 140;
    let L = inland / 1400 + noise.fbm(x * 0.004, z * 0.004, 3) * 0.04;
    L -= smoothstep(m.edgeTaper, m.edgeTaper + 900, Math.abs(x)) * 3;
    if (L < WORLD.beachWidth) return { h: coast(L, WORLD.beachWidth), L };
    const d = Math.max(inland, 0);
    let h = 3.2 + m.plainHeight * smoothstep(0, m.plainDepth, d) * (0.6 + 0.8 * noise.fbm(x * 0.0009, z * 0.0009 + 9, 3));
    const hills = smoothstep(m.plainDepth, m.plainDepth + 2600, d);
    h += hills * m.hillHeight * (0.45 + 0.9 * detail.ridged(x * 0.0011, z * 0.0011, 5));
    for (const v of m.volcanoes) {
      const r = Math.hypot(x - v.x, z - v.z);
      if (r < v.radius) h += v.peak * Math.pow(1 - r / v.radius, 1.8);
    }
    h *= smoothstep(-0.05, 0.6, L - WORLD.beachWidth) * 0.9 + 0.1;
    return { h: Math.max(h, 3.2), L };
  }

  function sample(x, z) {
    // Archipelago islands, coordinates warped so coastlines wander.
    const wx = x + noise.fbm(x * 0.0008, z * 0.0008, 4) * 240;
    const wz = z + noise.fbm(x * 0.0008 + 31.7, z * 0.0008 - 12.4, 4) * 240;
    const jitter = noise.fbm(x * 0.004, z * 0.004, 3) * 0.04;
    let h = WORLD.seabed;
    let calderL = -1;
    WORLD.islands.forEach((isl, i) => {
      const L = 1 - Math.hypot((wx - isl.x) / isl.rx, (wz - isl.z) / isl.rz) + jitter;
      if (i === 0) calderL = L;
      if (L > -0.3) h = Math.max(h, islandHeight(L, isl.height, isl.rough, x, z));
    });

    // The northern spine, with its saddle.
    const s = WORLD.spine;
    const sx = s.bx - s.ax;
    const sz = s.bz - s.az;
    const t = clamp(((wx - s.ax) * sx + (wz - s.az) * sz) / (sx * sx + sz * sz), 0, 1);
    const Ls = 1 - Math.hypot(wx - (s.ax + sx * t), wz - (s.az + sz * t)) / s.width + jitter;
    if (Ls > -0.3) {
      const saddle = 1 - (1 - s.saddleHeight / s.height) * Math.exp(-(((x - s.saddleX) / s.saddleWidth) ** 2));
      const taper = smoothstep(0, 0.12, t) * smoothstep(1, 0.88, t);
      const beach = WORLD.beachWidth;
      if (Ls < beach) h = Math.max(h, coast(Ls, beach));
      else {
        const k = (Ls - beach) / (1 - beach);
        const body = Math.pow(k, 1.35) * s.height * saddle * (0.35 + 0.65 * taper) * (0.82 + 0.36 * noise.fbm(x * 0.002 - 8, z * 0.002, 4));
        h = Math.max(h, 3.2 + body + detail.ridged(x * 0.005, z * 0.005, 5) * 75 * saddle * smoothstep(0, 0.3, k));
      }
    }

    // The Calder volcano with its bowl.
    const c = WORLD.crater;
    const cd = Math.hypot(x - c.x, z - c.z);
    let crater = 0;
    if (cd < c.coneRadius) {
      const onLand = smoothstep(-0.05, 0.25, calderL);
      h += c.peak * Math.pow(1 - cd / c.coneRadius, 1.7) * onLand;
      if (cd < c.rimRadius) h -= c.depth * Math.pow(1 - (cd / c.rimRadius) ** 2, 0.8) * onLand;
      h += 16 * Math.exp(-(((cd - c.rimRadius) / 38) ** 2)) * onLand;
      crater = (1 - smoothstep(c.rimRadius * 0.9, c.coneRadius * 0.7, cd)) * onLand;
    }

    // The mainland.
    let mainland = 0;
    if (z > 2600) {
      const ml = mainlandHeight(x, z);
      if (ml.h > h) h = ml.h;
      mainland = smoothstep(-0.1, 0.1, ml.L);
    }

    // Cities: flatten the plain, carve the river, build out the port and the shipyard quay.
    let urban = 0;
    let paddy = 0;
    for (const cfg of CITIES) {
      const city = cityById[cfg.id];
      const d = Math.hypot(x - city.x, z - city.z);
      if (d > city.radius * 1.9) continue;
      const w = 1 - smoothstep(city.radius * 0.8, city.radius * 1.15, d);
      if (h > 2.5 && w > 0) {
        h = lerp(h, city.elevation, w);
        urban = Math.max(urban, w);
      }
      if (cfg.port) {
        const cz = coastZ(cfg.port.x);
        const ex = Math.max(Math.abs(x - cfg.port.x) - cfg.port.width / 2, 0);
        const ez = Math.max(cz - cfg.port.reach - z, z - (cz + 200), 0);
        const pier = 1 - smoothstep(0, 30, Math.hypot(ex, ez));
        h = lerp(h, 3.5, pier);
        urban = Math.max(urban, pier);
      }
      if (cfg.shipyard) {
        const cz = coastZ(cfg.shipyard.x);
        const ex = Math.max(Math.abs(x - cfg.shipyard.x) - cfg.shipyard.width / 2, 0);
        const ez = Math.max(cz - 160 - z, z - (cz + 300), 0);
        const quay = 1 - smoothstep(0, 25, Math.hypot(ex, ez));
        h = lerp(h, 3.5, quay);
      }
      if (city.river) {
        const rd = distanceToPolyline(x, z, city.river);
        if (rd < 130) h = lerp(-5, h, smoothstep(55, 120, rd));
      }
      if (cfg.terraces) {
        const tz = coastZ(cfg.terraces.x) + cfg.terraces.inland;
        const td = Math.hypot(x - cfg.terraces.x, z - tz);
        if (td < cfg.terraces.radius) {
          const wt = 1 - smoothstep(cfg.terraces.radius * 0.6, cfg.terraces.radius, td);
          const lift = 40 + 160 * (1 - td / cfg.terraces.radius);
          const base = Math.max(h, lift + noise.fbm(x * 0.002, z * 0.002, 3) * 40);
          const stepped = Math.round(base / 9) * 9 + (base % 9) * 0.15;
          h = lerp(h, stepped, wt);
          paddy = wt;
        }
      }
    }

    // Runway pads.
    let pad = 0;
    for (const r of runways) {
      const l = r.toLocal(x, z);
      const lo = -r.halfWidth - RUNWAY.flattenCore;
      const hi = r.halfWidth + RUNWAY.flattenCore + r.apronSide;
      const ex = Math.max(lo - l.across, l.across - hi, 0);
      const ez = Math.max(Math.abs(l.along) - r.halfLength - RUNWAY.flattenCore, 0);
      const dd = Math.hypot(ex, ez);
      if (dd > RUNWAY.flattenMargin) continue;
      const w = 1 - smoothstep(0, RUNWAY.flattenMargin, dd);
      h = lerp(h, r.elevation, w);
      pad = Math.max(pad, w);
    }

    out.h = h;
    out.crater = crater * (1 - pad);
    out.pad = pad;
    out.urban = urban * (1 - pad);
    out.paddy = paddy;
    out.mainland = mainland;
    return out;
  }

  return { sample, noise, detail };
}

// One grid of samples over a square: heights plus the weights the colouring needs.
function sampleLevel(sampler, cx, cz, size, N) {
  const stride = N + 1;
  const cell = size / N;
  const x0 = cx - size / 2;
  const z0 = cz - size / 2;
  const level = {
    cx, cz, size, N, stride, cell, x0, z0,
    heights: new Float32Array(stride * stride),
    crater: new Float32Array(stride * stride),
    pad: new Float32Array(stride * stride),
    urban: new Float32Array(stride * stride),
    paddy: new Float32Array(stride * stride),
    mainland: new Float32Array(stride * stride),
  };
  for (let iz = 0; iz <= N; iz++) {
    for (let ix = 0; ix <= N; ix++) {
      const s = sampler.sample(x0 + ix * cell, z0 + iz * cell);
      const i = iz * stride + ix;
      level.heights[i] = s.h;
      level.crater[i] = s.crater;
      level.pad[i] = s.pad;
      level.urban[i] = s.urban;
      level.paddy[i] = s.paddy;
      level.mainland[i] = s.mainland;
    }
  }
  return level;
}

// Height on a level's drawn triangles. Cells split along the 00-11 diagonal, like the mesh.
function levelHeight(level, x, z) {
  const gx = (x - level.x0) / level.cell;
  const gz = (z - level.z0) / level.cell;
  const N = level.N;
  if (gx < 0 || gz < 0 || gx > N || gz > N) return WORLD.seabed;
  const ix = Math.min(Math.floor(gx), N - 1);
  const iz = Math.min(Math.floor(gz), N - 1);
  const u = gx - ix;
  const v = gz - iz;
  const H = level.heights;
  const i00 = iz * level.stride + ix;
  const h00 = H[i00];
  const h10 = H[i00 + 1];
  const h01 = H[i00 + level.stride];
  const h11 = H[i00 + level.stride + 1];
  if (u >= v) return h00 + (h10 - h00) * u + (h11 - h10) * v;
  return h00 + (h11 - h01) * u + (h01 - h00) * v;
}

function levelSlope(level, ix, iz) {
  const N = level.N;
  const H = level.heights;
  const s = level.stride;
  const a = H[iz * s + Math.max(ix - 1, 0)];
  const b = H[iz * s + Math.min(ix + 1, N)];
  const c = H[Math.max(iz - 1, 0) * s + ix];
  const d = H[Math.min(iz + 1, N) * s + ix];
  return Math.hypot((b - a) / (2 * level.cell), (d - c) / (2 * level.cell));
}

function tonesFromPalette() {
  const t = {};
  for (const k of ['deepWater', 'shallow', 'sand', 'grass', 'forest', 'paddy', 'rock', 'ash', 'snow', 'urban']) {
    t[k] = new THREE.Color().setHex(PALETTE[k]);
  }
  t.mown = t.grass.clone().lerp(t.sand, 0.22);
  t.paddyDark = t.paddy.clone().lerp(t.forest, 0.55);
  return t;
}

// Vertex colour: water depth, beach, grass and forest, paddies, rock, ash, snow, city ground.
function colourAt(level, ix, iz, x, z, sampler, tones, out) {
  const i = iz * level.stride + ix;
  const h = level.heights[i];
  const slope = levelSlope(level, ix, iz);
  const n = sampler.detail.fbm(x * 0.01, z * 0.01, 3);
  const patch = sampler.noise.fbm(x * 0.0025 + 40, z * 0.0025 - 40, 4);
  if (h < -0.6) {
    out.copy(tones.deepWater).lerp(tones.shallow, smoothstep(-26, -0.6, h));
  } else if (h < 4.6 && level.urban[i] < 0.5) {
    out.copy(tones.sand).lerp(tones.grass, smoothstep(3.2, 4.6, h));
  } else {
    out.copy(tones.grass).lerp(tones.forest, smoothstep(-0.15, 0.25, patch) * (0.6 + 0.4 * level.mainland[i]));
    out.lerp(tones.forest, smoothstep(60, 260, h) * level.mainland[i] * 0.7);
    out.lerp(tones.rock, smoothstep(170, 300, h) * 0.8 * (1 - level.mainland[i] * 0.6));
    out.lerp(tones.rock, smoothstep(0.42, 0.75, slope));
    out.lerp(tones.ash, smoothstep(900, 1250, h) * 0.8);
    const snowy = level.mainland[i] > 0.5 ? smoothstep(1300, 1420, h) : smoothstep(385, 430, h);
    out.lerp(tones.snow, snowy * (1 - smoothstep(0.9, 1.3, slope)));
    if (level.paddy[i] > 0) {
      const band = Math.floor(h / 9) % 2 === 0 ? tones.paddy : tones.paddyDark;
      out.lerp(band, level.paddy[i] * 0.85);
    }
  }
  out.lerp(tones.ash, level.crater[i] * 0.9);
  out.lerp(tones.urban, level.urban[i] * smoothstep(2.5, 4, h) * 0.8);
  out.lerp(tones.mown, level.pad[i] * smoothstep(3, 6, h) * 0.85);
  out.multiplyScalar(0.93 + 0.12 * n);
  return out;
}

function buildLevelGeometry(level, sampler) {
  const { N, stride, cell, x0, z0, heights } = level;
  const positions = new Float32Array(stride * stride * 3);
  const colors = new Float32Array(stride * stride * 3);
  const tones = tonesFromPalette();
  const c = new THREE.Color();
  for (let iz = 0; iz <= N; iz++) {
    for (let ix = 0; ix <= N; ix++) {
      const i = iz * stride + ix;
      const x = x0 + ix * cell;
      const z = z0 + iz * cell;
      positions[i * 3] = x;
      positions[i * 3 + 1] = heights[i];
      positions[i * 3 + 2] = z;
      colourAt(level, ix, iz, x, z, sampler, tones, c);
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

// Triangle indices for a level, optionally skipping the cells inside a hole (the fine patch).
function levelIndex(level, hole) {
  const { N, stride } = level;
  const index = [];
  for (let iz = 0; iz < N; iz++) {
    for (let ix = 0; ix < N; ix++) {
      if (hole && ix >= hole.ix0 && ix < hole.ix1 && iz >= hole.iz0 && iz < hole.iz1) continue;
      const i00 = iz * stride + ix;
      const i10 = i00 + 1;
      const i01 = i00 + stride;
      const i11 = i01 + 1;
      index.push(i00, i11, i10, i00, i01, i11);
    }
  }
  return new THREE.BufferAttribute(new Uint32Array(index), 1);
}

export function createTerrain(scene, sampler, patchCentre) {
  const coarse = sampleLevel(sampler, 0, 0, WORLD.size, WORLD.grid);
  const coarseGeo = buildLevelGeometry(coarse, sampler);
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  const coarseMesh = new THREE.Mesh(coarseGeo, material);
  coarseMesh.receiveShadow = true;
  coarseMesh.name = 'terrain-coarse';
  scene.add(coarseMesh);

  let fine = null;
  let fineMesh = null;

  // Move the fine patch: snap it to coarse grid lines, resample, pin its rim to the coarse surface.
  function setPatch(x, z) {
    const cc = coarse.cell;
    const half = WORLD.patchSize / 2;
    const cx = clamp(Math.round(x / cc) * cc, -WORLD.size / 2 + half, WORLD.size / 2 - half);
    const cz = clamp(Math.round(z / cc) * cc, -WORLD.size / 2 + half, WORLD.size / 2 - half);
    if (fine && fine.cx === cx && fine.cz === cz) return;
    fine = sampleLevel(sampler, cx, cz, WORLD.patchSize, WORLD.patchGrid);
    const N = fine.N;
    for (let k = 0; k <= N; k++) {
      for (const [ix, iz] of [[k, 0], [k, N], [0, k], [N, k]]) {
        fine.heights[iz * fine.stride + ix] = levelHeight(coarse, fine.x0 + ix * fine.cell, fine.z0 + iz * fine.cell);
      }
    }
    if (fineMesh) {
      scene.remove(fineMesh);
      fineMesh.geometry.dispose();
    }
    const geo = buildLevelGeometry(fine, sampler);
    geo.setIndex(levelIndex(fine, null));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    fineMesh = new THREE.Mesh(geo, material);
    fineMesh.receiveShadow = true;
    fineMesh.name = 'terrain-fine';
    scene.add(fineMesh);

    const ix0 = Math.round((fine.x0 - coarse.x0) / cc);
    const iz0 = Math.round((fine.z0 - coarse.z0) / cc);
    const span = Math.round(WORLD.patchSize / cc);
    coarseGeo.setIndex(levelIndex(coarse, { ix0, iz0, ix1: ix0 + span, iz1: iz0 + span }));
    coarseGeo.computeVertexNormals();
    coarseGeo.computeBoundingSphere();
  }
  setPatch(patchCentre.x, patchCentre.z);

  function inPatch(x, z) {
    return fine && x > fine.x0 && x < fine.x0 + fine.size && z > fine.z0 && z < fine.z0 + fine.size;
  }

  function heightAt(x, z) {
    return inPatch(x, z) ? levelHeight(fine, x, z) : levelHeight(coarse, x, z);
  }

  return {
    heightAt,
    setPatch,
    inPatch,
    patch: () => fine,
    // Weights for decoration at a point (forest, city edges), straight from the sampler.
    weightsAt: (x, z) => ({ ...sampler.sample(x, z) }),
    slopeAt(x, z) {
      const d = 6;
      return Math.hypot((heightAt(x + d, z) - heightAt(x - d, z)) / (2 * d), (heightAt(x, z + d) - heightAt(x, z - d)) / (2 * d));
    },
  };
}
