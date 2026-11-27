// The terrain meshes: core/world.js owns the ground (a coarse 75 m grid over the whole world and a
// fine 18.75 m patch around the active field); this file only draws it. Each grid becomes one
// vertex-coloured mesh whose triangles split along the same 00-11 diagonal the core interpolates,
// and the coarse mesh gets a hole where the fine patch sits. sync() rebuilds the fine mesh when
// the core moves the patch.
import * as THREE from 'three';
import { PALETTE } from '../core/config.js';
import { smoothstep } from '../core/noise.js';
import { levelSlope } from '../core/world.js';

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

export function createTerrain(scene, ground, sampler) {
  const coarse = ground.coarse;
  const coarseGeo = buildLevelGeometry(coarse, sampler);
  const detailStrength = { value: 0.28 };
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  // Fine world-space albedo breakup gives High a visible surface-scale cue on final approach. It
  // fades with distance, so mountains keep their clean silhouette instead of shimmering.
  material.onBeforeCompile = (shader) => {
    shader.uniforms.terrainDetailStrength = detailStrength;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTerrainWorld = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float terrainDetailStrength;
        varying vec3 vTerrainWorld;
        float terrainHash(vec2 p) { return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
        float terrainNoise(vec2 p) {
          vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
          return mix(mix(terrainHash(i),terrainHash(i+vec2(1,0)),f.x),mix(terrainHash(i+vec2(0,1)),terrainHash(i+vec2(1,1)),f.x),f.y);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float detailFade = 1.0 - smoothstep(900.0, 5200.0, distance(cameraPosition, vTerrainWorld));
        float terrainGrain = terrainNoise(vTerrainWorld.xz * 0.055) - 0.5;
        diffuseColor.rgb *= 1.0 + terrainGrain * terrainDetailStrength * detailFade;`);
  };
  material.customProgramCacheKey = () => 'terrain-detail-v1';
  const coarseMesh = new THREE.Mesh(coarseGeo, material);
  coarseMesh.receiveShadow = true;
  coarseMesh.name = 'terrain-coarse';
  scene.add(coarseMesh);

  let fineMesh = null;
  let drawn = -1;

  // Rebuild the fine mesh and the coarse hole whenever the core has moved the patch.
  function sync() {
    if (drawn === ground.revision || !ground.fine) return;
    drawn = ground.revision;
    const fine = ground.fine;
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

    const cc = coarse.cell;
    const ix0 = Math.round((fine.x0 - coarse.x0) / cc);
    const iz0 = Math.round((fine.z0 - coarse.z0) / cc);
    const span = Math.round(fine.size / cc);
    coarseGeo.setIndex(levelIndex(coarse, { ix0, iz0, ix1: ix0 + span, iz1: iz0 + span }));
    coarseGeo.computeVertexNormals();
    coarseGeo.computeBoundingSphere();
  }
  sync();

  return {
    sync,
    material,
    setQuality(profile) {
      detailStrength.value = profile.surfaceDetail;
    },
  };
}
