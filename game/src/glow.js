// Glow sprites for point lights: runway edge lights, approach bars, PAPI and nav lights.
// Sized in metres but never smaller than minPixels, so a light row still reads from far out.
import * as THREE from 'three';

// Shared by every glow material; main.js writes the viewport height on resize.
export const GLOW_VIEWPORT = { value: 720 };
// Shared brightness: lights burn harder at dusk than at noon.
export const GLOW_BOOST = { value: 1 };

const vertexShader = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  attribute vec3 color;
  uniform float size;
  uniform float minPixels;
  uniform float maxPixels;
  uniform float viewportHeight;
  uniform float fadeFar;
  varying vec3 vColor;
  varying float vFade;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float dist = max(-mv.z, 0.01);
    float px = size * projectionMatrix[1][1] * viewportHeight * 0.5 / dist;
    gl_PointSize = clamp(px, minPixels, maxPixels);
    vColor = color;
    vFade = 1.0 - smoothstep(fadeFar * 0.55, fadeFar, dist);
    gl_Position = projectionMatrix * mv;
    #include <logdepthbuf_vertex>
  }
`;

const fragmentShader = /* glsl */ `
  #include <logdepthbuf_pars_fragment>
  uniform float boost;
  varying vec3 vColor;
  varying float vFade;
  void main() {
    #include <logdepthbuf_fragment>
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(p, p);
    if (r2 > 1.0) discard;
    float core = exp(-r2 * 9.0);
    float halo = exp(-r2 * 2.6) * 0.45;
    float a = (core + halo) * vFade * boost;
    gl_FragColor = vec4(vColor * (core * 1.6 + halo), a);
  }
`;

export function createGlowMaterial({ size = 2.5, minPixels = 2.5, maxPixels = 48, fadeFar = 9000 } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      size: { value: size },
      minPixels: { value: minPixels },
      maxPixels: { value: maxPixels },
      viewportHeight: GLOW_VIEWPORT,
      fadeFar: { value: fadeFar },
      boost: GLOW_BOOST,
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
}

// positions: flat [x, y, z, ...]; colors: flat [r, g, b, ...] in linear space.
export function createGlowPoints(positions, colors, options) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const points = new THREE.Points(geometry, createGlowMaterial(options));
  points.frustumCulled = false;
  points.renderOrder = 5;
  return points;
}
