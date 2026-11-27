// Skyward Vector: boot and the frame loop. The game is split in two: core/ is the simulation
// (world, flight, missions, combat, travel, the hop, roles, the walk autopilot) in plain JavaScript
// with no renderer and no DOM, and render/ plus hud/ draw it with three.js and a 2D canvas. This
// file owns one of each, steps the core, hands its events to the HUD, the effects and the sound,
// and draws a frame.
// ?shot=<name> freezes the simulation in a scripted state from shots.js for screenshots;
// ?aircraft=<id>&field=<id>&mode=<hop|sortie|travel|combat> skips the hangar. Any aircraft/mode
// pair is routed through core/roles.js, so the fighter only ever flies the range and the civil
// fleet never sees combat; when the pair does not fit, the explicit mode wins.
import { CAMERA, FLEET, SEED, TIME_OF_DAY, UNITS } from './core/config.js';
import { CITY_SITES, createWorldModel, travelSites } from './core/world.js';
import { FlightModel } from './core/flight.js';
import { Missions } from './core/missions.js';
import { Combat } from './core/combat.js';
import { Hop } from './core/hop.js';
import { engageHold, holdControls } from './core/autopilot.js';
import { modeById, routeRequest, walkAllowed } from './core/roles.js';
import { createTravel, chooseNext, drainTravelEvents, travelTarget, updateTravel } from './core/travel.js';
import * as THREE from 'three';
import { AIRCRAFT_RIM, createAircraftModel } from './render/aircraft.js';
import { createAudio } from './render/audio.js';
import { createCameraRig } from './render/camera.js';
import { createCockpit } from './render/cockpit.js';
import { createEffects } from './render/effects.js';
import { createGateRings, createHopMarks } from './render/gates.js';
import { GLOW_VIEWPORT } from './render/glow.js';
import { createReflections } from './render/reflect.js';
import { qualityProfile } from './render/quality.js';
import { createScene } from './render/scene.js';
import { createHangar } from './hud/hangar.js';
import { createHud } from './hud/hud.js';
import { createInput } from './hud/input.js';
import { createRecords } from './hud/records.js';
import { RADAR_RANGES_NM } from './hud/radar.js';
import { QA, SHOTS } from './shots.js';

const params = new URLSearchParams(location.search);
const bootLine = document.getElementById('boot');
const statusLine = document.getElementById('status');

function setBoot(text) {
  bootLine.textContent = text;
}

function createRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(params.has('shot') ? 1 : Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  return renderer;
}

class Game {
  constructor() {
    this.viewCanvas = document.getElementById('view');
    this.hudCanvas = document.getElementById('hud');
    this.renderer = createRenderer(this.viewCanvas);
    this.quality = qualityProfile(params.get('quality') || (() => {
      try { return localStorage.getItem('skyward-vector-quality'); } catch { return null; }
    })());
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(CAMERA.fovBase, 1, CAMERA.near * 0.2, CAMERA.far);
    const shot = SHOTS[params.get('shot')];
    // An explicit mode in the URL wins (?mode=combat flies the Walet whatever aircraft is named).
    const picked = routeRequest(shot?.aircraft || params.get('aircraft'), shot?.mode || params.get('mode'));
    this.mode = picked.mode;
    this.aircraftId = picked.aircraft;
    this.fieldId = shot?.field || params.get('field') || (picked.mode === 'hop' ? 'calder' : 'jakarta');

    // The core: one world model and one travel log for the whole session.
    this.world = createWorldModel(this.fieldId, SEED);
    this.travel = createTravel(travelSites());

    // The presentation: scene, reflections, effects, camera, HUD, sound, input.
    this.view3d = createScene(this.scene, this.renderer, this.world, this.travel);
    this.reflections = createReflections(this.renderer, this.view3d.sky.uniforms);
    // The sky boots at day: build its environment map now, so the first airframe (and the live
    // day cockpit, which never passes through setTimeOfDay) reflects a real sky.
    if (this.quality.reflections) this.reflections.refresh('day');
    this.input = createInput(window);
    this.audio = createAudio();
    this.hud = createHud(this.hudCanvas, this.world);
    this.rig = createCameraRig(this.camera);
    this.effects = createEffects(this.scene);
    this.records = createRecords();
    this.radarRangeIndex = 1;

    this.state = 'hangar';
    this.paused = false;
    this.frozen = false;
    this.help = false;
    this.time = 0;
    this.timeOfDay = 'day';
    this.freeCamera = null;
    this.flight = null;
    this.combat = null;
    this.hop = null;
    this.hold = null; // the autopilot hold while the pilot is out of the seat
    this.setAircraft(this.aircraftId, this.fieldId, this.mode);
    this.hangar = createHangar(document.getElementById('hangar'), {
      onChange: (a, f, m) => this.setAircraft(a, f, m),
      onStart: () => this.startFlight(),
    });
    this.hangar.set(this.aircraftId, this.fieldId, this.mode);
    this.qualitySelect = document.getElementById('quality');
    this.qualitySelect.value = this.quality.id;
    this.qualitySelect.addEventListener('change', () => this.setQuality(this.qualitySelect.value));
    window.addEventListener('resize', () => this.resize());
    for (const ev of ['keydown', 'mousedown']) window.addEventListener(ev, () => this.audio.start(), { once: true });
    this.setQuality(this.quality.id, false);
  }

