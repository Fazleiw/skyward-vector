// One parameterised aircraft builder for the whole fleet. From a FLEET spec it lathes the
// fuselage (with tail upsweep and an optional upper-deck hump), paints the livery (two-tone,
// cheatline, cabin and cockpit windows, doors, name), builds segmented swept wings that can flex,
// winglets, an H, T or conventional tail with an emblem fin, nose-prop, turboprop or podded fan
// engines, single, twin or four-wheel bogie gear with three ways to fold, and nav lights.
// Model space: nose toward -Z, up +Y, right wing +X, origin at the centre of gravity.
import * as THREE from 'three';
import { smoothstep } from '../core/noise.js';
import { createGlowPoints } from './glow.js';

const DEG = Math.PI / 180;
const STATIONS = 64;

// Canopy domes as half-ellipsoids: radii x, y, z and the centre of the base, in model space. The
// exterior glass and the cockpit's inside glazing are both built from this one table.
export const CANOPY_DOMES = {
  bubble: { r: [0.49, 0.475, 1.15], at: [0, 0.55, -0.25] },
  pod: { r: [0.47, 0.76, 1.05], at: [0, 0.3, -0.72] },
  fighter: { r: [0.56, 0.62, 1.9], at: [0, 0.5, -3.9] },
};

// The rim light every airframe material shares: surfaces seen edge-on glow faintly, so the
// silhouette separates from a pale sky or a busy city behind it. main.js sets it per time of day.
export const AIRCRAFT_RIM = { value: new THREE.Color(0x8fb8ff).multiplyScalar(0.5) };

