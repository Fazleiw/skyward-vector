// Course markers. Gate rings: the checkpoint rings of the active sortie, drawn from core/course.js
// (position, facing, radius, state), each a glowing torus with a soft halo, eight marker lights and
// a number, coloured by state and pulsing when next. Travel beacons: for every named place in
// travel mode, a tall column of light, a ring on the ground and the place's name, amber for the
// next place, cyan for the rest and dim green once discovered.
import * as THREE from 'three';
import { PALETTE, WORLD } from '../core/config.js';
import { createGlowPoints } from './glow.js';

function badge(draw, w = 128, h = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d'), w, h);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function numberSprite(n) {
  const map = badge((ctx) => {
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
  });
  return new THREE.Sprite(new THREE.SpriteMaterial({ map, depthWrite: false, fog: false }));
}

const vec = (p) => new THREE.Vector3(p.x, p.y, p.z);

export function createGateRings(scene, course) {
  const root = new THREE.Group();
  root.name = 'gate-course';
  scene.add(root);
  const colours = {
    pending: new THREE.Color(PALETTE.gate),
    next: new THREE.Color(PALETTE.gateNext),
    done: new THREE.Color(PALETTE.gateDone),
  };
  let rings = [];
  let drawn = -1;

  function rebuild() {
    for (const r of rings) {
      root.remove(r.group);
      r.ring.geometry.dispose();
      r.halo.geometry.dispose();
    }
    const R = course.radius;
    const tube = WORLD.gateTube * (R / 42);
    const ringGeo = new THREE.TorusGeometry(R, tube, 14, 80);
    const haloGeo = new THREE.TorusGeometry(R, tube * 3.4, 10, 80);
    rings = course.gates.map((g, i) => {
      const group = new THREE.Group();
      const centre = vec(g.centre);
      group.position.copy(centre);
      group.lookAt(centre.clone().add(vec(g.normal)));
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
      return { gate: g, group, ring, halo, label };
    });
  }

  return {
    // Rebuild the rings when the core has laid out a new course.
    sync() {
      if (drawn === course.revision) return;
      drawn = course.revision;
      rebuild();
    },
    // Colour each ring by its core state; pulse the next one so it reads as the target.
    update(time, visible) {
      root.visible = visible;
      if (!visible) return;
      for (const r of rings) {
        const state = r.gate.state;
        r.group.visible = state !== 'done'; // a flown ring has done its job and leaves the sky
        r.ring.material.color.copy(colours[state]);
        r.halo.material.color.copy(colours[state]);
        r.label.visible = state !== 'done';
        r.halo.material.opacity = state === 'next' ? 0.32 + 0.16 * Math.sin(time * 4) : state === 'done' ? 0.05 : 0.14;
        r.ring.scale.setScalar(state === 'next' ? 1 + 0.015 * Math.sin(time * 4) : 1);
      }
    },
  };
}

function nameSprite(text) {
  const map = badge((ctx, w, h) => {
    ctx.font = 'bold 40px Helvetica, Arial, sans-serif';
    const tw = Math.min(w - 20, ctx.measureText(text).width + 36);
    ctx.fillStyle = 'rgba(6, 16, 22, 0.72)';
    ctx.beginPath();
    ctx.roundRect((w - tw) / 2, 8, tw, h - 16, 14);
    ctx.fill();
    ctx.strokeStyle = '#ffd27a';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = '#fff4dc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, h / 2 + 2);
  }, 512, 80);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthWrite: false, depthTest: false, fog: false, sizeAttenuation: false }));
  sprite.scale.set(0.3, 0.047, 1);
  sprite.renderOrder = 9;
  return sprite;
}

// travel is the core travel state (core/travel.js); its places and its next index are read live.
export function createBeacons(scene, travel, groundHeight) {
  const places = travel.places;
  const root = new THREE.Group();
  root.name = 'travel-beacons';
  root.visible = false;
  scene.add(root);
  const tones = { next: new THREE.Color(0xffc23a), open: new THREE.Color(0x6acbff), found: new THREE.Color(0x5cff8a) };
  const columnGeo = new THREE.CylinderGeometry(14, 30, 900, 20, 1, true).translate(0, 450, 0);
  const ringGeo = new THREE.RingGeometry(0.92, 1, 64).rotateX(-Math.PI / 2);
  const beacons = places.map((p) => {
    const base = groundHeight(p.x, p.z);
    const group = new THREE.Group();
    group.position.set(p.x, base, p.z);
    const column = new THREE.Mesh(columnGeo, new THREE.MeshBasicMaterial({
      color: tones.open, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false,
    }));
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
      color: tones.open, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    }));
    ring.scale.setScalar(p.radius * 0.5);
    ring.position.y = 4;
    const top = createGlowPoints([0, 905, 0], [1, 0.9, 0.6], { size: 26, minPixels: 6, maxPixels: 40, fadeFar: 40000 });
    const label = nameSprite(p.name.toUpperCase());
    label.position.y = 1000;
    group.add(column, ring, top, label);
    root.add(group);
    return { place: p, group, column, ring, label };
  });

  return {
    update(time, visible) {
      root.visible = visible;
      if (!visible) return;
      beacons.forEach((b, i) => {
        const next = i === travel.next;
        const tone = b.place.discovered ? tones.found : next ? tones.next : tones.open;
        b.column.material.color.copy(tone);
        b.ring.material.color.copy(tone);
        b.column.material.opacity = b.place.discovered ? 0.08 : next ? 0.3 + 0.12 * Math.sin(time * 3) : 0.16;
        b.label.visible = !b.place.discovered;
      });
    },
  };
}
