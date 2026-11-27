// Combat: weapons, targets and damage, as state. Two weapons: a gun with a finite round count that
// heats with every round and locks out when it overheats, and missiles that need a target held
// inside a narrow cone for a moment to lock, then home. Targets: slow drones that orbit patrol
// circles around the home field and shoot back, and range targets on the airfield (a radar and a
// launcher that throws flak). A hit on the player costs hull and can break the engine (thrust cut)
// or the controls (a roll bias), both written into flight.systems. A kill scores; pulling a trigger
// with nothing in the cone costs points. Every event lands in `events` for missions, HUD and render.
// Randomness comes from a seeded generator, so a sortie replays the same way from the same inputs.
// render/effects.js draws the drones, tracers, missiles and explosions from this state.
import { COMBAT } from './config.js';
import { groundUnder } from './course.js';
import { createRandom } from './noise.js';
import { Vec3 } from './vec.js';

const GRAVITY = 9.81;

function makeTarget(id, kind, name, pos, hp, radius) {
  return {
    id, kind, name, pos, hp, maxHp: hp, radius,
    vel: new Vec3(), heading: 0, alive: true, down: false, hitFlash: 0, fireTimer: 0, patrol: null,
  };
}

export class Combat {
  constructor(world, flight, seed = COMBAT.seed) {
    this.world = world;
    this.flight = flight;
    this.seed = seed;
    this.active = false;
    this.events = [];
    this._d = new Vec3();
    this._nose = new Vec3();
    this._seg = new Vec3();
    this.reset();
  }

  // Fresh magazines and a fresh range around the active field's main runway.
  reset() {
    const C = COMBAT;
    this.random = createRandom(this.seed);
    this.gun = { rounds: C.gun.rounds, heat: 0, overheated: false, firing: false, wait: 0 };
    this.missile = { count: C.missile.count, lock: 0, target: null, locked: false };
    this.rounds = [];
    this.missiles = [];
    this.incoming = []; // hostile tracers, for the renderer: { from, to, ttl }
    this.blasts = []; // explosions, for the renderer: { pos, size, age }
    this.events.length = 0;
    this.score = 0;
    this.kills = 0;
    this.shots = 0;
    this.hits = 0;
    this.lastGun = false;
    this.lastMissile = false;
    this.targets = [];
    const rw = this.world.runway;
    const heightAt = this.world.heightAt;
    C.patrols.forEach((p, i) => {
      const c = rw.toWorld(p.along, p.across);
      const floor = groundUnder(heightAt, c.x, c.z, p.radius) + C.patrolClearance;
      const t = makeTarget(`drone${i + 1}`, 'drone', C.drone.names[i], new Vec3(), C.drone.hp, C.drone.radius);
      t.patrol = { cx: c.x, cz: c.z, r: p.radius, alt: Math.max(rw.elevation + p.alt, floor), angle: p.phase };
      t.fireTimer = C.drone.fireEvery * (0.5 + i * 0.3);
      this.placeOnPatrol(t, 0);
      this.targets.push(t);
    });
    C.groundTargets.forEach((g, i) => {
      const at = rw.toWorld(g.along * rw.length, g.across);
      const pos = new Vec3(at.x, heightAt(at.x, at.z), at.z);
      const t = makeTarget(`ground${i + 1}`, 'ground', g.name, pos, C.ground.hp, C.ground.radius);
      t.model = g.kind;
      t.heading = (rw.heading * 180) / Math.PI;
      t.fireTimer = C.ground.flakEvery * (0.7 + i * 0.4);
      this.targets.push(t);
    });
  }

  // Advance a drone round its circle (counter-clockwise seen from above) and point it along its path.
  placeOnPatrol(t, dt) {
    const p = t.patrol;
    const speed = COMBAT.drone.speed;
    p.angle += (speed / p.r) * dt;
    const ca = Math.cos(p.angle);
    const sa = Math.sin(p.angle);
    t.pos.set(p.cx + ca * p.r, p.alt + Math.sin(p.angle * 3) * 6, p.cz + sa * p.r);
    t.vel.set(-sa * speed, 0, ca * speed);
    t.heading = (Math.atan2(t.vel.x, -t.vel.z) * 180) / Math.PI;
  }

