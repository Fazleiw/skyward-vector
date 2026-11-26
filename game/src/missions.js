// The sortie: DEPARTURE, GATE RUN, RECOVERY. Every step ticks from live flight state, never a
// timer, and stays ticked once true. Scores gates, mission bonuses, a landing bonus scaled by how
// gentle the touchdown was and how close to the centreline, and a stop bonus. Also supplies the
// navigation target (next gate, departure goal or final fix) for the HUD cue and the ND.
import * as THREE from 'three';
import { MISSIONS, SCORE, UNITS } from './config.js';
import { coastZ } from './geography.js';

function bearingTo(from, to) {
  return (THREE.MathUtils.radToDeg(Math.atan2(to.x - from.x, -(to.z - from.z))) + 360) % 360;
}

function angleDiff(a, b) {
  return Math.abs(((a - b + 540) % 360) - 180);
}

export class Missions {
  constructor(world, flight) {
    this.world = world;
    this.flight = flight;
    this.reset();
  }

  reset() {
    const spec = this.flight.spec;
    const f = spec.flight;
    const sortie = this.world.sortie;
    const rw = this.world.runway;
    const fill = {
      vr: Math.round(f.rotateSpeed * UNITS.KT),
      climb: f.climbAglFt,
      depart: sortie.departure.label,
      rwy: rw.numbers[0],
    };
    sortie.gates.forEach((g, i) => (fill[`g${i + 1}`] = g.name));
    this.missions = MISSIONS.map((m) => ({
      id: m.id,
      title: m.title,
      steps: m.steps.map((s) => ({ id: s.id, label: s.label.replace(/\{(\w+)\}/g, (_, k) => fill[k] ?? k), done: false })),
    }));
    this.index = 0;
    this.score = 0;
    this.gateIndex = 0;
    this.gateTimer = 0;
    this.liftoffSpeed = null;
    this.messages = [];
    this.complete = false;
    this.failed = null;
    this.landing = null;
    this.prevPos = this.flight.pos.clone();
    for (let i = 0; i < this.world.course.gates.length; i++) this.world.course.setState(i, 'pending');
  }

  get current() {
    return this.missions[Math.min(this.index, this.missions.length - 1)];
  }

  say(text, kind = 'info', ttl = 3.5) {
    this.messages.push({ text, kind, ttl, age: 0 });
    if (this.messages.length > 4) this.messages.shift();
  }

  tick(step, cond) {
    const s = this.current.steps.find((x) => x.id === step);
    if (s && !s.done && cond) {
      s.done = true;
      return true;
    }
    return false;
  }

  // Feed flight events (liftoff, touchdown, crash, fuel) so steps can use them.
  onEvent(e, audio) {
    const f = this.flight;
    if (e.type === 'liftoff' && this.liftoffSpeed === null) this.liftoffSpeed = e.speed;
    if (e.type === 'crash') {
      this.failed = e.cause;
      this.say(`${e.cause} · ${Math.round(e.speed * UNITS.KT)} KT · press R`, 'bad', 999);
    }
    if (e.type === 'fuelOut') this.say('FUEL EXHAUSTED · ENGINES SPOOLING DOWN', 'bad', 6);
    if (e.type === 'gearLocked') this.say('GEAR HANDLE LOCKED ON THE GROUND', 'warn');
    if (e.type === 'tailStrike') this.say('TAIL STRIKE', 'bad');
    if (e.type === 'damage' && (e.cause === 'overstress' || e.cause === 'overspeed')) this.say(`${e.cause === 'overstress' ? 'OVER G' : 'OVERSPEED'} · HULL ${Math.round(e.hull)}%`, 'warn', 2);
    if (e.type === 'touchdown') {
      const kindText = { landing: 'TOUCHDOWN', hard: 'HARD LANDING', belly: 'BELLY LANDING', offfield: 'OFF-FIELD LANDING' }[e.kind];
      this.say(`${kindText} · ${Math.round(e.sink * UNITS.FPM)} FPM`, e.kind === 'landing' ? 'good' : 'warn', 4);
      if (this.current.id === 'recovery' && e.surface === 'runway' && e.runway === this.world.runway && (e.kind === 'landing' || e.kind === 'hard')) {
        const tf = f.f;
        const soft = 1 - THREE.MathUtils.clamp((e.sink - tf.touchSoft) / (tf.touchSafe - tf.touchSoft), 0, 1);
        const centre = 1 - THREE.MathUtils.clamp(Math.abs(e.across) / e.runway.halfWidth, 0, 1);
        const bonus = Math.round(SCORE.landingMax * soft + SCORE.centrelineMax * centre);
        this.landing = { sink: e.sink, across: e.across, bonus };
        this.score += bonus;
        this.tick('touchdown', true);
        this.say(`LANDING BONUS +${bonus}`, 'good', 5);
        audio?.event({ type: 'mission' });
      }
    }
  }

