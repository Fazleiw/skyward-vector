// The flight model: a light-energy approximation integrated at 120 Hz, with every constant read
// from the selected FLEET type. Lift from angle of attack with a stall break, parasite + induced
// + gear drag, two engine models (power-limited props and turboprops whose thrust falls with
// airspeed; jets with N1 spool lag and thrust lapse), fuel burn by throttle, ground roll with
// friction and brakes, a g-limit and overspeed that wear the hull, light turbulence, and a
// touchdown judge that decides between a landing, a hard landing, a belly landing and a crash.
// Combat damage reaches it through `systems`: a damaged engine cuts thrust, damaged controls bias
// the roll. No wind is modelled, so airspeed and ground speed are one number.
// Pure core: state lives on the instance, the world it flies over is passed in, maths is core/vec.js.
import { WORLD } from './config.js';
import { clamp, smoothstep } from './noise.js';
import { Euler, Quat, RAD, Vec3 } from './vec.js';

const STEP = 1 / 120;
const NEG_STALL = -12 * (Math.PI / 180);
const G = 9.81;
const RHO = 1.225;

// Lift coefficient with a stall break on both sides; returns [CL, stalledness 0..1].
export function liftCoefficient(f, alpha) {
  if (alpha > f.alphaStall) {
    const peak = f.CL0 + f.CLalpha * f.alphaStall;
    const over = alpha - f.alphaStall;
    const keep = f.CLpostStall + (1 - f.CLpostStall) * Math.exp(-over / f.stallFalloff);
    return [peak * keep * Math.max(Math.cos(over * 1.4), 0.15), clamp(over / f.stallFalloff, 0, 1)];
  }
  if (alpha < NEG_STALL) {
    const peak = f.CL0 + f.CLalpha * NEG_STALL;
    const over = NEG_STALL - alpha;
    const keep = f.CLpostStall + (1 - f.CLpostStall) * Math.exp(-over / f.stallFalloff);
    return [peak * keep * Math.max(Math.cos(over * 1.4), 0.15), clamp(over / f.stallFalloff, 0, 1)];
  }
  return [f.CL0 + f.CLalpha * alpha, 0];
}

export class FlightModel {
  constructor(world, spec) {
    this.world = world;
    this.pos = new Vec3();
    this.vel = new Vec3();
    this.quat = new Quat();
    this.omega = new Vec3(); // body rates: x nose-up, y nose-left, z right-wing-up
    this.forward = new Vec3(0, 0, -1);
    this.systems = { engine: 1, rollBias: 0 };
    this.events = [];
    this.time = 0;
    this._euler = new Euler();
    this._f = new Vec3();
    this._t = new Vec3();
    this._vb = new Vec3();
    this._right = new Vec3();
    this._up = new Vec3();
    this._fwd = new Vec3();
    this._vhat = new Vec3();
    this._lift = new Vec3();
    this._axis = new Vec3();
    this._dq = new Quat();
    this._qi = new Quat();
    this.setType(spec);
  }

  setType(spec) {
    this.spec = spec;
    this.f = spec.flight;
    this.engine = spec.flight.engine;
    this.reset();
  }

  // Lined up on threshold 1 of the active field's main runway, brakes set, engines idling, full tanks.
  reset() {
    const f = this.f;
    const rw = this.world.runway;
    const p = rw.toWorld(-rw.halfLength + Math.max(35, this.spec.body.length * 0.7), 0);
    this.pos.set(p.x, rw.elevation + f.gearHeight, p.z);
    this.vel.set(0, 0, 0);
    this.omega.set(0, 0, 0);
    this.quat.setFromEuler(this._euler.set(0, -rw.heading, 0));
    this.throttle = 0;
    this.rpm = this.engine.kind === 'jet' ? 0 : this.engine.idle;
    this.n1 = this.engine.kind === 'jet' ? this.engine.idle : 0;
    this.fuel = 1;
    this.hull = 100;
    this.systems.engine = 1;
    this.systems.rollBias = 0;
    this.gear = 0; // 0 down, 1 up
    this.gearTarget = 0;
    this.brake = true;
    this.onGround = true;
    this.surface = 'runway';
    this.crashed = false;
    this.crashCause = '';
    this.belly = false;
    this.tailStruck = false;
    this.alpha = 0;
    this.beta = 0;
    this.stall = 0;
    this.gLoad = 1;
    this.lift = 0;
    this.thrust = 0;
    this.flex = 0;
    this.lastTouch = null;
    this.events.length = 0;
    this.updateDerived();
  }

