// The sortie: DEPARTURE, then GATE RUN (a gate sortie) or INTERCEPT (a combat sortie), then
// RECOVERY. Every step ticks from live flight or combat state, never a timer, and stays ticked once
// true. Scores gates, kills (and the combat penalties), mission bonuses, a landing bonus scaled by
// how gentle the touchdown was and how close to the centreline, and a stop bonus. Also supplies the
// navigation target (next gate, nearest target, departure goal or final fix) for the HUD and ND.
import { MISSIONS, SCORE, UNITS } from './config.js';
import { clamp } from './noise.js';
import { angleDiffDeg, bearingDeg, RAD, Vec3 } from './vec.js';
import { coastZ } from './world.js';

export class Missions {
  // mode is 'sortie' or 'combat'; combat is the Combat instance a combat sortie reads.
  constructor(world, flight, mode = 'sortie', combat = null) {
    this.world = world;
    this.flight = flight;
    this.mode = mode;
    this.combat = combat;
    this.prevPos = new Vec3();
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
    if (this.combat) this.combat.targets.forEach((t, i) => (fill[`t${i + 1}`] = t.name));
    const template = MISSIONS[this.mode] || MISSIONS.sortie;
    this.missions = template.map((m) => ({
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
    this.prevPos.copy(this.flight.pos);
    const course = this.world.course;
    for (let i = 0; i < course.gates.length; i++) course.setState(i, 'pending');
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

  // Flight events (liftoff, touchdown, crash, fuel, damage) feed the steps and the message line.
  // Returns cues ('gate', 'mission') for the sound layer to play.
  onEvent(e) {
    const f = this.flight;
    const cues = [];
    if (e.type === 'liftoff' && this.liftoffSpeed === null) this.liftoffSpeed = e.speed;
    if (e.type === 'crash') {
      this.failed = e.cause;
      this.say(`${e.cause} · ${Math.round(e.speed * UNITS.KT)} KT · press R`, 'bad', 999);
    }
    if (e.type === 'fuelOut') this.say('FUEL EXHAUSTED · ENGINES SPOOLING DOWN', 'bad', 6);
    if (e.type === 'gearLocked') this.say('GEAR HANDLE LOCKED ON THE GROUND', 'warn');
    if (e.type === 'gearFixed') this.say('FIXED GEAR · NOTHING TO RETRACT', 'info', 2);
    if (e.type === 'tailStrike') this.say('TAIL STRIKE', 'bad');
    if (e.type === 'damage' && (e.cause === 'overstress' || e.cause === 'overspeed')) this.say(`${e.cause === 'overstress' ? 'OVER G' : 'OVERSPEED'} · HULL ${Math.round(e.hull)}%`, 'warn', 2);
    if (e.type === 'touchdown') {
      const kindText = { landing: 'TOUCHDOWN', hard: 'HARD LANDING', belly: 'BELLY LANDING', offfield: 'OFF-FIELD LANDING' }[e.kind];
      this.say(`${kindText} · ${Math.round(e.sink * UNITS.FPM)} FPM`, e.kind === 'landing' ? 'good' : 'warn', 4);
      if (this.current.id === 'recovery' && e.surface === 'runway' && e.runway === this.world.runway && (e.kind === 'landing' || e.kind === 'hard')) {
        const tf = f.f;
        const soft = 1 - clamp((e.sink - tf.touchSoft) / (tf.touchSafe - tf.touchSoft), 0, 1);
        const centre = 1 - clamp(Math.abs(e.across) / e.runway.halfWidth, 0, 1);
        const bonus = Math.round(SCORE.landingMax * soft + SCORE.centrelineMax * centre);
        this.landing = { sink: e.sink, across: e.across, bonus };
        this.score += bonus;
        this.tick('touchdown', true);
        this.say(`LANDING BONUS +${bonus}`, 'good', 5);
        cues.push('mission');
      }
    }
    return cues;
  }

  // Combat events: kills tick the intercept steps and score; a dry trigger costs points.
  onCombatEvent(e) {
    const cues = [];
    if (e.type === 'kill') {
      this.score += e.score;
      const i = this.combat.targets.indexOf(e.target);
      if (this.current.id === 'intercept') this.tick(`kill${i + 1}`, true);
      else this.missions.forEach((m) => m.id === 'intercept' && (m.steps[i].done = true));
      this.say(`${e.target.name} DESTROYED · +${e.score}`, 'good', 3);
      cues.push('gate');
    } else if (e.type === 'dry') {
      this.score -= e.penalty;
      this.say(`${e.weapon} · NO TARGET IN CONE · −${e.penalty}`, 'warn', 2.5);
    } else if (e.type === 'lock') this.say(`LOCK · ${e.target.name}`, 'info', 1.5);
    else if (e.type === 'overheat') this.say('GUN OVERHEAT · COOLING', 'warn', 2.5);
    else if (e.type === 'system') this.say(e.system === 'engine' ? 'ENGINE HIT · THRUST REDUCED' : 'CONTROLS HIT · ROLL BIAS', 'bad', 4);
    else if (e.type === 'playerHit') this.say(`HIT BY ${e.source} · HULL ${Math.round(e.hull)}%`, 'bad', 2);
    return cues;
  }

  update(dt) {
    const f = this.flight;
    const world = this.world;
    const cues = [];
    for (const m of this.messages) m.age += dt;
    this.messages = this.messages.filter((m) => m.age < m.ttl);
    // Travel has no mission clock: missions only carry the message line there.
    if (this.complete || this.failed || this.mode === 'travel' || this.mode === 'hop') {
      this.prevPos.copy(f.pos);
      return cues;
    }
    const m = this.current;
    const rw = world.runway;

    if (m.id === 'departure') {
      this.tick('throttle', f.throttle >= 0.9 || (f.engine.kind === 'jet' ? f.n1 > 0.9 : f.rpm >= f.engine.max * 0.92));
      // A lift-off at Vr ticks at once. An early, ballooned lift-off still ticks once the aircraft
      // is plainly flying (at Vr and clear of the ground), so it can never strand the departure.
      const flying = f.airspeed >= f.f.rotateSpeed && f.agl * UNITS.FT >= 35;
      this.tick('rotate', !f.onGround && this.liftoffSpeed !== null && (this.liftoffSpeed >= f.f.rotateSpeed * 0.95 || flying));
      this.tick('gearUp', !f.onGround && (f.f.fixedGear || (f.gearTarget === 1 && f.gear >= 0.99)));
      this.tick('climb', !f.onGround && f.agl * UNITS.FT >= f.f.climbAglFt);
      const kind = world.sortie.departure.kind;
      const gone = kind === 'ridge' ? world.spineSide(f.pos.x, f.pos.z) > 0 : f.pos.z < coastZ(f.pos.x) - 500 && world.heightAt(f.pos.x, f.pos.z) < 0;
      this.tick('depart', !f.onGround && gone);
    } else if (m.id === 'gates') {
      this.gateTimer += dt;
      const course = world.course;
      if (this.gateIndex < course.gates.length) {
        const miss = course.crossed(this.gateIndex, this.prevPos, f.pos);
        if (miss >= 0) {
          course.setState(this.gateIndex, 'done');
          this.score += SCORE.gate;
          this.tick(`gate${this.gateIndex + 1}`, true);
          this.say(`GATE ${this.gateIndex + 1} · +${SCORE.gate}`, 'good', 2.5);
          cues.push('gate');
          this.gateIndex++;
          if (this.gateIndex < course.gates.length) course.setState(this.gateIndex, 'next');
        }
      }
    } else if (m.id === 'intercept') {
      this.gateTimer += dt;
    } else if (m.id === 'recovery') {
      const thr = rw.toWorld(-rw.halfLength, 0);
      const target = this.mode === 'sortie' ? world.course.fix : thr;
      this.tick('turnBack', !f.onGround && angleDiffDeg(f.heading, bearingDeg(f.pos, target)) < 45);
      this.tick('gearDown', f.gearTarget === 0 && f.gear === 0);
      const l = rw.toLocal(f.pos.x, f.pos.z);
      const runwayHeading = (rw.heading * RAD + 360) % 360;
      this.tick('lineUp', !f.onGround && angleDiffDeg(f.heading, runwayHeading) < 15 && Math.abs(l.across) < 150 && l.along < -rw.halfLength - 300 && l.along > -rw.halfLength - 12000);
      this.tick('stop', f.stopped && f.surface === 'runway' && world.runwayAt(f.pos.x, f.pos.z) === rw && m.steps.find((s) => s.id === 'touchdown').done);
    }

    if (m.steps.every((s) => s.done)) cues.push(...this.finishMission());
    this.prevPos.copy(f.pos);
    return cues;
  }

  finishMission() {
    const m = this.current;
    if (m.id === 'departure') {
      this.score += SCORE.departureBonus;
      this.say(`DEPARTURE COMPLETE · +${SCORE.departureBonus}`, 'good', 4);
      if (this.mode === 'sortie') this.world.course.setState(0, 'next');
      else this.say('WEAPONS FREE · SPACE GUN · F MISSILE', 'info', 5);
    } else if (m.id === 'gates' || m.id === 'intercept') {
      const bonus = SCORE.gateRunBonus + Math.max(0, Math.round((SCORE.gateRunPar - this.gateTimer) * SCORE.timeBonus));
      this.score += bonus;
      this.say(`${m.title} COMPLETE · +${bonus}`, 'good', 4);
    } else {
      this.score += SCORE.stopBonus;
      this.complete = true;
      this.say(`SORTIE COMPLETE · SCORE ${this.score}`, 'good', 999);
    }
    this.index++;
    return ['mission'];
  }

  // Where the pilot should be heading now, for the HUD cue and the ND.
  navTarget() {
    const world = this.world;
    const f = this.flight;
    const m = this.current;
    let point;
    let label;
    if (m.id === 'departure' && this.mode === 'sortie') {
      const g = world.course.gates[0];
      point = g ? g.centre : world.course.fix;
      label = world.sortie.departure.label.toUpperCase();
    } else if (m.id === 'gates' && this.gateIndex < world.course.gates.length) {
      point = world.course.gates[this.gateIndex].centre;
      label = `GATE ${this.gateIndex + 1}`;
    } else if ((m.id === 'intercept' || m.id === 'departure') && this.combat && this.combat.liveTargets.length) {
      let best = null;
      let bestD = Infinity;
      for (const t of this.combat.liveTargets) {
        const d = t.pos.distanceTo(f.pos);
        if (d < bestD) {
          bestD = d;
          best = t;
        }
      }
      point = best.pos;
      label = best.name;
    } else {
      const rw = world.runway;
      const l = rw.toLocal(f.pos.x, f.pos.z);
      const onFinal = l.along > -rw.halfLength - world.sortie.finalDistance - 500 && Math.abs(l.across) < 600;
      const thr = rw.toWorld(-rw.halfLength, 0);
      point = onFinal || this.mode !== 'sortie' ? new Vec3(thr.x, rw.elevation, thr.z) : world.course.fix;
      label = onFinal || this.mode !== 'sortie' ? `RWY ${rw.numbers[0]}` : 'FINAL FIX';
    }
    return {
      point,
      label,
      distance: Math.hypot(point.x - f.pos.x, point.z - f.pos.z),
      bearing: bearingDeg(f.pos, point),
    };
  }
}
