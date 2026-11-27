// The flight deck and the cabin behind it, built per aircraft type from its cockpit spec, plus
// walk mode. The deck has a glareshield, a main panel with live displays (glass PFD, ND and engine
// page, or steam gauges in the single), a centre pedestal whose throttle levers follow the
// throttle, yokes or a stick that follow the controls, an overhead panel, side consoles, seats with
// harnesses, window posts, sun visors, and a back wall with an open door to the cabin (seat rows,
// bins, windows) and, in the widebody, the upper-deck crew rest. Interior materials carry their
// own ambient (emissive) so the deck is never a black box against a bright sky. Walk mode moves
// the eye with WASD and the mouse and clamps it to per-type boxes inside the interior: the deck,
// the doorway, and the cabin aisle behind it, easing the eye height between them.
// Three panel families look different on purpose: the airliners' glass deck, the trainer's steam
// six-pack and the ultralight's small pod dash, and the fighter's pair of MFDs under a HUD combiner
// whose symbology is drawn conformal (the horizon on it lies on the real horizon from the seat).
// Every window, canopy and display has its own glass: an additive, black-albedo reflective layer
// that adds sky reflection and sun glare from the environment map but can never darken the view.
import * as THREE from 'three';
import { CAMERA, UNITS } from '../core/config.js';
import { clampWalk, standingStart, walkPlan } from '../core/walk.js';
import { drawRadarScope } from '../hud/radar.js';
import { CANOPY_DOMES } from './aircraft.js';

const DISPLAY = 256;

// Interior surfaces are physically based so the environment map has something to reflect: a bare
// Lambert panel returns a flat colour and the deck reads as painted cardboard. Emissive stays on
// every surface (the deck is a closed shell the sun never enters) but roughness and metalness now
// differ per material, so a bezel, a leather seat and a painted panel each catch the sky their own
// way. setEnvironment() hands them the PMREM texture once per time of day.
function interiorMaterial(color, ambient = 0.42, opts = {}) {
  const m = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: ambient,
    roughness: opts.roughness ?? 0.62,
    metalness: opts.metalness ?? 0.04,
    envMapIntensity: opts.envMapIntensity ?? 0.55,
  });
  m.userData.ambient = ambient;
  m.userData.reflective = true;
  return m;
}