function withRim(material) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.rimColor = AIRCRAFT_RIM;
    shader.fragmentShader = 'uniform vec3 rimColor;\n' + shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      float rimEdge = 1.0 - abs(dot(normalize(vViewPosition), normal));
      totalEmissiveRadiance += rimColor * pow(rimEdge, 2.6);`,
    );
  };
  return material;
}

function makeMaterials(spec, parked) {
  const l = spec.livery;
  const std = (color, rough = 0.45) => withRim(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.0 }));
  // Exterior glazing reflects the sky through the shared environment map (setEnvironment); the
  // fighter's canopy carries the faint gold of a coated bubble, the rest a neutral smoked glass.
  const glass = new THREE.MeshStandardMaterial({ color: l.glazing, roughness: 0.04, metalness: 0.1, transparent: true, opacity: spec.body.canopy === 'pod' ? 0.55 : 0.82, envMapIntensity: 1.6 });
  return {
    top: std(l.top),
    bottom: std(l.bottom),
    accent: std(l.accent),
    cheat: std(l.cheat),
    trim: std(l.trim, 0.55),
    wing: std(spec.body.canopy === 'bubble' ? l.top : 0xd3d7dc, 0.5),
    engine: std(l.engine, 0.4),
    metal: std(0x9aa3ab, 0.4),
    dark: std(0x1c1f23, 0.7),
    tyre: std(0x161616, 0.9),
    prop: std(0x202326, 0.6),
    glass,
    parked,
  };
}

// --- fuselage ----------------------------------------------------------------------------------

function bodyRadius(b, s) {
  if (s < b.tailLength) {
    const t = s / b.tailLength;
    return b.radius * (b.tailTip + (1 - b.tailTip) * Math.sqrt(1 - (1 - t) ** 2));
  }
  if (s > 1 - b.noseLength) {
    const t = (1 - s) / b.noseLength;
    if (b.nose === 'pointed') return b.radius * Math.pow(t, 0.72); // an ogive radome to a point
    const round = Math.sqrt(Math.max(0, 1 - (1 - t) ** 2));
    return b.nose === 'cowl' ? b.radius * (0.68 + 0.32 * round) : b.radius * round;
  }
  return b.radius;
}

function tailRise(b, s) {
  return s < b.tailLength ? b.tailRise * (1 - s / b.tailLength) ** 1.6 : 0;
}

function humpLift(b, s) {
  const h = b.hump;
  if (!h) return 0;
  return h.height * smoothstep(h.from, h.from + 0.09, s) * (1 - smoothstep(h.to - 0.05, h.to + 0.04, s));
}

// z of a station: s = 0 is the tail tip, s = 1 the nose.
function stationZ(b, s) {
  return b.noseZ + (1 - s) * b.length;
}

// Fuselage top height at a model z, for seating fins and canopies.
export function bodyTopAt(spec, z) {
  const b = spec.body;
  const s = 1 - (z - b.noseZ) / b.length;
  return bodyRadius(b, s) * b.heightScale + tailRise(b, s) + humpLift(b, s);
}

function fuselageGeometry(b) {
  const pts = [new THREE.Vector2(0, -stationZ(b, 0))];
  for (let k = 0; k <= STATIONS; k++) {
    const s = k / STATIONS;
    pts.push(new THREE.Vector2(Math.max(bodyRadius(b, s), 0.001), -stationZ(b, s)));
  }
  pts.push(new THREE.Vector2(0, -stationZ(b, 1) - (b.nose === 'cowl' ? 0 : 0.001)));
  const geo = new THREE.LatheGeometry(pts, 40, Math.PI).rotateX(-Math.PI / 2);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    const s = Math.min(1, Math.max(0, 1 - (z - b.noseZ) / b.length));
    const r = Math.max(bodyRadius(b, s), 1e-3);
    const y = pos.getY(i);
    const up = Math.max(y / r, 0);
    pos.setY(i, y * b.heightScale + tailRise(b, s) + humpLift(b, s) * up ** 0.8);
  }
  geo.computeVertexNormals();
  return geo;
}

// The livery, painted in lathe UV space: u around (0 bottom, 0.25 left, 0.5 top, 0.75 right),
// v along by station.
function liveryTexture(spec) {
  const b = spec.body;
  const l = spec.livery;
  const W = 512;
  const H = 2048;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const hex = (c) => `#${c.toString(16).padStart(6, '0')}`;
  const yOf = (s) => (1 - (1 + s * STATIONS) / (STATIONS + 2)) * H;
  const circ = 2 * Math.PI * b.radius;
  const pu = W / circ; // px per metre around
  const pv = (H * STATIONS) / ((STATIONS + 2) * b.length); // px per metre along
  // u for a height on the side, as a fraction of the radius (+ up), on the left or right side.
  const uAt = (frac, side) => {
    const a = Math.acos(Math.max(-1, Math.min(1, -frac)));
    return side < 0 ? a / (2 * Math.PI) : 1 - a / (2 * Math.PI);
  };

  ctx.fillStyle = hex(l.top);
  ctx.fillRect(0, 0, W, H);
  // Belly colour below the cheatline on both sides.
  ctx.fillStyle = hex(l.bottom);
  ctx.fillRect(0, 0, uAt(-0.05, -1) * W, H);
  ctx.fillRect(uAt(-0.05, 1) * W, 0, W - uAt(-0.05, 1) * W, H);
  // Cheatline.
  ctx.fillStyle = hex(l.cheat);
  for (const side of [-1, 1]) {
    const u0 = uAt(0.02, side) * W;
    const u1 = uAt(0.13, side) * W;
    ctx.fillRect(Math.min(u0, u1), yOf(0.96), Math.abs(u1 - u0), yOf(0.08) - yOf(0.96));
  }
  if (b.nose === 'cowl') {
    ctx.fillStyle = hex(l.accent);
    ctx.fillRect(0, 0, W, yOf(1 - b.noseLength));
    ctx.fillRect(0, yOf(0.24), W, yOf(0.18) - yOf(0.24));
  }
  if (b.nose === 'pointed') {
    // A darker radome over the front third of the nose cone, and an amber band at its joint.
    ctx.fillStyle = hex(l.accent);
    ctx.fillRect(0, 0, W, yOf(1 - b.noseLength * 0.45));
    ctx.fillStyle = hex(l.cheat);
    ctx.fillRect(0, yOf(1 - b.noseLength * 0.45), W, 6);
  }

  const roundRect = (x, y, w, h, r) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
  };
  // Cabin windows and doors.
  if (b.cabin) {
    const pitch = 0.55 * pv;
    ctx.fillStyle = hex(l.glazing);
    for (const side of [-1, 1]) {
      const u = uAt(0.3, side) * W;
      for (let y = yOf(b.cabin[1]); y < yOf(b.cabin[0]); y += pitch) {
        roundRect(u - 0.17 * pu, y, 0.34 * pu, 0.26 * pv, 0.08 * pu);
      }
      ctx.strokeStyle = hex(l.trim);
      ctx.lineWidth = 2;
      for (const s of [b.cabin[1] + 0.012, b.cabin[0] - 0.02]) {
        ctx.strokeRect(uAt(0.12, side) * W - 0.95 * pu, yOf(s), 1.9 * pu, 0.9 * pv);
      }
    }
    if (b.hump && b.hump.deck) {
      for (const side of [-1, 1]) {
        const u = uAt(0.72, side) * W;
        for (let y = yOf(b.hump.deck[1]); y < yOf(b.hump.deck[0]); y += pitch * 1.2) {
          roundRect(u - 0.15 * pu, y, 0.3 * pu, 0.24 * pv, 0.08 * pu);
        }
      }
    }
  }
  // Cockpit windows: four panes a side and the windscreen across the top.
  if (b.canopy === 'airliner') {
    const s = b.hump ? b.hump.to - 0.003 : 1 - b.noseLength * 0.62;
    const y = yOf(s);
    ctx.fillStyle = '#10161d';
    for (const side of [-1, 1]) {
      for (let k = 0; k < 4; k++) {
        const frac = 0.5 + k * 0.1;
        const u = uAt(frac, side) * W;
        ctx.fillRect(u - 0.22 * pu, y - (k + 1) * 0.42 * pv, 0.44 * pu, 0.38 * pv);
      }
    }
    ctx.fillRect(uAt(0.9, -1) * W, y - 0.5 * pv, (uAt(0.9, 1) - uAt(0.9, -1)) * W, 0.5 * pv);
  }

  // Name on the upper fuselage, and the registration near the tail, readable from either side.
  const nameS = b.hump ? 0.47 : 0.56;
  const glyph = Math.min(b.radius * 0.36, 1.2);
  for (const side of [-1, 1]) {
    const u = uAt(b.cabin ? 0.6 : 0.35, side) * W;
    ctx.save();
    if (side < 0) ctx.setTransform(0, pv, -pu, 0, u, yOf(nameS));
    else ctx.setTransform(0, -pv, pu, 0, u, yOf(nameS));
    ctx.fillStyle = hex(b.cabin ? l.bottom : l.trim);
    ctx.font = `bold ${glyph}px Helvetica, Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(spec.name.toUpperCase(), 0, 0);
    ctx.font = `bold ${glyph * 0.55}px Helvetica, Arial, sans-serif`;
    ctx.fillText(`PK-${spec.tag.replace('-', '')}`, (side < 0 ? 1 : -1) * b.length * 0.33, glyph * 0.2);
    ctx.restore();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

// Fin texture: accent field, a cheat-coloured sweep, and an original emblem (a ring with wings).
function finTexture(spec, w, h, x0, y0) {
  const l = spec.livery;
  const hex = (c) => `#${c.toString(16).padStart(6, '0')}`;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = hex(l.accent);
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = hex(l.cheat);
  ctx.beginPath();
  ctx.moveTo(0, 256);
  ctx.lineTo(256, 120);
  ctx.lineTo(256, 160);
  ctx.lineTo(0, 256);
  ctx.fill();
  ctx.strokeStyle = hex(l.cheat);
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.arc(150, 92, 38, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = hex(l.cheat);
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(150, 96);
    ctx.quadraticCurveTo(150 + side * 40, 60, 150 + side * 74, 70);
    ctx.quadraticCurveTo(150 + side * 44, 86, 150, 108);
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.repeat.set(1 / w, 1 / h);
  t.offset.set(-x0 / w, -y0 / h);
  return t;
}

// --- flat panels ------------------------------------------------------------------------------

// Extrude a planform drawn as (x span, forward) points into a flat panel of the given thickness.
function panel(points, thickness) {
  const shape = new THREE.Shape(points.map(([x, f]) => new THREE.Vector2(x, f)));
  return new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false })
    .rotateX(-Math.PI / 2)
    .translate(0, -thickness / 2, 0);
}