  get liveTargets() {
    return this.targets.filter((t) => t.alive);
  }

  // Where rounds and missiles leave the airframe: the nose.
  nose() {
    const f = this.flight;
    return this._nose.copy(f.pos).addScaled(f.forward, -f.spec.body.noseZ);
  }

  // The live target nearest the nose line inside a cone and a range; null if none.
  targetInCone(cone, range) {
    const from = this.nose();
    const fwd = this.flight.forward;
    let best = null;
    let bestAngle = cone;
    for (const t of this.targets) {
      if (!t.alive) continue;
      const d = this._d.copy(t.pos).sub(from);
      const dist = d.length();
      if (dist > range || dist < 1) continue;
      const angle = Math.acos(Math.max(-1, Math.min(1, d.dot(fwd) / dist)));
      if (angle < bestAngle) {
        bestAngle = angle;
        best = t;
      }
    }
    return best;
  }

  // input: { gun: trigger held, missile: pickle held }. Edges are found here, not by the caller.
  update(dt, input) {
    const C = COMBAT;
    const f = this.flight;
    for (const b of this.blasts) b.age += dt;
    this.blasts = this.blasts.filter((b) => b.age < 3);
    for (const s of this.incoming) s.ttl -= dt;
    this.incoming = this.incoming.filter((s) => s.ttl > 0);
    for (const t of this.targets) t.hitFlash = Math.max(0, t.hitFlash - dt);
    if (!this.active) return;

    this.updateTargets(dt);
    const armed = !f.crashed && !f.onGround;
    const gunPressed = armed && input.gun && !this.lastGun;
    const missilePressed = armed && input.missile && !this.lastMissile;
    this.lastGun = input.gun;
    this.lastMissile = input.missile;

    // Gun: heat bleeds off all the time; an overheated gun waits until it has cooled enough.
    const g = this.gun;
    g.heat = Math.max(0, g.heat - C.gun.cool * dt);
    if (g.overheated && g.heat <= C.gun.clearAt) {
      g.overheated = false;
      this.events.push({ type: 'gunReady' });
    }
    if (gunPressed && !this.targetInCone(C.dryCone, C.dryRange)) this.penalise('GUN');
    g.firing = armed && input.gun && g.rounds > 0 && !g.overheated;
    g.wait -= dt;
    while (g.firing && g.wait <= 0) {
      this.fireRound();
      g.wait += 1 / C.gun.rate;
      if (g.rounds === 0 || g.overheated) g.firing = false;
    }
    if (!g.firing) g.wait = Math.max(g.wait, 0);

    // Missile lock: the same target held inside the lock cone fills the lock; anything else resets it.
    const m = this.missile;
    const seen = armed && m.count > 0 ? this.targetInCone(C.missile.lockCone, C.missile.lockRange) : null;
    if (seen && seen === m.target) m.lock = Math.min(1, m.lock + dt / C.missile.lockTime);
    else {
      m.target = seen;
      m.lock = 0;
    }
    const wasLocked = m.locked;
    m.locked = m.lock >= 1;
    if (m.locked && !wasLocked) this.events.push({ type: 'lock', target: m.target });
    if (missilePressed && m.count > 0) {
      if (!this.targetInCone(C.dryCone, C.dryRange)) this.penalise('MISSILE');
      this.fireMissile(m.locked ? m.target : null);
    }

    this.updateRounds(dt);
    this.updateMissiles(dt);
  }

  penalise(weapon) {
    this.score -= COMBAT.dryPenalty;
    this.events.push({ type: 'dry', weapon, penalty: COMBAT.dryPenalty });
  }

