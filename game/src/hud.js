// The 2D head-up display, drawn in one pass on its own canvas and anchored to the edges so the
// centre of the frame stays clear. Chase view: heading tape, airspeed tape, altitude tape with a
// vertical-speed needle and radar AGL, attitude indicator with pitch ladder and roll arc,
// throttle and engine, fuel, hull and G, gear and brake annunciators, a gate cue, the mission
// checklist and a minimap. Cockpit and walk views: one compact head-up strip, because the
// panel in front of the pilot carries the gauges. Every number comes straight from the flight
// model; brakes are only annunciated on the ground; AGL is wheels above the ground beneath.
import * as THREE from 'three';
import { HUD, PALETTE, UNITS, WORLD } from './config.js';
import { AIRFIELDS, CITY_SITES } from './geography.js';

const C = PALETTE;

function plate(ctx, x, y, w, h, r = 4) {
  ctx.fillStyle = C.hudPlate;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

function text(ctx, s, x, y, size = 13, color = C.hud, align = 'left', weight = '600') {
  ctx.font = `${weight} ${size}px ${HUD.font}`;
  ctx.textAlign = align;
  ctx.fillStyle = color;
  ctx.fillText(s, x, y);
}

const fmt = (n) => Math.round(n).toLocaleString('en-US');

export function createHud(canvas, world) {
  const ctx = canvas.getContext('2d');
  let minimap = null;
  const v = new THREE.Vector3();

  // Pre-render the whole 24 km world once: sea, land by height, cities, runways.
  function buildMinimap(size) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const m = c.getContext('2d');
    const img = m.createImageData(size, size);
    const half = WORLD.size / 2;
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        const x = -half + ((i + 0.5) / size) * WORLD.size;
        const z = -half + ((j + 0.5) / size) * WORLD.size;
        const h = world.heightAt(x, z);
        let r = 18;
        let g = 52;
        let b = 78;
        if (h > 0) {
          const t = Math.min(1, h / 600);
          r = 70 + t * 90;
          g = 112 + t * 40;
          b = 60 + t * 50;
        }
        const k = (j * size + i) * 4;
        img.data[k] = r;
        img.data[k + 1] = g;
        img.data[k + 2] = b;
        img.data[k + 3] = 230;
      }
    }
    m.putImageData(img, 0, 0);
    const s = size / WORLD.size;
    m.fillStyle = 'rgba(200, 196, 186, 0.75)';
    for (const city of CITY_SITES) {
      m.beginPath();
      m.arc((city.x + half) * s, (city.z + half) * s, city.radius * 0.75 * s, 0, Math.PI * 2);
      m.fill();
    }
    m.strokeStyle = '#ffffff';
    m.lineWidth = 2;
    for (const f of AIRFIELDS) {
      for (const r of f.runways) {
        const a = r.toWorld(-r.halfLength, 0);
        const bb = r.toWorld(r.halfLength, 0);
        m.beginPath();
        m.moveTo((a.x + half) * s, (a.z + half) * s);
        m.lineTo((bb.x + half) * s, (bb.z + half) * s);
        m.stroke();
      }
    }
    return c;
  }

  function project(p, camera, w, h) {
    v.copy(p).project(camera);
    return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, front: v.z < 1 };
  }

  // --- instruments ----------------------------------------------------------------------------

  function headingTape(f, nav, cx, y, width) {
    const h = 34;
    plate(ctx, cx - width / 2, y, width, h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx - width / 2, y, width, h);
    ctx.clip();
    const pxPerDeg = width / 80;
    ctx.strokeStyle = C.hud;
    ctx.lineWidth = 1.5;
    for (let d = Math.floor(f.heading) - 45; d <= f.heading + 45; d++) {
      if (d % 5 !== 0) continue;
      const x = cx + (d - f.heading) * pxPerDeg;
      const deg = ((d % 360) + 360) % 360;
      ctx.beginPath();
      ctx.moveTo(x, y + h);
      ctx.lineTo(x, y + h - (deg % 10 === 0 ? 10 : 5));
      ctx.stroke();
      if (deg % 10 === 0) {
        const label = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[deg] ?? String(deg / 10).padStart(2, '0');
        text(ctx, label, x, y + 15, 11, C.hudDim, 'center');
      }
    }
    if (nav) {
      let d = ((nav.bearing - f.heading + 540) % 360) - 180;
      d = Math.max(-40, Math.min(40, d));
      const x = cx + d * pxPerDeg;
      ctx.fillStyle = '#ff7cf2';
      ctx.beginPath();
      ctx.moveTo(x, y + h - 2);
      ctx.lineTo(x - 6, y + h - 11);
      ctx.lineTo(x + 6, y + h - 11);
      ctx.fill();
    }
    ctx.restore();
    plate(ctx, cx - 30, y + h + 2, 60, 24);
    ctx.strokeStyle = C.hud;
    ctx.strokeRect(cx - 30, y + h + 2, 60, 24);
    text(ctx, String(Math.round(f.heading) % 360).padStart(3, '0'), cx, y + h + 20, 17, C.hud, 'center', '700');
    text(ctx, 'HDG', cx - 38, y + h + 19, 10, C.hudDim, 'right');
  }

  function verticalTape(x, cy, w, h, value, step, labelEvery, unit, align, opts = {}) {
    plate(ctx, x, cy - h / 2, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, cy - h / 2, w, h);
    ctx.clip();
    const pxPerUnit = h / (step * 12);
    const start = Math.floor((value - step * 7) / step) * step;
    ctx.strokeStyle = C.hud;
    ctx.lineWidth = 1.5;
    for (let s = start; s <= value + step * 7; s += step) {
      if (s < 0 && opts.min0) continue;
      const y = cy - (s - value) * pxPerUnit;
      const edge = align === 'left' ? x + w : x;
      const dir = align === 'left' ? -1 : 1;
      const major = Math.round(s / step) % labelEvery === 0;
      ctx.beginPath();
      ctx.moveTo(edge, y);
      ctx.lineTo(edge + dir * (major ? 12 : 6), y);
      ctx.stroke();
      if (major) text(ctx, fmt(s), align === 'left' ? x + w - 16 : x + 16, y + 4, 11, C.hudDim, align === 'left' ? 'right' : 'left');
    }
    if (opts.bands) {
      for (const band of opts.bands) {
        const y0 = cy - (band.from - value) * pxPerUnit;
        const y1 = cy - (band.to - value) * pxPerUnit;
        ctx.fillStyle = band.color;
        ctx.fillRect(align === 'left' ? x + w - 4 : x, Math.min(y0, y1), 4, Math.abs(y1 - y0));
      }
    }
    ctx.restore();
    const bw = w + 8;
    const bx = align === 'left' ? x : x - 8;
    ctx.fillStyle = 'rgba(4, 12, 16, 0.9)';
    ctx.fillRect(bx, cy - 15, bw, 30);
    ctx.strokeStyle = C.hud;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(bx, cy - 15, bw, 30);
    text(ctx, fmt(value), bx + bw / 2, cy + 6, 17, opts.color || C.hud, 'center', '700');
    text(ctx, unit, bx + bw / 2, cy - h / 2 - 6, 11, C.hudDim, 'center');
  }

  function vsNeedle(x, cy, h, vsFpm) {
    plate(ctx, x, cy - h / 2, 16, h, 3);
    const k = (h / 2 - 6) / 2000;
    ctx.strokeStyle = C.hudDim;
    ctx.lineWidth = 1;
    for (const t of [-2000, -1000, 0, 1000, 2000]) {
      const y = cy - t * k;
      ctx.beginPath();
      ctx.moveTo(x + 2, y);
      ctx.lineTo(x + (t === 0 ? 14 : 8), y);
      ctx.stroke();
    }
    const clamped = Math.max(-2000, Math.min(2000, vsFpm));
    const y = cy - clamped * k;
    ctx.strokeStyle = C.hud;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x + 15, cy);
    ctx.lineTo(x + 2, y);
    ctx.stroke();
    const vsText = `${vsFpm >= 0 ? '+' : '−'}${fmt(Math.abs(Math.round(vsFpm / 10) * 10))}`;
    text(ctx, `VS ${vsText}`, x + 8, cy + h / 2 + 14, 11, C.hud, 'center');
  }

  function attitude(f, cx, cy, r) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.translate(cx, cy);
    ctx.rotate(-f.bank);
    const ppd = r / 30;
    const py = THREE.MathUtils.radToDeg(f.pitch) * ppd;
    ctx.fillStyle = C.hudSky;
    ctx.fillRect(-r * 2, -r * 4 + py, r * 4, r * 4);
    ctx.fillStyle = C.hudGround;
    ctx.fillRect(-r * 2, py, r * 4, r * 4);
    ctx.strokeStyle = '#ffffff';
    ctx.fillStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.font = `600 9px ${HUD.font}`;
    ctx.textAlign = 'left';
    for (let p = -40; p <= 40; p += 5) {
      if (p === 0) continue;
      const y = py - p * ppd;
      const w = p % 10 === 0 ? r * 0.42 : r * 0.2;
      ctx.beginPath();
      ctx.moveTo(-w, y);
      ctx.lineTo(w, y);
      ctx.stroke();
      if (p % 10 === 0) ctx.fillText(String(Math.abs(p)), w + 3, y + 3);
    }
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-r * 2, py);
    ctx.lineTo(r * 2, py);
    ctx.stroke();
    ctx.restore();
    // Roll arc and pointer.
    ctx.strokeStyle = C.hud;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r + 6, Math.PI * 1.17, Math.PI * 1.83);
    ctx.stroke();
    for (const a of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
      const t = THREE.MathUtils.degToRad(a) - Math.PI / 2;
      const len = a % 30 === 0 ? 10 : 6;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(t) * (r + 6), cy + Math.sin(t) * (r + 6));
      ctx.lineTo(cx + Math.cos(t) * (r + 6 + len), cy + Math.sin(t) * (r + 6 + len));
      ctx.stroke();
    }
    const t = -f.bank - Math.PI / 2;
    ctx.fillStyle = '#ffd23a';
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(t) * (r + 2), cy + Math.sin(t) * (r + 2));
    ctx.lineTo(cx + Math.cos(t + 0.08) * (r - 10), cy + Math.sin(t + 0.08) * (r - 10));
    ctx.lineTo(cx + Math.cos(t - 0.08) * (r - 10), cy + Math.sin(t - 0.08) * (r - 10));
    ctx.fill();
    ctx.strokeStyle = '#ffd23a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.55, cy);
    ctx.lineTo(cx - r * 0.18, cy);
    ctx.lineTo(cx - r * 0.1, cy + 7);
    ctx.moveTo(cx + r * 0.55, cy);
    ctx.lineTo(cx + r * 0.18, cy);
    ctx.lineTo(cx + r * 0.1, cy + 7);
    ctx.stroke();
    ctx.strokeStyle = C.hud;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  function bar(x, y, w, h, frac, label, value, color) {
    plate(ctx, x, y, w, h + 30);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(x + w / 2 - 6, y + 6, 12, h - 6);
    ctx.fillStyle = color;
    const fh = (h - 6) * Math.max(0, Math.min(1, frac));
    ctx.fillRect(x + w / 2 - 6, y + h - fh, 12, fh);
    text(ctx, label, x + w / 2, y + h + 13, 10, C.hudDim, 'center');
    text(ctx, value, x + w / 2, y + h + 26, 12, color, 'center', '700');
  }

  function annunciators(list, cx, y) {
    const items = list.filter(Boolean);
    const w = 76;
    const gap = 6;
    let x = cx - (items.length * (w + gap) - gap) / 2;
    for (const a of items) {
      ctx.fillStyle = a.fill;
      ctx.fillRect(x, y, w, 20);
      ctx.strokeStyle = a.color;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x, y, w, 20);
      text(ctx, a.text, x + w / 2, y + 14, 11, a.color, 'center', '700');
      x += w + gap;
    }
  }

  function annunciatorList(f, time) {
    const flash = Math.floor(time * 3) % 2 === 0;
    const green = { color: '#5cff8a', fill: 'rgba(10, 40, 20, 0.8)' };
    const amber = { color: C.hudAmber, fill: 'rgba(50, 34, 6, 0.85)' };
    const red = { color: C.hudRed, fill: 'rgba(60, 10, 8, 0.85)' };
    const list = [];
    if (f.gear === 0) list.push({ text: 'GEAR DN', ...green });
    else if (f.gear < 1) list.push({ text: 'GEAR ···', ...amber });
    else list.push({ text: 'GEAR UP', color: C.hudDim, fill: 'rgba(6,16,22,0.6)' });
    if (f.onGround && f.brake) list.push({ text: 'BRAKE', ...amber });
    if (f.stallWarning && flash) list.push({ text: 'STALL', ...red });
    if (f.airspeed > f.f.vne * 0.97) list.push({ text: 'OVERSPD', ...red });
    if (f.gLoad > f.f.gLimit * 0.9) list.push({ text: 'G LIMIT', ...red });
    if (f.fuel < 0.15) list.push({ text: f.fuel > 0 ? 'FUEL LOW' : 'NO FUEL', ...(f.fuel > 0 ? amber : red) });
    if (!f.onGround && f.agl < 150 && f.verticalSpeed < -8 && flash) list.push({ text: 'PULL UP', ...red });
    if (!f.onGround && f.gear > 0.5 && f.agl < 120 && f.verticalSpeed < -1) list.push({ text: 'GEAR!', ...red });
    return list;
  }

  function missionPanel(s, x, y, maxH) {
    const ms = s.missions;
    const m = ms.current;
    const lines = m.steps.length + 4;
    const lh = 17;
    const h = Math.min(maxH, lines * lh + 14);
    const w = 290;
    plate(ctx, x, y, w, h);
    text(ctx, `${s.spec.name.toUpperCase()} · ${s.field.name.toUpperCase()}`, x + 12, y + 18, 11, C.hudDim);
    const title = ms.complete ? 'SORTIE COMPLETE' : `MISSION ${Math.min(ms.index + 1, 3)}/3 · ${m.title}`;
    text(ctx, title, x + 12, y + 38, 14, C.hud, 'left', '700');
    m.steps.forEach((st, i) => {
      const yy = y + 58 + i * lh;
      if (yy > y + h - 24) return;
      ctx.strokeStyle = st.done ? '#5cff8a' : C.hudDim;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x + 12, yy - 10, 11, 11);
      if (st.done) {
        ctx.beginPath();
        ctx.moveTo(x + 14, yy - 5);
        ctx.lineTo(x + 17, yy - 1);
        ctx.lineTo(x + 22, yy - 9);
        ctx.stroke();
      }
      text(ctx, st.label, x + 30, yy, 12, st.done ? '#5cff8a' : C.hud);
    });
    text(ctx, `SCORE ${fmt(ms.score)}`, x + 12, y + h - 10, 13, '#ffd27a', 'left', '700');
    return h;
  }

  function minimapPanel(s, x, y, size) {
    if (!minimap) minimap = buildMinimap(size);
    plate(ctx, x - 4, y - 4, size + 8, size + 24);
    ctx.drawImage(minimap, x, y, size, size);
    const k = size / WORLD.size;
    const half = WORLD.size / 2;
    const toMap = (p) => [x + (p.x + half) * k, y + (p.z + half) * k];
    s.world.course.gates.forEach((g) => {
      const [gx, gy] = toMap(g.centre);
      ctx.fillStyle = g.state === 'next' ? '#ffc23a' : g.state === 'done' ? '#7d9a8c' : '#6acbff';
      ctx.fillRect(gx - 2.5, gy - 2.5, 5, 5);
    });
    const [ax, ay] = toMap(s.flight.pos);
    if (s.nav) {
      const [nx, ny] = toMap(s.nav.point);
      ctx.strokeStyle = 'rgba(255, 124, 242, 0.8)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(nx, ny);
      ctx.stroke();
    }
    const hd = THREE.MathUtils.degToRad(s.flight.heading);
    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate(hd);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(4, 5);
    ctx.lineTo(-4, 5);
    ctx.fill();
    ctx.restore();
    text(ctx, s.region, x + size / 2, y + size + 15, 11, C.hudDim, 'center');
  }

  function gateCue(s, w, h) {
    if (!s.nav || !s.camera) return;
    const p = project(s.nav.point, s.camera, w, h);
    const dist = s.nav.distance;
    const label = `${s.nav.label} ${dist > 1852 ? `${(dist / 1852).toFixed(1)} NM` : `${fmt(dist)} M`}`;
    const inside = p.front && p.x > 40 && p.x < w - 40 && p.y > 80 && p.y < h - 60;
    if (inside) {
      ctx.strokeStyle = '#ff7cf2';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - 12);
      ctx.lineTo(p.x + 12, p.y);
      ctx.lineTo(p.x, p.y + 12);
      ctx.lineTo(p.x - 12, p.y);
      ctx.closePath();
      ctx.stroke();
      plate(ctx, p.x - 64, p.y + 16, 128, 18);
      text(ctx, label, p.x, p.y + 29, 11, '#ff9cf5', 'center', '700');
    } else {
      let dx = p.x - w / 2;
      let dy = p.y - h / 2;
      if (!p.front) {
        dx = -dx;
        dy = -dy;
      }
      const a = Math.atan2(dy, dx);
      const ex = w / 2 + Math.cos(a) * (w * 0.32);
      const ey = h / 2 + Math.sin(a) * (h * 0.3);
      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(a);
      ctx.fillStyle = '#ff7cf2';
      ctx.beginPath();
      ctx.moveTo(14, 0);
      ctx.lineTo(-6, -9);
      ctx.lineTo(-6, 9);
      ctx.fill();
      ctx.restore();
      text(ctx, label, ex, ey + 24, 11, '#ff9cf5', 'center', '700');
    }
  }

  function messages(s, cx, y) {
    s.missions.messages.forEach((m, i) => {
      const color = m.kind === 'good' ? '#5cff8a' : m.kind === 'bad' ? C.hudRed : m.kind === 'warn' ? C.hudAmber : C.hud;
      const big = m.ttl > 100;
      const size = big ? 20 : 15;
      ctx.font = `700 ${size}px ${HUD.font}`;
      const w = ctx.measureText(m.text).width + 28;
      plate(ctx, cx - w / 2, y + i * 32, w, 26);
      text(ctx, m.text, cx, y + i * 32 + (big ? 20 : 18), size, color, 'center', '700');
    });
  }

  function headUpStrip(f, cx, y, walk) {
    const cells = [
      ['SPD', `${fmt(f.airspeed * UNITS.KT)} KT`],
      ['HDG', String(Math.round(f.heading) % 360).padStart(3, '0')],
      ['ALT', `${fmt(f.altitude * UNITS.FT)} FT`],
      ['VS', `${f.verticalSpeed >= 0 ? '+' : '−'}${fmt(Math.abs(Math.round((f.verticalSpeed * UNITS.FPM) / 10) * 10))}`],
    ];
    const w = 118;
    const x0 = cx - (cells.length * w) / 2;
    plate(ctx, x0 - 6, y, cells.length * w + 12, 44);
    cells.forEach(([k, val], i) => {
      text(ctx, k, x0 + i * w + w / 2, y + 15, 10, C.hudDim, 'center');
      text(ctx, val, x0 + i * w + w / 2, y + 36, 18, C.hud, 'center', '700');
    });
    if (walk) text(ctx, 'WALK · WASD MOVE · MOUSE LOOK · X CROUCH · C RETURN TO SEAT', cx, y + 64, 12, C.hudAmber, 'center', '700');
  }

  // --- frame ----------------------------------------------------------------------------------

  return {
    draw(s) {
      const dpr = canvas.width / Math.max(1, canvas.clientWidth);
      const w = canvas.width / dpr;
      const h = canvas.height / dpr;
      ctx.clearRect(0, 0, w, h);
      if (s.mode === 'hangar') return;
      const f = s.flight;
      const m = HUD.margin;
      const inside = s.view === 'cockpit' || s.view === 'walk';
      const mapSize = Math.round(Math.min(HUD.minimapSize, h * 0.22));

      const tapeH = Math.min(260, h * 0.36);
      const panelMax = Math.max(120, h / 2 - tapeH / 2 - m - 12);
      missionPanel(s, m, m, inside ? h * 0.4 : panelMax);
      minimapPanel(s, w - m - mapSize, m, mapSize);

      if (inside) {
        headUpStrip(f, w / 2, m, s.view === 'walk');
        messages(s, w / 2, m + (s.view === 'walk' ? 84 : 58));
        gateCue(s, w, h);
      } else {
        const tapeW = HUD.tapeWidth;
        headingTape(f, s.nav, w / 2, m, Math.min(440, w * 0.34));
        const scale = f.f.speedScale;
        const vr = f.f.rotateSpeed * UNITS.KT;
        const stallKt = Math.sqrt((2 * f.mass * 9.81) / (1.225 * f.f.wingArea * (f.f.CL0 + f.f.CLalpha * f.f.alphaStall))) * UNITS.KT;
        verticalTape(m, h / 2, tapeW, tapeH, f.airspeed * UNITS.KT, 10 * scale, 2, 'KT', 'left', {
          min0: true,
          color: f.stallWarning ? C.hudRed : C.hud,
          bands: [{ from: 0, to: stallKt, color: 'rgba(255, 91, 76, 0.8)' }, { from: vr - 1, to: vr + 1, color: '#7fe7ff' }, { from: f.f.vne * UNITS.KT, to: f.f.vne * UNITS.KT + 200, color: 'rgba(255, 91, 76, 0.8)' }],
        });
        const altX = w - m - tapeW;
        verticalTape(altX, h / 2, tapeW, tapeH, f.altitude * UNITS.FT, 100, 5, 'ALT FT', 'right');
        vsNeedle(altX - 26, h / 2, tapeH, f.verticalSpeed * UNITS.FPM);
        if (f.agl * UNITS.FT < 2500) {
          plate(ctx, altX - 8, h / 2 + tapeH / 2 + 22, tapeW + 8, 22);
          text(ctx, `AGL ${fmt(f.agl * UNITS.FT)}`, altX - 8 + (tapeW + 8) / 2, h / 2 + tapeH / 2 + 38, 13, f.agl * UNITS.FT < 200 ? C.hudAmber : C.hud, 'center', '700');
        }
        const r = Math.min(HUD.aiRadius, h * 0.1);
        const cy = h - m - r - 14;
        attitude(f, w / 2, cy, r);
        const ro = f.engineReadout();
        bar(w / 2 - r - 26 - 44, cy - r, 40, r * 2 - 24, f.throttle, 'THR', `${Math.round(f.throttle * 100)}%`, C.hud);
        bar(w / 2 - r - 26 - 92, cy - r, 44, r * 2 - 24, ro.frac, ro.label, `${fmt(ro.value)}${ro.unit}`, C.hud);
        bar(w / 2 + r + 26, cy - r, 40, r * 2 - 24, f.fuel, 'FUEL', `${Math.round(f.fuel * 100)}%`, f.fuel < 0.15 ? C.hudAmber : C.hud);
        bar(w / 2 + r + 26 + 46, cy - r, 40, r * 2 - 24, f.hull / 100, 'HULL', `${Math.round(f.hull)}%`, f.hull < 40 ? C.hudRed : C.hud);
        plate(ctx, w / 2 + r + 26 + 92, cy - r, 44, 40);
        text(ctx, 'G', w / 2 + r + 26 + 114, cy - r + 14, 10, C.hudDim, 'center');
        text(ctx, f.gLoad.toFixed(1), w / 2 + r + 26 + 114, cy - r + 32, 14, f.gLoad > f.f.gLimit * 0.9 ? C.hudRed : C.hud, 'center', '700');
        annunciators(annunciatorList(f, s.time), w / 2, cy - r - 34);
        messages(s, w / 2, m + 70);
        gateCue(s, w, h);
      }

      const hint = s.view === 'walk' ? '' : `${s.view.toUpperCase()} VIEW · C CAMERA · G GEAR · SHIFT/CTRL THROTTLE · H HELP${s.muted ? ' · MUTED' : ''}`;
      if (hint) text(ctx, hint, m, h - m, 10, C.hudDim);
      if (s.paused) {
        plate(ctx, w / 2 - 90, h / 2 - 24, 180, 40);
        text(ctx, 'PAUSED · P', w / 2, h / 2 + 3, 18, C.hudAmber, 'center', '700');
      }
      if (s.help) {
        const lines = ['W/S ↑/↓  pitch', 'A/D ←/→  roll', 'Q/E  yaw', 'SHIFT/CTRL  throttle', 'SPACE  brake   B  parking brake', 'G  gear   C  camera (chase/cockpit/walk)', 'R  reset   M  mute   P  pause', 'WALK: WASD + mouse, X crouch'];
        plate(ctx, w / 2 - 170, h / 2 - 110, 340, lines.length * 22 + 20);
        lines.forEach((l, i) => text(ctx, l, w / 2 - 150, h / 2 - 82 + i * 22, 13, C.hud));
      }
    },
  };
}
