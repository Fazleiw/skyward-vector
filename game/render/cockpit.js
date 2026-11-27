// The flight deck and the cabin behind it, built per aircraft type from its cockpit spec, plus
// walk mode. The deck has a glareshield, a main panel with live displays (glass PFD, ND and engine
// page, or steam gauges in the single), a centre pedestal whose throttle levers follow the
// throttle, yokes or a stick that follow the controls, an overhead panel, side consoles, seats with
// harnesses, window posts, sun visors, and a back wall with an open door to the cabin (seat rows,
// bins, windows) and, in the widebody, the upper-deck crew rest. Interior materials carry their
// own ambient (emissive) so the deck is never a black box against a bright sky. Walk mode moves
// the eye with WASD and the mouse and clamps it to per-type boxes inside the interior.
import * as THREE from 'three';
import { CAMERA, UNITS } from '../core/config.js';

const DISPLAY = 256;

function interiorMaterial(color, ambient = 0.42) {
  const m = new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: ambient });
  m.userData.ambient = ambient;
  return m;
}

function box(w, h, d, mat) {
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
}

function canvasTexture(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return { canvas, ctx: canvas.getContext('2d'), texture };
}

// --- display painters --------------------------------------------------------------------------

function drawPFD(ctx, f) {
  const S = DISPLAY;
  ctx.save();
  ctx.fillStyle = '#05080b';
  ctx.fillRect(0, 0, S, S);
  ctx.beginPath();
  ctx.rect(40, 30, 176, 170);
  ctx.clip();
  ctx.translate(128, 115);
  ctx.rotate(-f.bank);
  const pitchPx = (f.pitch * 180) / Math.PI * 4;
  ctx.fillStyle = '#2f74c8';
  ctx.fillRect(-300, -600 + pitchPx, 600, 600);
  ctx.fillStyle = '#8a5a2c';
  ctx.fillRect(-300, pitchPx, 600, 600);
  ctx.strokeStyle = '#fff';
  ctx.fillStyle = '#fff';
  ctx.lineWidth = 2;
  ctx.font = '10px monospace';
  for (let p = -30; p <= 30; p += 5) {
    if (p === 0) continue;
    const y = pitchPx - p * 4;
    const w = p % 10 === 0 ? 34 : 16;
    ctx.beginPath();
    ctx.moveTo(-w, y);
    ctx.lineTo(w, y);
    ctx.stroke();
    if (p % 10 === 0) ctx.fillText(String(Math.abs(p)), w + 4, y + 4);
  }
  ctx.beginPath();
  ctx.moveTo(-300, pitchPx);
  ctx.lineTo(300, pitchPx);
  ctx.stroke();
  ctx.restore();
  // Aircraft symbol.
  ctx.strokeStyle = '#ffd23a';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(78, 115);
  ctx.lineTo(112, 115);
  ctx.lineTo(120, 124);
  ctx.moveTo(178, 115);
  ctx.lineTo(144, 115);
  ctx.lineTo(136, 124);
  ctx.stroke();
  // Speed and altitude boxes, heading strip.
  ctx.fillStyle = '#0b1116';
  ctx.fillRect(0, 30, 40, 170);
  ctx.fillRect(216, 30, 40, 170);
  ctx.fillRect(40, 200, 176, 30);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 15px monospace';
  ctx.textAlign = 'center';
  ctx.fillText(String(Math.round(f.airspeed * UNITS.KT)), 20, 120);
  ctx.fillText(String(Math.round(f.altitude * UNITS.FT / 10) * 10).slice(0, 5), 236, 120);
  ctx.fillText(String(Math.round(f.heading)).padStart(3, '0'), 128, 221);
  ctx.font = '10px monospace';
  ctx.fillStyle = '#7fe7ff';
  ctx.fillText('KT', 20, 44);
  ctx.fillText('FT', 236, 44);
  ctx.fillStyle = '#5cff9a';
  ctx.fillText(f.onGround ? 'TO/GA   HDG   ALT' : 'SPD   HDG   ALT', 128, 20);
  ctx.textAlign = 'left';
}

