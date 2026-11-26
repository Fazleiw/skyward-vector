// One runway from its frame: painted pavement (threshold bars, designators, touchdown zone,
// aiming points, centreline dashes, edge lines), edge, threshold, end and approach lights, and a
// live PAPI that recolours from the observer's glide angle. Marking counts scale with the width.
import * as THREE from 'three';
import { PALETTE, RUNWAY, SEED, WORLD } from './config.js';
import { createGlowPoints } from './glow.js';
import { createRandom } from './noise.js';

const TEX_W = 256;
const TEX_H = 4096;

// Paint the pavement in metres: x across (0..width), y along from the far end (0..length).
function paintRunwayTexture(frame, anisotropy, seed) {
  const W = frame.width;
  const L = frame.length;
  const canvas = document.createElement('canvas');
  canvas.width = TEX_W;
  canvas.height = TEX_H;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(TEX_W / W, 0, 0, TEX_H / L, 0, 0);
  const paint = '#f0efe6';

  ctx.fillStyle = '#3b3e42';
  ctx.fillRect(0, 0, W, L);
  const rand = createRandom(seed);
  for (let i = 0; i < 14000; i++) {
    const shade = 54 + Math.floor(rand() * 14);
    ctx.fillStyle = `rgb(${shade},${shade + 2},${shade + 4})`;
    ctx.fillRect(rand() * W, rand() * L, 0.15 + rand() * (W / 60), 0.4 + rand() * 1.2);
  }
  for (const end of [0, 1]) {
    for (let i = 0; i < 300; i++) {
      const y = end === 0 ? 60 + rand() * 480 : L - 60 - rand() * 480;
      ctx.fillStyle = `rgba(18, 18, 20, ${0.08 + rand() * 0.12})`;
      ctx.fillRect(W / 2 - W * 0.2 + rand() * W * 0.4, y, 0.5 + rand() * 0.6, 6 + rand() * 30);
    }
  }

  ctx.fillStyle = paint;
  ctx.fillRect(0.6, 0, 0.9, L);
  ctx.fillRect(W - 1.5, 0, 0.9, L);

  // Threshold bars either side of the centreline at both ends.
  const bars = Math.max(4, Math.round(W / 7.5));
  const pitch = (W / 2 - 4) / bars;
  for (const y of [6, L - 36]) {
    for (let i = 0; i < bars; i++) {
      ctx.fillRect(2 + i * pitch, y, pitch * 0.62, 30);
      ctx.fillRect(W - 2 - i * pitch - pitch * 0.62, y, pitch * 0.62, 30);
    }
  }

  // Designators: numbers[0] reads from the threshold-1 approach (bottom), numbers[1] from the far end.
  const glyph = Math.max(18, W * 0.42);
  ctx.font = `bold ${glyph}px Helvetica, Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const squash = Math.min(0.62, (W * 0.5) / (glyph * 1.05));
  ctx.save();
  ctx.translate(W / 2, L - 46);
  ctx.scale(squash, 1.15);
  ctx.fillText(frame.numbers[0], 0, 0);
  ctx.restore();
  ctx.save();
  ctx.translate(W / 2, 46);
  ctx.rotate(Math.PI);
  ctx.scale(squash, 1.15);
  ctx.fillText(frame.numbers[1], 0, 0);
  ctx.restore();

  // Touchdown zone bars every 150 m out to 900 m, aiming points at 300 m.
  const tdzLimit = Math.min(900, L / 2 - 150);
  for (const from of [0, L]) {
    const sign = from === 0 ? 1 : -1;
    for (let d = 150; d <= tdzLimit; d += 150) {
      if (d === 300) continue;
      const y = from + sign * d - (sign < 0 ? 22 : 0);
      const stripes = d <= 150 ? 3 : d <= 450 ? 2 : 1;
      for (let i = 0; i < stripes; i++) {
        ctx.fillRect(W * 0.15 + i * 2.4, y, 1.5, 22);
        ctx.fillRect(W * 0.85 - i * 2.4 - 1.5, y, 1.5, 22);
      }
    }
    const aim = from + sign * 300 - (sign < 0 ? 45 : 0);
    ctx.fillRect(W * 0.18, aim, W * 0.13, 45);
    ctx.fillRect(W * 0.69, aim, W * 0.13, 45);
  }

  for (let y = 80; y < L - 110; y += 50) ctx.fillRect(W / 2 - 0.45, y, 0.9, 30);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  return texture;
}

function pushLight(positions, colors, p, y, color) {
  positions.push(p.x, y, p.z);
  colors.push(color.r, color.g, color.b);
}

function buildLights(frame, heightAt, approachLights) {
  const edge = new THREE.Color(PALETTE.edgeLight);
  const green = new THREE.Color(PALETTE.thresholdLight);
  const red = new THREE.Color(PALETTE.endLight);
  const positions = [];
  const colors = [];
  const y = frame.elevation + 0.6;
  for (let a = -frame.halfLength; a <= frame.halfLength + 0.1; a += RUNWAY.lightSpacing) {
    for (const side of [-1, 1]) pushLight(positions, colors, frame.toWorld(a, side * (frame.halfWidth + 1.2)), y, edge);
  }
  for (let c = -frame.halfWidth - 1.2; c <= frame.halfWidth + 1.3; c += 3) {
    pushLight(positions, colors, frame.toWorld(-frame.halfLength - 1, c), y, green);
    pushLight(positions, colors, frame.toWorld(frame.halfLength + 1, c), y, red);
  }
  // Approach bars ahead of threshold 1, each on a pole above whatever is under it.
  if (approachLights) {
    for (let d = 60; d <= 600; d += 60) {
      const bar = d % 180 === 0 ? Math.round(frame.width / 4) : 3;
      for (let i = -bar; i <= bar; i++) {
        const p = frame.toWorld(-frame.halfLength - d, i * 1.6);
        pushLight(positions, colors, p, Math.max(heightAt(p.x, p.z), WORLD.seaLevel) + 2.5, edge);
      }
    }
  }
  return createGlowPoints(positions, colors, { size: 1.8, minPixels: 2.6, maxPixels: 22, fadeFar: 12000 });
}

// Four PAPI boxes left of the threshold-1 touchdown zone. Inner boxes need the steepest angle to show white.
function buildPapi(frame) {
  const positions = [];
  const colors = [];
  const sites = [];
  for (let i = 0; i < 4; i++) {
    const p = frame.toWorld(-frame.halfLength + RUNWAY.papiDistance, -(frame.halfWidth + 14 + i * 9));
    positions.push(p.x, frame.elevation + 1.0, p.z);
    colors.push(1, 1, 1);
    sites.push({ x: p.x, y: frame.elevation + 1.0, z: p.z, angle: RUNWAY.glideSlope + ((1.5 - i) / 3) * (Math.PI / 180) });
  }
  const points = createGlowPoints(positions, colors, { size: 2.4, minPixels: 3, maxPixels: 26, fadeFar: 12000 });
  return { points, sites };
}

export function createRunway(scene, frame, heightAt, { anisotropy = 4, approachLights = true, layer = 0 } = {}) {
  const pavement = new THREE.Mesh(
    new THREE.PlaneGeometry(frame.width, frame.length).rotateX(-Math.PI / 2),
    new THREE.MeshLambertMaterial({
      map: paintRunwayTexture(frame, anisotropy, SEED + 11 + Math.round(frame.x)),
      polygonOffset: true,
      polygonOffsetFactor: -2 - layer,
      polygonOffsetUnits: -2 - layer,
    }),
  );
  pavement.position.set(frame.x, frame.elevation + 0.05 + layer * 0.05, frame.z);
  pavement.rotation.y = -frame.heading;
  pavement.receiveShadow = true;
  pavement.renderOrder = layer;
  pavement.name = `runway-${frame.numbers.join('-')}`;
  scene.add(pavement);

  const lights = buildLights(frame, heightAt, approachLights);
  lights.name = 'runway-lights';
  scene.add(lights);

  const papi = buildPapi(frame);
  papi.points.name = 'papi';
  scene.add(papi.points);

  const white = new THREE.Color(1, 1, 1);
  const red = new THREE.Color(PALETTE.endLight);
  const papiColors = papi.points.geometry.getAttribute('color');

  return {
    frame,
    pavement,
    // Recolour the PAPI from the observer's elevation angle above each box.
    update(observer) {
      papi.sites.forEach((s, i) => {
        const angle = Math.atan2(observer.y - s.y, Math.hypot(observer.x - s.x, observer.z - s.z));
        const c = angle > s.angle ? white : red;
        papiColors.setXYZ(i, c.r, c.g, c.b);
      });
      papiColors.needsUpdate = true;
    },
  };
}
