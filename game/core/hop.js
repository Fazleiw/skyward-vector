// The Capung hop: a one-minute short-field challenge on the active field's main runway. The clock
// starts when the aircraft first rolls, the lift-off line rewards a short take-off, four low slalom
// rings run out along the runway, and the run ends when the aircraft touches down and stops on the
// runway, scored by time, rings threaded, how close the touchdown was to the painted spot and how
// soft it was. A ring passed outside its circle counts as missed and the next one lights up, so a
// botched ring never blocks the run. The rings are laid out in the same shape as a gate course
// (gates, radius, revision, setState), so render/gates.js draws them with the gate-ring code.
// Pure core: the world and the flight model are passed in; persistence of the best score is the
// caller's job (see hud/records.js), so this file never touches storage.
import { HOP } from './config.js';
import { clamp } from './noise.js';
import { planeCrossing } from './course.js';
import { Vec3 } from './vec.js';

export class Hop {
  constructor(world, flight) {
    this.world = world;
    this.flight = flight;
    this.course = { gates: [], radius: HOP.radius, revision: 0, setState: (i, s) => this.course.gates[i] && (this.course.gates[i].state = s) };
    this.prevPos = new Vec3();
    this.reset();
  }

  // Along-runway metres of the start position, the frame every HOP distance is measured from.
  get startAlong() {
    const rw = this.world.runway;
    return -rw.halfLength + Math.max(35, this.flight.spec.body.length * 0.7);
  }

  // Lay the rings, the lift-off line and the spot out on the active runway, and zero the run.
  reset() {
    const rw = this.world.runway;
    const a0 = this.startAlong;
    const R = Math.max(HOP.radius, this.flight.spec.wing.semiSpan * 1.15);
    const normal = new Vec3(rw.dirX, 0, rw.dirZ);
    this.course.radius = R;
    this.course.gates = HOP.rings.map((r, i) => {
      const p = rw.toWorld(a0 + r.along, r.across);
      const y = this.world.groundHeight(p.x, p.z) + Math.max(r.agl, R + 3);
      return { index: i, name: `ring ${i + 1}`, centre: new Vec3(p.x, y, p.z), normal: normal.clone(), radius: R, state: i === 0 ? 'next' : 'pending' };
    });
    this.course.revision++;
    this.liftoffLine = a0 + HOP.liftoffLine;
    this.spotAlong = a0 + HOP.spot.along;
    this.phase = 'ready'; // ready, rolling, airborne, landed, done, failed
    this.time = 0;
    this.ringIndex = 0;
    this.threaded = 0;
    this.missed = 0;
    this.liftoffAt = null; // along-runway metres from the start at lift-off
    this.touch = null;
    this.result = null;
    this.events = [];
    this.prevPos.copy(this.flight.pos);
  }

  // The along-runway distance from the start, for the HUD's lift-off readout.
  alongFromStart() {
    return this.world.runway.toLocal(this.flight.pos.x, this.flight.pos.z).along - this.startAlong;
  }

  onEvent(e) {
    if (this.phase === 'done' || this.phase === 'failed') return;
    if (e.type === 'liftoff' && this.liftoffAt === null) {
      this.liftoffAt = this.alongFromStart();
      const short = this.liftoffAt <= HOP.liftoffLine;
      this.events.push({ type: 'liftoff', short, distance: this.liftoffAt });
    }
    if (e.type === 'crash') {
      this.phase = 'failed';
      this.events.push({ type: 'failed', cause: e.cause });
    }
    if (e.type === 'touchdown' && this.phase === 'airborne') {
      const rw = this.world.runway;
      const onHome = e.runway === rw && e.surface === 'runway';
      const along = rw.toLocal(this.flight.pos.x, this.flight.pos.z).along;
      this.touch = { sink: e.sink, kind: e.kind, onHome, spotMiss: Math.hypot(along - this.spotAlong, e.across) };
      this.phase = 'landed';
      this.events.push({ type: 'touchdown', ...this.touch });
    }
  }

  update(dt) {
    const f = this.flight;
    if (this.phase === 'ready' && (f.airspeed > 1 || f.throttle > 0.05) && !f.brake) this.phase = 'rolling';
    if (this.phase === 'rolling' && !f.onGround) this.phase = 'airborne';
    if (this.phase === 'rolling' || this.phase === 'airborne' || this.phase === 'landed') this.time += dt;

    // Rings in order: through the circle threads it, past the plane outside the circle misses it.
    const g = this.course.gates[this.ringIndex];
    if (g && !f.onGround) {
      const miss = planeCrossing(g, this.prevPos, f.pos);
      if (miss >= 0) {
        const through = miss <= g.radius;
        g.state = 'done';
        g.result = through ? 'threaded' : 'missed';
        if (through) this.threaded++;
        else this.missed++;
        this.events.push({ type: through ? 'ring' : 'ringMissed', index: this.ringIndex, miss });
        this.ringIndex++;
        this.course.setState(this.ringIndex, 'next');
      }
    }

    // Touching down again before the rings are flown is fine; it simply ends with them missed.
    if (this.phase === 'landed') {
      if (!f.onGround) this.phase = 'airborne'; // a bounce or a touch-and-go keeps the run alive
      else if (f.stopped) this.finish(f.surface === 'runway' && this.touch?.onHome);
    }
    this.prevPos.copy(f.pos);
  }

  finish(onRunway) {
    const S = HOP.score;
    const tf = this.flight.f;
    const left = this.course.gates.length - this.ringIndex;
    this.missed += left;
    for (let i = this.ringIndex; i < this.course.gates.length; i++) {
      this.course.gates[i].result = 'missed';
      this.course.gates[i].state = 'done';
    }
    this.ringIndex = this.course.gates.length;
    const t = this.touch;
    const spot = onRunway ? Math.round(S.spotMax * clamp(1 - t.spotMiss / S.spotFalloff, 0, 1)) : 0;
    const soft = onRunway ? Math.round(S.softMax * (1 - clamp((t.sink - tf.touchSoft) / (tf.touchSafe - tf.touchSoft), 0, 1))) : 0;
    const liftoff = this.liftoffAt !== null && this.liftoffAt <= HOP.liftoffLine ? S.liftoff : 0;
    const timePenalty = Math.round(this.time * S.perSecond);
    const score = Math.max(0, S.base - timePenalty - this.missed * S.missed + liftoff + spot + soft);
    this.result = { score, time: this.time, threaded: this.threaded, missed: this.missed, liftoff, spot, soft, timePenalty, spotMiss: t ? t.spotMiss : null, onRunway: !!onRunway };
    this.phase = 'done';
    this.events.push({ type: 'done', result: this.result });
  }

  drainEvents() {
    return this.events.splice(0, this.events.length);
  }
}

// Is a finished run a new best against the one on record (null when there is none)?
export function isNewBest(best, result) {
  return !!result && (!best || result.score > best.score);
}