function drawND(ctx, f, nav) {
  const S = DISPLAY;
  ctx.fillStyle = '#05080b';
  ctx.fillRect(0, 0, S, S);
  const cx = 128;
  const cy = 190;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = '#e8f0f2';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, 150, Math.PI * 1.15, Math.PI * 1.85);
  ctx.stroke();
  ctx.font = '10px monospace';
  ctx.fillStyle = '#e8f0f2';
  ctx.textAlign = 'center';
  for (let d = 0; d < 360; d += 10) {
    const a = ((d - f.heading) * Math.PI) / 180;
    if (Math.abs(Math.sin(a)) > 0.82 && Math.cos(a) < 0.6) continue;
    if (Math.cos(a) < 0.55) continue;
    const r1 = d % 30 === 0 ? 138 : 144;
    ctx.beginPath();
    ctx.moveTo(Math.sin(a) * r1, -Math.cos(a) * r1);
    ctx.lineTo(Math.sin(a) * 150, -Math.cos(a) * 150);
    ctx.stroke();
    if (d % 30 === 0) ctx.fillText(String(d / 10), Math.sin(a) * 126, -Math.cos(a) * 126 + 4);
  }
  // Route to the next target, in magenta.
  if (nav) {
    const a = ((nav.bearing - f.heading) * Math.PI) / 180;
    const r = Math.min(140, (nav.distance / 8000) * 140);
    ctx.strokeStyle = '#ff5cf0';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.sin(a) * r, -Math.cos(a) * r);
    ctx.stroke();
    ctx.fillStyle = '#ff5cf0';
    ctx.fillRect(Math.sin(a) * r - 4, -Math.cos(a) * r - 4, 8, 8);
  }
  ctx.fillStyle = '#ffd23a';
  ctx.beginPath();
  ctx.moveTo(0, -10);
  ctx.lineTo(7, 8);
  ctx.lineTo(-7, 8);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#5cff9a';
  ctx.font = 'bold 14px monospace';
  ctx.textAlign = 'center';
  ctx.fillText(`HDG ${String(Math.round(f.heading)).padStart(3, '0')}`, 128, 22);
  if (nav) {
    ctx.fillStyle = '#ff5cf0';
    ctx.font = '11px monospace';
    ctx.fillText(`${nav.label}  ${(nav.distance / 1852).toFixed(1)} NM`, 128, 40);
  }
  ctx.textAlign = 'left';
}

function drawEngines(ctx, f) {
  const S = DISPLAY;
  ctx.fillStyle = '#05080b';
  ctx.fillRect(0, 0, S, S);
  const ro = f.engineReadout();
  const n = f.engine.count;
  ctx.font = '10px monospace';
  ctx.textAlign = 'center';
  for (let i = 0; i < n; i++) {
    const cx = (S / (n + 1)) * (i + 1);
    const cy = 70;
    const r = Math.min(30, S / (n + 1) / 2 - 4);
    ctx.strokeStyle = '#d8dde0';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, r, Math.PI * 0.75, Math.PI * 2.25);
    ctx.stroke();
    ctx.strokeStyle = '#5cff9a';
    ctx.beginPath();
    ctx.arc(cx, cy, r - 5, Math.PI * 0.75, Math.PI * 0.75 + Math.PI * 1.5 * Math.min(1, ro.frac));
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.fillText(`${ro.value}`, cx, cy + 5);
  }
  ctx.fillStyle = '#7fe7ff';
  ctx.fillText(ro.label, S / 2, 118);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 13px monospace';
  ctx.fillText(`FUEL ${Math.round(f.fuel * f.f.fuelMass)} KG`, S / 2, 150);
  ctx.fillText(`HULL ${Math.round(f.hull)}%`, S / 2, 172);
  // Gear: three green boxes when down and locked, amber in transit, blank when up.
  const gearColour = f.gear < 0.02 ? '#3cff6a' : f.gear < 0.98 ? '#ffbf4a' : null;
  if (gearColour) {
    ctx.fillStyle = gearColour;
    ctx.fillRect(S / 2 - 12, 192, 24, 18);
    ctx.fillRect(S / 2 - 46, 214, 24, 18);
    ctx.fillRect(S / 2 + 22, 214, 24, 18);
    ctx.fillStyle = '#05080b';
    ctx.font = 'bold 10px monospace';
    ctx.fillText('DN', S / 2, 205);
  } else {
    ctx.fillStyle = '#d8dde0';
    ctx.fillText('GEAR UP', S / 2, 214);
  }
  ctx.textAlign = 'left';
}

