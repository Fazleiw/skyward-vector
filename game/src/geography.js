// Where things are. The mainland coastline, and the airfields and cities resolved from their
// "metres inland of the coast" placement into world coordinates and runway frames. Terrain,
// airports, cities, gates and missions all ask this module, so they always agree.
import { CITIES, FIELDS, WORLD } from './config.js';

// The mainland's smooth coastline: z of the waterline at a given x.
export function coastZ(x) {
  const m = WORLD.mainland;
  let z = m.coastBase;
  for (const [amp, wave, phase] of m.coastWaves) z += amp * Math.sin(x / wave + phase);
  return z;
}

// Runway frame: along is metres toward the runway heading from its centre, across is metres to
// the right of the centreline. Threshold 1 (landing in the heading direction) is at along = -L/2.
export function createRunwayFrame(r) {
  const dirX = Math.sin(r.heading);
  const dirZ = -Math.cos(r.heading);
  return {
    ...r,
    dirX,
    dirZ,
    halfLength: r.length / 2,
    halfWidth: r.width / 2,
    toLocal(x, z) {
      const dx = x - r.x;
      const dz = z - r.z;
      return { along: dx * dirX + dz * dirZ, across: dx * -dirZ + dz * dirX };
    },
    toWorld(along, across) {
      return { x: r.x + dirX * along - dirZ * across, z: r.z + dirZ * along + dirX * across };
    },
    contains(x, z, margin = 0) {
      const l = this.toLocal(x, z);
      return Math.abs(l.across) <= r.width / 2 + margin && Math.abs(l.along) <= r.length / 2 + margin;
    },
  };
}

// Runway designators from the heading: 90 degrees -> "09" and "27".
export function runwayNumbers(heading) {
  const deg = ((heading * 180) / Math.PI + 360) % 360;
  const a = Math.round(deg / 10) % 36 || 36;
  const b = ((a + 17) % 36) + 1;
  const pad = (n) => String(n).padStart(2, '0');
  return [pad(a), pad(b)];
}

function resolvePoint(p) {
  return p.inland === undefined ? { x: p.x, z: p.z } : { x: p.x, z: coastZ(p.x) + p.inland };
}

// How far the terminal side of a field reaches across from the main runway's edge; the terrain
// is flattened that far so aprons and terminals sit on level ground.
const APRON_SIDE = { strip: 60, regional: 330, international: 470 };

export const AIRFIELDS = FIELDS.map((f) => ({
  ...f,
  runways: f.runways.map((r, i) => {
    const at = resolvePoint(r);
    const apronSide = i === 0 ? APRON_SIDE[f.style] : 0;
    return createRunwayFrame({ ...r, x: at.x, z: at.z, numbers: runwayNumbers(r.heading), apronSide });
  }),
}));

export const CITY_SITES = CITIES.map((c) => {
  const at = resolvePoint(c);
  return {
    ...c,
    x: at.x,
    z: at.z,
    river: c.river ? c.river.map(([x, inland]) => ({ x, z: coastZ(x) + inland })) : null,
  };
});

export function airfieldById(id) {
  return AIRFIELDS.find((f) => f.id === id) || AIRFIELDS[0];
}

// The runway any field launches from and recovers to is its first, longest runway.
export function mainRunway(field) {
  return field.runways[0];
}

// Is this point inside a runway's protected area (pavement, overrun, or the first part of an approach)?
export function inRunwayProtection(x, z, margin = 120, approach = 1500, funnel = 160) {
  for (const f of AIRFIELDS) {
    for (const r of f.runways) {
      const l = r.toLocal(x, z);
      if (Math.abs(l.across) <= r.halfWidth + margin && Math.abs(l.along) <= r.halfLength + margin) return true;
      const beyond = Math.abs(l.along) - r.halfLength;
      if (beyond > 0 && beyond < approach && Math.abs(l.across) < funnel + beyond * 0.08) return true;
    }
  }
  return false;
}

// Distance from a point to a polyline of {x, z} points.
export function distanceToPolyline(x, z, line) {
  let best = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i];
    const b = line[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)));
    best = Math.min(best, Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t)));
  }
  return best;
}