  get mass() {
    return this.f.massEmpty + this.f.fuelMass * this.fuel;
  }

  toggleGear() {
    if (this.crashed) return;
    if (this.f.fixedGear) {
      this.events.push({ type: 'gearFixed' }); // the ultralight's legs are welded to the pod
      return;
    }
    if (this.onGround && this.gearTarget === 0) {
      this.events.push({ type: 'gearLocked' }); // the squat switch keeps the gear down on the ground
      return;
    }
    this.gearTarget = this.gearTarget === 0 ? 1 : 0;
    this.events.push({ type: 'gear', down: this.gearTarget === 0 });
  }

  // controls: { pitch, roll, yaw } in [-1, 1] (pitch +1 = nose up, roll +1 = right, yaw +1 = right),
  // throttle in [0, 1], brake boolean.
  update(dt, controls) {
    if (this.crashed) {
      this.rpm = Math.max(0, this.rpm - 900 * dt);
      this.n1 = Math.max(0, this.n1 - 0.2 * dt);
      this.updateDerived();
      return;
    }
    this.throttle = controls.throttle;
    this.brake = controls.brake;
    let left = Math.min(dt, 0.1);
    while (left > 1e-6 && !this.crashed) {
      const h = Math.min(STEP, left);
      this.step(h, controls);
      left -= h;
    }
    this.updateDerived();
  }

  // Engine spool and thrust for this step; returns total thrust in newtons.
  engineStep(h, V) {
    const e = this.engine;
    const f = this.f;
    const running = this.fuel > 0;
    if (running) {
      this.fuel = Math.max(0, this.fuel - f.fuelBurnFull * (f.fuelBurnIdle + (1 - f.fuelBurnIdle) * this.throttle) * h);
      if (this.fuel === 0) this.events.push({ type: 'fuelOut' });
    }
    if (e.kind === 'jet') {
      const target = running ? e.idle + (1 - e.idle) * this.throttle : 0;
      const want = (target - this.n1) * (1 - Math.exp(-h / e.spoolTau));
      this.n1 += clamp(want, -e.spoolRate * h * 1.5, e.spoolRate * h);
      const core = clamp((this.n1 - 0.18) / 0.82, 0, 1) ** 1.5;
      this.rpm = this.n1 * 100;
      return e.count * e.thrustStatic * core * Math.max(0.2, 1 - e.lapse * V);
    }
    const windmill = Math.min(V * 9, e.max * 0.6);
    const target = running ? e.idle + (e.max - e.idle) * this.throttle : windmill;
    this.rpm += (target - this.rpm) * (1 - Math.exp(-e.spool * h));
    const power = running ? 0.04 + 0.96 * clamp((this.rpm - e.idle) / (e.max - e.idle), 0, 1) : 0;
    this.n1 = power;
    return e.count * power * Math.min(e.thrustStatic, (e.efficiency * e.power) / Math.max(V, 1));
  }

