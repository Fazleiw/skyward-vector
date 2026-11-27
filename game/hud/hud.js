// The 2D head-up display, drawn in one pass on its own canvas and anchored to the edges so the
// centre of the frame stays clear for the aircraft and what it is flying toward. The three primary
// readouts (airspeed, altitude, heading) are drawn large on dark plates and lit with a glow, so they
// read even when the frame is a thumbnail. Chase view: heading tape, airspeed and altitude tapes
// with a vertical-speed needle and radar AGL, an attitude indicator with throttle and engine in the
// lower left, fuel, hull and G in the lower right, annunciators (gear, brake, stall, damage), the
// nav cue, the mission checklist or the travel log, and a minimap. A combat sortie adds the weapons
// panel and a box round every live target with its lock. Cockpit and walk views: one lit head-up
// strip, because the panel in front of the pilot carries the gauges. Every number comes straight
// from core state; units turn into knots and feet here and nowhere else.
import * as THREE from 'three';
import { HOP, HUD, PALETTE, UNITS, WORLD } from '../core/config.js';
import { AIRFIELDS, CITY_SITES } from '../core/world.js';
import { drawRadarScope } from './radar.js';

const C = PALETTE;

function plate(ctx, x, y, w, h, r = 4, fill = C.hudPlate) {
  ctx.fillStyle = fill;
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

// Lit text: a blurred pass in the glow colour under a crisp pass, so the number looks emissive.
function glowText(ctx, s, x, y, size, color = C.hud, align = 'center') {
  ctx.save();
  ctx.font = `700 ${size}px ${HUD.font}`;
  ctx.textAlign = align;
  ctx.shadowColor = color === C.hud ? HUD.glow : color;
  ctx.shadowBlur = HUD.glowBlur;
  ctx.fillStyle = color;
  ctx.fillText(s, x, y);
  ctx.shadowBlur = HUD.glowBlur * 0.4;
  ctx.fillText(s, x, y);
  ctx.restore();
}

// A lit frame: the box edge glows like the numbers inside it.
function glowFrame(ctx, x, y, w, h, color = C.hud) {
  ctx.save();
  ctx.shadowColor = color === C.hud ? HUD.glow : color;
  ctx.shadowBlur = 10;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 5);
  ctx.stroke();
  ctx.restore();
}

