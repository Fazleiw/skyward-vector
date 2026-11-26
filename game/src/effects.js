// Visual consequences: tyre smoke puffs on touchdown, and a column of smoke with flickering fire
// over a wreck, so a landing or a crash reads as what happened. A small pool of sprites, reused.
import * as THREE from 'three';

function puffTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
  g.addColorStop(0, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.45)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createEffects(scene) {
  const tex = puffTexture();
  const pool = [];
  for (let i = 0; i < 80; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, color: 0xffffff }));
    s.visible = false;
    s.userData = { life: 0, ttl: 1, vel: new THREE.Vector3(), grow: 1, fire: false };
    scene.add(s);
    pool.push(s);
  }
  let next = 0;
  let wreck = null;
  let emit = 0;

  function spawn(pos, { ttl, vel, size, grow, color, opacity, fire = false }) {
    const s = pool[next];
    next = (next + 1) % pool.length;
    s.visible = true;
    s.position.copy(pos);
    s.scale.setScalar(size);
    s.material.color.setHex(color);
    s.material.opacity = opacity;
    s.material.blending = fire ? THREE.AdditiveBlending : THREE.NormalBlending;
    Object.assign(s.userData, { life: 0, ttl, grow, fire, opacity });
    s.userData.vel.copy(vel);
  }

  return {
    touchdown(pos, sink, scale = 1) {
      const n = Math.min(10, 3 + Math.round(sink * 2));
      for (let i = 0; i < n; i++) {
        spawn(pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2 * scale, 0.3, (Math.random() - 0.5) * 2 * scale)), {
          ttl: 1.6, vel: new THREE.Vector3((Math.random() - 0.5) * 2, 1 + Math.random(), (Math.random() - 0.5) * 2),
          size: 2 * scale, grow: 2.5 * scale, color: 0xd8d8d8, opacity: 0.6,
        });
      }
    },
    crash(pos, scale = 1) {
      wreck = { pos: pos.clone(), scale };
    },
    clear() {
      wreck = null;
      for (const s of pool) s.visible = false;
    },
    update(dt) {
      if (wreck) {
        emit += dt;
        while (emit > 0.08) {
          emit -= 0.08;
          const k = wreck.scale;
          spawn(wreck.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 3 * k, 1, (Math.random() - 0.5) * 3 * k)), {
            ttl: 5, vel: new THREE.Vector3(1.5 + Math.random(), 6 + Math.random() * 3, (Math.random() - 0.5)), size: 5 * k, grow: 6 * k, color: 0x2a2624, opacity: 0.75,
          });
          if (Math.random() < 0.6) {
            spawn(wreck.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2 * k, 0.5, (Math.random() - 0.5) * 2 * k)), {
              ttl: 0.7, vel: new THREE.Vector3(0, 4, 0), size: 3 * k, grow: 1.5 * k, color: 0xff7a22, opacity: 0.9, fire: true,
            });
          }
        }
      }
      for (const s of pool) {
        if (!s.visible) continue;
        const u = s.userData;
        u.life += dt;
        if (u.life >= u.ttl) {
          s.visible = false;
          continue;
        }
        s.position.addScaledVector(u.vel, dt);
        s.scale.addScalar(u.grow * dt);
        s.material.opacity = u.opacity * (1 - u.life / u.ttl);
      }
    },
  };
}
