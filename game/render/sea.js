// The sea: one wide plane at sea level over a dark seabed. A physically based material with low
// roughness gives a sun highlight that follows the directional light wherever the time of day puts
// it, broken up by a tileable ripple normal map at a fine scale that drifts with time. A small
// injected tint does the fresnel work without a custom shader: looking down, the water is clear
// enough for the shallow seabed and the beaches to brighten it near the shore; toward the horizon
// it turns opaque and deepens to the preset's far-water blue.
import * as THREE from 'three';
import { PALETTE, TIME_OF_DAY, WORLD } from '../core/config.js';

// A tileable ripple normal map built from integer-frequency waves, so the tiling never shows a seam.
function createRippleNormals(size = 128) {
  const data = new Uint8Array(size * size * 4);
  const waves = [[3, 1, 0.9, 0.0], [-2, 4, 0.7, 1.3], [5, -3, 0.45, 2.1], [1, 7, 0.35, 4.0], [-7, -2, 0.3, 5.2], [9, 5, 0.18, 0.7]];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let dx = 0;
      let dy = 0;
      for (const [kx, ky, amp, ph] of waves) {
        const c = Math.cos(Math.PI * 2 * ((kx * x) / size + (ky * y) / size) + ph) * amp;
        dx += c * kx;
        dy += c * ky;
      }
      const nx = -dx * 0.06;
      const ny = -dy * 0.06;
      const inv = 1 / Math.hypot(nx, ny, 1);
      const i = (y * size + x) * 4;
      data[i] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round((inv * 0.5 + 0.5) * 255);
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

const SEA_SIZE = 120000;

export function createSea(scene) {
  const normals = createRippleNormals();
  normals.repeat.set(SEA_SIZE / 38, SEA_SIZE / 38); // one ripple tile every 38 m
  const deep = { value: new THREE.Color(TIME_OF_DAY.day.seaHorizon) };
  const material = new THREE.MeshStandardMaterial({
    color: PALETTE.sea, roughness: 0.13, metalness: 0.0, normalMap: normals,
    normalScale: new THREE.Vector2(0.32, 0.32), transparent: true, opacity: 0.74,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.seaDeep = deep;
    shader.fragmentShader = 'uniform vec3 seaDeep;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      vec3 seaUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
      float seaGrazing = pow(1.0 - clamp(dot(normalize(vViewPosition), seaUp), 0.0, 1.0), 3.0);
      diffuseColor.rgb = mix(diffuseColor.rgb, seaDeep, seaGrazing * 0.8);
      diffuseColor.a = mix(diffuseColor.a, 1.0, seaGrazing);`,
    );
  };
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(SEA_SIZE, SEA_SIZE).rotateX(-Math.PI / 2), material);
  sea.position.y = WORLD.seaLevel;
  sea.receiveShadow = true;
  sea.name = 'sea';
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(SEA_SIZE, SEA_SIZE).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: PALETTE.seabed }));
  floor.position.y = WORLD.seabed - 1.5;
  floor.name = 'seabed';
  scene.add(floor, sea);

  return {
    sea,
    setQuality(profile) {
      const next = profile.waterNormals ? normals : null;
      if (material.normalMap !== next) {
        material.normalMap = next;
        material.needsUpdate = true;
      }
      material.normalScale.setScalar(profile.id === 'high' ? 0.42 : profile.id === 'medium' ? 0.27 : 0);
      material.roughness = profile.id === 'high' ? 0.1 : profile.id === 'medium' ? 0.16 : 0.28;
    },
    setTimeOfDay(p) {
      material.color.setHex(p.seaColor);
      deep.value.setHex(p.seaHorizon);
    },
    update(time) {
      normals.offset.set(time * 0.004, time * 0.0025);
    },
  };
}
