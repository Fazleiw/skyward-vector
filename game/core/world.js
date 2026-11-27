// The world as numbers. Where things are (the mainland coastline, the airfields and cities resolved
// from "metres inland of the coast" into world coordinates and runway frames, landmark and travel
// sites), the one analytic heightfield for the whole 24 km world (archipelago, spine, crater,
// mainland coast and volcanoes, Jakarta's river, the port pier, the shipyard quay, flattened cities,
// Denpasar's terraces and every runway pad), and the ground the simulation stands on: a coarse
// 75 m grid with a fine 18.75 m patch around the active field. heightAt() interpolates exactly the
// triangles render/terrain.js draws from these grids, so wheels, camera, AGL and gate clearance all
// agree with what is on screen. createWorldModel() is what flight, missions, combat and travel ask.
import { CITIES, FIELDS, RUNWAY, SEED, SORTIES, TRAVEL, WORLD } from './config.js';
import { createCourse } from './course.js';
import { clamp, createNoise, lerp, smoothstep } from './noise.js';
import { Vec3 } from './vec.js';

// --- geography --------------------------------------------------------------------------------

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

// Runway designators from the heading: 270 degrees -> "27" and "09".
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

// Where a city's configured landmark stands, in world x/z.
export function landmarkSite(city, name) {
  const l = city[name];
  return l ? { x: city.x + l.dx, z: city.z + l.dz } : null;
}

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

// Signed distance across the spine's axis, positive on the north side.
export function spineSide(x, z) {
  const s = WORLD.spine;
  const dx = s.bx - s.ax;
  const dz = s.bz - s.az;
  return -(dx * (z - s.az) - dz * (x - s.ax)) / Math.hypot(dx, dz);
}

// The travel places resolved to world x/z.
export function travelSites() {
  return TRAVEL.waypoints.map((w) => {
    let at;
    if (w.city) at = landmarkSite(CITY_SITES.find((c) => c.id === w.city), w.landmark);
    else at = resolvePoint(w);
    return { id: w.id, name: w.name, x: at.x, z: at.z, radius: w.radius || TRAVEL.radius };
  });
}

// --- the analytic heightfield -----------------------------------------------------------------