  update(dt, audio) {
    const f = this.flight;
    const world = this.world;
    for (const m of this.messages) m.age += dt;
    this.messages = this.messages.filter((m) => m.age < m.ttl);
    if (this.complete || this.failed) {
      this.prevPos.copy(f.pos);
      return;
    }
    const m = this.current;
    const rw = world.runway;

    if (m.id === 'departure') {
      this.tick('throttle', f.throttle >= 0.9 || (f.engine.kind === 'jet' ? f.n1 > 0.9 : f.rpm >= f.engine.max * 0.92));
      this.tick('rotate', !f.onGround && this.liftoffSpeed !== null && this.liftoffSpeed >= f.f.rotateSpeed * 0.95);
      this.tick('gearUp', !f.onGround && f.gearTarget === 1 && f.gear >= 0.99);
      this.tick('climb', !f.onGround && f.agl * UNITS.FT >= f.f.climbAglFt);
      const kind = world.sortie.departure.kind;
      const gone = kind === 'ridge' ? world.spineSide(f.pos.x, f.pos.z) > 0 : f.pos.z < coastZ(f.pos.x) - 500 && world.heightAt(f.pos.x, f.pos.z) < 0;
      this.tick('depart', !f.onGround && gone);
    } else if (m.id === 'gates') {
      this.gateTimer += dt;
      if (this.gateIndex < world.course.gates.length) {
        const miss = world.course.crossed(this.gateIndex, this.prevPos, f.pos);
        if (miss >= 0) {
          world.course.setState(this.gateIndex, 'done');
          this.score += SCORE.gate;
          this.tick(`gate${this.gateIndex + 1}`, true);
          this.say(`GATE ${this.gateIndex + 1} · +${SCORE.gate}`, 'good', 2.5);
          audio?.event({ type: 'gate' });
          this.gateIndex++;
          if (this.gateIndex < world.course.gates.length) world.course.setState(this.gateIndex, 'next');
        }
      }
    } else if (m.id === 'recovery') {
      const thr = rw.toWorld(-rw.halfLength, 0);
      const target = this.gateIndex >= 0 ? world.course.fix : thr;
      this.tick('turnBack', !f.onGround && angleDiff(f.heading, bearingTo(f.pos, target)) < 45);
      this.tick('gearDown', f.gearTarget === 0 && f.gear === 0);
      const l = rw.toLocal(f.pos.x, f.pos.z);
      const runwayHeading = (THREE.MathUtils.radToDeg(rw.heading) + 360) % 360;
      this.tick('lineUp', !f.onGround && angleDiff(f.heading, runwayHeading) < 15 && Math.abs(l.across) < 150 && l.along < -rw.halfLength - 300 && l.along > -rw.halfLength - 12000);
      this.tick('stop', f.stopped && f.surface === 'runway' && world.runwayAt(f.pos.x, f.pos.z) === rw && m.steps.find((s) => s.id === 'touchdown').done);
    }

    if (m.steps.every((s) => s.done)) this.finishMission(audio);
    this.prevPos.copy(f.pos);
  }

  finishMission(audio) {
    const m = this.current;
    if (m.id === 'departure') {
      this.score += SCORE.departureBonus;
      this.say(`DEPARTURE COMPLETE · +${SCORE.departureBonus}`, 'good', 4);
      this.world.course.setState(0, 'next');
    } else if (m.id === 'gates') {
      const bonus = SCORE.gateRunBonus + Math.max(0, Math.round((SCORE.gateRunPar - this.gateTimer) * SCORE.timeBonus));
      this.score += bonus;
      this.say(`GATE RUN COMPLETE · +${bonus}`, 'good', 4);
    } else {
      this.score += SCORE.stopBonus;
      this.complete = true;
      this.say(`SORTIE COMPLETE · SCORE ${this.score}`, 'good', 999);
    }
    audio?.event({ type: 'mission' });
    this.index++;
  }

  // Where the pilot should be heading now, for the HUD cue and the ND.
  navTarget() {
    const world = this.world;
    const f = this.flight;
    const m = this.current;
    let point;
    let label;
    if (m.id === 'departure') {
      const g = world.course.gates[0];
      point = g ? g.centre : world.course.fix;
      label = world.sortie.departure.label.toUpperCase();
    } else if (m.id === 'gates' && this.gateIndex < world.course.gates.length) {
      point = world.course.gates[this.gateIndex].centre;
      label = `GATE ${this.gateIndex + 1}`;
    } else {
      const rw = world.runway;
      const l = rw.toLocal(f.pos.x, f.pos.z);
      const onFinal = l.along > -rw.halfLength - world.sortie.finalDistance - 500 && Math.abs(l.across) < 600;
      const thr = rw.toWorld(-rw.halfLength, 0);
      point = onFinal ? new THREE.Vector3(thr.x, rw.elevation, thr.z) : world.course.fix;
      label = onFinal ? `RWY ${rw.numbers[0]}` : 'FINAL FIX';
    }
    return {
      point,
      label,
      distance: Math.hypot(point.x - f.pos.x, point.z - f.pos.z),
      bearing: bearingTo(f.pos, point),
    };
  }
}