  setQuality(value, persist = true) {
    const profile = qualityProfile(value);
    this.quality = profile;
    if (this.qualitySelect) this.qualitySelect.value = profile.id;
    this.renderer.shadowMap.enabled = profile.shadows;
    this.view3d.setQuality(profile);
    const env = profile.reflections ? this.reflections.refresh(this.timeOfDay || 'day') : null;
    if (this.model) this.model.setEnvironment(env, profile.reflectionStrength);
    if (this.cockpit) this.cockpit.setEnvironment(env, profile.reflectionStrength);
    this.resize();
    if (persist) {
      try { localStorage.setItem('skyward-vector-quality', profile.id); } catch { /* optional */ }
    }
    window.__qualityProfile = { ...profile };
  }

  // Build the selected airframe at the selected field for the selected mode.
  setAircraft(id, fieldId, mode = this.mode) {
    const spec = FLEET[id];
    if (this.model) {
      this.scene.remove(this.model.group);
      this.model.dispose();
    }
    this.aircraftId = id;
    this.fieldId = fieldId;
    this.mode = mode;
    this.model = createAircraftModel(spec);
    this.scene.add(this.model.group);
    this.cockpit = createCockpit(spec, this.model);
    const env = this.reflections.texture();
    this.model.setEnvironment(env, this.quality.reflectionStrength);
    this.cockpit.setEnvironment(env, this.quality.reflectionStrength);
    this.world.setActiveField(fieldId, spec.wing.semiSpan * 2);
    this.view3d.sync();
    if (this.flight) this.flight.setType(spec);
    else this.flight = new FlightModel(this.world, spec);
    if (this.combat) this.combat.reset();
    else this.combat = new Combat(this.world, this.flight);
    this.combat.active = false;
    if (this.hop) this.hop.reset();
    else {
      this.hop = new Hop(this.world, this.flight);
      this.hopRings = createGateRings(this.scene, this.hop.course);
      this.hopMarks = createHopMarks(this.scene, this.hop, this.world);
    }
    this.hopRings.sync();
    this.missions = new Missions(this.world, this.flight, mode, mode === 'combat' ? this.combat : null);
    this.view3d.sky.setShadowRadius(Math.max(45, spec.wing.semiSpan * 1.6));
    this.audio.setEngineKind(spec.flight.engine.kind);
    this.effects.clear();
    this.input.resetControls();
    this.hold = null;
    this.rig.recenter();
    this.setView(this.state === 'hangar' ? 'orbit' : 'chase');
    this.rig.snap(this.ctx());
  }

  ctx() {
    return { flight: this.flight, model: this.model, cockpit: this.cockpit, world: this.world };
  }

  setView(view) {
    this.rig.view = view;
    const inside = view === 'cockpit' || view === 'walk';
    this.model.setCockpitView(inside);
    this.cockpit.setVisible(inside);
    this.cockpit.setInteriorLight(this.timeOfDay === 'dusk' ? 0.85 : 1.0);
    if (view === 'walk') {
      this.cockpit.standUp();
      this.hold = engageHold(this.flight);
    } else this.hold = null;
    if (view !== 'cockpit') this.rig.inspect = false;
    if (this.state !== 'hangar') this.input.setMode(view === 'walk' ? 'walk' : 'flight');
  }

