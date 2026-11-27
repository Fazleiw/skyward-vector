// Where a standing pilot may be. An airframe's walk boxes (config: deck, doorway, cabin aisle) are
// floor plans laid end to end along the fuselage, each with the eye height of a person standing in
// it, and each overlapping the next by a few centimetres. Inside an overlap the allowed width tapers
// from one box to the other, so walking straight aft from anywhere on a wide deck slides the walker
// into the narrow doorway and on into the aisle instead of stopping at the wall, and walking forward
// widens back out. Pure core: plain numbers in, plain numbers out.

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// The boxes in fuselage order (nose first), as plain { x0, x1, z0, z1, eye }.
export function walkPlan(boxes) {
  return (boxes || []).map((b, i) => ({ i, x0: b.min[0], x1: b.max[0], z0: b.min[2], z1: b.max[2], eye: b.max[1] })).sort((a, b) => a.z0 - b.z0);
}

// Clamp a model-space plan position into the walkable plan. Returns the clamped x and z, the index
// of the box (in config order) that holds the walker, and the standing eye height there.
export function clampWalk(plan, x, z) {
  if (!plan.length) return { x, z, area: 0, eye: 0 };
  z = clamp(z, plan[0].z0, Math.max(...plan.map((b) => b.z1)));
  for (let k = 0; k < plan.length; k++) {
    const b = plan[k];
    const n = plan[k + 1];
    if (n && z >= n.z0 && z <= b.z1) {
      // The overlap between this box and the next: taper the width across it.
      const t = b.z1 > n.z0 ? (z - n.z0) / (b.z1 - n.z0) : 1;
      return { x: clamp(x, lerp(b.x0, n.x0, t), lerp(b.x1, n.x1, t)), z, area: t < 0.5 ? b.i : n.i, eye: lerp(b.eye, n.eye, t) };
    }
    if (z >= b.z0 && z <= b.z1) return { x: clamp(x, b.x0, b.x1), z, area: b.i, eye: b.eye };
  }
  // A gap between two boxes that do not overlap: step into the nearer one.
  let best = plan[0];
  let bestD = Infinity;
  for (const b of plan) {
    const d = Math.min(Math.abs(z - b.z0), Math.abs(z - b.z1));
    if (d < bestD) {
      bestD = d;
      best = b;
    }
  }
  return { x: clamp(x, best.x0, best.x1), z: clamp(z, best.z0, best.z1), area: best.i, eye: best.eye };
}

// Where the pilot stands up: mid-deck, on the seat side but inside the aisle's width, so a straight
// walk aft goes all the way down the cabin.
export function standingStart(plan, configBoxes) {
  const deck = configBoxes[0];
  const aisle = plan.reduce((a, b) => (b.x1 - b.x0 < a.x1 - a.x0 ? b : a), plan[0]);
  const side = Math.sign(deck.min[0] * 0.2) || 0;
  const x = (aisle.x0 + aisle.x1) / 2 + side * (aisle.x1 - aisle.x0) * 0.25;
  return { x, z: (deck.min[2] + deck.max[2]) / 2, eye: deck.max[1] };
}