  fireRound() {
    const C = COMBAT.gun;
    const f = this.flight;
    const g = this.gun;
    const spread = () => (this.random() - 0.5) * 2 * C.spread;
    const dir = new Vec3(f.forward.x + spread(), f.forward.y + spread(), f.forward.z + spread()).normalize();
    const pos = this.nose().clone();
    const vel = f.vel.clone().addScaled(dir, C.muzzle);
    this.rounds.push({ pos, prev: pos.clone(), vel, ttl: C.ttl });
    g.rounds--;
    this.shots++;
    g.heat = Math.min(1, g.heat + C.heatPerRound);
    if (g.heat >= 1 && !g.overheated) {
      g.overheated = true;
      this.events.push({ type: 'overheat' });
    }
  }

  fireMissile(target) {
    const f = this.flight;
    const pos = this.nose().clone();
    const speed = f.airspeed + 10;
    this.missiles.push({ pos, vel: f.forward.clone().scale(speed), speed, target, ttl: COMBAT.missile.ttl, trail: [] });
    this.missile.count--;
    this.missile.lock = 0;
    this.missile.locked = false;
    this.events.push({ type: 'missileAway', guided: !!target, target });
  }

  updateTargets(dt) {
    const C = COMBAT;
    const f = this.flight;
    for (const t of this.targets) {
      if (t.alive && t.kind === 'drone') this.placeOnPatrol(t, dt);
      else if (!t.alive && t.kind === 'drone' && !t.down) {
        // A killed drone falls out of its orbit until it meets the ground or the sea.
        t.vel.y -= GRAVITY * dt;
        t.pos.addScaled(t.vel, dt);
        if (t.pos.y <= this.world.groundHeight(t.pos.x, t.pos.z)) {
          t.down = true;
          this.blasts.push({ pos: t.pos.clone(), size: 30, age: 0 });
        }
      }
      if (!t.alive || f.crashed) continue;
      // Shooting back: a drone needs the player ahead of it, a launcher only needs the range.
      const d = this._d.copy(f.pos).sub(t.pos);
      const dist = d.length();
      const spec = t.kind === 'drone' ? C.drone : C.ground;
      const range = t.kind === 'drone' ? spec.fireRange : spec.flakRange;
      t.fireTimer -= dt;
      if (dist > range || t.fireTimer > 0) continue;
      if (t.kind === 'drone') {
        const along = (d.x * t.vel.x + d.z * t.vel.z) / (Math.hypot(d.x, d.z) * Math.hypot(t.vel.x, t.vel.z) || 1);
        if (Math.acos(Math.max(-1, Math.min(1, along))) > spec.fireCone) continue;
      }
      t.fireTimer = (t.kind === 'drone' ? spec.fireEvery : spec.flakEvery) * (0.8 + this.random() * 0.4);
      const hit = this.random() < spec.hitChance * (1 - dist / (range * 1.4));
      const miss = hit ? 0 : 25 + this.random() * 40;
      const to = f.pos.clone().add(new Vec3((this.random() - 0.5) * miss, (this.random() - 0.5) * miss, (this.random() - 0.5) * miss));
      this.incoming.push({ from: t.pos.clone(), to, ttl: 0.35, flak: t.kind === 'ground' });
      if (hit) this.hitPlayer(spec.hitDamage, t);
    }
  }

  hitPlayer(amount, source) {
    const C = COMBAT;
    const f = this.flight;
    f.damage(amount, 'combat');
    this.events.push({ type: 'playerHit', amount, source: source.name, hull: f.hull });
    if (f.systems.engine === 1 && this.random() < C.engineHitChance) {
      f.systems.engine = C.engineThrust;
      this.events.push({ type: 'system', system: 'engine' });
    }
    if (f.systems.rollBias === 0 && this.random() < C.controlHitChance) {
      f.systems.rollBias = (this.random() < 0.5 ? -1 : 1) * C.rollBias;
      this.events.push({ type: 'system', system: 'controls' });
    }
  }

