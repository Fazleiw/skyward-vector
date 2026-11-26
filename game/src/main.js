// Skyward Vector: boot, the hangar, the sortie and the frame loop. Wires the world, the selected
// airframe (model, cockpit, flight model), missions, camera rig, HUD, audio, input and effects.
// ?shot=<name> freezes the simulation in a scripted state from shots.js for screenshots;
// ?aircraft=<id>&field=<id> skips the hangar.
import * as THREE from 'three';
import { CAMERA, FLEET, SEED } from './config.js';
import { createAircraftModel } from './aircraft.js';
import { createAudio } from './audio.js';
import { createCameraRig } from './camera.js';
import { createCockpit } from './cockpit.js';
import { createEffects } from './effects.js';
import { FlightModel } from './flight.js';
import { CITY_SITES } from './geography.js';
import { GLOW_VIEWPORT } from './glow.js';
import { createHangar } from './hangar.js';
import { createHud } from './hud.js';
import { createInput } from './input.js';
import { Missions } from './missions.js';
import { SHOTS } from './shots.js';
import { createWorld } from './world.js';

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
    this.aircraftId = shot?.aircraft || (FLEET[params.get('aircraft')] ? params.get('aircraft') : 'rajawali');
    this.fieldId = shot?.field || params.get('field') || 'jakarta';
    this.world = createWorld(this.scene, this.renderer, this.fieldId);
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
    this.setAircraft(this.aircraftId, this.fieldId);
    this.hangar = createHangar(document.getElementById('hangar'), {
      onChange: (a, f) => this.setAircraft(a, f),
      onStart: () => this.startFlight(),
    });
    this.hangar.set(this.aircraftId, this.fieldId);
    window.addEventListener('resize', () => this.resize());
    for (const ev of ['keydown', 'mousedown']) window.addEventListener(ev, () => this.audio.start(), { once: true });
    this.resize();
  }

  // Build the selected airframe at the selected field: model, cockpit, flight model, course.
  setAircraft(id, fieldId) {
    const spec = FLEET[id];
    if (this.model) {
      this.scene.remove(this.model.group);
      this.model.group.traverse((o) => o.geometry?.dispose());
    }
    this.aircraftId = id;
    this.fieldId = fieldId;
    this.model = createAircraftModel(spec);
    this.scene.add(this.model.group);
    this.cockpit = createCockpit(spec, this.model);
    this.world.setActiveField(fieldId, spec.wing.semiSpan * 2);
    if (this.flight) this.flight.setType(spec);
    else this.flight = new FlightModel(this.world, spec);
    this.missions = new Missions(this.world, this.flight);
    this.world.sky.setShadowRadius(Math.max(45, spec.wing.semiSpan * 1.6));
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
    this.world.setTimeOfDay(name);
    this.cockpit.setInteriorLight(name === 'dusk' ? 0.85 : 1.0);
  }

  startFlight() {
    this.state = 'flight';
    this.hangar.show(false);
    this.flight.reset();
    this.missions.reset();
    this.input.resetControls();
    this.input.setMode('flight');
    this.setView('chase');
    this.rig.snap(this.ctx());
    this.missions.say(`${FLEET[this.aircraftId].name.toUpperCase()} · RWY ${this.world.runway.numbers[0]} · SHIFT FOR POWER`, 'info', 6);
  }

  toHangar() {
    this.state = 'hangar';
    this.input.setMode('hangar');
    this.flight.reset();
    this.setView('orbit');
    this.hangar.show(true);
  }

  // Freeze the game in a named scripted state.
  applyShot(name) {
    const shot = SHOTS[name];
    if (!shot) throw new Error(`unknown shot ${name}`);
    this.state = shot.hangar ? 'hangar' : 'flight';
    this.frozen = true;
    this.setTimeOfDay(shot.time);
    this.input.setMode(shot.hangar ? 'hangar' : 'flight');
    this.setView(shot.view === 'free' ? 'chase' : shot.view);
    this.rig.view = shot.view;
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
      if (['left', 'right', 'up', 'down', 'confirm'].includes(action)) this.hangar.action(action);
      return;
    }
    const f = this.flight;
    if (action === 'gear') f.toggleGear();
    else if (action === 'reset') {
      f.reset();
      this.missions.reset();
      this.input.resetControls();
      this.effects.clear();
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

  syncModel(dt) {
    const f = this.flight;
    const m = this.model;
    m.group.position.copy(f.pos);
    m.group.quaternion.copy(f.quat);
    m.setGear(f.gear);
    m.setEngines({ rpm: f.engine.kind === 'jet' ? 0 : f.rpm, n1: f.n1 }, dt);
    m.setLights(this.time);
    m.setFlex(f.flex);
  }

  region() {
    const p = this.flight.pos;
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

  frame(dt) {
    this.time += dt;
    for (const a of this.input.drain()) this.handle(a);
    const controls = this.input.update(dt);
    const f = this.flight;
    if (this.state === 'flight' && !this.paused && !this.frozen) {
      f.update(dt, controls);
      for (const e of f.drainEvents()) {
        this.missions.onEvent(e, this.audio);
        this.audio.event(e);
        if (e.type === 'crash') this.effects.crash(e.position, f.spec.body.length / 8);
        if (e.type === 'touchdown') this.effects.touchdown(f.pos.clone().setY(f.pos.y - f.f.gearHeight), e.sink, f.spec.body.length / 10);
      }
      this.missions.update(dt, this.audio);
      if (this.rig.view === 'walk') {
        const w = this.input.walk();
        this.cockpit.stepWalk(w.move, w.look, w.crouch, dt);
      }
    }
    this.syncModel(dt);
    const nav = this.missions.navTarget();
    this.cockpit.update(f, controls, nav, this.time);
    if (this.rig.view === 'free' && this.freeCamera) {
      this.camera.position.copy(this.freeCamera.pos);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(this.freeCamera.look);
      this.camera.fov = CAMERA.fovBase;
      this.camera.updateProjectionMatrix();
    } else this.rig.update(dt, this.ctx());
    this.world.update(this.time, this.camera, f.pos);
    this.effects.update(dt);
    this.renderer.render(this.scene, this.camera);
    const inside = this.rig.view === 'cockpit' || this.rig.view === 'walk';
    this.hud.draw({
      mode: this.state, view: this.rig.view === 'free' ? 'chase' : this.rig.view, flight: f, missions: this.missions, nav, camera: this.camera,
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
  else if (params.has('aircraft') || params.has('field')) game.startFlight();
  else game.toHangar();

  const clock = new THREE.Clock();
  let frames = 0;
  let statusTimer = 0;
  function loop() {
    const dt = Math.min(clock.getDelta(), 0.05);
    game.frame(dt);
    frames++;
    if (shotName && frames === 4) window.__shotReady = true;
    statusTimer += dt;
    if (statusTimer > 2) {
      statusTimer = 0;
      const m = game.missions.current;
      statusLine.textContent = `${m.title}: ${m.steps.filter((s) => !s.done).map((s) => s.label)[0] || 'complete'}`;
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