// A vertical panel drawn as (forward, up) points, lying in the model's YZ plane.
function finPanel(points, thickness) {
  const shape = new THREE.Shape(points.map(([f, h]) => new THREE.Vector2(f, h)));
  return new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false })
    .translate(0, 0, -thickness / 2)
    .rotateY(Math.PI / 2);
}

// --- engines ----------------------------------------------------------------------------------

// The motion disc a propeller becomes once it turns too fast to resolve: almost clear, with one
// soft trailing smear per blade (spaced exactly 2π/blades, so a two-blade prop shows two ghosts
// opposite each other, never three) and the amber ring the painted tips draw. Never a grey pane:
// the densest pixel is the tip ring, and the smears stay under a fifth opaque.
function propDiscTexture(blades, tipColor) {
  const S = 256;
  const c = S / 2;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d');
  const spacing = (Math.PI * 2) / blades;
  const steps = 24;
  for (let b = 0; b < blades; b++) {
    const lead = b * spacing;
    // A smear fades behind each blade over most of the gap to the next one.
    for (let k = 0; k < steps; k++) {
      const a0 = lead - (k / steps) * spacing * 0.85;
      const a1 = lead - ((k + 1) / steps) * spacing * 0.85;
      const alpha = 0.17 * (1 - k / steps) ** 1.6;
      ctx.fillStyle = `rgba(36, 38, 42, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(c, c, c * 0.86, a1, a0);
      ctx.arc(c, c, c * 0.2, a0, a1, true);
      ctx.closePath();
      ctx.fill();
    }
  }
  const tc = new THREE.Color(tipColor);
  const rgb = `${Math.round(tc.r * 255)}, ${Math.round(tc.g * 255)}, ${Math.round(tc.b * 255)}`;
  const ring = ctx.createRadialGradient(c, c, c * 0.84, c, c, c);
  ring.addColorStop(0, `rgba(${rgb}, 0)`);
  ring.addColorStop(0.35, `rgba(${rgb}, 0.6)`);
  ring.addColorStop(0.75, `rgba(${rgb}, 0.6)`);
  ring.addColorStop(1, `rgba(${rgb}, 0)`);
  ctx.fillStyle = ring;
  ctx.beginPath();
  ctx.arc(c, c, c, 0, Math.PI * 2);
  ctx.arc(c, c, c * 0.84, 0, Math.PI * 2, true);
  ctx.fill();
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// How a turning propeller reads, from its angular speed alone: the angle one blade sweeps during a
// fixed exposure, as a fraction of the gap to the next blade. 0 is a sharp, still blade; 1 means each
// blade smears all the way to the next and only the disc is left. A fixed exposure (not the frame
// time) keeps the look the same at any frame rate and frozen when the game is paused.
export const PROP_EXPOSURE = 1 / 120;
export function propSmear(rpm, blades) {
  const omega = (Math.max(0, rpm) / 60) * Math.PI * 2;
  return Math.min(1.5, (omega * PROP_EXPOSURE) / ((Math.PI * 2) / blades));
}
export function propAlphas(smear) {
  return {
    blade: THREE.MathUtils.clamp(1 - smear * 1.25, 0, 1),
    disc: THREE.MathUtils.smoothstep(smear, 0.12, 0.85),
  };
}
// The disc's own turn is capped: real blade speed would advance the ghosts most of a turn per frame
// and strobe; a slow sweep reads as rotation instead.
const DISC_SPIN_CAP = 9;

// The painted spiral on a spinner: the cue that tells you a propeller is turning even when the
// blades are a total blur. Wrapped on a cone, so a diagonal stripe becomes a helix.
function spinnerSpiralTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 128, 64);
  ctx.strokeStyle = 'rgba(250, 250, 245, 0.92)';
  ctx.lineWidth = 7;
  for (let k = -1; k < 3; k++) {
    ctx.beginPath();
    ctx.moveTo(k * 64, 64);
    ctx.lineTo(k * 64 + 64, 0);
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

function fanFaceTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#17191c';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = '#5b6168';
  ctx.lineWidth = 3;
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(64 + Math.cos(a) * 14, 64 + Math.sin(a) * 14);
    ctx.quadraticCurveTo(64 + Math.cos(a + 0.3) * 40, 64 + Math.sin(a + 0.3) * 40, 64 + Math.cos(a + 0.45) * 62, 64 + Math.sin(a + 0.45) * 62);
    ctx.stroke();
  }
  ctx.fillStyle = '#c8ccd0';
  ctx.beginPath();
  ctx.arc(64, 64, 12, 0, Math.PI * 2);
  ctx.fill();
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// One propeller. The spinner is a child of the blade hub, so it turns with the blades at exactly
// their angular speed by construction; the disc is a sibling with its own capped sweep. Blade and
// tip materials are this prop's own, transparent from the start, so fading never clones per frame.
function buildProp(m, radius, blades, tipColor, spiralTex) {
  const prop = new THREE.Group();
  const spinnerMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: spiralTex, roughness: 0.35, metalness: 0.1 });
  const spinner = new THREE.Mesh(new THREE.ConeGeometry(radius * 0.21, radius * 0.55, 18).rotateX(-Math.PI / 2), spinnerMat);
  spinner.position.z = -radius * 0.25;
  const hub = new THREE.Group();
  hub.add(spinner);
  const bladeMat = m.prop.clone();
  bladeMat.transparent = true;
  const tipMat = new THREE.MeshStandardMaterial({ color: tipColor, roughness: 0.5, transparent: true });
  // Each blade is pitched like a real one: the section is twisted about its own long axis so the
  // leading edge bites the air. Without this the blades read as flat paddles at low rpm.
  const bladeGeo = new THREE.BoxGeometry(radius * 0.12, radius * 0.9, radius * 0.03).translate(0, radius * 0.52, 0);
  const tipGeo = new THREE.BoxGeometry(radius * 0.125, radius * 0.1, radius * 0.034).translate(0, radius * 0.94, 0);
  for (let i = 0; i < blades; i++) {
    const blade = new THREE.Mesh(bladeGeo, bladeMat);
    blade.rotation.z = (i / blades) * Math.PI * 2;
    blade.rotation.y = 0.42;
    // The tip band: real propellers paint the last few centimetres so the disc is visible.
    const tip = new THREE.Mesh(tipGeo, tipMat);
    tip.rotation.copy(blade.rotation);
    hub.add(blade, tip);
  }
  const disc = new THREE.Mesh(new THREE.CircleGeometry(radius, 48), new THREE.MeshBasicMaterial({ map: propDiscTexture(blades, tipColor), transparent: true, depthWrite: false, side: THREE.DoubleSide, opacity: 0 }));
  disc.position.z = -0.02;
  disc.visible = false;
  prop.add(hub, disc);
  return { prop, hub, disc, spinner, blades, bladeMats: [bladeMat, tipMat], shown: null, discAngle: 0 };
}

function buildFan(m, e, fanTex) {
  const g = new THREE.Group();
  const r = e.radius;
  const L = e.length;
  const shell = [[r * 0.86, L / 2], [r * 0.97, L * 0.42], [r, L * 0.2], [r * 0.95, -L * 0.15], [r * 0.74, -L / 2]];
  const nacelle = new THREE.Mesh(new THREE.LatheGeometry(shell.map(([a, b]) => new THREE.Vector2(a, b)), 32).rotateX(-Math.PI / 2), m.engine);
  const inner = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.86, r * 0.86, L * 0.2, 32, 1, true).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x2a2d31, roughness: 0.6, side: THREE.BackSide }));
  inner.position.z = -L * 0.4;
  const lip = new THREE.Mesh(new THREE.TorusGeometry(r * 0.88, r * 0.06, 8, 32), m.metal);
  lip.position.z = -L / 2;
  const face = new THREE.Mesh(new THREE.CircleGeometry(r * 0.86, 32), new THREE.MeshStandardMaterial({ map: fanTex, roughness: 0.6 }));
  face.position.z = -L * 0.3;
  const cone = new THREE.Mesh(new THREE.ConeGeometry(r * 0.42, L * 0.38, 20).rotateX(Math.PI / 2), m.dark);
  cone.position.z = L / 2 + L * 0.12;
  const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.6, r * 0.7, L * 0.16, 24, 1, true).rotateX(Math.PI / 2), m.metal);
  nozzle.position.z = L / 2 + 0.02;
  g.add(nacelle, inner, lip, face, cone, nozzle);
  return { group: g, face };
}

function buildTurboprop(m, e, tipColor, spiralTex) {
  const g = new THREE.Group();
  const r = e.radius;
  const L = e.length;
  const shell = [[r * 0.45, L / 2], [r * 0.95, L * 0.3], [r, 0], [r * 0.8, -L * 0.3], [r * 0.25, -L / 2]];
  g.add(new THREE.Mesh(new THREE.LatheGeometry(shell.map(([a, b]) => new THREE.Vector2(a, b)), 24).rotateX(-Math.PI / 2), m.engine));
  const prop = buildProp(m, e.propRadius, e.blades, tipColor, spiralTex);
  prop.prop.position.z = -L / 2 - 0.1;
  g.add(prop.prop);
  return { group: g, prop };
}

// The fighter's buried engines: a nozzle per engine at the tail, each with an afterburner plume
// that lights only near full throttle, and a cheek intake each side of the cockpit.
function buildInternalJets(m, spec, e) {
  const b = spec.body;
  const g = new THREE.Group();
  const tailZ = b.noseZ + b.length;
  const plumes = [];
  const plumeMat = new THREE.MeshBasicMaterial({ color: 0xffa04a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const coreMat = new THREE.MeshBasicMaterial({ color: 0xfff0c0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  for (const x of e.xs.flatMap((v) => [-v, v])) {
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(e.radius * 0.92, e.radius, 0.9, 20, 1, true).rotateX(Math.PI / 2), m.metal);
    nozzle.position.set(x, 0, tailZ + 0.2);
    const throat = new THREE.Mesh(new THREE.CircleGeometry(e.radius * 0.85, 20), new THREE.MeshStandardMaterial({ color: 0x2a1e18, roughness: 0.8, side: THREE.DoubleSide }));
    throat.position.set(x, 0, tailZ + 0.05);
    const plume = new THREE.Mesh(new THREE.ConeGeometry(e.radius * 0.8, 3.2, 16, 1, true).rotateX(-Math.PI / 2).translate(0, 0, 1.6), plumeMat);
    plume.position.set(x, 0, tailZ + 0.6);
    const core = new THREE.Mesh(new THREE.ConeGeometry(e.radius * 0.45, 1.6, 12, 1, true).rotateX(-Math.PI / 2).translate(0, 0, 0.8), coreMat);
    core.position.copy(plume.position);
    g.add(nozzle, throat, plume, core);
    plumes.push(plume, core);
  }
  const intake = b.intakes;
  if (intake) {
    for (const side of [-1, 1]) {
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.82, intake.length), m.accent);
      box.position.set(side * (b.radius * 0.95), -0.12, intake.z + intake.length / 2);
      const mouth = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.7), m.dark);
      mouth.position.set(side * (b.radius * 0.95), -0.12, intake.z - 0.01);
      mouth.rotation.y = Math.PI;
      g.add(box, mouth);
    }
  }
  return { group: g, plumes, plumeMat, coreMat };
}

// --- gear -------------------------------------------------------------------------------------

function buildLeg(m, spec, attach, wheel, foldAxis, foldAngle) {
  const pivot = new THREE.Group();
  pivot.position.copy(attach);
  const drop = -(spec.flight.gearHeight - wheel.radius) - attach.y; // wheel centre below the pivot (negative)
  const strutR = 0.04 + wheel.radius * 0.12;
  const strut = new THREE.Mesh(new THREE.CylinderGeometry(strutR, strutR * 1.2, -drop, 8), m.metal);
  strut.position.y = drop / 2;
  pivot.add(strut);
  const tyreGeo = new THREE.CylinderGeometry(wheel.radius, wheel.radius, wheel.radius * 0.55, 18).rotateZ(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(wheel.radius * 0.45, wheel.radius * 0.45, wheel.radius * 0.6, 12).rotateZ(Math.PI / 2);
  const spots = [];
  if (wheel.wheels === 1) spots.push([0, 0]);
  else if (wheel.wheels === 2) spots.push([-wheel.radius * 0.6, 0], [wheel.radius * 0.6, 0]);
  else for (const dz of [-1, 1]) for (const dx of [-1, 1]) spots.push([dx * wheel.radius * 0.65, dz * wheel.radius * 1.25]);
  if (wheel.wheels >= 4) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, wheel.radius * 3.2), m.metal);
    beam.position.y = drop;
    pivot.add(beam);
  }
  for (const [dx, dz] of spots) {
    const t = new THREE.Mesh(tyreGeo, m.tyre);
    t.position.set(dx, drop, dz);
    const h = new THREE.Mesh(hubGeo, m.metal);
    h.position.set(dx, drop, dz);
    pivot.add(t, h);
  }
  return { pivot, foldAxis, foldAngle };
}

function foldFor(mode, side) {
  if (mode === 'fixed') return ['z', 0];
  if (mode === 'in') return ['z', -88 * DEG * side];
  if (mode === 'fwd') return ['x', 88 * DEG];
  return ['x', -86 * DEG];
}

// --- assembly ---------------------------------------------------------------------------------

export function createAircraftModel(spec, { parked = false } = {}) {
  const b = spec.body;
  const w = spec.wing;
  const t = spec.tail;
  const m = makeMaterials(spec, parked);
  const group = new THREE.Group();
  group.name = `aircraft-${spec.id}`;
  const hull = new THREE.Group(); // everything hidden when the camera is inside
  group.add(hull);

  // Fuselage with its painted livery.
  const bodyMat = withRim(new THREE.MeshStandardMaterial({ map: liveryTexture(spec), roughness: 0.42, metalness: 0.0 }));
  hull.add(new THREE.Mesh(fuselageGeometry(b), bodyMat));
  if (spec.gear.sponsons) {
    for (const side of [-1, 1]) {
      const sp = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 5.2, 16).rotateX(Math.PI / 2), m.bottom);
      sp.scale.set(0.75, 0.8, 1);
      sp.position.set(side * b.radius * 0.82, -b.radius * 0.72, spec.gear.mains[0].z);
      hull.add(sp);
    }
  }

  // Canopy and pilot for the singles, in their own group: from the seat of an airframe whose
  // cockpit spec says showHull, only this group hides, so the pilot still sees the nose ahead.
  // bubble: the trainer's sliding canopy. pod: the ultralight's tall glazed dome over a cabane that
  // carries the high wing. fighter: a long frameless bubble with a dorsal spine running aft of it.
  let pilot = null;
  const canopyGroup = new THREE.Group();
  group.add(canopyGroup);
  if (CANOPY_DOMES[b.canopy]) {
    const eye = spec.cockpit.eye;
    const d = CANOPY_DOMES[b.canopy];
    const glass = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), m.glass);
    glass.scale.set(...d.r);
    glass.position.set(...d.at);
    glass.renderOrder = 3;
    canopyGroup.add(glass);
    if (b.canopy === 'bubble') {
      const frame = new THREE.Mesh(new THREE.TorusGeometry(0.49, 0.03, 6, 24, Math.PI), m.trim);
      frame.position.set(0, 0.55, -0.55);
      canopyGroup.add(frame);
    } else if (b.canopy === 'pod') {
      // The cabane: a fairing from the pod's back up to the wing, the spine the struts hang off.
      const cabane = new THREE.Mesh(new THREE.BoxGeometry(0.2, w.y - 0.32, 0.95), m.accent);
      cabane.position.set(0, (w.y + 0.32) / 2, 0.25);
      hull.add(cabane);
    } else {
      const spine = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.42, 6.6, 16, 1, false, -Math.PI / 2, Math.PI).rotateX(Math.PI / 2), m.top);
      spine.scale.set(1, 0.85, 1);
      spine.position.set(0, 0.42, 1.3);
      hull.add(spine);
      const sill = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.035, 6, 28, Math.PI), m.trim);
      sill.position.set(0, 0.5, -2.05);
      canopyGroup.add(sill);
    }
    pilot = new THREE.Group();
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 10), new THREE.MeshStandardMaterial({ color: b.canopy === 'fighter' ? 0x5d6b50 : 0xf0f0f0, roughness: 0.5 }));
    helmet.position.set(eye[0], eye[1] - 0.02, eye[2] + 0.12);
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.3), m.trim);
    torso.position.set(eye[0], eye[1] - 0.36, eye[2] + 0.2);
    pilot.add(helmet, torso);
    canopyGroup.add(pilot);
  }

  // Wing struts for a strut-braced high wing: a V from the pod's lower sides to the wing's spar.
  if (w.struts) {
    const st = w.struts;
    for (const side of [-1, 1]) {
      for (const dz of [-0.45, 0.25]) {
        const from = new THREE.Vector3(side * st.bodyX, st.bodyY, 0);
        const to = new THREE.Vector3(side * st.x, w.y - 0.04, w.rootLE + w.rootChord * 0.5 + dz);
        const len = from.distanceTo(to);
        const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, len, 6), m.metal);
        strut.position.copy(from).add(to).multiplyScalar(0.5);
        strut.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize());
        group.add(strut);
      }
    }
  }

  // Wings: each half a chain of segment groups, so the outer wing can flex up under load.
  const spiralTex = spinnerSpiralTexture();
  const tipFor = (e) => e.tip ?? 0xf0c030;
  const fanTex = fanFaceTexture();
  const props = [];
  const fans = [];
  const segments = { left: [], right: [] };
  const tipLights = [];
  const leAt = (x) => w.rootLE + Math.max(0, x - w.root) * Math.tan(w.sweep);
  const chordAt = (x) => w.rootChord + (w.tipChord - w.rootChord) * Math.max(0, Math.min(1, (x - w.root) / (w.semiSpan - w.root)));
  const breaks = [0];
  for (let i = 1; i <= w.segments; i++) breaks.push(w.root + ((w.semiSpan - w.root) * i) / w.segments);
  if (w.tipAccent > 0) breaks.splice(breaks.length - 1, 0, w.tipAccent);
  for (const side of [1, -1]) {
    const half = new THREE.Group();
    half.position.y = w.y;
    half.rotation.z = side * w.dihedral;
    group.add(half);
    let parent = half;
    for (let i = 0; i < breaks.length - 1; i++) {
      const x0 = breaks[i];
      const x1 = breaks[i + 1];
      const seg = new THREE.Group();
      seg.position.x = i === 0 ? 0 : side * (x0 - breaks[i - 1]);
      parent.add(seg);
      const pts = [[0, -leAt(x0)], [x1 - x0, -leAt(x1)], [x1 - x0, -(leAt(x1) + chordAt(x1))], [0, -(leAt(x0) + chordAt(x0))]];
      const thick = w.thickness * (1 - 0.5 * (x0 / w.semiSpan));
      const accent = w.tipAccent > 0 && x0 >= w.tipAccent;
      seg.add(new THREE.Mesh(panel(pts.map(([x, f]) => [x * side, f]), thick), accent ? m.accent : m.wing));
      segments[side > 0 ? 'right' : 'left'].push({ group: seg, x0, x1 });
      parent = seg;
    }
    const tipSeg = segments[side > 0 ? 'right' : 'left'][breaks.length - 2];
    const tipX = side * (w.semiSpan - tipSeg.x0);
    if (w.winglet) {
      const wl = w.winglet;
      const le = leAt(w.semiSpan);
      const run = wl.height * Math.tan(wl.sweep);
      const fin = new THREE.Mesh(finPanel([[-le, 0], [-(le + run), wl.height], [-(le + run + wl.tipChord), wl.height], [-(le + wl.rootChord), 0]], 0.12), m.accent);
      fin.position.x = tipX;
      fin.rotation.z = -side * wl.cant;
      tipSeg.group.add(fin);
    }
    tipLights.push({ seg: tipSeg.group, x: tipX, z: leAt(w.semiSpan) + chordAt(w.semiSpan) * 0.3, side });

    // Engines on this wing.
    for (const e of spec.engines) {
      if (!e.xs || e.kind === 'jet-internal') continue;
      for (const ex of e.xs) {
        const segs = segments[side > 0 ? 'right' : 'left'];
        const host = segs.find((s) => ex >= s.x0 && ex <= s.x1) || segs[segs.length - 1];
        const thick = w.thickness * (1 - 0.5 * (host.x0 / w.semiSpan));
        const cy = -Math.max(e.drop, thick / 2 + e.radius + 0.1);
        const cz = leAt(ex) - e.ahead + e.length / 2;
        const holder = new THREE.Group();
        holder.position.set(side * (ex - host.x0), 0, 0);
        holder.rotation.z = -side * w.dihedral;
        host.group.add(holder);
        let unit;
        if (e.kind === 'fan') {
          unit = buildFan(m, e, fanTex);
          fans.push(unit.face);
        } else {
          unit = buildTurboprop(m, e, tipFor(e), spiralTex);
          props.push(unit.prop);
        }
        unit.group.position.set(0, cy, cz);
        holder.add(unit.group);
        const pylonH = -cy - thick / 2 + 0.1;
        const pylon = new THREE.Mesh(new THREE.BoxGeometry(e.radius * 0.28, pylonH, e.length * 0.85), m.wing);
        pylon.position.set(0, cy + pylonH / 2, cz + e.length * 0.1);
        holder.add(pylon);
      }
    }
  }

  // Nose propeller for the singles; buried jets for the fighter.
  let jets = null;
  for (const e of spec.engines) {
    if (e.kind === 'jet-internal') {
      jets = buildInternalJets(m, spec, e);
      group.add(jets.group);
    }
    if (e.kind !== 'nose-prop') continue;
    const p = buildProp(m, e.propRadius, e.blades, tipFor(e), spiralTex);
    p.prop.position.z = e.z;
    group.add(p.prop);
    props.push(p);
  }

  // Tail.
  const tailGroup = new THREE.Group();
  group.add(tailGroup);
  const finTop = (z) => bodyTopAt(spec, z) - 0.15;
  if (t.type === 'H') {
    const stabPts = [[0, -t.stabLE], [t.stabSpan, -(t.stabLE + t.stabSpan * Math.tan(t.stabSweep))], [t.stabSpan, -(t.stabLE + t.stabSpan * Math.tan(t.stabSweep) + t.stabTipChord)], [0, -(t.stabLE + t.stabRootChord)]];
    for (const side of [1, -1]) {
      const stab = new THREE.Mesh(panel(stabPts.map(([x, f]) => [x * side, f]), 0.08), m.top);
      stab.position.y = t.stabY;
      tailGroup.add(stab);
      const run = t.finHeight * Math.tan(t.finSweep);
      const fin = new THREE.Mesh(finPanel([[-t.finLE, -t.finBelow], [-(t.finLE + run), t.finHeight], [-(t.finLE + run + t.finTipChord), t.finHeight], [-(t.finLE + t.finRootChord), -t.finBelow]], 0.07), m.accent);
      fin.position.set(side * t.stabSpan, t.stabY, 0);
      tailGroup.add(fin);
    }
  } else if (t.type === 'twin') {
    // Two fins canted outboard on the rear fuselage, and all-moving stabs low on the tail booms.
    const run = t.finHeight * Math.tan(t.finSweep);
    const finPts = [[-t.finLE, 0], [-(t.finLE + run), t.finHeight], [-(t.finLE + run + t.finTipChord), t.finHeight], [-(t.finLE + t.finRootChord), 0]];
    const rootY = finTop(t.finLE + t.finRootChord * 0.5) * 0.8;
    for (const side of [1, -1]) {
      const fin = new THREE.Mesh(finPanel(finPts, 0.1), m.accent);
      fin.position.set(side * t.finX, rootY, 0);
      fin.rotation.z = -side * t.finCant;
      tailGroup.add(fin);
      const tipCap = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.12, t.finTipChord), m.cheat);
      tipCap.position.set(side * t.finX + side * Math.sin(t.finCant) * t.finHeight, rootY + Math.cos(t.finCant) * t.finHeight, t.finLE + run + t.finTipChord / 2);
      tipCap.rotation.z = -side * t.finCant;
      tailGroup.add(tipCap);
    }
    const x0 = b.radius * 0.7;
    const stabPts = [[0, -t.stabLE], [t.stabSpan, -(t.stabLE + t.stabSpan * Math.tan(t.stabSweep))], [t.stabSpan, -(t.stabLE + t.stabSpan * Math.tan(t.stabSweep) + t.stabTipChord)], [0, -(t.stabLE + t.stabRootChord)]];
    for (const side of [1, -1]) {
      const stab = new THREE.Mesh(panel(stabPts.map(([x, f]) => [(x + x0) * side, f]), 0.08), m.top);
      stab.position.y = t.stabY;
      tailGroup.add(stab);
    }
  } else {
    const run = t.finHeight * Math.tan(t.finSweep);
    const finPts = [[-t.finLE, 0], [-(t.finLE + run), t.finHeight], [-(t.finLE + run + t.finTipChord), t.finHeight], [-(t.finLE + t.finRootChord), 0]];
    const fx = finPts.map((p) => p[0]);
    const fw = Math.max(...fx) - Math.min(...fx);
    const finMat = new THREE.MeshStandardMaterial({ map: finTexture(spec, fw, t.finHeight, Math.min(...fx), 0), roughness: 0.45 });
    const fin = new THREE.Mesh(finPanel(finPts, Math.max(0.12, t.finRootChord * 0.045)), finMat);
    const rootY = finTop(t.finLE + t.finRootChord * 0.5);
    fin.position.y = rootY;
    tailGroup.add(fin);
    const stabLE = t.type === 'T' ? t.finLE + run + 0.1 : t.stabLE;
    const stabY = t.type === 'T' ? rootY + t.finHeight : tailRise(b, 1 - (stabLE - b.noseZ) / b.length) + t.stabY;
    const stabPts = [[0, -stabLE], [t.stabSpan, -(stabLE + t.stabSpan * Math.tan(t.stabSweep))], [t.stabSpan, -(stabLE + t.stabSpan * Math.tan(t.stabSweep) + t.stabTipChord)], [0, -(stabLE + t.stabRootChord)]];
    for (const side of [1, -1]) {
      const stab = new THREE.Mesh(panel(stabPts.map(([x, f]) => [x * side, f]), Math.max(0.08, t.stabRootChord * 0.06)), m.wing);
      stab.position.y = stabY;
      tailGroup.add(stab);
    }
  }

  // Gear.
  const legs = [];
  const g = spec.gear;
  const noseFold = b.canopy === 'airliner' ? foldFor('fwd', 1) : foldFor('aft', 1);
  legs.push(buildLeg(m, spec, new THREE.Vector3(0, g.nose.attachY, g.nose.z), g.nose, noseFold[0], noseFold[1]));
  for (const main of g.mains) {
    for (const side of [1, -1]) {
      const [axis, angle] = foldFor(main.fold, side);
      legs.push(buildLeg(m, spec, new THREE.Vector3(side * main.x, main.attachY, main.z), main, axis, angle));
    }
  }
  for (const leg of legs) group.add(leg.pivot);

  // Nav lights: red left tip, green right tip, white tail, red beacons, white strobes.
  const lights = [];
  const addLight = (parent, p, hex, size) => {
    const c = new THREE.Color(hex);
    const pts = createGlowPoints([p.x, p.y, p.z], [c.r, c.g, c.b], { size, minPixels: 2, maxPixels: 30, fadeFar: 9000 });
    parent.add(pts);
    lights.push({ pts, base: c });
    return lights.length - 1;
  };
  const scale = Math.max(1, b.length / 10);
  if (!parked) {
    for (const tl of tipLights) addLight(tl.seg, new THREE.Vector3(tl.x + tl.side * 0.05, 0.05, tl.z), tl.side > 0 ? 0x34ff7a : 0xff3b2f, 0.9 * scale);
    addLight(group, new THREE.Vector3(0, tailRise(b, 0) + 0.1, stationZ(b, 0) + 0.05), 0xffffff, 0.8 * scale);
  }
  const beaconTop = parked ? -1 : addLight(group, new THREE.Vector3(0, bodyTopAt(spec, b.noseZ + b.length * 0.45) + 0.08, b.noseZ + b.length * 0.45), 0xff2a1a, 0.9 * scale);
  const strobes = parked ? [] : tipLights.map((tl) => addLight(tl.seg, new THREE.Vector3(tl.x, 0.1, tl.z + 0.4), 0xffffff, 1.4 * scale));

  group.traverse((o) => {
    if (o.isMesh && !o.material.transparent && o.material.toneMapped !== false) {
      o.castShadow = !parked;
      o.receiveShadow = true;
    }
  });

  let propAngle = 0;
  let fanAngle = 0;
  const span = w.semiSpan * 2;
  return {
    spec,
    group,
    hull,
    pilot,
    dims: { length: b.length, span, height: bodyTopAt(spec, t.finLE) + (t.finHeight || 1) + spec.flight.gearHeight },
    // 0 = gear down and locked, 1 = fully retracted.
    setGear(v) {
      for (const leg of legs) {
        leg.pivot.rotation.set(0, 0, 0);
        leg.pivot.rotation[leg.foldAxis] = leg.foldAngle * v;
        leg.pivot.visible = v < 0.995;
      }
    },
    // Props turn with prop rpm, fans with N1 (0..1), the fighter's plumes with throttle.
    // The hub (blades and spinner together) turns at the true shaft speed. How sharp the blades
    // look and how dense the motion disc is come from propSmear (a fixed exposure), eased toward
    // over a few tenths of a second so an idle-to-full throttle slam fades instead of popping.
    // With dt = 0 (paused) nothing moves and nothing fades: the frame holds exactly.
    setEngines(spin, dt) {
      propAngle = (propAngle + (spin.rpm / 60) * Math.PI * 2 * dt) % (Math.PI * 2000);
      for (const p of props) {
        const target = propAlphas(propSmear(spin.rpm, p.blades));
        if (!p.shown) p.shown = { ...target };
        else if (dt > 0) {
          const k = 1 - Math.exp(-dt * 7);
          p.shown.blade += (target.blade - p.shown.blade) * k;
          p.shown.disc += (target.disc - p.shown.disc) * k;
        }
        p.hub.rotation.z = propAngle;
        const omega = (spin.rpm / 60) * Math.PI * 2;
        p.discAngle = (p.discAngle + Math.min(omega, DISC_SPIN_CAP) * dt) % (Math.PI * 2);
        p.disc.rotation.z = p.discAngle;
        for (const mat of p.bladeMats) mat.opacity = p.shown.blade;
        // The spinner never fades, so there is always something solid at the hub.
        for (const child of p.hub.children) if (child !== p.spinner) child.visible = p.shown.blade > 0.01;
        p.disc.material.opacity = p.shown.disc;
        p.disc.visible = p.shown.disc > 0.01;
      }
      fanAngle += spin.n1 * 40 * dt;
      for (const f of fans) f.rotation.z = fanAngle;
      if (jets) {
        const burner = THREE.MathUtils.smoothstep(spin.throttle ?? 0, 0.9, 1) * THREE.MathUtils.smoothstep(spin.n1, 0.8, 0.95);
        const flicker = 0.85 + 0.15 * Math.sin(propAngle * 0.37 + fanAngle * 3.1);
        jets.plumeMat.opacity = 0.55 * burner * flicker;
        jets.coreMat.opacity = 0.85 * burner;
        for (const pl of jets.plumes) {
          pl.visible = burner > 0.01;
          pl.scale.set(1, 1, 0.6 + 0.4 * burner);
        }
      }
    },
    // What the propeller is showing now, for QA probes: shaft angle, blade and disc alpha, and the
    // proof that the spinner turns with the blades (it is a child of the same hub).
    propState() {
      return props.map((p) => ({
        blades: p.blades,
        hubAngle: p.hub.rotation.z,
        discAngle: p.disc.rotation.z,
        bladeAlpha: p.shown ? p.shown.blade : null,
        discAlpha: p.shown ? p.shown.disc : null,
        discVisible: p.disc.visible,
        spinnerOnHub: p.spinner.parent === p.hub,
        bladeSpacing: (() => {
          const zs = p.hub.children.filter((c) => c !== p.spinner && c.material === p.bladeMats[0]).map((c) => c.rotation.z);
          return zs.length > 1 ? zs[1] - zs[0] : null;
        })(),
      }));
    },
    // The prefiltered sky from render/reflect.js, on every lit airframe surface and the glazing.
    setEnvironment(texture, strength = 1) {
      group.traverse((o) => {
        if (!o.isMesh) return;
        for (const mat of Array.isArray(o.material) ? o.material : [o.material]) {
          if (mat.isMeshStandardMaterial) {
            if (mat.userData.skyReflectionBase == null) {
              if (mat.envMapIntensity === 1) mat.envMapIntensity = mat === m.glass ? 1.6 : 0.35;
              mat.userData.skyReflectionBase = mat.envMapIntensity;
            }
            mat.envMap = texture;
            mat.envMapIntensity = mat.userData.skyReflectionBase * strength;
            mat.needsUpdate = true;
          }
        }
      });
    },
    // Free every geometry, material and texture this airframe (and the cockpit inside it) owns.
    // The shared environment map belongs to render/reflect.js and is left alone.
    dispose() {
      const env = new Set();
      group.traverse((o) => {
        o.geometry?.dispose();
        const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
        for (const mat of mats) {
          for (const key of ['map', 'emissiveMap', 'alphaMap']) mat[key]?.dispose();
          if (mat.envMap) env.add(mat.envMap);
          mat.dispose();
        }
      });
      return env.size;
    },
    // Beacons blink, strobes double-flash.
    setLights(time) {
      const beacon = time % 1.2 < 0.12 ? 1 : 0;
      const strobe = time % 1.5 < 0.05 || (time % 1.5 > 0.12 && time % 1.5 < 0.17) ? 1 : 0;
      const set = (i, on) => {
        if (i < 0) return;
        const l = lights[i];
        l.pts.geometry.getAttribute('color').setXYZ(0, l.base.r * on, l.base.g * on, l.base.b * on);
        l.pts.geometry.getAttribute('color').needsUpdate = true;
      };
      set(beaconTop, beacon);
      for (const s of strobes) set(s, strobe);
    },
    // Bend the outer wing segments up by a total angle (radians) at the tip.
    setFlex(angle) {
      for (const [sideName, side] of [['right', 1], ['left', -1]]) {
        const segs = segments[sideName];
        segs.forEach((s, i) => {
          s.group.rotation.z = i === 0 ? 0 : (side * angle) / Math.max(1, segs.length - 1);
        });
      }
    },
    // From the seat: an airliner hides its whole shell (the deck interior replaces it); a pod or a
    // fighter keeps its fuselage so the nose and the prop sit ahead of the panel, hiding only the
    // glass and the pilot (the cockpit draws its own glazing from the inside).
    setCockpitView(inside) {
      const keep = !!spec.cockpit.showHull;
      hull.visible = !inside || keep;
      canopyGroup.visible = !inside;
    },
  };
}