function dial(ctx, cx, cy, r, label, value, frac, text) {
  ctx.fillStyle = '#0c0d0f';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#8a8f94';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.strokeStyle = '#e8e8e0';
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 20; i++) {
    const a = Math.PI * 0.75 + (Math.PI * 1.5 * i) / 19;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r * 0.78, cy + Math.sin(a) * r * 0.78);
    ctx.lineTo(cx + Math.cos(a) * r * 0.9, cy + Math.sin(a) * r * 0.9);
    ctx.stroke();
  }
  const a = Math.PI * 0.75 + Math.PI * 1.5 * Math.max(0, Math.min(1, frac));
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(a) * r * 0.8, cy + Math.sin(a) * r * 0.8);
  ctx.stroke();
  ctx.fillStyle = '#e8e8e0';
  ctx.font = `${Math.round(r * 0.26)}px monospace`;
  ctx.textAlign = 'center';
  ctx.fillText(label, cx, cy - r * 0.3);
  ctx.font = `bold ${Math.round(r * 0.3)}px monospace`;
  ctx.fillText(text ?? String(value), cx, cy + r * 0.5);
  ctx.textAlign = 'left';
}

// Six-pack plus engine dial for the single, on one panel canvas.
function drawSteam(ctx, f) {
  ctx.fillStyle = '#23272b';
  ctx.fillRect(0, 0, 512, 256);
  const kt = f.airspeed * UNITS.KT;
  const ft = f.altitude * UNITS.FT;
  dial(ctx, 70, 72, 58, 'KNOTS', Math.round(kt), kt / 260);
  // Attitude indicator.
  ctx.save();
  ctx.beginPath();
  ctx.arc(200, 72, 58, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(200, 72);
  ctx.rotate(-f.bank);
  const py = (f.pitch * 180) / Math.PI * 2.2;
  ctx.fillStyle = '#2f74c8';
  ctx.fillRect(-90, -180 + py, 180, 180);
  ctx.fillStyle = '#8a5a2c';
  ctx.fillRect(-90, py, 180, 180);
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-90, py);
  ctx.lineTo(90, py);
  ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = '#ffd23a';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(170, 72);
  ctx.lineTo(230, 72);
  ctx.stroke();
  dial(ctx, 330, 72, 58, 'ALT FT', Math.round(ft), (ft % 1000) / 1000, String(Math.round(ft)));
  dial(ctx, 70, 192, 54, 'VS FPM', 0, 0.5 + (f.verticalSpeed * UNITS.FPM) / 4000, String(Math.round(f.verticalSpeed * UNITS.FPM / 50) * 50));
  dial(ctx, 200, 192, 54, 'HDG', 0, f.heading / 360, String(Math.round(f.heading)).padStart(3, '0'));
  const ro = f.engineReadout();
  dial(ctx, 330, 192, 54, ro.label, ro.value, ro.frac);
  dial(ctx, 450, 72, 46, 'FUEL', 0, f.fuel, `${Math.round(f.fuel * 100)}%`);
  dial(ctx, 450, 192, 46, 'G', 0, (f.gLoad + 1) / 6, f.gLoad.toFixed(1));
}

function overheadTexture() {
  const { canvas, ctx, texture } = canvasTexture(256, 256);
  ctx.fillStyle = '#2b3036';
  ctx.fillRect(0, 0, 256, 256);
  const lit = ['#ffbf4a', '#5cff9a', '#ffffff', '#7fe7ff'];
  for (let y = 12; y < 250; y += 22) {
    for (let x = 10; x < 250; x += 20) {
      ctx.fillStyle = '#15181b';
      ctx.fillRect(x, y, 14, 12);
      if ((x * 7 + y * 3) % 5 < 2) {
        ctx.fillStyle = lit[(x + y) % 4];
        ctx.fillRect(x + 2, y + 2, 10, 4);
      }
    }
  }
  ctx.strokeStyle = '#d8dde0';
  for (let y = 0; y < 256; y += 66) ctx.strokeRect(4, y + 4, 248, 60);
  return { canvas, texture };
}