  step(h, c) {
    const f = this.f;
    const m = this.mass;
    const W = m * G;
    this.time += h;

    // Gear runs at a fixed speed toward its target.
    this.gear = clamp(this.gear + Math.sign(this.gearTarget - this.gear) * (h / f.gearTime), 0, 1);
    if (Math.abs(this.gearTarget - this.gear) < h / f.gearTime) this.gear = this.gearTarget;

    // Airflow in the body frame.
    const V = this.vel.length();
    this._qi.copy(this.quat).invert();
    const vb = this._vb.copy(this.vel).applyQuaternion(this._qi);
    const u = Math.max(-vb.z, 0.1);
    this.alpha = V > 3 ? Math.atan2(-vb.y, u) : 0;
    this.beta = V > 3 ? Math.atan2(vb.x, u) : 0;
    const [CL, stalled] = liftCoefficient(f, this.alpha);
    this.stall = V > 8 ? stalled : 0;
    const q = 0.5 * RHO * V * V;
    const CD = f.CD0 + f.inducedK * CL * CL + f.CDgear * (1 - this.gear) + f.CDstall * this.stall + 1.1 * Math.sin(this.alpha) ** 2;
    const L = q * f.wingArea * CL;
    const D = q * f.wingArea * CD;
    const T = this.engineStep(h, V) * this.systems.engine;
    const side = -q * f.wingArea * f.sideForce * this.beta * 0.12;
    this.lift = L;
    this.thrust = T;

    const right = this._right.set(1, 0, 0).applyQuaternion(this.quat);
    const up = this._up.set(0, 1, 0).applyQuaternion(this.quat);
    const fwd = this._fwd.set(0, 0, -1).applyQuaternion(this.quat);
    const F = this._f.set(0, 0, 0);
    if (V > 0.5) {
      const vhat = this._vhat.copy(this.vel).scale(1 / V);
      const liftDir = this._lift.crossOf(right, vhat).normalize();
      F.addScaled(liftDir, L).addScaled(vhat, -D);
    }
    F.addScaled(fwd, T).addScaled(right, side);
    // Light turbulence in the low air: a few incommensurate sines, felt as vertical bumps.
    if (!this.onGround && V > 30) {
      const tt = this.time;
      const bump = Math.sin(tt * 1.7) * 0.5 + Math.sin(tt * 3.1 + 1.3) * 0.3 + Math.sin(tt * 5.3 + 4.1) * 0.2;
      F.addScaled(up, bump * 0.05 * W * smoothstep(1800, 200, this.pos.y));
    }
    // Load factor from everything but gravity and the ground, along the pilot's spine.
    const nz = F.dot(up) / W;
    F.y -= W;

    // Rotational response: rates chase what the stick asks for, while the airframe weathervanes
    // into the airflow in pitch and yaw. Authority grows with airspeed; controlTau is inertia.
    // Damaged controls add a steady roll the pilot has to hold off.
    const auth = clamp(V / f.authoritySpeed, f.authorityMin, f.authorityMax);
    let tPitch = c.pitch * f.pitchRate * auth - f.alphaStability * auth * (this.alpha - f.alphaTrim);
    let tYaw = -c.yaw * f.yawRate * auth - f.betaStability * auth * this.beta;
    let tRoll = -(c.roll + this.systems.rollBias) * f.rollRate * auth;
    if (this.onGround) {
      // The nose wheel stays down until the elevator has enough air to lift it.
      const noseLift = smoothstep(0.82 * f.rotateSpeed, f.rotateSpeed, V);
      tPitch = c.pitch > 0 ? c.pitch * f.pitchRate * noseLift : -0.3;
      if (noseLift > 0 && c.pitch > 0) tPitch -= f.alphaStability * 0.4 * Math.max(this.pitch - f.tailStrike * 0.75, 0);
      const fwdSpeed = this.vel.dot(fwd);
      tYaw = -c.yaw * f.steerRate * clamp(Math.abs(fwdSpeed) / 8, 0, 1) * Math.sign(fwdSpeed || 1);
      tRoll = 0;
    }
    const k = 1 - Math.exp(-h / f.controlTau);
    this.omega.x += (tPitch - this.omega.x) * k;
    this.omega.y += (tYaw - this.omega.y) * k;
    this.omega.z += (tRoll - this.omega.z) * k;
    const rate = this.omega.length();
    if (rate > 1e-6) {
      this._dq.setFromAxisAngle(this._axis.copy(this.omega).scale(1 / rate), rate * h);
      this.quat.multiply(this._dq).normalize();
    }

    this.vel.addScaled(F, h / m);
    this.pos.addScaled(this.vel, h);

    // Structural limits.
    if (nz > f.gLimit) this.damage(f.gDamage * (nz - f.gLimit) * h, 'overstress');
    if (nz < f.gLimitNeg) this.damage(f.gDamage * (f.gLimitNeg - nz) * h, 'overstress');
    if (V > f.vne) this.damage((f.overspeedDamage * (V - f.vne) * h) / 10, 'overspeed');
    if (this.hull <= 0) {
      this.crash('AIRFRAME FAILED UNDER LOAD');
      return;
    }

    this.groundContact(h, W, L);
    // On the wheels the ground carries the weight, so the pilot feels one g.
    const felt = this.onGround ? 1 : nz;
    this.gLoad += (felt - this.gLoad) * (1 - Math.exp(-h * 8));
    // Wings bend up with load in the air and droop a little on the ground.
    const targetFlex = f.flex * (this.onGround ? -0.35 : this.gLoad);
    this.flex += (targetFlex - this.flex) * (1 - Math.exp(-h * 6));
  }