  damageTarget(t, amount, by) {
    if (!t.alive) return;
    t.hp -= amount;
    t.hitFlash = 0.15;
    this.hits++;
    this.events.push({ type: 'hit', target: t, by });
    if (t.hp > 0) return;
    t.hp = 0;
    t.alive = false;
    this.kills++;
    const score = t.kind === 'drone' ? COMBAT.drone.score : COMBAT.ground.score;
    this.score += score;
    this.blasts.push({ pos: t.pos.clone(), size: t.kind === 'drone' ? 22 : 40, age: 0 });
    if (t.kind === 'ground') t.down = true;
    if (this.missile.target === t) {
      this.missile.target = null;
      this.missile.lock = 0;
      this.missile.locked = false;
    }
    this.events.push({ type: 'kill', target: t, score, by });
  }

  // Rounds fly ballistic; each step tests the segment it swept against every live target's sphere.
  updateRounds(dt) {
    const dmg = COMBAT.gun.damage;
    for (const r of this.rounds) {
      r.prev.copy(r.pos);
      r.vel.y -= GRAVITY * dt;
      r.pos.addScaled(r.vel, dt);
      r.ttl -= dt;
      for (const t of this.targets) {
        if (!t.alive) continue;
        if (segmentHitsSphere(r.prev, r.pos, t.pos, t.radius, this._seg, this._d)) {
          this.damageTarget(t, dmg, 'gun');
          r.ttl = 0;
          break;
        }
      }
      if (r.pos.y < this.world.groundHeight(r.pos.x, r.pos.z)) r.ttl = 0;
    }
    this.rounds = this.rounds.filter((r) => r.ttl > 0);
  }

  // Missiles accelerate to speed and turn toward their target at a limited rate; unguided ones fly straight.
  updateMissiles(dt) {
    const C = COMBAT.missile;
    for (const m of this.missiles) {
      m.speed = Math.min(C.speed + this.flight.airspeed * 0.3, m.speed + C.accel * dt);
      const dir = m.vel.clone().normalize();
      if (m.target && m.target.alive) {
        const want = this._d.copy(m.target.pos).addScaled(m.target.vel, 0.4).sub(m.pos).normalize();
        const angle = Math.acos(Math.max(-1, Math.min(1, dir.dot(want))));
        const t = angle > 1e-4 ? Math.min(1, (C.turnRate * dt) / angle) : 1;
        dir.lerp(want, t).normalize();
      }
      m.vel.copy(dir).scale(m.speed);
      m.pos.addScaled(m.vel, dt);
      m.ttl -= dt;
      m.trail.push(m.pos.clone());
      if (m.trail.length > 40) m.trail.shift();
      for (const t of this.targets) {
        if (t.alive && m.pos.distanceTo(t.pos) < C.fuse + t.radius) {
          this.damageTarget(t, C.damage, 'missile');
          m.ttl = 0;
          break;
        }
      }
      if (m.pos.y < this.world.groundHeight(m.pos.x, m.pos.z)) m.ttl = 0;
      if (m.ttl <= 0) this.blasts.push({ pos: m.pos.clone(), size: 12, age: 0 });
    }
    this.missiles = this.missiles.filter((m) => m.ttl > 0);
  }

  drainEvents() {
    const out = this.events.slice();
    this.events.length = 0;
    return out;
  }
}

// Does the segment a -> b pass within r of centre c? tmp vectors are scratch space.
export function segmentHitsSphere(a, b, c, r, seg, rel) {
  seg.copy(b).sub(a);
  rel.copy(c).sub(a);
  const len2 = seg.lengthSq();
  const t = len2 > 0 ? Math.max(0, Math.min(1, rel.dot(seg) / len2)) : 0;
  const dx = a.x + seg.x * t - c.x;
  const dy = a.y + seg.y * t - c.y;
  const dz = a.z + seg.z * t - c.z;
  return dx * dx + dy * dy + dz * dz <= r * r;
}
