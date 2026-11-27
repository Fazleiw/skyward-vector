// The gate course of the active sortie, as data: where each ring sits, which way it faces, how big
// it is and whether it is still to come, next or flown. Each ring sits clear of the ground beneath
// it (the crater gate floats above the rim, a terrain gate a set height above the hills), is sized
// to the aircraft flying it, and faces along the course toward the next ring; the last one faces
// the final-approach fix of the field's main runway. crossed() tests a flight segment.
// render/gates.js draws whatever this holds; nothing here knows about meshes.
import { RUNWAY, WORLD } from './config.js';
import { Vec3 } from './vec.js';

// Highest ground under a disc, so a ring is never parked inside a hill.
export function groundUnder(heightAt, x, z, radius) {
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
  return new Vec3(p.x, y, p.z);
}

export function createCourse(heightAt) {
  const course = {
    gates: [],
    fix: new Vec3(),
    radius: 42,
    revision: 0, // bumps on every build, so a renderer knows to rebuild its rings

    // Lay out the rings for a sortie flown from a runway, sized for an aircraft of the given span.
    build(sortie, runway, span, departurePoint) {
      const R = Math.max(42, span * 0.85 + 14);
      course.radius = R;
      course.fix = finalApproachFix(runway, sortie.finalDistance, heightAt);
      const centres = sortie.gates.map((g) => {
        let y;
        if (g.overCrater) y = groundUnder(heightAt, g.x, g.z, WORLD.crater.rimRadius + 20) + WORLD.craterPassHeight + R * 0.5;
        else if (g.overTerrain) y = groundUnder(heightAt, g.x, g.z, R * 2) + g.overTerrain + R;
        else y = Math.max(g.alt, groundUnder(heightAt, g.x, g.z, R * 1.5) + WORLD.gateMinClearance + R);
        return new Vec3(g.x, y, g.z);
      });
      course.gates = centres.map((centre, i) => {
        const prev = i === 0 ? departurePoint : centres[i - 1];
        const next = i === centres.length - 1 ? course.fix : centres[i + 1];
        const out = next.clone().sub(centre).normalize();
        const into = centre.clone().sub(prev).normalize();
        const normal = out.addScaled(into, 0.6).normalize();
        return { index: i, name: sortie.gates[i].name, centre, normal, radius: R, state: 'pending' };
      });
      course.revision++;
      return course.gates;
    },

    setState(i, state) {
      const g = course.gates[i];
      if (g) g.state = state;
    },

    // Did the segment a -> b pass through ring i? Returns the miss distance from centre, or -1.
    crossed(i, a, b) {
      const g = course.gates[i];
      if (!g) return -1;
      const miss = planeCrossing(g, a, b);
      return miss >= 0 && miss <= g.radius ? miss : -1;
    },
  };
  return course;
}

// Where the segment a -> b crosses a ring's plane, as the distance from the ring centre; -1 if it
// does not cross the plane at all. A miss larger than the radius means the ring was passed outside.
export function planeCrossing(g, a, b) {
  const da = a.clone().sub(g.centre).dot(g.normal);
  const db = b.clone().sub(g.centre).dot(g.normal);
  if (da === db || Math.sign(da) === Math.sign(db)) return -1;
  return a.clone().lerp(b, da / (da - db)).distanceTo(g.centre);
}