  groundContact(h, W, L) {
    const f = this.f;
    const world = this.world;
    const terrain = world.heightAt(this.pos.x, this.pos.z);
    const ground = Math.max(terrain, WORLD.seaLevel);
    const contact = ground + f.gearHeight;
    this._euler.setFromQuaternion(this.quat);
    const pitch = this._euler.x;
    const bank = -this._euler.z;

    // Wingtips and nose can meet a hillside before the wheels do.
    const semi = this.spec.wing.semiSpan;
    const tipDrop = Math.abs(Math.sin(bank)) * semi - this.spec.wing.y - semi * Math.tan(this.spec.wing.dihedral) * Math.cos(bank);
    if (!this.onGround && this.pos.y - Math.max(tipDrop, 0) + 0.3 < ground) {
      this.crash(terrain < WORLD.seaLevel ? 'WINGTIP CAUGHT THE SEA' : 'WINGTIP STRUCK TERRAIN');
      return;
    }
    const nose = this._t.set(0, 0, this.spec.body.noseZ).applyQuaternion(this.quat).add(this.pos);
    const noseGround = world.heightAt(nose.x, nose.z);
    if (!this.onGround && nose.y < Math.max(noseGround, WORLD.seaLevel)) {
      this.crash(noseGround < WORLD.seaLevel ? 'NOSED INTO THE SEA' : 'FLEW INTO TERRAIN');
      return;
    }

    // Off the wheels once above them, or once the wing carries the weight and the aircraft is rising:
    // re-seating it on the runway every substep would hold a light aircraft down while its vertical
    // speed built up unseen, and bleed off the angle of attack it rotated to.
    const rising = this.onGround && this.vel.y > 0.3 && L > W;
    if (this.pos.y > contact + 0.02 || rising) {
      if (this.onGround) {
        this.onGround = false;
        this.events.push({ type: 'liftoff', speed: this.vel.length() });
      }
      return;
    }

    const surface = world.surfaceAt(this.pos.x, this.pos.z);
    if (!this.onGround && !this.touchdown(surface, pitch, bank)) return;
    this.onGround = true;
    this.surface = surface;
    this.pos.y = contact;
    if (this.vel.y < 0) this.vel.y = 0;

    // Wheels: kill the sideways slide, roll forward with friction, brake if asked.
    const fwd = this._fwd.set(0, 0, -1).applyQuaternion(this.quat);
    fwd.y = 0;
    fwd.normalize();
    const lat = this._right.set(-fwd.z, 0, fwd.x);
    const vF = this.vel.dot(fwd);
    const vL = this.vel.dot(lat);
    const normal = Math.max(W - L, 0);
    let mu = this.belly ? f.bellyMu : f.rollingMu + (surface === 'ground' ? 0.06 : 0);
    if (this.brake && !this.belly) mu += f.brakeMu;
    const decel = (mu * normal) / this.mass;
    const newVF = Math.abs(vF) <= decel * h ? 0 : vF - Math.sign(vF) * decel * h;
    const newVL = vL * Math.exp(-h * (this.belly ? 3 : 10));
    this.vel.set(fwd.x * newVF + lat.x * newVL, Math.max(this.vel.y, 0), fwd.z * newVF + lat.z * newVL);

    // Hold the attitude on the gear: wings level, nose between the nose wheel and a tail strike.
    let p = clamp(pitch, 0, f.tailStrike);
    if (this.belly) p = 0;
    if (pitch >= f.tailStrike && this.vel.length() > 20) {
      this.damage(25 * h, 'tailstrike');
      if (!this.tailStruck) this.events.push({ type: 'tailStrike' });
      this.tailStruck = true;
    } else this.tailStruck = false;
    this.quat.setFromEuler(this._euler.set(p, this._euler.y, 0));
    if (pitch <= 0 && this.omega.x < 0) this.omega.x = 0;
    this.omega.z = 0;

    if (surface === 'water') this.crash('DITCHED IN THE SEA');
    else if (surface === 'ground' && this.vel.length() > 28) this.damage(18 * h, 'rough');
  }

