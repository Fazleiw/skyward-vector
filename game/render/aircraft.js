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
    glass: new THREE.MeshStandardMaterial({ color: l.glazing, roughness: 0.06, metalness: 0.0, transparent: true, opacity: 0.85 }),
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

function propDiscTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 63);
  g.addColorStop(0, 'rgba(40, 40, 44, 0.0)');
  g.addColorStop(0.25, 'rgba(40, 40, 44, 0.5)');
  g.addColorStop(0.85, 'rgba(60, 60, 64, 0.32)');
  g.addColorStop(0.93, 'rgba(240, 200, 40, 0.7)');
  g.addColorStop(1, 'rgba(240, 200, 40, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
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

function buildProp(m, radius, blades, discTex) {
  const prop = new THREE.Group();
  const spinner = new THREE.Mesh(new THREE.ConeGeometry(radius * 0.21, radius * 0.55, 18).rotateX(-Math.PI / 2), m.accent);
  spinner.position.z = -radius * 0.25;
  const bladeGroup = new THREE.Group();
  for (let i = 0; i < blades; i++) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(radius * 0.12, radius * 0.9, radius * 0.03).translate(0, radius * 0.52, 0), m.prop);
    blade.rotation.z = (i / blades) * Math.PI * 2;
    bladeGroup.add(blade);
  }
  const disc = new THREE.Mesh(new THREE.CircleGeometry(radius, 40), new THREE.MeshBasicMaterial({ map: discTex, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  disc.position.z = -0.02;
  prop.add(spinner, bladeGroup, disc);
  return { prop, blades: bladeGroup, disc };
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

function buildTurboprop(m, e, discTex) {
  const g = new THREE.Group();
  const r = e.radius;
  const L = e.length;
  const shell = [[r * 0.45, L / 2], [r * 0.95, L * 0.3], [r, 0], [r * 0.8, -L * 0.3], [r * 0.25, -L / 2]];
  g.add(new THREE.Mesh(new THREE.LatheGeometry(shell.map(([a, b]) => new THREE.Vector2(a, b)), 24).rotateX(-Math.PI / 2), m.engine));
  const prop = buildProp(m, e.propRadius, e.blades, discTex);
  prop.prop.position.z = -L / 2 - 0.1;
  g.add(prop.prop);
  return { group: g, prop };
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

  // Canopy and pilot for the bubble-canopy single.
  let pilot = null;
  if (b.canopy === 'bubble') {
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.5, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2), m.glass);
    canopy.scale.set(0.98, 0.95, 2.3);
    canopy.position.set(0, 0.55, -0.25);
    hull.add(canopy);
    const frame = new THREE.Mesh(new THREE.TorusGeometry(0.49, 0.03, 6, 24, Math.PI), m.trim);
    frame.position.set(0, 0.55, -0.55);
    hull.add(frame);
    pilot = new THREE.Group();
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.17, 14, 10), new THREE.MeshStandardMaterial({ color: 0xf0f0f0, roughness: 0.5 }));
    helmet.position.set(0, 0.86, -0.15);
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.4, 0.3), m.trim);
    torso.position.set(0, 0.55, -0.05);
    pilot.add(helmet, torso);
    hull.add(pilot);
  }

  // Wings: each half a chain of segment groups, so the outer wing can flex up under load.
  const discTex = propDiscTexture();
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
      if (!e.xs) continue;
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
          unit = buildTurboprop(m, e, discTex);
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

  // Nose propeller for the single.
  for (const e of spec.engines) {
    if (e.kind !== 'nose-prop') continue;
    const p = buildProp(m, e.propRadius, e.blades, discTex);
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
    // Props spin with prop rpm; fans with N1 (0..1).
    setEngines(spin, dt) {
      propAngle += (spin.rpm / 60) * Math.PI * 2 * dt;
      const frac = THREE.MathUtils.clamp((spin.rpm - 250) / 700, 0, 1);
      for (const p of props) {
        p.blades.rotation.z = propAngle;
        p.blades.visible = frac < 0.6;
        p.disc.material.opacity = 0.25 + 0.75 * frac;
        p.disc.visible = frac > 0.05;
      }
      fanAngle += spin.n1 * 40 * dt;
      for (const f of fans) f.rotation.z = fanAngle;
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
    setCockpitView(inside) {
      hull.visible = !inside;
    },
  };
}
