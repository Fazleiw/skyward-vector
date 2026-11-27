// Heading-up game scope maths and painter, shared by the fighter's physical MFD and chase HUD.
// Contacts are real core objects supplied by the caller; this module never invents blips.
export const RADAR_RANGES_NM = Object.freeze([2, 5, 10, 20]);
export const METRES_PER_NM = 1852;

export function projectRadarPoint(ownship, point, rangeNm) {
  const dx = point.x - ownship.pos.x;
  const dz = point.z - ownship.pos.z;
  const heading = ownship.heading * Math.PI / 180;
  const right = dx * Math.cos(heading) + dz * Math.sin(heading);
  const ahead = dx * Math.sin(heading) - dz * Math.cos(heading);
  const distance = Math.hypot(dx, dz);
  const range = rangeNm * METRES_PER_NM;
  return { right: right / range, ahead: ahead / range, distance, behind: ahead < 0, inRange: distance <= range };
}

export function radarContacts(combat) {
  if (!combat) return [];
  return combat.targets.filter((target) => target.kind === 'drone' && target.alive).map((target) => ({
    id: target.id, point: target.pos, selected: combat.missile.target === target,
  }));
}

export function drawRadarScope(ctx, box, { flight, combat = null, nav = null, rangeNm = 5 }) {
  const { x, y, size } = box;
  const cx = x + size / 2;
  const cy = y + size * 0.79;
  const radius = size * 0.36;
  ctx.save();
  ctx.fillStyle = 'rgba(2, 9, 7, 0.94)';
  ctx.fillRect(x, y, size, size);
  ctx.beginPath();
  ctx.rect(x, y, size, size);
  ctx.clip();
  ctx.strokeStyle = '#285f45';
  ctx.lineWidth = Math.max(1, size / 180);
  for (const part of [1 / 3, 2 / 3, 1]) {
    ctx.beginPath();
    ctx.arc(cx, cy, radius * part, Math.PI, Math.PI * 2);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx, cy - radius);
  ctx.moveTo(cx - radius, cy);
  ctx.lineTo(cx + radius, cy);
  ctx.stroke();

  let plotted = 0;
  const plot = (point, color, selected = false, waypoint = false) => {
    const p = projectRadarPoint(flight, point, rangeNm);
    if (!p.inRange || p.behind) return false;
    const px = cx + p.right * radius;
    const py = cy - p.ahead * radius;
    if (px < x + 5 || px > x + size - 5 || py < y + 24 || py > cy + 3) return false;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = selected ? 2.5 : 1.5;
    const r = selected ? size * 0.035 : size * 0.025;
    ctx.beginPath();
    if (waypoint) ctx.rect(px - r, py - r, r * 2, r * 2);
    else {
      ctx.moveTo(px, py - r); ctx.lineTo(px + r, py); ctx.lineTo(px, py + r); ctx.lineTo(px - r, py); ctx.closePath();
    }
    selected ? ctx.stroke() : ctx.fill();
    if (selected) {
      ctx.beginPath(); ctx.arc(px, py, r * 1.8, 0, Math.PI * 2); ctx.stroke();
    }
    plotted++;
    return true;
  };

  const contacts = radarContacts(combat);
  for (const contact of contacts) plot(contact.point, contact.selected ? '#ffffff' : '#ffbf4a', contact.selected);
  if (!combat && nav?.point) plot(nav.point, '#ff5cf0', false, true);

  ctx.fillStyle = '#7dffb0';
  ctx.beginPath();
  ctx.moveTo(cx, cy - size * 0.04); ctx.lineTo(cx + size * 0.025, cy + size * 0.025); ctx.lineTo(cx - size * 0.025, cy + size * 0.025); ctx.closePath();
  ctx.fill();
  ctx.font = `700 ${Math.max(10, Math.round(size * 0.058))}px monospace`;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#7dffb0';
  ctx.fillText(`RNG ${rangeNm} NM`, x + 7, y + 16);
  ctx.textAlign = 'right';
  ctx.fillText('Y RANGE', x + size - 7, y + 16);
  if (!plotted) {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#6fa58a';
    ctx.fillText(combat ? (contacts.length ? 'CONTACTS AFT / OFF RANGE' : 'NO LIVE CONTACTS') : nav ? 'WAYPOINT AFT / OFF RANGE' : 'NO WAYPOINT', cx, y + size * 0.48);
  }
  ctx.restore();
  return plotted;
}