// Glazing. The exterior hull is hidden in cockpit view, so without this the deck has no windscreen
// at all and the pilot looks through a hole. A black albedo leaves only the specular term: the
// Fresnel reflection of the sky (weak head-on, strong at a grazing angle) and the sun's highlight.
// Additive blending means the pane only ever adds light, so the runway behind it is never tinted
// or dimmed, and no transmission pass (a second scene render per frame) is needed.
function reflectionGlass(intensity, roughness = 0.05) {
  const m = new THREE.MeshStandardMaterial({
    color: 0x000000,
    roughness,
    metalness: 0,
    envMapIntensity: intensity,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  // The glass reflects the environment map only. A deck lamp or the sun as a direct light on a
  // pane this glossy is a blown white disc, and on the fighter's combiner it sat dead centre over
  // the HUD symbology; the sky's own sun is still in the environment map at a sane brightness.
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_begin>', '#include <lights_fragment_begin>\n\treflectedLight.directSpecular = vec3( 0.0 );\n\treflectedLight.directDiffuse = vec3( 0.0 );');
  };
  m.customProgramCacheKey = () => 'cockpit-glass';
  m.userData.reflective = true;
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

// The ultralight's dash: three big cream-faced dials a pilot reads at a glance (airspeed with its
// green arc, altitude, engine rpm), a compass strip and a slip ball. Nothing glass about it.
function drawUltralight(ctx, f) {
  ctx.fillStyle = '#1d2226';
  ctx.fillRect(0, 0, 512, 256);
  const face = (cx, cy, r) => {
    ctx.fillStyle = '#efe8d6';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#3a3f44';
    ctx.lineWidth = 6;
    ctx.stroke();
  };
  const needle = (cx, cy, r, frac, color = '#14181b') => {
    const a = Math.PI * 0.75 + Math.PI * 1.5 * Math.max(0, Math.min(1, frac));
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * r * 0.82, cy + Math.sin(a) * r * 0.82);
    ctx.stroke();
  };
  const arc = (cx, cy, r, f0, f1, color) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.86, Math.PI * 0.75 + Math.PI * 1.5 * f0, Math.PI * 0.75 + Math.PI * 1.5 * f1);
    ctx.stroke();
  };
  const label = (s, x, y, size, color = '#14181b') => {
    ctx.fillStyle = color;
    ctx.font = `bold ${size}px monospace`;
    ctx.textAlign = 'center';
    ctx.fillText(s, x, y);
  };
  const kt = f.airspeed * UNITS.KT;
  face(90, 118, 78);
  arc(90, 118, 78, 30 / 100, 70 / 100, '#2f9a4a');
  arc(90, 118, 78, 70 / 100, 97 / 100, '#e0a020');
  needle(90, 118, 78, kt / 100);
  label('KT', 90, 92, 15);
  label(String(Math.round(kt)), 90, 170, 26);
  const ft = f.altitude * UNITS.FT;
  face(256, 118, 78);
  needle(256, 118, 78, (ft % 1000) / 1000);
  label('ALT FT', 256, 92, 14);
  label(String(Math.round(ft)), 256, 170, 24);
  const ro = f.engineReadout();
  face(422, 118, 78);
  arc(422, 118, 78, 0.82, 1, '#c8352a');
  needle(422, 118, 78, ro.frac, '#c8352a');
  label('RPM', 422, 92, 15);
  label(String(ro.value), 422, 170, 24);
  // Compass strip and slip ball across the bottom.
  ctx.fillStyle = '#0d1012';
  ctx.fillRect(150, 214, 212, 30);
  ctx.save();
  ctx.beginPath();
  ctx.rect(150, 214, 212, 30);
  ctx.clip();
  for (let d = Math.floor(f.heading) - 30; d <= f.heading + 30; d++) {
    if (d % 5) continue;
    const x = 256 + (d - f.heading) * 3.4;
    ctx.fillStyle = '#efe8d6';
    ctx.fillRect(x - 1, 214, 2, d % 10 ? 6 : 10);
    if (d % 30 === 0) label({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[((d % 360) + 360) % 360] ?? String((((d % 360) + 360) % 360) / 10), x, 240, 13, '#efe8d6');
  }
  ctx.restore();
  ctx.fillStyle = '#ffbf4a';
  ctx.fillRect(255, 210, 2, 36);
  const slip = Math.max(-1, Math.min(1, f.beta * 6));
  ctx.fillStyle = '#0d1012';
  ctx.fillRect(30, 222, 96, 18);
  ctx.fillStyle = '#efe8d6';
  ctx.beginPath();
  ctx.arc(78 + slip * 38, 231, 7, 0, Math.PI * 2);
  ctx.fill();
  label(`FUEL ${Math.round(f.fuel * 100)}%`, 440, 236, 15, '#efe8d6');
}

