// Reflections: a real environment map for the cockpit and the airframe, generated from the game's
// own procedural sky with no external asset and no network. PMREMGenerator renders the sky shader
// into a prefiltered mip chain, so a polished instrument bezel, a canopy pane and a painted panel
// all reflect the actual horizon and sun of the current time of day.
//
// The env scene holds one sphere carrying a copy of the sky fragment shader with the tone mapping
// and colour space includes stripped: PMREM wants linear radiance, and the sky dome's own includes
// would bake the display transform into the reflection.
import * as THREE from 'three';

const envFragment = /* glsl */ `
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
    // Below the horizon the ground is a dull, warm bounce rather than a second sky, so a panel
    // tilted down reflects a floor and not the zenith.
    col = mix(col, horizon * 0.30, smoothstep(0.0, -0.35, up));
    float s = max(dot(d, sunDir), 0.0);
    col += glow * (pow(s, 64.0) * 0.45 + pow(s, 12.0) * 0.12 * smoothstep(-0.05, 0.25, up + 0.1));
    col += sunColor * smoothstep(0.99955, 0.99985, s) * 6.0;
    gl_FragColor = vec4(col, 1.0);
  }
`;

const envVertex = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export function createReflections(renderer, skyUniforms) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const uniforms = {
    zenith: skyUniforms.zenith,
    horizon: skyUniforms.horizon,
    glow: skyUniforms.glow,
    sunColor: skyUniforms.sunColor,
    sunDir: skyUniforms.sunDir,
  };
  const sphere = new THREE.Mesh(
    new THREE.SphereGeometry(50, 48, 24),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: envVertex,
      fragmentShader: envFragment,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
    }),
  );
  sphere.frustumCulled = false;
  envScene.add(sphere);

  let target = null;
  let builtAt = null;

  function build() {
    const prev = target;
    target = pmrem.fromScene(envScene, 0, 0.1, 200);
    prev?.dispose();
    return target.texture;
  }

  return {
    // Rebuild only when the sky preset actually changed: fromScene is a GPU round trip.
    refresh(preset) {
      if (preset === builtAt) return target?.texture ?? null;
      builtAt = preset;
      return build();
    },
    texture() {
      return target?.texture ?? null;
    },
    dispose() {
      target?.dispose();
      pmrem.dispose();
    },
  };
}