// --- builder ----------------------------------------------------------------------------------

export function createCockpit(spec, model) {
  const c = spec.cockpit;
  const D = c.deck;
  const E = new THREE.Vector3(...c.eye);
  const group = new THREE.Group();
  group.name = `cockpit-${spec.id}`;
  group.visible = false;
  model.group.add(group);
  const glassCockpit = c.panel === 'glass';

  const mats = {
    shell: interiorMaterial(0x8a9299, 0.9),
    panel: interiorMaterial(0x4a5158, 0.95),
    glare: interiorMaterial(0x363b40, 0.8),
    floor: interiorMaterial(0x5a6169, 0.9),
    seat: interiorMaterial(0x5c636c, 0.9),
    leather: interiorMaterial(0x8a6242, 0.9),
    strap: interiorMaterial(0xb43a2e, 0.9),
    metal: interiorMaterial(0xc2c8cd, 0.9),
    knob: interiorMaterial(0xf2f0e8, 1.0),
    fabric: interiorMaterial(spec.livery.bottom, 0.9),
    cover: interiorMaterial(0xf0ede4, 1.0),
    bin: interiorMaterial(0xe4e2db, 0.95),
    carpet: interiorMaterial(0x635271, 0.85),
    lamp: new THREE.MeshBasicMaterial({ color: 0xfff1d0 }),
    exit: new THREE.MeshBasicMaterial({ color: 0x3cff6a }),
    visor: new THREE.MeshBasicMaterial({ color: 0x1b2a2a, transparent: true, opacity: 0.55, side: THREE.DoubleSide }),
  };
  const ambientMats = Object.values(mats).filter((m) => m.userData.ambient !== undefined);

  const W = D.width;
  const glareY = E.y - (c.glare ?? 0.14); // how far the glareshield sits below the eye sets the view over the nose
  const panelZ = E.z - 0.8;
  const headerY = E.y + 0.44;
  const sillY = E.y - 0.2;
  const add = (mesh, x, y, z, rx = 0, ry = 0, rz = 0) => {
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    group.add(mesh);
    return mesh;
  };

  // Interior lighting: the deck is a closed shell, so the sun never reaches it. Two warm
  // point lights under the ceiling give the panel, pedestal and seats real shading instead
  // of flat emissive fill; the level follows the time of day through setInteriorLight.
  const deckLight = new THREE.PointLight(0xffe9c8, 9, 0, 1.5);
  deckLight.position.set(0, D.ceiling - 0.18, E.z + 0.5);
  deckLight.userData.base = 9;
  group.add(deckLight);
  const panelLight = new THREE.PointLight(0xcfe4ff, 5, 0, 1.6);
  panelLight.position.set(0, glareY + 0.22, panelZ + 0.55);
  panelLight.userData.base = 5;
  group.add(panelLight);
  const cabinLight = c.cabin
    ? new THREE.PointLight(0xffeccd, 12, 0, 1.4)
    : null;
  if (cabinLight) {
    cabinLight.position.set(0, c.cabin.ceiling - 0.2, (c.cabin.from + c.cabin.to) / 2);
    cabinLight.userData.base = 12;
    group.add(cabinLight);
  }
  const interiorLights = [deckLight, panelLight, ...(cabinLight ? [cabinLight] : [])];

  // Shell: floor, ceiling, lower side walls, headers, back wall with the door.
  const depth = D.back - D.front;
  add(box(W, 0.06, depth, mats.floor), 0, D.floor, (D.front + D.back) / 2);
  add(box(W, 0.06, D.back - panelZ - 0.2, mats.shell), 0, D.ceiling, (panelZ + 0.2 + D.back) / 2);
  for (const side of [-1, 1]) {
    add(box(0.06, sillY - D.floor, depth, mats.shell), side * W / 2, (sillY + D.floor) / 2, (D.front + D.back) / 2);
    add(box(0.06, D.ceiling - headerY, depth, mats.shell), side * W / 2, (D.ceiling + headerY) / 2, (D.front + D.back) / 2);
    // Solid wall aft of the side windows, and window posts between the panes.
    const aft = E.z + 1.0;
    if (D.back > aft) add(box(0.06, headerY - sillY, D.back - aft, mats.shell), side * W / 2, (headerY + sillY) / 2, (aft + D.back) / 2);
    for (const z of [E.z - 0.45, E.z + 0.3, E.z + 0.95]) add(box(0.08, headerY - sillY, 0.07, mats.glare), side * (W / 2 - 0.02), (headerY + sillY) / 2, z);
  }
  if (!c.canopy) {
    const doorHalf = c.door ? 0.42 : 0;
    const doorTop = D.floor + 1.95;
    const sideW = W / 2 - doorHalf;
    for (const side of [-1, 1]) add(box(sideW, D.ceiling - D.floor, 0.06, mats.shell), side * (doorHalf + sideW / 2), (D.ceiling + D.floor) / 2, D.back);
    if (c.door) {
      add(box(doorHalf * 2, D.ceiling - doorTop, 0.06, mats.shell), 0, (D.ceiling + doorTop) / 2, D.back);
      // The door leaf stands open against the cabin side.
      add(box(0.04, 1.9, doorHalf * 2, mats.panel), doorHalf + 0.03, D.floor + 0.95, D.back + doorHalf);
      add(box(0.05, 0.05, 0.12, mats.metal), doorHalf + 0.06, D.floor + 1.0, D.back + doorHalf * 1.7);
    }
  }

  // Main panel, glareshield, windscreen frame, sun visors.
  const panelH = glareY - (D.floor + 0.5);
  add(box(W * 0.96, panelH, 0.08, mats.panel), 0, D.floor + 0.5 + panelH / 2, panelZ, -0.18);
  // The glareshield overhangs the panel only as far as it must, so it shades the displays without hiding them.
  const glareDepth = c.glare ? 0.24 : 0.42;
  add(box(W * 0.96, 0.08, glareDepth, mats.glare), 0, glareY + 0.04, panelZ - 0.09 + glareDepth / 2);
  add(box(W * 0.96, D.floor + 0.5 - D.floor, 0.5, mats.panel), 0, D.floor + 0.25, panelZ - 0.1);
  const slant = Math.atan2(0.35, headerY - glareY);
  // Windscreen posts. These sit on the deck's own frame, never on the pilot's eye line: a post at
  // -W*0.16 would stand 7 cm in front of the left seat and blank the approach, so a glass deck
  // carries the outer frames and the centre post only, and a canopy carries none at all.
  const posts = c.canopy ? [] : glassCockpit ? [-W * 0.46, 0, W * 0.46] : [-W * 0.46, W * 0.46];
  for (const x of posts) add(box(0.07, headerY - glareY + 0.1, 0.07, mats.glare), x, (headerY + glareY) / 2, panelZ + 0.05, -slant);
  if (!c.canopy) {
    add(box(W, 0.12, 0.6, mats.glare), 0, headerY + 0.04, panelZ + 0.3);
    for (const x of [E.x, -E.x || 0.5]) add(new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.22), mats.visor), x, headerY - 0.1, panelZ + 0.42, -0.9);
  } else {
    // Bubble canopy frame hoops.
    for (const z of [E.z - 0.7, E.z + 0.25]) {
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.025, 6, 24, Math.PI), mats.glare);
      add(hoop, 0, sillY, z);
    }
  }

  // Displays.
  const displays = [];
  const panelFaceZ = panelZ + 0.05;
  const panelMidY = D.floor + 0.5 + panelH * 0.55;
  if (glassCockpit) {
    const size = Math.min(0.24, (W * 0.9) / 6.6);
    const layout = [
      ['pfd', E.x - size * 0.6], ['nd', E.x + size * 0.6], ['eng', 0],
      ['nd', -E.x - size * 0.6], ['pfd', -E.x + size * 0.6],
    ];
    for (const [kind, x] of layout) {
      const t = canvasTexture(DISPLAY, DISPLAY);
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: t.texture, toneMapped: false }));
      add(screen, x, panelMidY, panelFaceZ, -0.18);
      displays.push({ kind, ...t });
    }
  } else {
    const t = canvasTexture(512, 256);
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.86, W * 0.43), new THREE.MeshBasicMaterial({ map: t.texture, toneMapped: false }));
    add(screen, 0, panelMidY, panelFaceZ, -0.18);
    displays.push({ kind: 'steam', ...t });
  }

  // Overhead panel.
  if (c.overhead) {
    const oh = overheadTexture();
    const ohMat = new THREE.MeshLambertMaterial({ map: oh.texture, emissive: 0xffffff, emissiveMap: oh.texture, emissiveIntensity: 0.6 });
    ohMat.userData.ambient = 0.6;
    ambientMats.push(ohMat);
    add(box(0.9, 0.06, 1.1, ohMat), 0, D.ceiling - 0.12, panelZ + 0.95, 0.28);
  }

  // Centre pedestal with one throttle lever per engine.
  const levers = [];
  if (spec.engines.length && (c.seats === 2 || glassCockpit)) {
    const pedTop = E.y - 0.36;
    add(box(0.42, pedTop - D.floor, E.z + 0.35 - panelZ, mats.panel), 0, (pedTop + D.floor) / 2, (panelZ + E.z + 0.35) / 2);
    const n = spec.flight.engine.count;
    for (let i = 0; i < n; i++) {
      const pivot = new THREE.Group();
      pivot.position.set((i - (n - 1) / 2) * 0.07, pedTop, E.z - 0.3);
      const arm = box(0.025, 0.2, 0.03, mats.metal);
      arm.position.y = 0.1;
      const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.06, 10).rotateZ(Math.PI / 2), mats.knob);
      knob.position.y = 0.2;
      pivot.add(arm, knob);
      group.add(pivot);
      levers.push(pivot);
    }
    add(box(0.05, 0.12, 0.04, mats.glare), 0.17, pedTop + 0.06, E.z - 0.15);
  } else {
    const pivot = new THREE.Group();
    pivot.position.set(-W / 2 + 0.12, sillY - 0.05, E.z - 0.15);
    const arm = box(0.025, 0.15, 0.03, mats.metal);
    arm.position.y = 0.075;
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8), mats.knob);
    knob.position.y = 0.15;
    pivot.add(arm, knob);
    group.add(pivot);
    levers.push(pivot);
  }

  // Side consoles.
  for (const side of [-1, 1]) {
    if (c.seats === 1 && side > 0) continue;
    add(box(0.26, sillY - 0.05 - D.floor, 1.2, mats.panel), side * (W / 2 - 0.15), (sillY - 0.05 + D.floor) / 2, E.z + 0.15);
  }

  // Seats with harnesses, and the controls in front of each.
  const yokes = [];
  const seatXs = c.seats === 2 ? [E.x, -E.x] : [E.x];
  for (const sx of seatXs) {
    const sz = E.z + 0.42;
    const baseY = E.y - 0.72;
    add(box(0.5, 0.12, 0.5, mats.seat), sx, baseY, sz);
    const back = add(box(0.52, 0.78, 0.12, mats.seat), sx, baseY + 0.45, sz + 0.26, 0.2);
    add(box(0.3, 0.2, 0.1, mats.leather), sx, baseY + 0.92, sz + 0.36, 0.2);
    for (const a of [-1, 1]) add(box(0.06, 0.06, 0.4, mats.leather), sx + a * 0.29, baseY + 0.22, sz);
    for (const a of [-1, 1]) add(box(0.05, 0.62, 0.012, mats.strap), sx + a * 0.11, baseY + 0.42, sz + 0.19, 0.2, 0, -a * 0.12);
    add(box(0.42, 0.05, 0.012, mats.strap), sx, baseY + 0.12, sz - 0.2);
    add(box(0.08, 0.08, 0.02, mats.metal), sx, baseY + 0.3, sz + 0.13, 0.2);
    void back;
    const yoke = new THREE.Group();
    yoke.position.set(sx, D.floor, E.z - 0.42);
    if (spec.id === 'alap') {
      const stick = box(0.04, 0.18, 0.04, mats.glare);
      stick.position.set((sx < 0 ? -1 : 1) * 0.33, sillY - D.floor + 0.05, 0.25);
      yoke.add(stick);
    } else if (c.canopy) {
      const stick = box(0.035, E.y - 0.45 - D.floor, 0.035, mats.glare);
      stick.position.y = (E.y - 0.45 - D.floor) / 2;
      yoke.add(stick);
    } else {
      const column = box(0.07, E.y - 0.42 - D.floor, 0.07, mats.glare);
      column.position.y = (E.y - 0.42 - D.floor) / 2;
      const wheel = new THREE.Group();
      wheel.position.y = E.y - 0.42 - D.floor;
      wheel.add(box(0.34, 0.04, 0.04, mats.glare));
      for (const a of [-1, 1]) {
        const grip = box(0.04, 0.12, 0.04, mats.leather);
        grip.position.set(a * 0.17, 0.05, 0);
        wheel.add(grip);
      }
      yoke.add(column, wheel);
      yoke.userData.wheel = wheel;
    }
    group.add(yoke);
    yokes.push(yoke);
  }

  // Crew rest bunk behind the right seat in the widebody.
  if (c.crewRest) {
    const rx = W / 2 - 0.55;
    const rz = D.back - 0.55;
    add(box(0.95, 0.5, 0.95, mats.shell), rx, D.floor + 0.25, rz);
    add(box(0.9, 0.12, 0.9, mats.cover), rx, D.floor + 0.56, rz);
    add(box(0.95, 0.04, 0.95, mats.shell), rx, D.floor + 1.5, rz);
    add(box(0.02, 0.9, 0.95, mats.fabric), rx - 0.48, D.floor + 1.05, rz);
    add(box(0.5, 0.2, 0.06, mats.lamp), rx, D.floor + 1.42, rz + 0.45);
  }

  // The cabin behind the door: seat rows, overhead bins, windows, ceiling lights, bulkhead.
  if (c.cabin) {
    const cab = c.cabin;
    const cw = cab.width;
    const len = cab.to - cab.from;
    const zMid = (cab.from + cab.to) / 2;
    add(box(cw, 0.06, len, mats.floor), 0, cab.floor, zMid);
    add(box(0.6, 0.065, len, mats.carpet), 0, cab.floor + 0.005, zMid);
    add(box(cw, 0.06, len, mats.bin), 0, cab.ceiling, zMid);
    const winSill = cab.floor + 0.85;
    const winTop = cab.floor + 1.3;
    const segs = [];
    for (const side of [-1, 1]) {
      add(box(0.06, winSill - cab.floor, len, mats.bin), side * cw / 2, (winSill + cab.floor) / 2, zMid);
      add(box(0.06, cab.ceiling - winTop, len, mats.bin), side * cw / 2, (cab.ceiling + winTop) / 2, zMid);
      for (let z = cab.from; z < cab.to; z += cab.pitch) segs.push({ x: side * cw / 2, z: z + cab.pitch * 0.5 });
      add(box(0.5, 0.36, len - 0.6, mats.bin), side * (cw / 2 - 0.28), cab.ceiling - 0.3, zMid);
    }
    const segGeo = new THREE.BoxGeometry(0.07, winTop - winSill, cab.pitch - 0.36);
    const wall = new THREE.InstancedMesh(segGeo, mats.bin, segs.length);
    segs.forEach((s, i) => wall.setMatrixAt(i, new THREE.Matrix4().makeTranslation(s.x, (winSill + winTop) / 2, s.z)));
    group.add(wall);

    const cushions = [];
    const backs = [];
    const covers = [];
    const seatW = 0.5;
    for (let z = cab.from + 1.3; z < cab.to - 0.5; z += cab.pitch) {
      for (const [side, count] of [[-1, cab.seatsLeft], [1, cab.seatsRight]]) {
        for (let k = 0; k < count; k++) {
          const x = side * (0.38 + seatW / 2 + k * seatW);
          cushions.push(new THREE.Vector3(x, cab.floor + 0.45, z));
          backs.push(new THREE.Vector3(x, cab.floor + 0.85, z + 0.24));
          covers.push(new THREE.Vector3(x, cab.floor + 1.18, z + 0.2));
        }
      }
    }
    const inst = (geo, mat, list) => {
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((p, i) => im.setMatrixAt(i, new THREE.Matrix4().makeTranslation(p.x, p.y, p.z)));
      group.add(im);
    };
    inst(new THREE.BoxGeometry(seatW * 0.92, 0.14, 0.48), mats.fabric, cushions);
    inst(new THREE.BoxGeometry(seatW * 0.92, 0.72, 0.1), mats.fabric, backs);
    inst(new THREE.BoxGeometry(seatW * 0.8, 0.12, 0.11), mats.cover, covers);
    for (const side of [-1, 1]) add(box(0.06, 0.03, len - 0.8, mats.lamp), side * 0.5, cab.ceiling - 0.04, zMid);
    add(box(cw, cab.ceiling - cab.floor, 0.08, mats.bin), 0, (cab.ceiling + cab.floor) / 2, cab.to);
    add(box(0.3, 0.12, 0.02, mats.exit), 0, cab.ceiling - 0.25, cab.to - 0.05);
  }

  // Walk state: eye position in model space, look angles, crouch.
  const walk = { pos: E.clone(), yaw: 0, pitch: 0, crouch: false };
  const boxes = c.walk.map((b) => ({ min: new THREE.Vector3(...b.min), max: new THREE.Vector3(...b.max) }));
  function clampToInterior(p) {
    let best = null;
    let bestD = Infinity;
    for (const b of boxes) {
      const q = p.clone().clamp(b.min, b.max);
      const d = q.distanceToSquared(p);
      if (d < bestD) {
        bestD = d;
        best = q;
      }
    }
    p.copy(best);
  }

  let lastPaint = -1;
  return {
    group,
    seatEye: E.clone(),
    walk,
    setVisible(v) {
      group.visible = v;
    },
    setInteriorLight(level) {
      for (const m of ambientMats) m.emissiveIntensity = m.userData.ambient * level;
      for (const l of interiorLights) l.intensity = l.userData.base * level;
    },
    // Stand up from the seat into the walking box.
    standUp() {
      walk.pos.set(c.walk[0].min[0] * 0.2, c.walk[0].max[1], (c.walk[0].min[2] + c.walk[0].max[2]) / 2);
      walk.yaw = 0;
      walk.pitch = 0;
      walk.crouch = false;
    },
    // Place the walker exactly (used by scripted shots), still clamped inside.
    placeWalker(x, z, yaw, pitch = 0) {
      walk.pos.set(x, c.walk[0].max[1], z);
      clampToInterior(walk.pos);
      walk.yaw = yaw;
      walk.pitch = pitch;
    },
    // WASD in the facing direction, mouse look, crouch; then clamp inside the interior boxes.
    stepWalk(move, look, crouch, dt) {
      walk.yaw -= look.x * CAMERA.mouseSensitivity;
      walk.pitch = THREE.MathUtils.clamp(walk.pitch - look.y * CAMERA.mouseSensitivity, -1.2, 1.2);
      walk.crouch = crouch;
      const sp = CAMERA.walkSpeed * dt;
      const fx = -Math.sin(walk.yaw);
      const fz = -Math.cos(walk.yaw);
      walk.pos.x += (fx * move.forward + -fz * move.strafe) * sp;
      walk.pos.z += (fz * move.forward + fx * move.strafe) * sp;
      clampToInterior(walk.pos);
    },
    walkEye() {
      return walk.pos.clone().setY(walk.pos.y - (walk.crouch ? CAMERA.crouchDrop : 0));
    },
    // Move levers and yokes, repaint the displays (at most 30 times a second).
    update(flight, controls, nav, time) {
      if (!group.visible) return;
      for (const l of levers) l.rotation.x = 0.55 - flight.throttle * 1.1;
      for (const y of yokes) {
        y.rotation.x = -controls.pitch * 0.12;
        if (y.userData.wheel) y.userData.wheel.rotation.z = -controls.roll * 0.6;
        else y.rotation.z = -controls.roll * 0.2;
      }
      if (time - lastPaint < 1 / 30) return;
      lastPaint = time;
      for (const d of displays) {
        if (d.kind === 'pfd') drawPFD(d.ctx, flight);
        else if (d.kind === 'nd') drawND(d.ctx, flight, nav);
        else if (d.kind === 'eng') drawEngines(d.ctx, flight);
        else drawSteam(d.ctx, flight);
        d.texture.needsUpdate = true;
      }
    },
  };
}
