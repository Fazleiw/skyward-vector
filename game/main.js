// Skyward Vector: boot and the frame loop. The game is split in two: core/ is the simulation
// (world, flight, missions, combat, travel) in plain JavaScript with no renderer and no DOM, and
// render/ plus hud/ draw it with three.js and a 2D canvas. This file owns one of each, steps the
// core, hands its events to the HUD, the effects and the sound, and draws a frame.
// ?shot=<name> freezes the simulation in a scripted state from shots.js for screenshots;
// ?aircraft=<id>&field=<id>&mode=<sortie|combat|travel> skips the hangar.
import { CAMERA, FLEET, MODES, SEED, TIME_OF_DAY } from './core/config.js';
import { CITY_SITES, createWorldModel, travelSites } from './core/world.js';
import { FlightModel } from './core/flight.js';
import { Missions } from './core/missions.js';
import { Combat } from './core/combat.js';
import { createTravel, chooseNext, drainTravelEvents, travelTarget, updateTravel } from './core/travel.js';
import * as THREE from 'three';
import { AIRCRAFT_RIM, createAircraftModel } from './render/aircraft.js';
import { createAudio } from './render/audio.js';
import { createCameraRig } from './render/camera.js';
import { createCockpit } from './render/cockpit.js';
import { createEffects } from './render/effects.js';
import { GLOW_VIEWPORT } from './render/glow.js';
import { createScene } from './render/scene.js';
import { createHangar } from './hud/hangar.js';
import { createHud } from './hud/hud.js';
import { createInput } from './hud/input.js';
import { SHOTS } from './shots.js';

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
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(CAMERA.fovBase, 1, CAMERA.near * 0.2, CAMERA.far);
    const shot = SHOTS[params.get('shot')];
    const modeParam = MODES.some((m) => m.id === params.get('mode')) ? params.get('mode') : 'sortie';
    this.mode = shot?.mode || modeParam;
    this.aircraftId = shot?.aircraft || (FLEET[params.get('aircraft')] ? params.get('aircraft') : 'rajawali');
    this.fieldId = shot?.field || params.get('field') || 'jakarta';

    // The core: one world model and one travel log for the whole session.
    this.world = createWorldModel(this.fieldId, SEED);
    this.travel = createTravel(travelSites());

    // The presentation: scene, effects, camera, HUD, sound, input.
    this.view3d = createScene(this.scene, this.renderer, this.world, this.travel);
    this.input = createInput(window);
    this.audio = createAudio();
    this.hud = createHud(this.hudCanvas, this.world);
    this.rig = createCameraRig(this.camera);
    this.effects = createEffects(this.scene);

    this.state = 'hangar';
    this.paused = false;
    this.frozen = false;
    this.help = false;
    this.time = 0;
    this.timeOfDay = 'day';
    this.freeCamera = null;
    this.flight = null;
    this.combat = null;
    this.setAircraft(this.aircraftId, this.fieldId, this.mode);
    this.hangar = createHangar(document.getElementById('hangar'), {
      onChange: (a, f, m) => this.setAircraft(a, f, m),
      onStart: () => this.startFlight(),
    });
    this.hangar.set(this.aircraftId, this.fieldId, this.mode);
    window.addEventListener('resize', () => this.resize());
    for (const ev of ['keydown', 'mousedown']) window.addEventListener(ev, () => this.audio.start(), { once: true });
    this.resize();
  }

  // Build the selected airframe at the selected field for the selected mode.
  setAircraft(id, fieldId, mode = this.mode) {
    const spec = FLEET[id];
    if (this.model) {
      this.scene.remove(this.model.group);
      this.model.group.traverse((o) => o.geometry?.dispose());
    }
    this.aircraftId = id;
    this.fieldId = fieldId;
    this.mode = mode;
    this.model = createAircraftModel(spec);
    this.scene.add(this.model.group);
    this.cockpit = createCockpit(spec, this.model);
    this.world.setActiveField(fieldId, spec.wing.semiSpan * 2);
    this.view3d.sync();
    if (this.flight) this.flight.setType(spec);
    else this.flight = new FlightModel(this.world, spec);
    if (this.combat) this.combat.reset();
    else this.combat = new Combat(this.world, this.flight);
    this.combat.active = false;
    this.missions = new Missions(this.world, this.flight, mode, mode === 'combat' ? this.combat : null);
    this.view3d.sky.setShadowRadius(Math.max(45, spec.wing.semiSpan * 1.6));
    this.audio.setEngineKind(spec.flight.engine.kind);
    this.effects.clear();
    this.input.resetControls();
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
    if (view === 'walk') this.cockpit.standUp();
    if (this.state !== 'hangar') this.input.setMode(view === 'walk' ? 'walk' : 'flight');
  }

  setTimeOfDay(name) {
    this.timeOfDay = name;
    this.view3d.setTimeOfDay(name);
    this.cockpit.setInteriorLight(name === 'dusk' ? 0.85 : 1.0);
    const night = (TIME_OF_DAY[name] || TIME_OF_DAY.day).night;
    AIRCRAFT_RIM.value.setHex(night ? 0xffa070 : 0x8fb8ff).multiplyScalar(night ? 0.35 : 0.5);
  }

  // A fresh start on the runway for the current mode: flight, combat range, missions, travel target.
  restart() {
    this.flight.reset();
    this.combat.reset();
    this.combat.active = this.mode === 'combat';
    this.missions.reset();
    chooseNext(this.travel, this.flight.pos);
    this.input.resetControls();
    this.effects.clear();
  }

  startFlight() {
    this.state = 'flight';
    this.hangar.show(false);
    this.restart();
    this.input.setMode('flight');
    this.setView('chase');
    this.rig.snap(this.ctx());
    const what = this.mode === 'travel' ? 'TRAVEL · FIND THE NAMED PLACES' : `RWY ${this.world.runway.numbers[0]} · SHIFT FOR POWER`;
    this.missions.say(`${FLEET[this.aircraftId].name.toUpperCase()} · ${what}`, 'info', 6);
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
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    GLOW_VIEWPORT.value = h * this.renderer.getPixelRatio();
    const dpr = this.renderer.getPixelRatio();
    this.hudCanvas.width = Math.round(w * dpr);
    this.hudCanvas.height = Math.round(h * dpr);
    this.hudCanvas.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  handle(action) {
    if (this.state === 'hangar') {
      if (['left', 'right', 'up', 'down', 'confirm', 'mode'].includes(action)) this.hangar.action(action);
      return;
    }
    const f = this.flight;
    if (action === 'gear') f.toggleGear();
    else if (action === 'reset') {
      this.restart();
      this.setView(this.rig.view === 'walk' ? 'cockpit' : this.rig.view);
      this.rig.snap(this.ctx());
    } else if (action === 'mute') this.audio.toggleMute();
    else if (action === 'pause') this.paused = !this.paused;
    else if (action === 'help') this.help = !this.help;
    else if (action === 'parkingBrake') this.input.state.parkingBrake = !this.input.state.parkingBrake;
    else if (action === 'back') this.toHangar();
    else if (action === 'camera') {
      const next = { chase: 'cockpit', cockpit: 'walk', walk: 'chase' }[this.rig.view] || 'chase';
      this.setView(next);
      this.rig.snap(this.ctx());
    }
  }

  // Copy the core attitude and state onto the aircraft model.
  syncModel(dt) {
    const f = this.flight;
    const m = this.model;
    m.group.position.set(f.pos.x, f.pos.y, f.pos.z);
    m.group.quaternion.set(f.quat.x, f.quat.y, f.quat.z, f.quat.w);
    m.setGear(f.gear);
    m.setEngines({ rpm: f.engine.kind === 'jet' ? 0 : f.rpm, n1: f.n1 }, dt);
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
    for (const c of this.missions.update(dt)) cue(c);
  }

  navTarget() {
    if (this.mode === 'travel') return travelTarget(this.travel, this.flight.pos, this.world.groundHeight);
    return this.missions.navTarget();
  }

  frame(dt) {
    this.time += dt;
    for (const a of this.input.drain()) this.handle(a);
    const controls = this.input.update(dt);
    if (this.shotControls) Object.assign(controls, this.shotControls(this));
    const f = this.flight;
    if (this.state === 'flight' && !this.paused && !this.frozen) {
      this.simulate(dt, controls);
      if (this.rig.view === 'walk') {
        const w = this.input.walk();
        this.cockpit.stepWalk(w.move, w.look, w.crouch, dt);
      }
    }
    this.syncModel(dt);
    const nav = this.navTarget();
    this.cockpit.update(f, controls, nav, this.time);
    if (this.rig.view === 'free' && this.freeCamera) {
      this.camera.position.copy(this.freeCamera.pos);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(this.freeCamera.look);
      this.camera.fov = this.freeCamera.fov ?? CAMERA.fovBase;
      this.camera.updateProjectionMatrix();
    } else this.rig.update(dt, this.ctx());
    this.view3d.update(this.time, this.camera, f.pos, { showRings: this.mode === 'sortie', showBeacons: this.mode === 'travel' });
    this.effects.syncCombat(this.mode === 'combat' ? this.combat : null, dt, this.time);
    this.effects.update(dt);
    this.renderer.render(this.scene, this.camera);
    const inside = this.rig.view === 'cockpit' || this.rig.view === 'walk';
    this.hud.draw({
      mode: this.state === 'hangar' ? 'hangar' : this.mode,
      view: this.rig.view === 'free' ? 'chase' : this.rig.view,
      flight: f, missions: this.missions, combat: this.combat, travel: this.travel, nav, camera: this.camera,
      world: this.world, spec: f.spec, field: this.world.field, region: this.region(), time: this.time,
      paused: this.paused, help: this.help, muted: this.audio.muted,
    });
    this.audio.update(f, inside);
  }
}

function boot() {
  setBoot('SKYWARD VECTOR · building world…');
  const game = new Game();
  window.__game = game;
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
    if (shotName && frames === readyAt) window.__shotReady = true;
    statusTimer += dt;
    if (statusTimer > 2) {
      statusTimer = 0;
      const nav = game.navTarget();
      const m = game.missions.current;
      statusLine.textContent = game.mode === 'travel'
        ? `Travel: ${nav ? `${nav.label}, ${Math.round(nav.distance)} metres` : 'every place found'}`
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
