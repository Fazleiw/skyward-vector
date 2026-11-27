// Travel: free flight with no mission clock. The archipelago and the coast hold a list of named
// places (core/config.js TRAVEL, resolved to x/z by core/world.js); flying within a place's radius
// discovers it, and a discovered place stays discovered for the whole session, across restarts and
// aircraft changes, because the state object is created once and only ever handed back in. The next
// place is the nearest one still undiscovered, chosen when the previous one is found, so the
// target does not jump about while the pilot is flying toward it.
import { bearingDeg } from './vec.js';

export function createTravel(sites) {
  return {
    places: sites.map((s) => ({ ...s, discovered: false, discoveredAt: null })),
    next: -1,
    found: 0,
    flown: 0, // metres flown in travel mode this session
    events: [],
  };
}

// Pick the nearest undiscovered place to a position; -1 when every place is found.
export function chooseNext(travel, pos) {
  let best = -1;
  let bestD = Infinity;
  travel.places.forEach((p, i) => {
    if (p.discovered) return;
    const d = Math.hypot(p.x - pos.x, p.z - pos.z);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  travel.next = best;
  return best;
}

// One step of travel: discover any place within reach, keep the next target fresh, count distance.
export function updateTravel(travel, pos, dt, speed, time) {
  travel.flown += speed * dt;
  for (const p of travel.places) {
    if (p.discovered) continue;
    if (Math.hypot(p.x - pos.x, p.z - pos.z) <= p.radius) {
      p.discovered = true;
      p.discoveredAt = time;
      travel.found++;
      travel.events.push({ type: 'discovered', place: p, found: travel.found, total: travel.places.length });
    }
  }
  if (travel.next < 0 || travel.places[travel.next].discovered) chooseNext(travel, pos);
}

// The navigation target in the same shape missions use: point, label, distance and bearing.
export function travelTarget(travel, pos, groundHeight) {
  if (travel.next < 0) return null;
  const p = travel.places[travel.next];
  const point = { x: p.x, y: groundHeight(p.x, p.z) + 120, z: p.z };
  return {
    point,
    label: p.name.toUpperCase(),
    distance: Math.hypot(p.x - pos.x, p.z - pos.z),
    bearing: bearingDeg(pos, p),
  };
}

export function drainTravelEvents(travel) {
  const out = travel.events.slice();
  travel.events.length = 0;
  return out;
}
