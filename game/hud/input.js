// Keyboard and mouse. Flight keys become smoothed control axes and a throttle lever; walk mode
// reuses WASD for movement; one-shot keys queue actions. The mouse never flies the aircraft: a drag
// (any button, no pointer lock needed) or a pointer-locked move turns the head in the seat, swings
// the chase camera, or looks around while walking, and main.js routes it by view.
// Flight: WASD/arrows pitch and roll, Q/E yaw, Shift/Ctrl (or +/-) throttle, Space brake on the
// ground and gun trigger in the air (range only), F missile, B parking brake, G gear, R restart,
// M mute, P pause, C camera, V recentre view, I inspect panel, Y radar range, T Capung hop,
// H help, Esc hangar.
// Walk: WASD move, X crouch; the throttle lever and the stick stay where the pilot left them.
// Hangar: Enter/arrows/Tab.
// A key still held when the mode changes (W walking aft when C drops back to the chase view) is
// ignored until it is released, so it never turns into stick, lever or footsteps in the new mode.
// The throttle lever and the parking brake survive every mode change.
const ACTIONS = {
  KeyG: 'gear', KeyR: 'reset', KeyM: 'mute', KeyP: 'pause', KeyC: 'camera', KeyB: 'parkingBrake',
  Enter: 'confirm', Escape: 'back', KeyH: 'help', KeyV: 'recenter', KeyI: 'inspect', KeyT: 'hop', KeyY: 'radarRange',
};
const HANGAR_KEYS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', KeyA: 'left', KeyD: 'right', KeyW: 'up', KeyS: 'down', Tab: 'mode', KeyT: 'hop' };
const BLOCK = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab']);

export function createInput(target = window) {
  const held = new Set();
  const stale = new Set(); // held across a mode change, ignored until released
  const queue = [];
  const look = { x: 0, y: 0 };
  let dragging = false;
  const state = {
    mode: 'hangar', // hangar | flight | walk
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0,
    parkingBrake: true,
    pointerLock: false, // whether the browser granted it; the drag fallback works either way
  };

  target.addEventListener('keydown', (e) => {
    if (e.target?.matches?.('select, input, textarea, button, [contenteditable="true"]')) return;
    if (BLOCK.has(e.code)) e.preventDefault();
    if (e.repeat) return;
    held.add(e.code);
    if (state.mode === 'hangar' && HANGAR_KEYS[e.code]) queue.push(HANGAR_KEYS[e.code]);
    else if (ACTIONS[e.code]) queue.push(ACTIONS[e.code]);
    if (state.mode === 'walk' && e.code === 'KeyX') queue.push('crouch');
  });
  target.addEventListener('keyup', (e) => {
    if (e.target?.matches?.('select, input, textarea, button, [contenteditable="true"]')) return;
    held.delete(e.code);
    stale.delete(e.code);
  });
  target.addEventListener('blur', () => {
    held.clear();
    stale.clear();
    dragging = false;
  });
  const onCanvas = (e) => e.target?.tagName === 'CANVAS' || e.target === document.body || e.target === document.documentElement;
  target.addEventListener('mousedown', (e) => {
    if (state.mode === 'hangar' || !onCanvas(e)) return;
    dragging = true;
    if (state.mode === 'walk' && !document.pointerLockElement) {
      // Ask once per click; a refusal (or no API at all) leaves the drag look working.
      try {
        const p = document.body.requestPointerLock?.();
        p?.catch?.(() => {});
      } catch {
        /* pointer lock unavailable: drag look still works */
      }
    }
  });
  target.addEventListener('mouseup', () => (dragging = false));
  target.addEventListener('mousemove', (e) => {
    if (state.mode === 'hangar') return;
    if (dragging || document.pointerLockElement) {
      look.x += e.movementX || 0;
      look.y += e.movementY || 0;
    }
  });
  target.addEventListener('dblclick', (e) => {
    if (state.mode !== 'hangar' && onCanvas(e)) queue.push('recenter');
  });
  target.addEventListener('contextmenu', (e) => {
    if (state.mode !== 'hangar') e.preventDefault();
  });
  document.addEventListener?.('pointerlockchange', () => (state.pointerLock = !!document.pointerLockElement));

  const down = (c) => held.has(c) && !stale.has(c);
  const any = (...codes) => codes.some(down);

  return {
    state,
    // Advance the analog axes and the throttle; returns the controls the flight model reads.
    // Only the flight mode moves anything: walking holds the stick centred and the lever still.
    update(dt) {
      const flying = state.mode === 'flight';
      const pitchT = flying ? (any('KeyS', 'ArrowDown') ? 1 : 0) - (any('KeyW', 'ArrowUp') ? 1 : 0) : 0;
      const rollT = flying ? (any('KeyD', 'ArrowRight') ? 1 : 0) - (any('KeyA', 'ArrowLeft') ? 1 : 0) : 0;
      const yawT = flying ? (any('KeyE') ? 1 : 0) - (any('KeyQ') ? 1 : 0) : 0;
      const k = Math.min(1, dt * 7);
      state.pitch += (pitchT - state.pitch) * k;
      state.roll += (rollT - state.roll) * k;
      state.yaw += (yawT - state.yaw) * k;
      if (flying) {
        const more = any('ShiftLeft', 'ShiftRight', 'Equal', 'NumpadAdd', 'PageUp');
        const less = any('ControlLeft', 'ControlRight', 'Minus', 'NumpadSubtract', 'PageDown');
        state.throttle = Math.min(1, Math.max(0, state.throttle + ((more ? 1 : 0) - (less ? 1 : 0)) * 0.55 * dt));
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
        brake: state.parkingBrake || (flying && down('Space')),
        gun: flying && down('Space'),
        missile: flying && down('KeyF'),
      };
    },
    // Mouse look accumulated since the last call, in pixels.
    takeLook() {
      const l = { x: look.x, y: look.y };
      look.x = 0;
      look.y = 0;
      return l;
    },
    // Walk-mode movement keys.
    walk() {
      return {
        move: {
          forward: (any('KeyW', 'ArrowUp') ? 1 : 0) - (any('KeyS', 'ArrowDown') ? 1 : 0),
          strafe: (any('KeyD', 'ArrowRight') ? 1 : 0) - (any('KeyA', 'ArrowLeft') ? 1 : 0),
        },
        crouch: down('KeyX'),
      };
    },
    drain() {
      return queue.splice(0, queue.length);
    },
    setMode(mode) {
      if (mode !== state.mode) {
        for (const c of held) stale.add(c);
        // The stick springs back to centre; the lever and the brake stay where they were.
        state.pitch = state.roll = state.yaw = 0;
      }
      state.mode = mode;
      dragging = false;
      if (mode !== 'walk' && document.pointerLockElement) document.exitPointerLock?.();
    },
    resetControls() {
      state.pitch = state.roll = state.yaw = 0;
      state.throttle = 0;
      state.parkingBrake = true;
    },
  };
}
