// Sky dome with a tight sun disc and glow, a thin cloud deck, distance fog, and the two lights
// the sky casts: the sun (whose shadow box follows the aircraft) and the hemisphere fill.
// setTimeOfDay() swaps between the day and dusk presets; sky horizon and fog share one colour.
import * as THREE from 'three';
import { CAMERA, LIGHTING, TIME_OF_DAY, WORLD } from '../core/config.js';

export function sunDirection(azimuth, elevation) {
  return new THREE.Vector3(
    Math.sin(azimuth) * Math.cos(elevation),
    Math.sin(elevation),
    -Math.cos(azimuth) * Math.cos(elevation),
  ).normalize();
}

const domeVertex = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = p.xyww;
  }
`;

// The sun is a tight disc with a narrow glow; a wide pow() halo bands across the frame.
const domeFragment = /* glsl */ `
  uniform vec3 zenith;
  uniform vec3 horizon;
  uniform vec3 glow;
  uniform vec3 sunColor;
  uniform vec3 sunDir;
  varying vec3 vDir;
  void main() {
    vec3 d = normalize(vDir);
    float up = d.y;
    vec3 col = mix(horizon, zenith, pow(clamp(up, 0.0, 1.0), 0.48));
    col = mix(col, horizon * 0.85, smoothstep(0.0, -0.2, up));
    float s = max(dot(d, sunDir), 0.0);
    col += glow * (pow(s, 64.0) * 0.45 + pow(s, 12.0) * 0.12 * smoothstep(-0.05, 0.25, up + 0.1));
    col += sunColor * smoothstep(0.99955, 0.99985, s) * 6.0;
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const cloudVertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec3 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
    #include <logdepthbuf_vertex>
  }
`;

const cloudFragment = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  uniform float time;
  uniform vec3 camPos;
  uniform vec3 lit;
  uniform vec3 shade;
  uniform vec3 fogColor;
  uniform float detail;
  varying vec3 vWorld;
  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
               mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) {
      s += a * vnoise(p);
      p = p * 2.03 + vec2(17.1, 9.2);
      a *= 0.5;
    }
    return s;
  }
  void main() {
    #include <logdepthbuf_fragment>
    vec2 p = vWorld.xz * 0.00028 + vec2(time * 0.0025, time * 0.0009);
    float n = fbm(p);
    float fine = vnoise(p * 7.0 + vec2(time * 0.006, -time * 0.004));
    n += (fine - 0.5) * 0.18 * detail;
    float cover = smoothstep(0.55 - detail * 0.015, 0.75, n);
    float dist = length(vWorld.xz - camPos.xz);
    float fade = 1.0 - smoothstep(12000.0, 30000.0, dist);
    float under = step(camPos.y, vWorld.y);
    vec3 col = mix(lit, shade, under * (0.3 + 0.45 * smoothstep(0.62, 0.9, n) + detail * fine * 0.13));
    col = mix(col, fogColor, smoothstep(5000.0, 28000.0, dist));
    gl_FragColor = vec4(col, cover * 0.75 * fade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createSky(scene, renderer) {
  const sunDir = new THREE.Vector3();
  scene.fog = new THREE.Fog(0xffffff, WORLD.fog.near, WORLD.fog.far);
  scene.background = new THREE.Color();

  const domeUniforms = {
    zenith: { value: new THREE.Color() },
    horizon: { value: new THREE.Color() },
    glow: { value: new THREE.Color() },
    sunColor: { value: new THREE.Color() },
    sunDir: { value: sunDir },
  };
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(CAMERA.far * 0.5, 48, 24),
    new THREE.ShaderMaterial({
      uniforms: domeUniforms,
      vertexShader: domeVertex,
      fragmentShader: domeFragment,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
    }),
  );
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  dome.name = 'sky';
  scene.add(dome);

  const cloudUniforms = {
    time: { value: 0 },
    camPos: { value: new THREE.Vector3() },
    lit: { value: new THREE.Color() },
    shade: { value: new THREE.Color() },
    fogColor: { value: new THREE.Color() },
    detail: { value: 0.35 },
  };
  const clouds = new THREE.Mesh(
    new THREE.PlaneGeometry(70000, 70000).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms: cloudUniforms,
      vertexShader: cloudVertex,
      fragmentShader: cloudFragment,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    }),
  );
  clouds.position.y = WORLD.cloudHeight;
  clouds.renderOrder = 2;
  clouds.name = 'cloud-deck';
  scene.add(clouds);

  const hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 1);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xffffff, 1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(LIGHTING.shadowMap, LIGHTING.shadowMap);
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.3;
  scene.add(sun);
  scene.add(sun.target);
  let shadowRadius = 0;

  const state = { preset: 'day', night: 0 };

  function setTimeOfDay(name) {
    const p = TIME_OF_DAY[name] || TIME_OF_DAY.day;
    state.preset = name;
    state.night = p.night;
    sunDir.copy(sunDirection(p.sunAzimuth, p.sunElevation));
    domeUniforms.zenith.value.setHex(p.zenith);
    domeUniforms.horizon.value.setHex(p.horizon);
    domeUniforms.glow.value.setHex(p.glow);
    domeUniforms.sunColor.value.setHex(p.sun);
    scene.fog.color.setHex(p.fog);
    scene.fog.near = p.fogNear ?? WORLD.fog.near;
    scene.fog.far = p.fogFar ?? WORLD.fog.far;
    scene.background.setHex(p.horizon);
    cloudUniforms.lit.value.setHex(p.cloudLit);
    cloudUniforms.shade.value.setHex(p.cloudShade);
    cloudUniforms.fogColor.value.setHex(p.fog);
    hemi.color.setHex(p.hemiSky);
    hemi.groundColor.setHex(p.hemiGround);
    hemi.intensity = p.hemiIntensity;
    sun.color.setHex(p.sun);
    sun.intensity = p.sunIntensity;
    renderer.toneMappingExposure = p.exposure;
  }
  setTimeOfDay('day');

  // Size the shadow box to the aircraft, so a widebody still casts a whole shadow.
  function setShadowRadius(r) {
    if (r === shadowRadius) return;
    shadowRadius = r;
    Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 10, far: 4000 });
    sun.shadow.camera.updateProjectionMatrix();
  }
  setShadowRadius(LIGHTING.shadowSize / 2);

  return {
    sunDir,
    sun,
    state,
    uniforms: domeUniforms, // render/reflect.js builds the environment map from these

    setTimeOfDay,
    setShadowRadius,
    setQuality(profile) {
      clouds.visible = profile.clouds;
      cloudUniforms.detail.value = profile.cloudDetail;
      sun.castShadow = profile.shadows;
      if (sun.shadow.mapSize.x !== profile.shadowMap) {
        sun.shadow.map?.dispose();
        sun.shadow.map = null;
        sun.shadow.mapSize.set(profile.shadowMap, profile.shadowMap);
      }
    },
    update(time, camera, focus) {
      dome.position.copy(camera.position);
      cloudUniforms.time.value = time;
      cloudUniforms.camPos.value.copy(camera.position);
      sun.target.position.copy(focus);
      sun.position.copy(focus).addScaledVector(sunDir, 1500);
      sun.target.updateMatrixWorld();
    },
  };
}