const fmt = (n) => Math.round(n).toLocaleString('en-US');
const distText = (m) => (m > 1852 ? `${(m / 1852).toFixed(1)} NM` : `${fmt(m)} M`);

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
    v.set(p.x, p.y, p.z).project(camera);
    return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, front: v.z < 1 };
  }

  // --- primary readouts -----------------------------------------------------------------------

  function headingTape(f, nav, cx, y, width) {
    const h = 30;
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
      ctx.lineTo(x, y + h - (deg % 10 === 0 ? 9 : 5));
      ctx.stroke();
      if (deg % 10 === 0) {
        const label = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[deg] ?? String(deg / 10).padStart(2, '0');
        text(ctx, label, x, y + 14, 11, C.hudDim, 'center');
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
    // The big heading box under the tape.
    const size = HUD.primarySize;
    const bw = size * 2.6;
    const bh = size * 1.18;
    const by = y + h + 4;
    plate(ctx, cx - bw / 2, by, bw, bh, 5, 'rgba(3, 10, 14, 0.82)');
    glowFrame(ctx, cx - bw / 2, by, bw, bh);
    glowText(ctx, `${String(Math.round(f.heading) % 360).padStart(3, '0')}°`, cx + size * 0.12, by + bh * 0.8, size);
    text(ctx, 'HDG', cx - bw / 2 - 8, by + 18, 12, C.hudDim, 'right', '700');
    return by + bh;
  }

  // A vertical tape with a large lit readout box over its centre. side 'left' grows the box to
  // the right of a tape on the left edge; 'right' grows it to the left of a tape on the right edge.
  function verticalTape(x, cy, w, h, value, step, labelEvery, unit, side, opts = {}) {
    plate(ctx, x, cy - h / 2, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, cy - h / 2, w, h);
    ctx.clip();
    const pxPerUnit = h / (step * 12);
    const start = Math.floor((value - step * 7) / step) * step;
    ctx.strokeStyle = C.hud;
    ctx.lineWidth = 1.5;
    const edge = side === 'left' ? x + w : x;
    const dir = side === 'left' ? -1 : 1;
    for (let s = start; s <= value + step * 7; s += step) {
      if (s < 0 && opts.min0) continue;
      const y = cy - (s - value) * pxPerUnit;
      const major = Math.round(s / step) % labelEvery === 0;
      ctx.beginPath();
      ctx.moveTo(edge, y);
      ctx.lineTo(edge + dir * (major ? 12 : 6), y);
      ctx.stroke();
      if (major) text(ctx, fmt(s), side === 'left' ? x + w - 16 : x + 16, y + 4, 11, C.hudDim, side === 'left' ? 'right' : 'left');
    }
    if (opts.bands) {
      for (const band of opts.bands) {
        const y0 = cy - (band.from - value) * pxPerUnit;
        const y1 = cy - (band.to - value) * pxPerUnit;
        ctx.fillStyle = band.color;
        ctx.fillRect(side === 'left' ? x + w - 4 : x, Math.min(y0, y1), 4, Math.abs(y1 - y0));
      }
    }
    ctx.restore();
    const size = HUD.primarySize;
    const label = fmt(value);
    ctx.font = `700 ${size}px ${HUD.font}`;
    const bw = Math.max(size * 2.3, ctx.measureText(label).width + 26);
    const bh = size * 1.18;
    const bx = side === 'left' ? x : x + w - bw;
    const color = opts.color || C.hud;
    plate(ctx, bx, cy - bh / 2, bw, bh, 5, 'rgba(3, 10, 14, 0.85)');
    glowFrame(ctx, bx, cy - bh / 2, bw, bh, color);
    glowText(ctx, label, bx + bw / 2, cy + size * 0.36, size, color);
    text(ctx, unit, side === 'left' ? x : x + w, cy - h / 2 - 8, 13, C.hud, side, '700');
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

  // --- secondary instruments ------------------------------------------------------------------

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
    ctx.save();
    ctx.shadowColor = HUD.glow;
    ctx.shadowBlur = 8;
    ctx.strokeStyle = C.hud;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function bar(x, y, w, h, frac, label, value, color) {
    plate(ctx, x, y, w, h + 30);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(x + w / 2 - 6, y + 6, 12, h - 6);
    ctx.fillStyle = color;
    const fh = (h - 6) * Math.max(0, Math.min(1, frac));
    ctx.save();
    ctx.shadowColor = color === C.hud ? HUD.glow : color;
    ctx.shadowBlur = 6;
    ctx.fillRect(x + w / 2 - 6, y + h - fh, 12, fh);
    ctx.restore();
    text(ctx, label, x + w / 2, y + h + 13, 10, C.hudDim, 'center');
    text(ctx, value, x + w / 2, y + h + 26, 12, color, 'center', '700');
  }

  function annunciators(list, cx, y) {
    const items = list.filter(Boolean);
    const w = 84;
    const gap = 6;
    let x = cx - (items.length * (w + gap) - gap) / 2;
    for (const a of items) {
      ctx.fillStyle = a.fill;
      ctx.fillRect(x, y, w, 22);
      ctx.save();
      ctx.shadowColor = a.color;
      ctx.shadowBlur = 8;
      ctx.strokeStyle = a.color;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x, y, w, 22);
      ctx.restore();
      text(ctx, a.text, x + w / 2, y + 15, 12, a.color, 'center', '700');
      x += w + gap;
    }
  }

  function annunciatorList(f, time) {
    const flash = Math.floor(time * 3) % 2 === 0;
    const green = { color: '#5cff8a', fill: 'rgba(10, 40, 20, 0.85)' };
    const amber = { color: C.hudAmber, fill: 'rgba(50, 34, 6, 0.88)' };
    const red = { color: C.hudRed, fill: 'rgba(60, 10, 8, 0.88)' };
    const list = [];
    if (f.gear === 0) list.push({ text: 'GEAR DN', ...green });
    else if (f.gear < 1) list.push({ text: 'GEAR ···', ...amber });
    else list.push({ text: 'GEAR UP', color: C.hudDim, fill: 'rgba(6,16,22,0.7)' });
    if (f.onGround && f.brake) list.push({ text: 'BRAKE', ...amber });
    if (f.systems.engine < 1) list.push({ text: 'ENG DMG', ...red });
    if (f.systems.rollBias !== 0) list.push({ text: 'CTRL DMG', ...amber });
    if (f.stallWarning && flash) list.push({ text: 'STALL', ...red });
    if (f.airspeed > f.f.vne * 0.97) list.push({ text: 'OVERSPD', ...red });
    if (f.gLoad > f.f.gLimit * 0.9) list.push({ text: 'G LIMIT', ...red });
    if (f.fuel < 0.15) list.push({ text: f.fuel > 0 ? 'FUEL LOW' : 'NO FUEL', ...(f.fuel > 0 ? amber : red) });
    if (!f.onGround && f.agl < 150 && f.verticalSpeed < -8 && flash) list.push({ text: 'PULL UP', ...red });
    if (!f.onGround && f.gear > 0.5 && f.agl < 120 && f.verticalSpeed < -1) list.push({ text: 'GEAR!', ...red });
    return list;
  }

  // --- panels ---------------------------------------------------------------------------------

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

  // Travel mode: the log of named places, the next one and how far it is. No clock.
  function travelPanel(s, x, y, maxH) {
    const tr = s.travel;
    const w = 290;
    const lh = 16;
    const shown = tr.places.slice(0, Math.max(3, Math.floor((maxH - 84) / lh)));
    const h = Math.min(maxH, 84 + shown.length * lh);
    plate(ctx, x, y, w, h);
    text(ctx, `${s.spec.name.toUpperCase()} · TRAVEL`, x + 12, y + 18, 11, C.hudDim);
    text(ctx, `DISCOVERED ${tr.found}/${tr.places.length}`, x + 12, y + 38, 14, C.hud, 'left', '700');
    shown.forEach((p, i) => {
      const yy = y + 58 + i * lh;
      if (yy > y + h - 22) return;
      const next = tr.places[tr.next] === p;
      const color = p.discovered ? '#5cff8a' : next ? '#ffd27a' : C.hudDim;
      text(ctx, `${p.discovered ? '■' : next ? '▶' : '□'} ${p.name}`, x + 12, yy, 12, color, 'left', next ? '700' : '600');
    });
    const nav = s.nav;
    text(ctx, nav ? `NEXT ${distText(nav.distance)} · ${String(Math.round(nav.bearing)).padStart(3, '0')}°` : 'EVERY PLACE FOUND', x + 12, y + h - 10, 13, '#ffd27a', 'left', '700');
    return h;
  }

  // The Capung hop: the run as a checklist, the clock, and the local best.
  function hopPanel(s, x, y, maxH) {
    const hop = s.hop;
    const w = 290;
    const lh = 17;
    const rows = [];
    const lift = hop.liftoffAt;
    rows.push([lift !== null && lift <= HOP.liftoffLine ? 'done' : lift !== null ? 'miss' : 'open', `Airborne before the line${lift !== null ? ` · ${Math.round(lift)} M` : ''}`]);
    hop.course.gates.forEach((g, i) => {
      const st = g.result === 'threaded' ? 'done' : g.result === 'missed' ? 'miss' : i === hop.ringIndex ? 'next' : 'open';
      rows.push([st, `Ring ${i + 1}${g.result === 'missed' ? ' · missed' : ''}`]);
    });
    rows.push([hop.phase === 'done' ? 'done' : 'open', 'Land in the box and stop']);
    const h = Math.min(maxH, rows.length * lh + 92);
    plate(ctx, x, y, w, h);
    text(ctx, `${s.spec.name.toUpperCase()} · ${s.field.name.toUpperCase()}`, x + 12, y + 18, 11, C.hudDim);
    text(ctx, hop.phase === 'done' ? `HOP COMPLETE · ${fmt(hop.result.score)}` : 'CAPUNG HOP', x + 12, y + 38, 14, C.hud, 'left', '700');
    rows.forEach(([st, label], i) => {
      const yy = y + 58 + i * lh;
      if (yy > y + h - 40) return;
      const color = st === 'done' ? '#5cff8a' : st === 'miss' ? C.hudAmber : st === 'next' ? '#ffd27a' : C.hudDim;
      text(ctx, `${st === 'done' ? '■' : st === 'next' ? '▶' : st === 'miss' ? '×' : '□'} ${label}`, x + 12, yy, 12, color, 'left', st === 'next' ? '700' : '600');
    });
    const t = hop.phase === 'done' ? hop.result.time : hop.time;
    text(ctx, `TIME ${t.toFixed(1)} S · RINGS ${hop.threaded}/${hop.course.gates.length}`, x + 12, y + h - 28, 13, '#ffd27a', 'left', '700');
    const best = s.best ? `BEST ${fmt(s.best.score)} · ${s.best.time.toFixed(1)} S` : 'BEST —';
    text(ctx, `${best} · ${s.records === 'saved' ? 'SAVED' : 'THIS SESSION ONLY'}`, x + 12, y + h - 10, 11, C.hudDim, 'left', '700');
    return h;
  }

  function minimapPanel(s, x, y, size) {
    if (!minimap) minimap = buildMinimap(size);
    plate(ctx, x - 4, y - 4, size + 8, size + 24);
    ctx.drawImage(minimap, x, y, size, size);
    const k = size / WORLD.size;
    const half = WORLD.size / 2;
    const toMap = (p) => [x + (p.x + half) * k, y + (p.z + half) * k];
    if (s.mode === 'travel') {
      s.travel.places.forEach((p, i) => {
        const [px, py] = toMap(p);
        ctx.fillStyle = p.discovered ? '#5cff8a' : i === s.travel.next ? '#ffc23a' : '#6acbff';
        ctx.beginPath();
        ctx.arc(px, py, 3, 0, Math.PI * 2);
        ctx.fill();
      });
    } else if (s.mode === 'hop') {
      s.hop.course.gates.forEach((g) => {
        const [gx, gy] = toMap(g.centre);
        ctx.fillStyle = g.state === 'next' ? '#ffc23a' : g.state === 'done' ? '#7d9a8c' : '#6acbff';
        ctx.fillRect(gx - 1.5, gy - 1.5, 3, 3);
      });
    } else if (s.mode === 'combat' && s.combat) {
      for (const t of s.combat.liveTargets) {
        const [tx, ty] = toMap(t.pos);
        ctx.fillStyle = '#ff5b4c';
        ctx.fillRect(tx - 2.5, ty - 2.5, 5, 5);
      }
    } else {
      s.world.course.gates.forEach((g) => {
        const [gx, gy] = toMap(g.centre);
        ctx.fillStyle = g.state === 'next' ? '#ffc23a' : g.state === 'done' ? '#7d9a8c' : '#6acbff';
        ctx.fillRect(gx - 2.5, gy - 2.5, 5, 5);
      });
    }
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
    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate(THREE.MathUtils.degToRad(s.flight.heading));
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(4, 5);
    ctx.lineTo(-4, 5);
    ctx.fill();
    ctx.restore();
    text(ctx, s.region, x + size / 2, y + size + 15, 11, C.hudDim, 'center');
  }

  function navCue(s, w, h) {
    if (!s.nav || !s.camera) return;
    if (s.mode === 'combat' && s.missions.current.id === 'intercept') return; // target boxes do this job
    const p = project(s.nav.point, s.camera, w, h);
    const label = `${s.nav.label} ${distText(s.nav.distance)}`;
    const inside = p.front && p.x > 40 && p.x < w - 40 && p.y > 80 && p.y < h - 60;
    if (inside) {
      ctx.save();
      ctx.shadowColor = '#ff7cf2';
      ctx.shadowBlur = 8;
      ctx.strokeStyle = '#ff7cf2';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - 12);
      ctx.lineTo(p.x + 12, p.y);
      ctx.lineTo(p.x, p.y + 12);
      ctx.lineTo(p.x - 12, p.y);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
      ctx.font = `700 12px ${HUD.font}`;
      const lw = ctx.measureText(label).width + 16;
      plate(ctx, p.x - lw / 2, p.y + 16, lw, 19);
      text(ctx, label, p.x, p.y + 30, 12, '#ff9cf5', 'center', '700');
    } else {
      let dx = p.x - w / 2;
      let dy = p.y - h / 2;
      if (!p.front) {
        dx = -dx;
        dy = -dy;
      }
      const a = Math.atan2(dy, dx);
      const ex = w / 2 + Math.cos(a) * (w * 0.3);
      const ey = h / 2 + Math.sin(a) * (h * 0.28);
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
      text(ctx, label, ex, ey + 24, 12, '#ff9cf5', 'center', '700');
    }
  }

  // Combat: a box round every live target in view, the lock ring on the one being locked, and a
  // weapons panel with rounds, heat and missiles.
  function targetBoxes(s, w, h) {
    const cb = s.combat;
    const fpos = s.flight.pos;
    for (const t of cb.targets) {
      if (!t.alive) continue;
      const p = project(t.pos, s.camera, w, h);
      if (!p.front || p.x < 0 || p.x > w || p.y < 0 || p.y > h) continue;
      const dist = Math.hypot(t.pos.x - fpos.x, t.pos.y - fpos.y, t.pos.z - fpos.z);
      const half = Math.max(14, Math.min(60, (t.radius * 2.4 * h) / Math.max(dist, 1)));
      const locking = cb.missile.target === t;
      const color = locking && cb.missile.locked ? C.hudRed : t.hitFlash > 0 ? '#ffffff' : C.hudAmber;
      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = 8;
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      const k = half * 0.45;
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        ctx.beginPath();
        ctx.moveTo(p.x + sx * half, p.y + sy * (half - k));
        ctx.lineTo(p.x + sx * half, p.y + sy * half);
        ctx.lineTo(p.x + sx * (half - k), p.y + sy * half);
        ctx.stroke();
      }
      if (locking) {
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(p.x, p.y, half + 10, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * cb.missile.lock);
        ctx.stroke();
      }
      ctx.restore();
      const hp = t.hp / t.maxHp;
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(p.x - half, p.y + half + 6, half * 2, 5);
      ctx.fillStyle = hp > 0.5 ? '#5cff8a' : hp > 0.25 ? C.hudAmber : C.hudRed;
      ctx.fillRect(p.x - half, p.y + half + 6, half * 2 * hp, 5);
      text(ctx, `${t.name} ${distText(dist)}`, p.x, p.y - half - 8, 12, color, 'center', '700');
      if (locking && cb.missile.locked) glowText(ctx, 'LOCK', p.x, p.y + half + 30, 18, C.hudRed);
    }
  }

  function weaponsPanel(s, cx, y) {
    const cb = s.combat;
    const g = cb.gun;
    const m = cb.missile;
    const w = 340;
    const h = 50;
    const x = cx - w / 2;
    plate(ctx, x, y, w, h, 5, 'rgba(3, 10, 14, 0.8)');
    glowFrame(ctx, x, y, w, h, g.overheated ? C.hudRed : C.hud);
    glowText(ctx, `GUN ${g.rounds}`, x + 14, y + 22, 17, g.rounds === 0 ? C.hudRed : C.hud, 'left');
    text(ctx, 'HEAT', x + 14, y + 41, 10, C.hudDim);
    ctx.fillStyle = 'rgba(255,255,255,0.1)';
    ctx.fillRect(x + 48, y + 33, 104, 9);
    ctx.fillStyle = g.overheated ? C.hudRed : g.heat > 0.7 ? C.hudAmber : C.hud;
    ctx.fillRect(x + 48, y + 33, 104 * g.heat, 9);
    const lockText = m.locked ? 'LOCKED' : m.target ? `LOCK ${Math.round(m.lock * 100)}%` : 'NO LOCK';
    glowText(ctx, `MSL ${m.count}`, x + 186, y + 22, 17, m.count === 0 ? C.hudRed : C.hud, 'left');
    text(ctx, lockText, x + 186, y + 41, 11, m.locked ? C.hudRed : C.hudDim, 'left', '700');
    text(ctx, `KILLS ${cb.kills}/${cb.targets.length}`, x + w - 12, y + 22, 12, '#ffd27a', 'right', '700');
    text(ctx, `HIT ${cb.shots ? Math.round((cb.hits / cb.shots) * 100) : 0}%`, x + w - 12, y + 41, 11, C.hudDim, 'right');
  }

  // A small fixed gunsight in the middle of the frame, along the nose line, in a combat sortie.
  function gunsight(s, w, h) {
    const f = s.flight;
    const ahead = { x: f.pos.x + f.forward.x * 600, y: f.pos.y + f.forward.y * 600, z: f.pos.z + f.forward.z * 600 };
    const p = project(ahead, s.camera, w, h);
    if (!p.front) return;
    ctx.save();
    ctx.shadowColor = HUD.glow;
    ctx.shadowBlur = 6;
    ctx.strokeStyle = C.hud;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 18, 0, Math.PI * 2);
    ctx.moveTo(p.x - 30, p.y);
    ctx.lineTo(p.x - 22, p.y);
    ctx.moveTo(p.x + 22, p.y);
    ctx.lineTo(p.x + 30, p.y);
    ctx.moveTo(p.x, p.y + 22);
    ctx.lineTo(p.x, p.y + 30);
    ctx.stroke();
    ctx.fillStyle = C.hud;
    ctx.fillRect(p.x - 1.5, p.y - 1.5, 3, 3);
    ctx.restore();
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

  // The slim lit strip across the top in the seat: speed, heading, altitude, vertical speed. Smaller
  // than the chase readouts and on a lighter plate, so the windscreen stays the picture.
  function headUpStrip(f, cx, y, walk, area) {
    const cells = [
      ['SPD KT', fmt(f.airspeed * UNITS.KT)],
      ['HDG', `${String(Math.round(f.heading) % 360).padStart(3, '0')}°`],
      ['ALT FT', fmt(f.altitude * UNITS.FT)],
      ['VS FPM', `${f.verticalSpeed >= 0 ? '+' : '−'}${fmt(Math.abs(Math.round((f.verticalSpeed * UNITS.FPM) / 10) * 10))}`],
    ];
    const size = Math.round(HUD.primarySize * 0.56);
    const w = size * 3.6;
    const hh = size * 1.7;
    const x0 = cx - (cells.length * w) / 2;
    plate(ctx, x0 - 6, y, cells.length * w + 12, hh, 6, 'rgba(3, 10, 14, 0.6)');
    glowFrame(ctx, x0 - 6, y, cells.length * w + 12, hh);
    cells.forEach(([k, val], i) => {
      text(ctx, k, x0 + i * w + w / 2, y + 14, 11, C.hudDim, 'center', '700');
      glowText(ctx, val, x0 + i * w + w / 2, y + hh - 10, i === 3 ? size * 0.7 : size);
    });
    if (walk) text(ctx, `WALK · ${(area || '').toUpperCase()} · WASD MOVE · MOUSE LOOK · X CROUCH · C SEAT · AP HOLDING`, cx, y + hh + 20, 12, C.hudAmber, 'center', '700');
    return y + hh;
  }

  // In the seat: throttle, engine, gear, fuel and hull as one compact row at the bottom, so status
  // survives without the chase gauges.
  function statusRow(s, cx, y) {
    const f = s.flight;
    const ro = f.engineReadout();
    const cells = [
      ['THR', `${Math.round(f.throttle * 100)}%`, C.hud],
      [ro.label, `${fmt(ro.value)}${ro.unit}`, C.hud],
      ['GEAR', f.f.fixedGear ? 'FIXED' : f.gear === 0 ? 'DN' : f.gear < 1 ? '···' : 'UP', f.gear === 0 ? '#5cff8a' : f.gear < 1 ? C.hudAmber : C.hudDim],
      ['FUEL', `${Math.round(f.fuel * 100)}%`, f.fuel < 0.15 ? C.hudAmber : C.hud],
      ['HULL', `${Math.round(f.hull)}%`, f.hull < 40 ? C.hudRed : f.hull < 75 ? C.hudAmber : C.hud],
    ];
    if (f.onGround && f.brake) cells.push(['BRAKE', 'SET', C.hudAmber]);
    if (f.stallWarning) cells.push(['STALL', '!', C.hudRed]);
    const cw = 76;
    const x0 = cx - (cells.length * cw) / 2;
    plate(ctx, x0 - 4, y, cells.length * cw + 8, 32, 5, 'rgba(3, 10, 14, 0.6)');
    cells.forEach(([k, v, col], i) => {
      text(ctx, k, x0 + i * cw + cw / 2, y + 12, 9, C.hudDim, 'center', '700');
      text(ctx, v, x0 + i * cw + cw / 2, y + 27, 13, col, 'center', '700');
    });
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
      const combat = s.mode === 'combat' && s.combat;

      const tapeH = Math.min(250, h * 0.34);
      const panelMax = Math.max(120, h * 0.52 - tapeH / 2 - m - 34);
      const panel = s.mode === 'travel' ? travelPanel : s.mode === 'hop' ? hopPanel : missionPanel;
      // Inside, the overlay steps back: the panel, the glass and the combiner carry the flying, so
      // the mission card and the map shrink and dim and the chase tapes give way to one slim strip.
      if (inside) ctx.globalAlpha = 0.82;
      panel(s, m, m, inside ? h * 0.36 : panelMax);
      minimapPanel(s, w - m - (inside ? Math.round(mapSize * 0.72) : mapSize), m, inside ? Math.round(mapSize * 0.72) : mapSize);
      ctx.globalAlpha = 1;
      const fighterSeat = inside && s.view === 'cockpit' && s.spec.category === 'fighter';
      if (combat && !fighterSeat) targetBoxes(s, w, h);

      if (inside) {
        // The fighter's HUD is on the combiner glass; everyone else keeps a slim lit strip on top.
        const below = fighterSeat ? m + 8 : headUpStrip(f, w / 2, m, s.view === 'walk', s.walkArea);
        messages(s, w / 2, below + (s.view === 'walk' ? 36 : 12));
        if (!fighterSeat) navCue(s, w, h);
        statusRow(s, w / 2, h - m - 44);
        if (combat && !fighterSeat) weaponsPanel(s, w / 2, h - m - 104);
      } else {
        const cy = h * 0.52;
        const below = headingTape(f, s.nav, w / 2, m, Math.min(420, w * 0.32));
        const tapeW = HUD.tapeWidth;
        const scale = f.f.speedScale;
        const vr = f.f.rotateSpeed * UNITS.KT;
        const stallKt = Math.sqrt((2 * f.mass * 9.81) / (1.225 * f.f.wingArea * (f.f.CL0 + f.f.CLalpha * f.f.alphaStall))) * UNITS.KT;
        verticalTape(m, cy, tapeW, tapeH, f.airspeed * UNITS.KT, 10 * scale, 2, 'SPD KT', 'left', {
          min0: true,
          color: f.stallWarning ? C.hudRed : C.hud,
          bands: [{ from: 0, to: stallKt, color: 'rgba(255, 91, 76, 0.8)' }, { from: vr - 1, to: vr + 1, color: '#7fe7ff' }, { from: f.f.vne * UNITS.KT, to: f.f.vne * UNITS.KT + 200, color: 'rgba(255, 91, 76, 0.8)' }],
        });
        const altX = w - m - tapeW;
        vsNeedle(altX - 24, cy, tapeH, f.verticalSpeed * UNITS.FPM); // under the altitude box, never through its digits
        verticalTape(altX, cy, tapeW, tapeH, f.altitude * UNITS.FT, 100, 5, 'ALT FT', 'right');
        if (f.agl * UNITS.FT < 2500) {
          plate(ctx, altX - 30, cy + tapeH / 2 + 22, tapeW + 30, 24);
          text(ctx, `AGL ${fmt(f.agl * UNITS.FT)}`, altX - 30 + (tapeW + 30) / 2, cy + tapeH / 2 + 39, 14, f.agl * UNITS.FT < 200 ? C.hudAmber : C.hud, 'center', '700');
        }

        // Lower left: attitude, throttle, engine. Lower right: fuel, hull, G.
        const r = Math.min(HUD.aiRadius, h * 0.085);
        const ay = h - m - r - 22;
        const ax = m + r + 8;
        attitude(f, ax, ay, r);
        const ro = f.engineReadout();
        const barH = r * 2 - 30;
        bar(ax + r + 18, ay - r, 40, barH, f.throttle, 'THR', `${Math.round(f.throttle * 100)}%`, C.hud);
        bar(ax + r + 64, ay - r, 46, barH, ro.frac, ro.label, `${fmt(ro.value)}${ro.unit}`, C.hud);
        const rx = w - m - 140;
        bar(rx, ay - r, 40, barH, f.fuel, 'FUEL', `${Math.round(f.fuel * 100)}%`, f.fuel < 0.15 ? C.hudAmber : C.hud);
        bar(rx + 46, ay - r, 44, barH, f.hull / 100, 'HULL', `${Math.round(f.hull)}%`, f.hull < 40 ? C.hudRed : f.hull < 75 ? C.hudAmber : C.hud);
        plate(ctx, rx + 96, ay - r, 44, 42);
        text(ctx, 'G', rx + 118, ay - r + 14, 10, C.hudDim, 'center');
        text(ctx, f.gLoad.toFixed(1), rx + 118, ay - r + 33, 15, f.gLoad > f.f.gLimit * 0.9 ? C.hudRed : C.hud, 'center', '700');

        annunciators(annunciatorList(f, s.time), w / 2, h - m - 40);
        if (combat) {
          gunsight(s, w, h);
          weaponsPanel(s, w / 2, h - m - 100);
        }
        messages(s, w / 2, below + 10);
        navCue(s, w, h);
        // A compact right-side heading-up scope, clear of the altitude/VSI tape and lower status
        // bars. The fighter seat already has the same scope physically on its right MFD.
        const radarSize = Math.round(Math.min(174, h * 0.235));
        drawRadarScope(ctx, { x: w - m - HUD.tapeWidth - radarSize - 58, y: h - m - radarSize - 42, size: radarSize }, {
          flight: f, combat: combat || null, nav: combat ? null : s.nav, rangeNm: s.radarRangeNm,
        });
      }

      // One line of what the keys do in this view, so nothing has to be remembered.
      const gearKey = f.f.fixedGear ? '' : ' · G GEAR';
      const hint = {
        walk: '',
        cockpit: `COCKPIT · DRAG LOOK · V CENTRE · I ${s.inspect ? 'BACK' : 'PANEL'} · C ${s.spec.cockpit.walk ? 'STAND UP' : 'CHASE'} · Y RADAR RANGE · SHIFT/CTRL THROTTLE${gearKey}${combat ? ' · SPACE GUN · F MSL' : ''} · H HELP`,
        chase: `CHASE · DRAG ${s.orbiting ? 'ORBIT · V CENTRE' : 'TO ORBIT'} · C COCKPIT · Y RADAR RANGE · SHIFT/CTRL THROTTLE${gearKey}${combat ? ' · SPACE GUN · F MISSILE' : ''}${s.mode === 'hop' ? ' · R RETRY' : ' · T CAPUNG HOP'} · H HELP`,
      }[s.view] ?? `${s.view.toUpperCase()} · H HELP`;
      if (hint) text(ctx, `${hint}${s.muted ? ' · MUTED' : ''}`, w / 2, h - 6, 10, C.hudDim, 'center');
      if (s.paused) {
        plate(ctx, w / 2 - 90, h / 2 - 24, 180, 40);
        text(ctx, 'PAUSED · P', w / 2, h / 2 + 3, 18, C.hudAmber, 'center', '700');
      }
      if (s.help) {
        const lines = [
          'FLY   W/S ↑/↓ pitch · A/D ←/→ roll · Q/E yaw',
          '      SHIFT/CTRL (+/−) throttle · G gear · B parking brake',
          '      SPACE brake on the ground' + (combat ? ' · gun in the air · F missile' : ''),
          'LOOK  drag the mouse (any button) · V or double-click centres',
          '      I leans in to read the panel · the head leans on a shoulder check',
          'VIEW  C chase → cockpit → walk (airliners, parked or high)',
          'WALK  WASD move · mouse look · X crouch · C back to the seat',
          '      the autopilot holds wings level and altitude meanwhile',
          'GAME  Y radar range · R restart · T Capung hop · ESC hangar · P pause · M mute',
        ];
        plate(ctx, w / 2 - 290, h / 2 - 130, 580, lines.length * 22 + 24);
        lines.forEach((l, i) => text(ctx, l, w / 2 - 270, h / 2 - 102 + i * 22, 13, C.hud));
      }
    },
  };
}