// The fighter's head-up display, painted onto the combiner glass. The combiner sits `hud.d` metres
// ahead of the design eye, so a direction at elevation e and azimuth a lands on it at d·tan(e),
// d·tan(a): drawn that way, the horizon line on the glass lies on the real horizon, the flight path
// marker sits where the aircraft is going, and a target box frames the drone itself. Green on black,
// shown with additive blending, so black is clear glass. A game display: training symbology only.
function drawFighterHUD(ctx, W, H, hud, f, combat, nav, q) {
  ctx.clearRect(0, 0, W, H);
  const k = W / hud.w; // pixels per metre of combiner
  const cx = W / 2;
  const eyeRow = ((hud.y + hud.h / 2) * k);
  const toPx = (az, el) => [cx + hud.d * Math.tan(az) * k, eyeRow - hud.d * Math.tan(el) * k];
  const G = '#7dffb0';
  ctx.strokeStyle = G;
  ctx.fillStyle = G;
  ctx.lineWidth = 2.4;
  ctx.font = 'bold 17px monospace';
  ctx.textAlign = 'center';
  const pitchDeg = (f.pitch * 180) / Math.PI;
  // Pitch ladder and horizon, rolled about the boresight.
  ctx.save();
  ctx.translate(cx, eyeRow);
  ctx.rotate(-f.bank);
  for (let p = -40; p <= 40; p += 5) {
    const rel = ((p - pitchDeg) * Math.PI) / 180;
    if (Math.abs(rel) > 0.5) continue;
    const y = -hud.d * Math.tan(rel) * k;
    const half = p === 0 ? W * 0.42 : p % 10 === 0 ? 70 : 44;
    ctx.setLineDash(p < 0 ? [10, 8] : []);
    ctx.beginPath();
    if (p === 0) {
      ctx.moveTo(-half, y);
      ctx.lineTo(-36, y);
      ctx.moveTo(36, y);
      ctx.lineTo(half, y);
    } else {
      ctx.moveTo(-half, y + (p > 0 ? 8 : -8));
      ctx.lineTo(-half, y);
      ctx.lineTo(-24, y);
      ctx.moveTo(24, y);
      ctx.lineTo(half, y);
      ctx.lineTo(half, y + (p > 0 ? 8 : -8));
    }
    ctx.stroke();
    if (p !== 0 && p % 10 === 0) {
      ctx.fillText(String(Math.abs(p)), -half - 20, y + 6);
      ctx.fillText(String(Math.abs(p)), half + 20, y + 6);
    }
  }
  ctx.setLineDash([]);
  ctx.restore();
  // Boresight cross.
  ctx.beginPath();
  ctx.moveTo(cx - 16, eyeRow);
  ctx.lineTo(cx - 6, eyeRow);
  ctx.lineTo(cx, eyeRow + 7);
  ctx.lineTo(cx + 6, eyeRow);
  ctx.lineTo(cx + 16, eyeRow);
  ctx.stroke();
  // Flight path marker: the velocity vector in the body frame.
  const v = q.vel;
  if (f.airspeed > 8) {
    const [px, py] = toPx(Math.atan2(v.x, -v.z), Math.atan2(v.y, -v.z));
    ctx.beginPath();
    ctx.arc(px, py, 9, 0, Math.PI * 2);
    ctx.moveTo(px - 22, py);
    ctx.lineTo(px - 9, py);
    ctx.moveTo(px + 9, py);
    ctx.lineTo(px + 22, py);
    ctx.moveTo(px, py - 9);
    ctx.lineTo(px, py - 18);
    ctx.stroke();
  }
  // Heading tape across the top.
  ctx.save();
  ctx.beginPath();
  ctx.rect(cx - 150, 6, 300, 44);
  ctx.clip();
  for (let d = Math.floor(f.heading) - 20; d <= f.heading + 20; d++) {
    if (d % 5) continue;
    const x = cx + (d - f.heading) * 7.5;
    ctx.beginPath();
    ctx.moveTo(x, 40);
    ctx.lineTo(x, d % 10 ? 33 : 28);
    ctx.stroke();
    if (d % 10 === 0) ctx.fillText(String((((d % 360) + 360) % 360) / 10).padStart(2, '0'), x, 24);
  }
  ctx.restore();
  ctx.strokeRect(cx - 26, 44, 52, 24);
  ctx.fillText(String(Math.round(f.heading) % 360).padStart(3, '0'), cx, 63);
  // Speed and altitude boxes either side of the boresight.
  ctx.font = 'bold 24px monospace';
  ctx.strokeRect(22, eyeRow + 20, 94, 34);
  ctx.fillText(String(Math.round(f.airspeed * UNITS.KT)), 69, eyeRow + 46);
  ctx.strokeRect(W - 128, eyeRow + 20, 106, 34);
  ctx.fillText(String(Math.round(f.altitude * UNITS.FT)), W - 75, eyeRow + 46);
  ctx.font = 'bold 15px monospace';
  ctx.fillText('KT', 69, eyeRow + 14);
  ctx.fillText('FT', W - 75, eyeRow + 14);
  ctx.textAlign = 'left';
  ctx.fillText(`G ${f.gLoad.toFixed(1)}`, 24, eyeRow + 80);
  ctx.fillText(`α ${Math.round((f.alpha * 180) / Math.PI)}`, 24, eyeRow + 100);
  ctx.fillText(`M ${(f.airspeed / 340).toFixed(2)}`, 24, eyeRow + 120);
  ctx.textAlign = 'right';
  const vs = Math.round((f.verticalSpeed * UNITS.FPM) / 10) * 10;
  ctx.fillText(`VS ${vs >= 0 ? '+' : ''}${vs}`, W - 24, eyeRow + 80);
  if (f.gear < 0.98) ctx.fillText('GEAR', W - 24, eyeRow + 100);
  // Training-range status and the target box.
  ctx.textAlign = 'left';
  if (combat) {
    ctx.fillText(`TRN  GUN ${combat.gun.rounds}  MSL ${combat.missile.count}`, 24, H - 18);
    for (const t of combat.targets) {
      if (!t.alive) continue;
      const rel = q.toBody(t.pos);
      if (rel.z > -10) continue;
      const [tx, ty] = toPx(Math.atan2(rel.x, -rel.z), Math.atan2(rel.y, -rel.z));
      if (tx < 10 || tx > W - 10 || ty < 10 || ty > H - 10) continue;
      const locked = combat.missile.target === t && combat.missile.locked;
      ctx.strokeStyle = locked ? '#ffffff' : G;
      ctx.lineWidth = locked ? 3.5 : 2.4;
      ctx.strokeRect(tx - 14, ty - 14, 28, 28);
      if (combat.missile.target === t) {
        ctx.beginPath();
        ctx.arc(tx, ty, 24, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * combat.missile.lock);
        ctx.stroke();
      }
      ctx.strokeStyle = G;
      ctx.lineWidth = 2.4;
    }
  } else if (nav) {
    ctx.fillText(`${nav.label}  ${(nav.distance / 1852).toFixed(1)}`, 24, H - 18);
  }
  ctx.textAlign = 'left';
}

