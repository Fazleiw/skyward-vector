// The gate course of the active sortie. Each ring sits clear of the ground beneath it (the
// crater gate floats above the rim, a terrain gate a set height above the hills), is sized to
// the aircraft flying it, and faces along the course toward the next ring; the last one faces
// the final-approach fix of the field's main runway. crossed() tests a flight segment.
import * as THREE from 'three';
import { PALETTE, RUNWAY, WORLD } from './config.js';
import { createGlowPoints } from './glow.js';

function numberSprite(n) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(8, 18, 24, 0.55)';
  ctx.beginPath();
  ctx.arc(64, 64, 54, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#ffd27a';
  ctx.stroke();
  ctx.fillStyle = '#fff4dc';
  ctx.font = 'bold 72px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(n), 64, 68);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthWrite: false, fog: false }));
}

// Highest ground under a disc, so a ring is never parked inside a hill or a tower.
function groundUnder(heightAt, x, z, radius) {
  let top = Math.max(heightAt(x, z), WORLD.seaLevel);
  for (let a = 0; a < 16; a++) {
    for (const f of [0.5, 1]) {
      const ang = (a / 16) * Math.PI * 2;
      top = Math.max(top, heightAt(x + Math.cos(ang) * radius * f, z + Math.sin(ang) * radius * f));
    }
  }
  return top;
}

// The final-approach fix: on the extended centreline of threshold 1, on a 3 degree slope.
export function finalApproachFix(runway, distance, heightAt) {
  const p = runway.toWorld(-runway.halfLength - distance, 0);
  const y = Math.max(runway.elevation + Math.tan(RUNWAY.glideSlope) * distance, heightAt(p.x, p.z) + 120);
  return new THREE.Vector3(p.x, y, p.z);
}

export function createCourse(scene, heightAt) {
  const root = new THREE.Group();
  root.name = 'gate-course';
  scene.add(root);
  const colours = {
    pending: new THREE.Color(PALETTE.gate),
    next: new THREE.Color(PALETTE.gateNext),
    done: new THREE.Color(PALETTE.gateDone),
  };
  const course = { gates: [], fix: new THREE.Vector3(), radius: 42 };

  // Build the rings for a sortie flown from a runway, sized for an aircraft of the given span.
  function build(sortie, runway, span, departurePoint) {
    for (const g of course.gates) {
      root.remove(g.group);
      g.ring.geometry.dispose();
      g.halo.geometry.dispose();
    }
    const R = Math.max(42, span * 0.85 + 14);
    const tube = WORLD.gateTube * (R / 42);
    course.radius = R;
    course.fix.copy(finalApproachFix(runway, sortie.finalDistance, heightAt));
    const centres = sortie.gates.map((g) => {
      let y;
      if (g.overCrater) y = groundUnder(heightAt, g.x, g.z, WORLD.crater.rimRadius + 20) + WORLD.craterPassHeight + R * 0.5;
      else if (g.overTerrain) y = groundUnder(heightAt, g.x, g.z, R * 2) + g.overTerrain + R;
      else y = Math.max(g.alt, groundUnder(heightAt, g.x, g.z, R * 1.5) + WORLD.gateMinClearance + R);
      return new THREE.Vector3(g.x, y, g.z);
    });
    const ringGeo = new THREE.TorusGeometry(R, tube, 14, 80);
    const haloGeo = new THREE.TorusGeometry(R, tube * 3.4, 10, 80);
    course.gates = centres.map((centre, i) => {
      const prev = i === 0 ? departurePoint : centres[i - 1];
      const next = i === centres.length - 1 ? course.fix : centres[i + 1];
      const out = next.clone().sub(centre).normalize();
      const into = centre.clone().sub(prev).normalize();
      const normal = out.clone().add(into.multiplyScalar(0.6)).normalize();
      const group = new THREE.Group();
      group.position.copy(centre);
      group.lookAt(centre.clone().add(normal));
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: PALETTE.gate, toneMapped: false, fog: false }));
      const halo = new THREE.Mesh(haloGeo, new THREE.MeshBasicMaterial({
        color: PALETTE.gate, transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false,
      }));
      group.add(ring, halo);
      const marks = [];
      const cols = [];
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        marks.push(Math.cos(a) * R, Math.sin(a) * R, 0);
        cols.push(1, 0.85, 0.5);
      }
      group.add(createGlowPoints(marks, cols, { size: R * 0.1, minPixels: 3, maxPixels: 30, fadeFar: 16000 }));
      const label = numberSprite(i + 1);
      label.scale.set(R * 0.38, R * 0.38, 1);
      label.position.set(0, R * 1.38, 0);
      group.add(label);
      group.name = `gate-${i + 1}`;
      root.add(group);
      return { index: i, name: sortie.gates[i].name, centre, normal, radius: R, group, ring, halo, label, state: 'pending' };
    });
    return course.gates;
  }

  function setState(i, state) {
    const g = course.gates[i];
    if (!g) return;
    g.state = state;
    g.ring.material.color.copy(colours[state]);
    g.halo.material.color.copy(colours[state]);
    g.label.visible = state !== 'done';
  }

  return {
    course,
    build,
    setState,
    get gates() {
      return course.gates;
    },
    get fix() {
      return course.fix;
    },
    // Pulse the next ring so it reads as the target.
    update(time) {
      for (const g of course.gates) {
        g.halo.material.opacity = g.state === 'next' ? 0.32 + 0.16 * Math.sin(time * 4) : g.state === 'done' ? 0.05 : 0.14;
        g.ring.scale.setScalar(g.state === 'next' ? 1 + 0.015 * Math.sin(time * 4) : 1);
      }
    },
    // Did the segment a -> b pass through ring i? Returns the miss distance from centre, or -1.
    crossed(i, a, b) {
      const g = course.gates[i];
      if (!g) return -1;
      const da = a.clone().sub(g.centre).dot(g.normal);
      const db = b.clone().sub(g.centre).dot(g.normal);
      if (da === db || Math.sign(da) === Math.sign(db)) return -1;
      const hit = a.clone().lerp(b, da / (da - db));
      const miss = hit.distanceTo(g.centre);
      return miss <= g.radius ? miss : -1;
    },
  };
}
