// One airfield from its spec: runways (runway.js), a parallel taxiway with connectors and blue
// edge lights, an apron with painted stands, a terminal with piers and jet bridges, a control
// tower, hangars and a few parked aircraft. Laid out on the right-hand side of the main runway,
// on the ground the terrain flattened for it (see apronSide in geography.js).
import * as THREE from 'three';
import { FLEET, PALETTE } from '../core/config.js';
import { createAircraftModel } from './aircraft.js';
import { createGlowPoints } from './glow.js';
import { createRunway } from './runway.js';

export const AIRPORT_LAYOUT = {
  international: { taxi: 160, apronDepth: 220, apronLength: 1300, terminalDepth: 46, terminalHeight: 22, piers: [-400, 0, 400], towerHeight: 62, hangars: 2, parked: ['rajawali', 'alap', 'alap', 'alap'] },
  regional: { taxi: 120, apronDepth: 140, apronLength: 520, terminalDepth: 30, terminalHeight: 14, piers: [], towerHeight: 34, hangars: 1, parked: ['kepodang', 'alap'] },
  strip: { taxi: 0, apronDepth: 70, apronLength: 110, terminalDepth: 0, terminalHeight: 0, piers: [], towerHeight: 14, hangars: 1, parked: [] },
};

function apronTexture(lengthM, depthM, stands) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = Math.max(128, Math.round((1024 * depthM) / lengthM / 32) * 32);
  const ctx = canvas.getContext('2d');
  const sx = canvas.width / lengthM;
  const sy = canvas.height / depthM;
  ctx.fillStyle = '#8b8d8e';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < 2400; i++) {
    const g = 125 + Math.floor(Math.random() * 30);
    ctx.fillStyle = `rgba(${g},${g},${g + 2},0.35)`;
    ctx.fillRect(Math.random() * canvas.width, Math.random() * canvas.height, 2 + Math.random() * 6, 2 + Math.random() * 6);
  }
  // Slab joints.
  ctx.strokeStyle = 'rgba(60,60,60,0.35)';
  ctx.lineWidth = 1;
  for (let x = 0; x < lengthM; x += 15) {
    ctx.beginPath();
    ctx.moveTo(x * sx, 0);
    ctx.lineTo(x * sx, canvas.height);
    ctx.stroke();
  }
  // Stand lead-in lines and numbers, in yellow.
  ctx.strokeStyle = '#f2c230';
  ctx.fillStyle = '#f2c230';
  ctx.lineWidth = Math.max(2, 0.6 * sx);
  ctx.font = `bold ${Math.round(8 * sy)}px Helvetica, Arial, sans-serif`;
  ctx.textAlign = 'center';
  stands.forEach((s, i) => {
    const x = (s + lengthM / 2) * sx;
    ctx.beginPath();
    ctx.moveTo(x, canvas.height * 0.02);
    ctx.lineTo(x, canvas.height * 0.98);
    ctx.stroke();
    ctx.fillText(String(i + 1), x + 10 * sx, canvas.height * 0.9);
  });
  ctx.lineWidth = Math.max(2, 0.4 * sx);
  ctx.beginPath();
  ctx.moveTo(0, canvas.height * 0.06);
  ctx.lineTo(canvas.width, canvas.height * 0.06);
  ctx.stroke();
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function createAirport(scene, field, heightAt, anisotropy) {
  const group = new THREE.Group();
  group.name = `airport-${field.id}`;
  scene.add(group);
  const layout = AIRPORT_LAYOUT[field.style];
  const main = field.runways[0];
  const elev = main.elevation;
  const yaw = -main.heading;
  const night = [];

  const runways = field.runways.map((frame, i) => createRunway(scene, frame, heightAt, { anisotropy, approachLights: i === 0, layer: i }));

  const mats = {
    taxi: new THREE.MeshLambertMaterial({ color: 0x46494d, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
    concrete: new THREE.MeshLambertMaterial({ color: 0x8a8c8d }),
    terminal: new THREE.MeshLambertMaterial({ color: 0xd9d6cc }),
    glass: new THREE.MeshLambertMaterial({ color: 0x3d5f78, emissive: 0xffd28a, emissiveIntensity: 0 }),
    roof: new THREE.MeshLambertMaterial({ color: 0x9fa6aa }),
    hangar: new THREE.MeshLambertMaterial({ color: 0xa9b0b4 }),
    rust: new THREE.MeshLambertMaterial({ color: 0x7c4a3a }),
    white: new THREE.MeshLambertMaterial({ color: 0xe8e6de }),
    cab: new THREE.MeshLambertMaterial({ color: 0x1e2c36, emissive: 0x9fd8ff, emissiveIntensity: 0 }),
    yellow: new THREE.MeshLambertMaterial({ color: 0xf2c230 }),
  };
  night.push(mats.glass, mats.cab);

  // Place a mesh in the main runway's frame (along, across) at a height above field elevation.
  function place(mesh, along, across, y, extraYaw = 0) {
    const p = main.toWorld(along, across);
    mesh.position.set(p.x, elev + y, p.z);
    mesh.rotation.y = yaw + extraYaw;
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }

  const taxiLights = [];
  const blue = new THREE.Color(PALETTE.taxiLight);
  if (layout.taxi > 0) {
    const off = main.halfWidth + layout.taxi;
    place(new THREE.Mesh(new THREE.BoxGeometry(23, 0.12, main.length), mats.taxi), 0, off, 0.03).receiveShadow = true;
    const connectors = field.style === 'international' ? [-0.48, -0.25, 0, 0.25, 0.48] : [-0.45, 0, 0.45];
    for (const f of connectors) {
      const along = f * main.length;
      place(new THREE.Mesh(new THREE.BoxGeometry(off - main.halfWidth, 0.1, 23), mats.taxi), along, (off + main.halfWidth) / 2, 0.025);
    }
    for (let a = -main.halfLength; a <= main.halfLength; a += 60) {
      for (const s of [-1, 1]) {
        const p = main.toWorld(a, off + s * 12.5);
        taxiLights.push(p.x, elev + 0.5, p.z);
      }
    }
  }

  // Apron, stands, terminal, piers.
  const apronIn = main.halfWidth + Math.max(layout.taxi + 32, 40);
  const apronMid = apronIn + layout.apronDepth / 2;
  const standCount = Math.max(1, Math.round(layout.apronLength / 160));
  const stands = [];
  for (let i = 0; i < standCount; i++) stands.push(-layout.apronLength / 2 + (i + 0.5) * (layout.apronLength / standCount));
  const apronMat = new THREE.MeshLambertMaterial({ map: apronTexture(layout.apronLength, layout.apronDepth, field.style === 'strip' ? [] : stands) });
  // A plane whose length runs along the runway and whose depth runs across it.
  const apronGeo = new THREE.PlaneGeometry(layout.apronLength, layout.apronDepth).rotateX(-Math.PI / 2).rotateY(Math.PI / 2);
  const apron = place(new THREE.Mesh(apronGeo, apronMat), 0, apronMid, 0.08);
  apron.castShadow = false;

  const terminalAcross = apronIn + layout.apronDepth + layout.terminalDepth / 2;
  if (layout.terminalDepth > 0) {
    const L = layout.apronLength * 0.82;
    const H = layout.terminalHeight;
    place(new THREE.Mesh(new THREE.BoxGeometry(layout.terminalDepth, H, L), mats.terminal), 0, terminalAcross, H / 2);
    place(new THREE.Mesh(new THREE.BoxGeometry(2, H * 0.6, L * 0.98), mats.glass), 0, terminalAcross - layout.terminalDepth / 2 - 0.6, H * 0.45);
    place(new THREE.Mesh(new THREE.BoxGeometry(layout.terminalDepth + 8, 1.6, L + 10), mats.roof), 0, terminalAcross, H + 0.8);
    for (const along of layout.piers) {
      const depth = 110;
      place(new THREE.Mesh(new THREE.BoxGeometry(depth, 9, 22), mats.terminal), along, terminalAcross - layout.terminalDepth / 2 - depth / 2, 4.5);
      place(new THREE.Mesh(new THREE.BoxGeometry(depth, 3.5, 22.4), mats.glass), along, terminalAcross - layout.terminalDepth / 2 - depth / 2, 6);
      for (const side of [-1, 1]) {
        place(new THREE.Mesh(new THREE.BoxGeometry(28, 3, 3.2), mats.white), along + side * 25, terminalAcross - layout.terminalDepth / 2 - 60, 5.5);
      }
    }
  }

  // Tower: shaft, glass cab, roof.
  const towerAlong = field.style === 'strip' ? 270 : layout.apronLength / 2 + 120;
  const towerAcross = field.style === 'strip' ? 60 : apronIn + 40;
  const th = layout.towerHeight;
  place(new THREE.Mesh(new THREE.CylinderGeometry(th * 0.06 + 1.5, th * 0.08 + 2, th, 12), mats.white), towerAlong, towerAcross, th / 2);
  place(new THREE.Mesh(new THREE.CylinderGeometry(th * 0.12 + 3, th * 0.1 + 2.6, 4.5, 12), mats.cab), towerAlong, towerAcross, th + 2.2);
  place(new THREE.Mesh(new THREE.CylinderGeometry(th * 0.13 + 3.4, th * 0.13 + 3.4, 0.8, 12), mats.white), towerAlong, towerAcross, th + 4.8);

  // Hangars with curved roofs.
  for (let i = 0; i < layout.hangars; i++) {
    const big = field.style === 'international';
    const w = big ? 90 : 36;
    const d = big ? 70 : 28;
    const h = big ? 24 : 9;
    const along = field.style === 'strip' ? 340 : -layout.apronLength / 2 - 120 - i * (w + 30);
    const across = field.style === 'strip' ? 90 : apronIn + d / 2 + 20;
    place(new THREE.Mesh(new THREE.BoxGeometry(d, h, w), mats.hangar), along, across, h / 2);
    const roof = place(new THREE.Mesh(new THREE.CylinderGeometry(d / 2, d / 2, w + 0.4, 20, 1, false, 0, Math.PI), mats.rust), along, across, h);
    roof.geometry.rotateX(Math.PI / 2).rotateZ(Math.PI / 2);
    roof.scale.set(1.0, 0.36, 1);
  }
  if (field.style === 'strip') {
    place(new THREE.Mesh(new THREE.BoxGeometry(26, 0.2, 18), mats.concrete), 320, 26, 0.05);
    for (let i = 0; i < 2; i++) place(new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 5, 16), mats.white), 380 + i * 9, 112, 2.5);
  }

  // Parked aircraft on the stands, noses toward the terminal.
  layout.parked.forEach((id, i) => {
    if (i >= stands.length) return;
    const spec = FLEET[id];
    const model = createAircraftModel(spec, { parked: true });
    const along = stands[i];
    const across = apronIn + layout.apronDepth - spec.body.length * 0.55 - 6;
    const p = main.toWorld(along, across);
    model.group.position.set(p.x, elev + spec.flight.gearHeight, p.z);
    model.group.rotation.y = yaw - Math.PI / 2;
    group.add(model.group);
  });

  if (taxiLights.length) {
    const colors = [];
    for (let i = 0; i < taxiLights.length / 3; i++) colors.push(blue.r, blue.g, blue.b);
    const pts = createGlowPoints(taxiLights, colors, { size: 1.2, minPixels: 2, maxPixels: 14, fadeFar: 8000 });
    pts.name = 'taxi-lights';
    group.add(pts);
  }

  return {
    field,
    runways,
    group,
    setNight(n) {
      for (const m of night) m.emissiveIntensity = n * 0.9;
    },
    update(observer) {
      for (const r of runways) r.update(observer);
    },
  };
}