export function createHeightSampler(seed = SEED) {
  const noise = createNoise(seed);
  const detail = createNoise(seed * 7 + 3);
  const runways = AIRFIELDS.flatMap((f) => f.runways);
  const cityById = Object.fromEntries(CITY_SITES.map((c) => [c.id, c]));
  const out = { h: 0, crater: 0, pad: 0, urban: 0, paddy: 0, mainland: 0 };

  function coast(L, beach) {
    if (L <= 0) return lerp(WORLD.shelfDepth, WORLD.seabed, smoothstep(0, 0.2, -L));
    return lerp(WORLD.shelfDepth, 3.2, smoothstep(0, 1, L / beach));
  }

  function islandHeight(L, height, rough, x, z) {
    const beach = WORLD.beachWidth;
    if (L < beach) return coast(L, beach);
    const k = (L - beach) / (1 - beach);
    const hills = Math.pow(k, 1.1) * height * (0.75 + 0.5 * noise.fbm(x * 0.0016 + 5, z * 0.0016 - 3, 4));
    const crags = noise.ridged(x * 0.0042, z * 0.0042, 4) * 55 * rough * smoothstep(0, 0.35, k);
    return 3.2 + hills + crags;
  }

  function mainlandHeight(x, z) {
    const m = WORLD.mainland;
    const inland = z - coastZ(x) + noise.fbm(x * 0.0011 + 70, z * 0.0011, 3) * 140;
    let L = inland / 1400 + noise.fbm(x * 0.004, z * 0.004, 3) * 0.04;
    L -= smoothstep(m.edgeTaper, m.edgeTaper + 900, Math.abs(x)) * 3;
    if (L < WORLD.beachWidth) return { h: coast(L, WORLD.beachWidth), L };
    const d = Math.max(inland, 0);
    let h = 3.2 + m.plainHeight * smoothstep(0, m.plainDepth, d) * (0.6 + 0.8 * noise.fbm(x * 0.0009, z * 0.0009 + 9, 3));
    const hills = smoothstep(m.plainDepth, m.plainDepth + 2600, d);
    h += hills * m.hillHeight * (0.45 + 0.9 * detail.ridged(x * 0.0011, z * 0.0011, 5));
    for (const v of m.volcanoes) {
      const r = Math.hypot(x - v.x, z - v.z);
      if (r < v.radius) h += v.peak * Math.pow(1 - r / v.radius, 1.8);
    }
    h *= smoothstep(-0.05, 0.6, L - WORLD.beachWidth) * 0.9 + 0.1;
    return { h: Math.max(h, 3.2), L };
  }

  // Height and surface weights at one point. Returns a shared object: copy what you keep.
  function sample(x, z) {
    // Archipelago islands, coordinates warped so coastlines wander.
    const wx = x + noise.fbm(x * 0.0008, z * 0.0008, 4) * 240;
    const wz = z + noise.fbm(x * 0.0008 + 31.7, z * 0.0008 - 12.4, 4) * 240;
    const jitter = noise.fbm(x * 0.004, z * 0.004, 3) * 0.04;
    let h = WORLD.seabed;
    let calderL = -1;
    WORLD.islands.forEach((isl, i) => {
      const L = 1 - Math.hypot((wx - isl.x) / isl.rx, (wz - isl.z) / isl.rz) + jitter;
      if (i === 0) calderL = L;
      if (L > -0.3) h = Math.max(h, islandHeight(L, isl.height, isl.rough, x, z));
    });

    // The northern spine, with its saddle.
    const s = WORLD.spine;
    const sx = s.bx - s.ax;
    const sz = s.bz - s.az;
    const t = clamp(((wx - s.ax) * sx + (wz - s.az) * sz) / (sx * sx + sz * sz), 0, 1);
    const Ls = 1 - Math.hypot(wx - (s.ax + sx * t), wz - (s.az + sz * t)) / s.width + jitter;
    if (Ls > -0.3) {
      const saddle = 1 - (1 - s.saddleHeight / s.height) * Math.exp(-(((x - s.saddleX) / s.saddleWidth) ** 2));
      const taper = smoothstep(0, 0.12, t) * smoothstep(1, 0.88, t);
      const beach = WORLD.beachWidth;
      if (Ls < beach) h = Math.max(h, coast(Ls, beach));
      else {
        const k = (Ls - beach) / (1 - beach);
        const body = Math.pow(k, 1.35) * s.height * saddle * (0.35 + 0.65 * taper) * (0.82 + 0.36 * noise.fbm(x * 0.002 - 8, z * 0.002, 4));
        h = Math.max(h, 3.2 + body + detail.ridged(x * 0.005, z * 0.005, 5) * 75 * saddle * smoothstep(0, 0.3, k));
      }
    }

    // The Calder volcano with its bowl.
    const c = WORLD.crater;
    const cd = Math.hypot(x - c.x, z - c.z);
    let crater = 0;
    if (cd < c.coneRadius) {
      const onLand = smoothstep(-0.05, 0.25, calderL);
      h += c.peak * Math.pow(1 - cd / c.coneRadius, 1.7) * onLand;
      if (cd < c.rimRadius) h -= c.depth * Math.pow(1 - (cd / c.rimRadius) ** 2, 0.8) * onLand;
      h += 16 * Math.exp(-(((cd - c.rimRadius) / 38) ** 2)) * onLand;
      crater = (1 - smoothstep(c.rimRadius * 0.9, c.coneRadius * 0.7, cd)) * onLand;
    }

    // The mainland.
    let mainland = 0;
    if (z > 2600) {
      const ml = mainlandHeight(x, z);
      if (ml.h > h) h = ml.h;
      mainland = smoothstep(-0.1, 0.1, ml.L);
    }

    // Cities: flatten the plain, carve the river, build out the port and the shipyard quay.
    let urban = 0;
    let paddy = 0;
    for (const cfg of CITIES) {
      const city = cityById[cfg.id];
      const d = Math.hypot(x - city.x, z - city.z);
      if (d > city.radius * 1.9) continue;
      const w = 1 - smoothstep(city.radius * 0.8, city.radius * 1.15, d);
      if (h > 2.5 && w > 0) {
        h = lerp(h, city.elevation, w);
        urban = Math.max(urban, w);
      }
      if (cfg.port) {
        const cz = coastZ(cfg.port.x);
        const ex = Math.max(Math.abs(x - cfg.port.x) - cfg.port.width / 2, 0);
        const ez = Math.max(cz - cfg.port.reach - z, z - (cz + 200), 0);
        const pier = 1 - smoothstep(0, 30, Math.hypot(ex, ez));
        h = lerp(h, 3.5, pier);
        urban = Math.max(urban, pier);
      }
      if (cfg.shipyard) {
        const cz = coastZ(cfg.shipyard.x);
        const ex = Math.max(Math.abs(x - cfg.shipyard.x) - cfg.shipyard.width / 2, 0);
        const ez = Math.max(cz - 160 - z, z - (cz + 300), 0);
        const quay = 1 - smoothstep(0, 25, Math.hypot(ex, ez));
        h = lerp(h, 3.5, quay);
      }
      if (city.river) {
        const rd = distanceToPolyline(x, z, city.river);
        if (rd < 130) h = lerp(-5, h, smoothstep(55, 120, rd));
      }
      if (cfg.terraces) {
        const tz = coastZ(cfg.terraces.x) + cfg.terraces.inland;
        const td = Math.hypot(x - cfg.terraces.x, z - tz);
        if (td < cfg.terraces.radius) {
          const wt = 1 - smoothstep(cfg.terraces.radius * 0.6, cfg.terraces.radius, td);
          const lift = 40 + 160 * (1 - td / cfg.terraces.radius);
          const base = Math.max(h, lift + noise.fbm(x * 0.002, z * 0.002, 3) * 40);
          const stepped = Math.round(base / 9) * 9 + (base % 9) * 0.15;
          h = lerp(h, stepped, wt);
          paddy = wt;
        }
      }
    }

    // Runway pads.
    let pad = 0;
    for (const r of runways) {
      const l = r.toLocal(x, z);
      const lo = -r.halfWidth - RUNWAY.flattenCore;
      const hi = r.halfWidth + RUNWAY.flattenCore + r.apronSide;
      const ex = Math.max(lo - l.across, l.across - hi, 0);
      const ez = Math.max(Math.abs(l.along) - r.halfLength - RUNWAY.flattenCore, 0);
      const dd = Math.hypot(ex, ez);
      if (dd > RUNWAY.flattenMargin) continue;
      const w = 1 - smoothstep(0, RUNWAY.flattenMargin, dd);
      h = lerp(h, r.elevation, w);
      pad = Math.max(pad, w);
    }

    out.h = h;
    out.crater = crater * (1 - pad);
    out.pad = pad;
    out.urban = urban * (1 - pad);
    out.paddy = paddy;
    out.mainland = mainland;
    return out;
  }

  return { sample, noise, detail };
}