  setTimeOfDay(name) {
    this.timeOfDay = name;
    this.view3d.setTimeOfDay(name);
    this.cockpit.setInteriorLight(name === 'dusk' ? 0.85 : 1.0);
    const night = (TIME_OF_DAY[name] || TIME_OF_DAY.day).night;
    AIRCRAFT_RIM.value.setHex(night ? 0xffa070 : 0x8fb8ff).multiplyScalar(night ? 0.35 : 0.5);
    // The environment map is rebuilt once per time of day, never per frame.
    const env = this.quality.reflections ? this.reflections.refresh(name) : null;
    this.model.setEnvironment(env, this.quality.reflectionStrength);
    this.cockpit.setEnvironment(env, this.quality.reflectionStrength);
  }

  // A fresh start on the runway for the current mode: flight, combat range, missions, hop, travel target.
  restart() {
    this.flight.reset();
    this.combat.reset();
    this.combat.active = this.mode === 'combat';
    this.missions.reset();
    this.hop.reset();
    this.hopRings.sync();
    chooseNext(this.travel, this.flight.pos);
    this.input.resetControls();
    this.effects.clear();
    this.hold = null;
  }

  startFlight() {
    this.state = 'flight';
    this.hangar.show(false);
    this.restart();
    this.input.setMode('flight');
    this.setView('chase');
    this.rig.snap(this.ctx());
    const name = FLEET[this.aircraftId].name.toUpperCase();
    const what = {
      travel: 'TRAVEL · FIND THE NAMED PLACES',
      hop: 'HOP · SHIFT FULL POWER · S TO ROTATE · THREAD THE RINGS',
      combat: `RANGE · RWY ${this.world.runway.numbers[0]} · SHIFT FOR POWER`,
    }[this.mode] || `RWY ${this.world.runway.numbers[0]} · SHIFT FOR POWER`;
    this.missions.say(`${name} · ${what}`, 'info', 6);
    this.missions.say('C CAMERA · DRAG MOUSE TO LOOK · V CENTRE · H HELP', 'info', 6);
  }

  // T: straight into the Capung hop at the current field, from flight or the hangar.
  startHop() {
    this.state = 'flight';
    this.setAircraft('capung', this.fieldId, 'hop');
    this.hangar.set('capung', this.fieldId, 'hop');
    this.startFlight();
  }

  toHangar() {
    this.state = 'hangar';
    this.input.setMode('hangar');
    this.flight.reset();
    this.combat.active = false;
    this.setView('orbit');
    this.hangar.show(true);
  }