  // Judge the moment of contact. Returns false if the aircraft did not survive it.
  touchdown(surface, pitch, bank) {
    const f = this.f;
    const sink = Math.max(-this.vel.y, 0);
    const speed = this.vel.length();
    const gearDown = this.gear < 0.02;
    const rw = this.world.runwayAt(this.pos.x, this.pos.z) || this.world.runway;
    const local = rw.toLocal(this.pos.x, this.pos.z);
    const slope = this.groundSlope();
    const touch = { sink, speed, surface, pitch, bank, along: local.along, across: local.across, gearDown, runway: rw };

    if (surface === 'water') {
      this.crash(sink > 4 ? 'STRUCK THE SEA' : 'DITCHED IN THE SEA', touch);
      return false;
    }
    if (slope > 0.32) {
      this.crash('FLEW INTO TERRAIN', touch);
      return false;
    }
    if (Math.abs(bank) > f.touchMaxBank * 1.6) {
      this.crash('WINGTIP STRIKE ON TOUCHDOWN', touch);
      return false;
    }
    if (pitch < f.touchMinPitch * 2) {
      this.crash('NOSE-FIRST IMPACT', touch);
      return false;
    }
    if (sink > f.touchHard) {
      this.crash(`IMPACT AT ${Math.round(sink * 196.85)} FPM`, touch);
      return false;
    }
    if (!gearDown) {
      this.belly = true;
      this.damage(45, 'belly');
      touch.kind = 'belly';
    } else if (sink > f.touchSafe) {
      this.damage(((sink - f.touchSafe) / (f.touchHard - f.touchSafe)) * 60, 'hard');
      touch.kind = 'hard';
    } else {
      touch.kind = surface === 'runway' ? 'landing' : 'offfield';
      if (surface === 'ground') this.damage(10, 'rough');
    }
    if (Math.abs(bank) > f.touchMaxBank || pitch > f.touchMaxPitch) this.damage(15, 'scrape');
    if (this.hull <= 0) {
      this.crash('AIRFRAME BROKE ON TOUCHDOWN', touch);
      return false;
    }
    this.lastTouch = touch;
    this.events.push({ type: 'touchdown', ...touch });
    return true;
  }

  groundSlope() {
    const w = this.world;
    const d = 4;
    const { x, z } = this.pos;
    const sx = (w.groundHeight(x + d, z) - w.groundHeight(x - d, z)) / (2 * d);
    const sz = (w.groundHeight(x, z + d) - w.groundHeight(x, z - d)) / (2 * d);
    return Math.hypot(sx, sz);
  }

  damage(amount, cause) {
    if (amount <= 0 || this.crashed) return;
    const before = this.hull;
    this.hull = Math.max(0, this.hull - amount);
    if (Math.floor(before / 10) !== Math.floor(this.hull / 10) || amount >= 5) this.events.push({ type: 'damage', cause, hull: this.hull });
    if (this.hull <= 0 && cause === 'combat') this.crash('SHOT DOWN');
  }

  crash(cause, touch = null) {
    if (this.crashed) return;
    this.crashed = true;
    this.crashCause = cause;
    this.crashSpeed = this.vel.length();
    this.hull = 0;
    const ground = this.world.groundHeight(this.pos.x, this.pos.z);
    this.pos.y = Math.max(this.pos.y, ground + this.f.gearHeight * 0.5);
    this.vel.set(0, 0, 0);
    this.omega.set(0, 0, 0);
    this.events.push({ type: 'crash', cause, speed: this.crashSpeed, touch, position: this.pos.clone() });
  }

  // What the engine gauge shows: piston RPM, turboprop NP %, or jet N1 %.
  engineReadout() {
    const e = this.engine;
    if (e.kind === 'jet') return { label: 'N1', value: Math.round(this.n1 * 100), unit: '%', frac: this.n1 };
    if (e.kind === 'turboprop') return { label: 'NP', value: Math.round((this.rpm / e.max) * 100), unit: '%', frac: this.rpm / e.max };
    return { label: 'RPM', value: Math.round(this.rpm / 10) * 10, unit: '', frac: this.rpm / e.max };
  }

  // Everything the HUD, camera, audio and missions read, computed once per frame.
  updateDerived() {
    this._euler.setFromQuaternion(this.quat);
    this.pitch = this._euler.x;
    this.bank = -this._euler.z;
    const fwd = this.forward.set(0, 0, -1).applyQuaternion(this.quat);
    this.heading = (Math.atan2(fwd.x, -fwd.z) * RAD + 360) % 360;
    this.airspeed = this.vel.length();
    this.verticalSpeed = this.vel.y;
    this.altitude = this.pos.y;
    // AGL is wheels above whatever is directly under the aircraft, never altitude.
    this.agl = Math.max(0, this.pos.y - this.f.gearHeight - this.world.groundHeight(this.pos.x, this.pos.z));
    this.track = this.airspeed > 1 ? (Math.atan2(this.vel.x, -this.vel.z) * RAD + 360) % 360 : this.heading;
    this.stallWarning = !this.onGround && this.airspeed > 10 && this.alpha > this.f.alphaStall - 3 * (Math.PI / 180);
    this.stopped = this.onGround && this.airspeed < this.f.stoppedSpeed;
  }

  drainEvents() {
    const out = this.events.slice();
    this.events.length = 0;
    return out;
  }
}