// --- sampled grids ----------------------------------------------------------------------------

// One grid of samples over a square: heights plus the weights the colouring needs.
export function sampleLevel(sampler, cx, cz, size, N) {
  const stride = N + 1;
  const cell = size / N;
  const x0 = cx - size / 2;
  const z0 = cz - size / 2;
  const level = {
    cx, cz, size, N, stride, cell, x0, z0,
    heights: new Float32Array(stride * stride),
    crater: new Float32Array(stride * stride),
    pad: new Float32Array(stride * stride),
    urban: new Float32Array(stride * stride),
    paddy: new Float32Array(stride * stride),
    mainland: new Float32Array(stride * stride),
  };
  for (let iz = 0; iz <= N; iz++) {
    for (let ix = 0; ix <= N; ix++) {
      const s = sampler.sample(x0 + ix * cell, z0 + iz * cell);
      const i = iz * stride + ix;
      level.heights[i] = s.h;
      level.crater[i] = s.crater;
      level.pad[i] = s.pad;
      level.urban[i] = s.urban;
      level.paddy[i] = s.paddy;
      level.mainland[i] = s.mainland;
    }
  }
  return level;
}

// Height on a level's drawn triangles. Cells split along the 00-11 diagonal, like the mesh.
export function levelHeight(level, x, z) {
  const gx = (x - level.x0) / level.cell;
  const gz = (z - level.z0) / level.cell;
  const N = level.N;
  if (gx < 0 || gz < 0 || gx > N || gz > N) return WORLD.seabed;
  const ix = Math.min(Math.floor(gx), N - 1);
  const iz = Math.min(Math.floor(gz), N - 1);
  const u = gx - ix;
  const v = gz - iz;
  const H = level.heights;
  const i00 = iz * level.stride + ix;
  const h00 = H[i00];
  const h10 = H[i00 + 1];
  const h01 = H[i00 + level.stride];
  const h11 = H[i00 + level.stride + 1];
  if (u >= v) return h00 + (h10 - h00) * u + (h11 - h10) * v;
  return h00 + (h11 - h01) * u + (h01 - h00) * v;
}