  // Freeze the game in a named scripted state.
  applyShot(name) {
    const shot = SHOTS[name];
    if (!shot) throw new Error(`unknown shot ${name}`);
    this.state = shot.hangar ? 'hangar' : 'flight';
    this.frozen = !shot.live; // a live shot runs the real loop, with scripted controls if it has any
    this.shotControls = shot.controls || null;
    this.setTimeOfDay(shot.time);
    this.input.setMode(shot.hangar ? 'hangar' : 'flight');
    this.setView(shot.view === 'free' ? 'chase' : shot.view);
    this.rig.view = shot.view;
    this.combat.active = this.mode === 'combat';
    chooseNext(this.travel, this.flight.pos);
    shot.setup(this);
    if (shot.view === 'walk') {
      this.model.setCockpitView(true);
      this.cockpit.setVisible(true);
    }
    this.hangar.show(!!shot.hangar);
    this.syncModel(0);
    this.rig.snap(this.ctx());
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const renderDpr = Math.min(window.devicePixelRatio || 1, 2) * this.quality.renderScale;
    this.renderer.setPixelRatio(renderDpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    GLOW_VIEWPORT.value = h * this.renderer.getPixelRatio();
    // HUD is independent of WebGL render scale: Low remains just as legible as High.
    const hudDpr = Math.min(window.devicePixelRatio || 1, 2);
    this.hudCanvas.width = Math.round(w * hudDpr);
    this.hudCanvas.height = Math.round(h * hudDpr);
    this.hudCanvas.getContext('2d').setTransform(hudDpr, 0, 0, hudDpr, 0, 0);
  }

  // C: chase, then the seat, then (only where there is a deck to stand on, and only when the
  // aircraft can fly itself or is parked) the walk, then chase again. A refusal says why.
  cycleCamera() {
    const v = this.rig.view;
    if (v === 'chase') return this.setView('cockpit');
    if (v === 'cockpit') {
      const ok = walkAllowed(this.flight.spec, this.flight, CAMERA.walkMinAglFt, UNITS.FT);
      if (ok.ok) {
        this.setView('walk');
        this.missions.say(`WALK · ${ok.reason}`, 'info', 3.5);
      } else {
        this.missions.say(ok.reason, 'warn', 3.5);
        this.setView('chase');
      }
      return;
    }
    this.setView('chase');
  }

  handle(action) {
    if (this.state === 'hangar') {
      if (action === 'hop') this.startHop();
      else if (['left', 'right', 'up', 'down', 'confirm', 'mode'].includes(action)) this.hangar.action(action);
      return;
    }
    const f = this.flight;
    if (action === 'gear') f.toggleGear();
    else if (action === 'reset') {
      this.restart();
      this.setView(this.rig.view === 'walk' ? 'cockpit' : this.rig.view);
      this.rig.snap(this.ctx());
      if (this.mode === 'hop') this.missions.say('HOP RESET · SHIFT FULL POWER', 'info', 3);
    } else if (action === 'mute') this.audio.toggleMute();
    else if (action === 'pause') this.paused = !this.paused;
    else if (action === 'help') this.help = !this.help;
    else if (action === 'parkingBrake') this.input.state.parkingBrake = !this.input.state.parkingBrake;
    else if (action === 'back') this.toHangar();
    else if (action === 'recenter') this.rig.recenter();
    else if (action === 'inspect') {
      if (this.rig.view !== 'cockpit') this.setView('cockpit');
      this.rig.toggleInspect();
    } else if (action === 'hop') this.startHop();
    else if (action === 'radarRange') {
      this.radarRangeIndex = (this.radarRangeIndex + 1) % RADAR_RANGES_NM.length;
      this.missions.say(`RADAR RANGE · ${RADAR_RANGES_NM[this.radarRangeIndex]} NM`, 'info', 2);
    }
    else if (action === 'camera') {
      this.cycleCamera();
      this.rig.snap(this.ctx());
    }
  }

  // Copy the core attitude and state onto the aircraft model. dt is 0 when paused, so the
  // propeller, the plumes and the fans hold their exact frame.
  syncModel(dt) {
    const f = this.flight;
    const m = this.model;
    m.group.position.set(f.pos.x, f.pos.y, f.pos.z);
    m.group.quaternion.set(f.quat.x, f.quat.y, f.quat.z, f.quat.w);
    m.setGear(f.gear);
    m.setEngines({ rpm: f.engine.kind === 'jet' ? 0 : f.rpm, n1: f.n1, throttle: f.throttle }, dt);
    m.setLights(this.time);
    m.setFlex(f.flex);
  }

  // The region name under the minimap: the home field's region near the field, else the nearest city.
  region() {
    const p = this.flight.pos;
    const rw = this.world.runway;
    if (Math.hypot(p.x - rw.x, p.z - rw.z) < 7000) return this.world.field.region.toUpperCase();
    let best = 'ARCHIPELAGO';
    let bestD = 9000;
    for (const c of CITY_SITES) {
      const d = Math.hypot(p.x - c.x, p.z - c.z);
      if (d < bestD) {
        bestD = d;
        best = c.name.toUpperCase();
      }
    }
    return best;
  }

  // One simulation step of the core, and its events handed to whoever shows them.
  simulate(dt, controls) {
    const f = this.flight;
    const cue = (type) => this.audio.event({ type });
    f.update(dt, controls);
    for (const e of f.drainEvents()) {
      for (const c of this.missions.onEvent(e)) cue(c);
      if (this.mode === 'hop') this.hop.onEvent(e);
      this.audio.event(e);
      if (e.type === 'crash') this.effects.crash(e.position, f.spec.body.length / 8);
      if (e.type === 'touchdown') this.effects.touchdown({ x: f.pos.x, y: f.pos.y - f.f.gearHeight, z: f.pos.z }, e.sink, f.spec.body.length / 10);
    }
    if (this.mode === 'combat') {
      const fired = this.combat.shots;
      this.combat.update(dt, controls);
      if (this.combat.shots > fired) cue('gun');
      for (const e of this.combat.drainEvents()) {
        for (const c of this.missions.onCombatEvent(e)) cue(c);
        this.audio.event(e);
      }
    }
    if (this.mode === 'travel') {
      updateTravel(this.travel, f.pos, dt, f.airspeed, this.time);
      for (const e of drainTravelEvents(this.travel)) {
        this.missions.say(`DISCOVERED · ${e.place.name.toUpperCase()} · ${e.found}/${e.total}`, 'good', 4);
        cue('gate');
      }
    }
    if (this.mode === 'hop') this.hopEvents(dt, cue);
    for (const c of this.missions.update(dt)) cue(c);
  }

  hopEvents(dt, cue) {
    const hop = this.hop;
    hop.update(dt);
    for (const e of hop.drainEvents()) {
      if (e.type === 'liftoff') this.missions.say(e.short ? `SHORT TAKE-OFF · ${Math.round(e.distance)} M · +300` : `AIRBORNE AT ${Math.round(e.distance)} M · PAST THE LINE`, e.short ? 'good' : 'warn', 3);
      else if (e.type === 'ring') {
        this.missions.say(`RING ${e.index + 1} · ${e.index + 1 < hop.course.gates.length ? 'NEXT' : 'TURN BACK FOR THE BOX'}`, 'good', 2.5);
        cue('gate');
      } else if (e.type === 'ringMissed') this.missions.say(`RING ${e.index + 1} MISSED · ${Math.round(e.miss)} M OUT`, 'warn', 2.5);
      else if (e.type === 'touchdown') this.missions.say(e.onHome ? `TOUCHDOWN ${Math.round(e.spotMiss)} M FROM THE SPOT · BRAKE (SPACE)` : 'OFF THE RUNWAY', e.onHome ? 'info' : 'warn', 3);
      else if (e.type === 'done') {
        const best = this.records.offer(this.world.field.id, e.result);
        this.missions.say(`HOP ${e.result.score} · ${e.result.time.toFixed(1)} S${best ? ' · NEW BEST' : ''} · R RETRY`, 'good', 999);
        cue('mission');
      } else if (e.type === 'failed') this.missions.say('HOP OVER · R RETRY', 'bad', 999);
    }
  }

  navTarget() {
    if (this.mode === 'travel') return travelTarget(this.travel, this.flight.pos, this.world.groundHeight);
    if (this.mode === 'hop') return this.hopNav();
    return this.missions.navTarget();
  }

  // The hop's cue: the next ring, then the landing spot.
  hopNav() {
    const f = this.flight;
    const ring = this.hop.course.gates[this.hop.ringIndex];
    const rw = this.world.runway;
    const spot = rw.toWorld(this.hop.spotAlong, 0);
    const point = ring ? ring.centre : { x: spot.x, y: rw.elevation, z: spot.z };
    const label = ring ? `RING ${this.hop.ringIndex + 1}` : 'SPOT';
    return { point, label, distance: Math.hypot(point.x - f.pos.x, point.z - f.pos.z), bearing: (Math.atan2(point.x - f.pos.x, -(point.z - f.pos.z)) * 180 / Math.PI + 360) % 360 };
  }

  // The controls the simulation sees. Walking hands the stick to the hold (wings level, altitude)
  // and holds the brakes on the ground; the throttle stays at the lever the pilot set.
  controlsFor(controls) {
    if (this.rig.view !== 'walk' || !this.hold) return controls;
    const ap = holdControls(this.hold, this.flight);
    return { ...controls, pitch: ap.pitch, roll: ap.roll, yaw: 0, brake: ap.brake || this.input.state.parkingBrake, gun: false, missile: false };
  }

  frame(dt) {
    this.time += dt;
    for (const a of this.input.drain()) this.handle(a);
    let controls = this.input.update(dt);
    if (this.shotControls) Object.assign(controls, this.shotControls(this));
    controls = this.controlsFor(controls);
    this.controls = controls;
    const look = this.input.takeLook();
    const f = this.flight;
    const running = this.state === 'flight' && !this.paused && !this.frozen;
    if (running) this.simulate(dt, controls);
    if (this.rig.view === 'walk') {
      const w = this.input.walk();
      this.cockpit.stepWalk(running ? w.move : { forward: 0, strafe: 0 }, look, w.crouch, running ? dt : 0);
    } else if (!this.paused) this.rig.look(look.x, look.y);
    this.syncModel(this.paused ? 0 : dt);
    const nav = this.navTarget();
    const radarRangeNm = RADAR_RANGES_NM[this.radarRangeIndex];
    this.cockpit.update(f, controls, nav, this.time, this.mode === 'combat' ? this.combat : null, radarRangeNm);
    if (this.rig.view === 'free' && this.freeCamera) {
      this.camera.position.copy(this.freeCamera.pos);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(this.freeCamera.look);
      this.camera.fov = this.freeCamera.fov ?? CAMERA.fovBase;
      this.camera.updateProjectionMatrix();
    } else this.rig.update(dt, this.ctx());
    this.view3d.update(this.time, this.camera, f.pos, { showRings: this.mode === 'sortie', showBeacons: this.mode === 'travel' });
    this.hopRings.update(this.time, this.mode === 'hop' && this.state === 'flight');
    this.hopMarks.update(this.mode === 'hop' && this.state === 'flight');
    this.effects.syncCombat(this.mode === 'combat' ? this.combat : null, dt, this.time);
    this.effects.update(dt);
    this.renderer.render(this.scene, this.camera);
    const inside = this.rig.view === 'cockpit' || this.rig.view === 'walk';
    this.hud.draw({
      mode: this.state === 'hangar' ? 'hangar' : this.mode,
      view: this.rig.view === 'free' ? 'chase' : this.rig.view,
      flight: f, missions: this.missions, combat: this.combat, travel: this.travel, hop: this.hop, nav, camera: this.camera,
      world: this.world, spec: f.spec, field: this.world.field, region: this.region(), time: this.time,
      paused: this.paused, help: this.help, muted: this.audio.muted,
      best: this.mode === 'hop' ? this.records.best(this.world.field.id) : null, records: this.records.status,
      walkArea: this.cockpit.walkArea(), inspect: this.rig.inspect, orbiting: this.rig.chaseOrbit.yaw !== 0 || this.rig.chaseOrbit.pitch !== 0,
      modeName: modeById(this.mode)?.name ?? this.mode,
      radarRangeNm,
    });
    this.audio.update(f, inside);
  }
}

function boot() {
  setBoot('SKYWARD VECTOR · building world…');
  const game = new Game();
  window.__game = game;
  game.qa = QA;
  const shotName = params.get('shot');
  if (shotName) game.applyShot(shotName);
  else if (params.has('aircraft') || params.has('field') || params.has('mode')) game.startFlight();
  else game.toHangar();

  const clock = new THREE.Clock();
  const readyAt = SHOTS[shotName]?.frames ?? 6;
  let frames = 0;
  let statusTimer = 0;
  function loop() {
    const dt = Math.min(clock.getDelta(), 0.05);
    game.frame(dt);
    frames++;
    game.frames = frames;
    if (shotName && frames === readyAt) window.__shotReady = true;
    statusTimer += dt;
    if (statusTimer > 2) {
      statusTimer = 0;
      const nav = game.navTarget();
      const m = game.missions.current;
      statusLine.textContent = game.mode === 'travel'
        ? `Travel: ${nav ? `${nav.label}, ${Math.round(nav.distance)} metres` : 'every place found'}`
        : game.mode === 'hop'
          ? `Capung hop: ${nav ? `${nav.label}, ${Math.round(nav.distance)} metres` : ''}`
          : `${m.title}: ${m.steps.filter((s) => !s.done).map((s) => s.label)[0] || 'complete'}`;
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
  setBoot(`SKYWARD VECTOR · seed ${SEED} · ready`);
  setTimeout(() => bootLine.classList.add('hidden'), shotName ? 0 : 2500);
  if (shotName) bootLine.classList.add('hidden');
}

try {
  boot();
} catch (err) {
  bootLine.className = 'error';
  bootLine.textContent = `BOOT ERROR · ${err.message}`;
  console.error(err);
}
