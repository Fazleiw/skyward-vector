// Keyboard and mouse. Flight keys become smoothed control axes and a throttle lever; walk mode
// reuses WASD for movement with pointer-locked mouse look; one-shot keys queue actions.
// WASD/arrows pitch and roll, Q/E yaw, Shift/Ctrl (or +/-) throttle, Space brake on the ground and
// gun trigger in the air, F missile, B parking brake, G gear, R reset, M mute, P pause, C camera,
// X crouch, Enter/arrows/Tab in the hangar.
const ACTIONS = {
  KeyG: 'gear', KeyR: 'reset', KeyM: 'mute', KeyP: 'pause', KeyC: 'camera', KeyB: 'parkingBrake',
  Enter: 'confirm', Escape: 'back', KeyH: 'help',
};
const HANGAR_KEYS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', KeyA: 'left', KeyD: 'right', KeyW: 'up', KeyS: 'down', Tab: 'mode' };
const BLOCK = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab']);

export function createInput(target = window) {
  const held = new Set();
  const queue = [];
  const look = { x: 0, y: 0 };
  const state = {
    mode: 'hangar', // hangar | flight | walk
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0,
    parkingBrake: true,
  };

  target.addEventListener('keydown', (e) => {
    if (BLOCK.has(e.code)) e.preventDefault();
    if (e.repeat) return;
    held.add(e.code);
    if (state.mode === 'hangar' && HANGAR_KEYS[e.code]) queue.push(HANGAR_KEYS[e.code]);
    else if (ACTIONS[e.code]) queue.push(ACTIONS[e.code]);
    if (state.mode === 'walk' && e.code === 'KeyX') queue.push('crouch');
  });
  target.addEventListener('keyup', (e) => held.delete(e.code));
  target.addEventListener('blur', () => held.clear());
  target.addEventListener('mousemove', (e) => {
    if (state.mode === 'walk' && document.pointerLockElement) {
      look.x += e.movementX;
      look.y += e.movementY;
    }
  });
  target.addEventListener('mousedown', () => {
    if (state.mode === 'walk' && !document.pointerLockElement) document.body.requestPointerLock?.();
    queue.push('click');
  });

  const any = (...codes) => codes.some((c) => held.has(c));

  return {
    state,
    // Advance the analog axes and the throttle; returns the controls the flight model reads.
    update(dt) {
      const flying = state.mode === 'flight';
      const pitchT = flying ? (any('KeyS', 'ArrowDown') ? 1 : 0) - (any('KeyW', 'ArrowUp') ? 1 : 0) : 0;
      const rollT = flying ? (any('KeyD', 'ArrowRight') ? 1 : 0) - (any('KeyA', 'ArrowLeft') ? 1 : 0) : 0;
      const yawT = state.mode !== 'hangar' ? (any('KeyE') ? 1 : 0) - (any('KeyQ') ? 1 : 0) : 0;
      const k = Math.min(1, dt * 7);
      state.pitch += (pitchT - state.pitch) * k;
      state.roll += (rollT - state.roll) * k;
      state.yaw += (yawT - state.yaw) * k;
      if (state.mode !== 'hangar') {
        const up = any('ShiftLeft', 'ShiftRight', 'Equal', 'NumpadAdd', 'PageUp');
        const down = any('ControlLeft', 'ControlRight', 'Minus', 'NumpadSubtract', 'PageDown');
        state.throttle = Math.min(1, Math.max(0, state.throttle + ((up ? 1 : 0) - (down ? 1 : 0)) * 0.55 * dt));
        if (state.throttle > 0.3 && state.parkingBrake) {
          state.parkingBrake = false;
          queue.push('brakeReleased');
        }
      }
      return {
        pitch: state.pitch,
        roll: state.roll,
        yaw: state.yaw,
        throttle: state.throttle,
        brake: state.parkingBrake || held.has('Space'),
        gun: flying && held.has('Space'),
        missile: flying && held.has('KeyF'),
      };
    },
    // Walk-mode movement and the mouse look accumulated since the last call.
    walk() {
      const move = {
        forward: (any('KeyW', 'ArrowUp') ? 1 : 0) - (any('KeyS', 'ArrowDown') ? 1 : 0),
        strafe: (any('KeyD', 'ArrowRight') ? 1 : 0) - (any('KeyA', 'ArrowLeft') ? 1 : 0),
      };
      const l = { x: look.x, y: look.y };
      look.x = 0;
      look.y = 0;
      return { move, look: l, crouch: held.has('KeyX') };
    },
    drain() {
      return queue.splice(0, queue.length);
    },
    setMode(mode) {
      state.mode = mode;
      if (mode !== 'walk' && document.pointerLockElement) document.exitPointerLock?.();
    },
    resetControls() {
      state.pitch = state.roll = state.yaw = 0;
      state.throttle = 0;
      state.parkingBrake = true;
    },
  };
}