// The shared scope painter makes this physical MFD agree with the chase instrument exactly.
function drawRadar(ctx, f, combat, nav, rangeNm) {
  drawRadarScope(ctx, { x: 0, y: 0, size: DISPLAY }, { flight: f, combat, nav, rangeNm });
}

// Left MFD in the fighter: both engines, fuel, gear, the training stores.
function drawFighterStatus(ctx, f, combat) {
  const S = DISPLAY;
  ctx.fillStyle = '#030806';
  ctx.fillRect(0, 0, S, S);
  ctx.font = 'bold 14px monospace';
  ctx.textAlign = 'center';
  for (let i = 0; i < 2; i++) {
    const x = 70 + i * 116;
    ctx.strokeStyle = '#3a5a4a';
    ctx.lineWidth = 3;
    ctx.strokeRect(x - 18, 34, 36, 110);
    const frac = Math.max(0, Math.min(1, f.n1));
    ctx.fillStyle = frac > 0.92 ? '#ffbf4a' : '#7dffb0';
    ctx.fillRect(x - 14, 140 - 102 * frac, 28, 102 * frac);
    ctx.fillStyle = '#e8f0ec';
    ctx.fillText(`N1 ${Math.round(frac * 100)}`, x, 164);
    ctx.fillText(i ? 'R' : 'L', x, 26);
  }
  ctx.fillStyle = f.fuel < 0.2 ? '#ffbf4a' : '#e8f0ec';
  ctx.fillText(`FUEL ${Math.round(f.fuel * f.f.fuelMass)} KG`, S / 2, 194);
  ctx.fillStyle = f.gear < 0.02 ? '#3cff6a' : f.gear < 0.98 ? '#ffbf4a' : '#5a6a62';
  ctx.fillText(f.gear < 0.02 ? 'GEAR 3 GREEN' : f.gear < 0.98 ? 'GEAR TRANSIT' : 'GEAR UP', S / 2, 216);
  if (combat) {
    ctx.fillStyle = combat.gun.overheated ? '#ff5b4c' : '#e8f0ec';
    ctx.fillText(`GUN ${combat.gun.rounds}  MSL ${combat.missile.count}`, S / 2, 240);
  }
  ctx.textAlign = 'left';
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

  // Two interior palettes. The fighter is dark slate and charcoal with a low ambient, so its own
  // floodlights and the lit displays carry the pit; the civil decks are a muted navy grey under
  // warm amber lamps. Glareshields are matte black in both: a glossy one mirrors the whole sky
  // at a grazing angle and reads as a bare white slab.
  const fighter = spec.category === 'fighter';
  const tone = fighter
    ? { shell: 0x2e343a, panel: 0x1f2428, glare: 0x111316, floor: 0x24282c, seat: 0x2a2f34, metal: 0x5c636a, ambient: 0.32 }
    : { shell: 0x485466, panel: 0x29313d, glare: 0x15191f, floor: 0x343a45, seat: 0x3c4552, metal: 0x7d858d, ambient: 0.42 };
  const A = tone.ambient;
  const mats = {
    shell: interiorMaterial(tone.shell, A, { roughness: 0.75, envMapIntensity: 0.3 }),
    panel: interiorMaterial(tone.panel, A, { roughness: 0.8, envMapIntensity: 0.25 }),
    glare: interiorMaterial(tone.glare, A * 0.6, { roughness: 0.95, envMapIntensity: 0.12 }),
    floor: interiorMaterial(tone.floor, A, { roughness: 0.9, envMapIntensity: 0.15 }),
    seat: interiorMaterial(tone.seat, A),
    leather: interiorMaterial(0x6e4e36, A),
    strap: interiorMaterial(0x9c3328, A),
    metal: interiorMaterial(tone.metal, A, { roughness: 0.45, metalness: 0.5, envMapIntensity: 0.6 }),
    knob: interiorMaterial(0xd8d4c8, A * 1.4),
    fabric: interiorMaterial(spec.livery.bottom, A),
    cover: interiorMaterial(0xd8d4ca, A * 1.2),
    bin: interiorMaterial(0xc4c3bd, A * 1.2),
    carpet: interiorMaterial(0x4a3d56, A),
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
  const deckBase = fighter ? 2.2 : 3.2;
  const deckLight = new THREE.PointLight(fighter ? 0xdfe8f0 : 0xffc88a, deckBase, 0, 1.6);
  deckLight.position.set(0, D.ceiling - 0.18, E.z + 0.5);
  deckLight.userData.base = deckBase;
  group.add(deckLight);
  // The panel flood sits under the glareshield lip, so it lights the panel face, not the glass.
  const panelBase = fighter ? 1.6 : 1.4;
  const panelLight = new THREE.PointLight(fighter ? 0xbcd2ff : 0xffb870, panelBase, 0, 1.8);
  panelLight.position.set(0, glareY - 0.06, panelZ + 0.3);
  panelLight.userData.base = panelBase;
  group.add(panelLight);
  const cabinLight = c.cabin
    ? new THREE.PointLight(0xffd9a8, 6, 0, 1.4)
    : null;
  if (cabinLight) {
    cabinLight.position.set(0, c.cabin.ceiling - 0.2, (c.cabin.from + c.cabin.to) / 2);
    cabinLight.userData.base = 6;
    group.add(cabinLight);
  }
  const interiorLights = [deckLight, panelLight, ...(cabinLight ? [cabinLight] : [])];

  // Shell: floor, ceiling, lower side walls, headers, back wall with the door.
  const depth = D.back - D.front;
  // A canopy has no roof, headers or posts: above the sill there is only glass.
  add(box(W, 0.06, depth, mats.floor), 0, D.floor, (D.front + D.back) / 2);
  if (!c.canopy) add(box(W, 0.06, D.back - panelZ - 0.2, mats.shell), 0, D.ceiling, (panelZ + 0.2 + D.back) / 2);
  const glassMat = reflectionGlass(1.25, 0.04);
  const aft = E.z + 1.0;
  for (const side of [-1, 1]) {
    add(box(0.06, sillY - D.floor, depth, mats.shell), side * W / 2, (sillY + D.floor) / 2, (D.front + D.back) / 2);
    if (c.canopy) continue;
    add(box(0.06, D.ceiling - headerY, depth, mats.shell), side * W / 2, (D.ceiling + headerY) / 2, (D.front + D.back) / 2);
    // Solid wall aft of the side windows, and window posts between the panes.
    if (D.back > aft) add(box(0.06, headerY - sillY, D.back - aft, mats.shell), side * W / 2, (headerY + sillY) / 2, (aft + D.back) / 2);
    for (const z of [E.z - 0.45, E.z + 0.3, E.z + 0.95]) add(box(0.08, headerY - sillY, 0.07, mats.glare), side * (W / 2 - 0.02), (headerY + sillY) / 2, z);
    // The side window glass itself, just inside the wall line.
    const len = Math.min(D.back, aft) - (panelZ + 0.1);
    add(new THREE.Mesh(new THREE.PlaneGeometry(len, headerY - sillY), glassMat), side * (W / 2 - 0.05), (headerY + sillY) / 2, panelZ + 0.1 + len / 2, 0, Math.PI / 2);
  }
  // Canopy glazing seen from inside: the same dome as the exterior glass, a hair smaller.
  const domeSpec = CANOPY_DOMES[spec.body.canopy];
  if (c.canopy && domeSpec) {
    const domeMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2), reflectionGlass(1.1, 0.05));
    domeMesh.scale.set(...domeSpec.r.map((r) => r * 0.985));
    domeMesh.position.set(...domeSpec.at);
    domeMesh.renderOrder = 4;
    group.add(domeMesh);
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
    // The windscreen panes, on the same rake as the posts that frame them.
    add(new THREE.Mesh(new THREE.PlaneGeometry(W * 0.94, headerY - glareY + 0.1), glassMat), 0, (headerY + glareY) / 2, panelZ + 0.03, -slant);
  } else if (spec.body.canopy === 'bubble') {
    // Bubble canopy frame hoops.
    for (const z of [E.z - 0.7, E.z + 0.25]) {
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.025, 6, 24, Math.PI), mats.glare);
      add(hoop, 0, sillY, z);
    }
  }

  // Displays.
  // Every display sits in a dark satin bezel behind its own cover glass, so a panel tilted at the
  // sky catches a sheen and the sun across its screens the way real instrument glass does.
  const displays = [];
  const panelFaceZ = panelZ + 0.05;
  const panelMidY = D.floor + 0.5 + panelH * 0.55;
  const tilt = -0.18;
  const faceNormal = new THREE.Vector3(0, Math.sin(-tilt), Math.cos(tilt));
  const bezelMat = interiorMaterial(0x15181b, 0.3, { roughness: 0.3, metalness: 0.6, envMapIntensity: 1.1 });
  const coverGlass = reflectionGlass(0.9, 0.1);
  ambientMats.push(bezelMat);
  function addDisplay(kind, w, h, x, y, cw = DISPLAY, ch = DISPLAY) {
    const t = canvasTexture(cw, ch);
    const at = (k) => new THREE.Vector3(x, y, panelFaceZ).addScaledVector(faceNormal, k);
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: t.texture, toneMapped: false }));
    const p = at(0);
    add(screen, p.x, p.y, p.z, tilt);
    const b = at(-0.012);
    add(box(w + 0.035, h + 0.035, 0.02, bezelMat), b.x, b.y, b.z, tilt);
    const g = at(0.006);
    add(new THREE.Mesh(new THREE.PlaneGeometry(w, h), coverGlass), g.x, g.y, g.z, tilt);
    displays.push({ kind, ...t });
  }
  let hud = null;
  if (glassCockpit) {
    const size = Math.min(0.24, (W * 0.9) / 6.6);
    const layout = [
      ['pfd', E.x - size * 0.6], ['nd', E.x + size * 0.6], ['eng', 0],
      ['nd', -E.x - size * 0.6], ['pfd', -E.x + size * 0.6],
    ];
    for (const [kind, x] of layout) addDisplay(kind, size, size, x, panelMidY);
  } else if (c.panel === 'fighter') {
    addDisplay('fstatus', 0.17, 0.17, -0.17, panelMidY - 0.03);
    addDisplay('radar', 0.17, 0.17, 0.17, panelMidY - 0.03);
    // Up-front control panel under the combiner.
    const ufc = overheadTexture();
    const ufcMat = new THREE.MeshStandardMaterial({ map: ufc.texture, emissive: 0xffffff, emissiveMap: ufc.texture, emissiveIntensity: 0.55, roughness: 0.5 });
    ufcMat.userData.ambient = 0.55;
    ambientMats.push(ufcMat);
    add(box(0.13, 0.09, 0.05, ufcMat), 0, glareY - 0.06, panelZ + 0.1, tilt);
    // The combiner: a tilted glass plate on two posts, carrying the conformal symbology.
    hud = { d: 0.6, w: 0.27, h: 0.22, y: -0.035 };
    const t = canvasTexture(512, Math.round((512 * hud.h) / hud.w));
    const hudMat = new THREE.MeshBasicMaterial({ map: t.texture, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
    const combiner = new THREE.Mesh(new THREE.PlaneGeometry(hud.w, hud.h), hudMat);
    combiner.renderOrder = 6;
    add(combiner, E.x, E.y + hud.y, E.z - hud.d);
    add(new THREE.Mesh(new THREE.PlaneGeometry(hud.w * 1.04, hud.h * 1.04), reflectionGlass(0.7, 0.03)), E.x, E.y + hud.y, E.z - hud.d - 0.004);
    for (const side of [-1, 1]) add(box(0.012, hud.h + 0.06, 0.012, bezelMat), E.x + side * hud.w * 0.53, E.y + hud.y - 0.03, E.z - hud.d);
    hud.texture = t;
  } else if (c.panel === 'ultralight') {
    addDisplay('ultralight', W * 0.8, W * 0.4, 0, panelMidY, 512, 256);
  } else {
    addDisplay('steam', W * 0.86, W * 0.43, 0, panelMidY, 512, 256);
  }

  // Overhead panel.
  if (c.overhead) {
    const oh = overheadTexture();
    const ohMat = new THREE.MeshStandardMaterial({ map: oh.texture, emissive: 0xffffff, emissiveMap: oh.texture, emissiveIntensity: 0.6, roughness: 0.55 });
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
  // The boxes are floor plans with an eye height laid nose to tail (core/walk.js tapers each overlap,
  // so the deck funnels into the doorway and the aisle), and the eye eases toward the standing height
  // there, so stepping down from the deck into a lower cabin aisle (or back up) is a step, not a snap.
  // An airframe with no boxes cannot be walked at all.
  const walk = { pos: E.clone(), yaw: 0, pitch: 0, crouch: false, area: 0 };
  const boxes = c.walk || [];
  const plan = walkPlan(boxes);
  function clampToInterior(p, dt = 1) {
    if (!boxes.length) return;
    const r = clampWalk(plan, p.x, p.z);
    p.x = r.x;
    p.z = r.z;
    p.y += (r.eye - p.y) * Math.min(1, dt * 6);
    walk.area = r.area;
  }

  let lastPaint = -1;
  const hudQ = new THREE.Quaternion();
  const hudV = new THREE.Vector3();
  const hudP = new THREE.Vector3();
  return {
    group,
    seatEye: E.clone(),
    walk,
    canWalk: boxes.length > 0,
    // Where the deck ends and the cabin aisle begins, for the HUD's walk line and the QA probe.
    walkArea() {
      return !boxes.length ? 'seat' : walk.area === 0 ? 'flight deck' : walk.area === 1 ? 'doorway' : 'cabin aisle';
    },
    setVisible(v) {
      group.visible = v;
    },
    // The sky environment map on every reflective interior surface and pane.
    setEnvironment(texture, strength = 1) {
      group.traverse((o) => {
        if (!o.isMesh || !o.material?.isMeshStandardMaterial) return;
        const m = o.material;
        if (m.userData.skyReflectionBase == null) m.userData.skyReflectionBase = m.envMapIntensity;
        m.envMap = texture;
        m.envMapIntensity = m.userData.skyReflectionBase * strength;
        m.needsUpdate = true;
      });
    },
    setInteriorLight(level) {
      for (const m of ambientMats) m.emissiveIntensity = m.userData.ambient * level;
      for (const l of interiorLights) l.intensity = l.userData.base * level;
    },
    // Stand up from the seat onto the deck, lined up with the cabin aisle.
    standUp() {
      if (!boxes.length) return;
      const s = standingStart(plan, boxes);
      walk.pos.set(s.x, s.eye, s.z);
      walk.yaw = 0;
      walk.pitch = 0;
      walk.crouch = false;
      walk.area = 0;
    },
    // Place the walker exactly (used by scripted shots), still clamped inside.
    placeWalker(x, z, yaw, pitch = 0) {
      if (!boxes.length) return;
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
      clampToInterior(walk.pos, dt);
    },
    walkEye() {
      return walk.pos.clone().setY(walk.pos.y - (walk.crouch ? CAMERA.crouchDrop : 0));
    },
    // Move levers and yokes, repaint the displays (at most 30 times a second, and only while the
    // deck is on screen). `combat` is the training range state for the fighter's HUD and MFDs.
    update(flight, controls, nav, time, combat = null, radarRangeNm = 5) {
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
        else if (d.kind === 'radar') drawRadar(d.ctx, flight, combat, nav, radarRangeNm);
        else if (d.kind === 'fstatus') drawFighterStatus(d.ctx, flight, combat);
        else if (d.kind === 'ultralight') drawUltralight(d.ctx, flight);
        else drawSteam(d.ctx, flight);
        d.texture.needsUpdate = true;
      }
      if (hud) {
        // Body-frame helpers for the conformal symbology: velocity, and any world point.
        hudQ.set(flight.quat.x, flight.quat.y, flight.quat.z, flight.quat.w).invert();
        const frame = {
          vel: hudV.set(flight.vel.x, flight.vel.y, flight.vel.z).applyQuaternion(hudQ),
          toBody: (p) => hudP.set(p.x - flight.pos.x, p.y - flight.pos.y, p.z - flight.pos.z).applyQuaternion(hudQ),
        };
        const t = hud.texture;
        drawFighterHUD(t.ctx, t.canvas.width, t.canvas.height, hud, flight, combat, nav, frame);
        t.texture.needsUpdate = true;
      }
    },
  };
}