// Slope magnitude at a grid vertex, from central differences.
export function levelSlope(level, ix, iz) {
  const N = level.N;
  const H = level.heights;
  const s = level.stride;
  const a = H[iz * s + Math.max(ix - 1, 0)];
  const b = H[iz * s + Math.min(ix + 1, N)];
  const c = H[Math.max(iz - 1, 0) * s + ix];
  const d = H[Math.min(iz + 1, N) * s + ix];
  return Math.hypot((b - a) / (2 * level.cell), (d - c) / (2 * level.cell));
}

// The ground: a coarse grid over the whole world and a fine patch that follows the active field.
export function createGround(sampler, centre) {
  const coarse = sampleLevel(sampler, 0, 0, WORLD.size, WORLD.grid);
  const ground = {
    coarse,
    fine: null,
    revision: 0, // bumps whenever the fine patch moves

    // Move the fine patch: snap it to coarse grid lines, resample, pin its rim to the coarse surface.
    setPatch(x, z) {
      const cc = coarse.cell;
      const half = WORLD.patchSize / 2;
      const cx = clamp(Math.round(x / cc) * cc, -WORLD.size / 2 + half, WORLD.size / 2 - half);
      const cz = clamp(Math.round(z / cc) * cc, -WORLD.size / 2 + half, WORLD.size / 2 - half);
      if (ground.fine && ground.fine.cx === cx && ground.fine.cz === cz) return false;
      const fine = sampleLevel(sampler, cx, cz, WORLD.patchSize, WORLD.patchGrid);
      const N = fine.N;
      for (let k = 0; k <= N; k++) {
        for (const [ix, iz] of [[k, 0], [k, N], [0, k], [N, k]]) {
          fine.heights[iz * fine.stride + ix] = levelHeight(coarse, fine.x0 + ix * fine.cell, fine.z0 + iz * fine.cell);
        }
      }
      ground.fine = fine;
      ground.revision++;
      return true;
    },

    inPatch(x, z) {
      const f = ground.fine;
      return !!f && x > f.x0 && x < f.x0 + f.size && z > f.z0 && z < f.z0 + f.size;
    },

    heightAt(x, z) {
      return ground.inPatch(x, z) ? levelHeight(ground.fine, x, z) : levelHeight(coarse, x, z);
    },

    // Weights for decoration at a point (forest, city edges), straight from the sampler.
    weightsAt: (x, z) => ({ ...sampler.sample(x, z) }),

    slopeAt(x, z) {
      const d = 6;
      const h = ground.heightAt;
      return Math.hypot((h(x + d, z) - h(x - d, z)) / (2 * d), (h(x, z + d) - h(x, z - d)) / (2 * d));
    },
  };
  ground.setPatch(centre.x, centre.z);
  return ground;
}

// --- the world the simulation asks --------------------------------------------------------------

export function createWorldModel(fieldId, seed = SEED) {
  let field = airfieldById(fieldId);
  const sampler = createHeightSampler(seed);
  const ground = createGround(sampler, mainRunway(field));
  const heightAt = ground.heightAt;
  const course = createCourse(heightAt);
  const allRunways = AIRFIELDS.flatMap((f) => f.runways);

  return {
    sampler,
    ground,
    course,
    heightAt,
    spineSide,
    // What a wheel or the camera would rest on: terrain, or the sea surface over water.
    groundHeight(x, z) {
      return Math.max(heightAt(x, z), WORLD.seaLevel);
    },
    surfaceAt(x, z) {
      for (const r of allRunways) if (r.contains(x, z)) return 'runway';
      if (heightAt(x, z) < WORLD.seaLevel + 0.05) return 'water';
      return 'ground';
    },
    runwayAt(x, z) {
      return allRunways.find((r) => r.contains(x, z)) || null;
    },
    get field() {
      return field;
    },
    get runway() {
      return mainRunway(field);
    },
    get sortie() {
      return SORTIES[field.sortie];
    },
    // Make a field active: fine ground around it, and its sortie's gates sized to the aircraft.
    setActiveField(id, span) {
      field = airfieldById(id);
      const rw = mainRunway(field);
      ground.setPatch(rw.x, rw.z);
      const out = rw.toWorld(rw.halfLength + 2500, 0);
      course.build(SORTIES[field.sortie], rw, span, new Vec3(out.x, rw.elevation + 400, out.z));
    },
  };
}
