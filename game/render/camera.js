// The camera rig. Chase: a spring that sits behind and above the aircraft, follows its heading
// and pitch but only a quarter of its roll (so the horizon never whips), widens the field of view
// with speed, buffets in the stall and never dips into the terrain. Cockpit: the pilot's eye in
// the seat. Walk: the standing pilot's eye from the cockpit's clamped walker. Orbit: a slow turn
// around the parked aircraft for the hangar. Crash: a slow orbit around the wreck.
// The mouse (drag, or pointer lock where the browser grants it) turns the head in the seat, with the
// torso leaning out on a shoulder check, and swings the chase camera round the aircraft; neither
// moves the controls. V (or a double-click) recentres; I leans in to read the panel.
import * as THREE from 'three';
import { CAMERA } from '../core/config.js';
import { smoothstep } from '../core/noise.js';

export function createCameraRig(camera) {
  const followQ = new THREE.Quaternion();
  const bodyQ = new THREE.Quaternion(); // the core attitude, copied into three's type
  const offset = new THREE.Vector3();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const tmpQ = new THREE.Quaternion();
  const tmpV = new THREE.Vector3();
  const look = new THREE.Vector3();
  let orbitAngle = 0.6;
  const lean = new THREE.Vector3();
  const rig = {
    view: 'chase',
    // Optional overrides for scripted shots: offset multipliers and an extra look offset.
    shot: null,
    cockpitLook: { yaw: 0, pitch: -0.08 },
    chaseOrbit: { yaw: 0, pitch: 0 }, // mouse swing of the chase camera round the aircraft
    inspect: false, // leaning in to read the panel
    inspectBlend: 0,
  };

  // Mouse look, in pixels of movement. In the seat it turns the head; in chase it swings the camera.
  rig.look = (dx, dy) => {
    const s = CAMERA.mouseSensitivity;
    if (rig.view === 'cockpit') {
      const l = rig.cockpitLook;
      l.yaw = THREE.MathUtils.clamp(l.yaw - dx * s, -CAMERA.lookYawMax, CAMERA.lookYawMax);
      l.pitch = THREE.MathUtils.clamp(l.pitch - dy * s, CAMERA.lookPitchMin, CAMERA.lookPitchMax);
      rig.inspect = false;
    } else if (rig.view === 'chase') {
      const o = rig.chaseOrbit;
      o.yaw = (o.yaw - dx * s + Math.PI * 3) % (Math.PI * 2) - Math.PI;
      o.pitch = THREE.MathUtils.clamp(o.pitch + dy * s, CAMERA.chaseOrbitPitchMin, CAMERA.chaseOrbitPitchMax);
    }
  };
  rig.recenter = () => {
    rig.cockpitLook.yaw = 0;
    rig.cockpitLook.pitch = -0.08;
    rig.chaseOrbit.yaw = 0;
    rig.chaseOrbit.pitch = 0;
    rig.inspect = false;
  };
  rig.toggleInspect = () => {
    rig.inspect = !rig.inspect;
    if (rig.inspect) {
      rig.cockpitLook.yaw = 0;
      rig.cockpitLook.pitch = CAMERA.inspectPitch;
    } else rig.cockpitLook.pitch = -0.08;
  };
  // The seated eye: the design eye plus a lean that follows the head. Looking over a shoulder moves
  // the head out toward that side and a little forward, the way a pilot checks a wingtip; inspect
  // brings it forward over the panel. Bounded to a few centimetres, so it can never reach the glass
  // or the panel (the QA probe measures this against the real geometry).
  rig.seatEye = (cockpit) => {
    const l = rig.cockpitLook;
    const side = Math.sin(THREE.MathUtils.clamp(l.yaw, -Math.PI / 2, Math.PI / 2));
    const back = Math.max(0, -Math.cos(l.yaw)); // looking aft: lean out further
    lean.set(-side * CAMERA.leanSide * (1 + back * 0.5), 0, -Math.abs(side) * CAMERA.leanForward - rig.inspectBlend * 0.1);
    lean.y = -rig.inspectBlend * 0.03 + Math.max(0, l.pitch) * 0.02;
    return cockpit.seatEye.clone().add(lean);
  };

  function attitude(flight) {
    const q = flight.quat;
    return bodyQ.set(q.x, q.y, q.z, q.w);
  }

  function followFrame(flight, out) {
    euler.setFromQuaternion(attitude(flight), 'YXZ');
    euler.set(euler.x * 0.6, euler.y, euler.z * 0.25, 'YXZ');
    return out.setFromEuler(euler);
  }

  rig.snap = (ctx) => {
    followFrame(ctx.flight, followQ);
    offset.set(0, 0, 0);
    rig.update(0, ctx, true);
  };

  rig.update = (dt, ctx, snap = false) => {
    const { flight, model, cockpit, world } = ctx;
    const spec = flight.spec;
    model.group.updateMatrixWorld(true);

    if (rig.view === 'cockpit' || rig.view === 'walk') {
      rig.inspectBlend += ((rig.inspect && rig.view === 'cockpit' ? 1 : 0) - rig.inspectBlend) * (snap ? 1 : Math.min(1, dt * 6));
      const eye = rig.view === 'walk' ? cockpit.walkEye() : rig.seatEye(cockpit);
      camera.position.copy(model.group.localToWorld(eye));
      const ang = rig.view === 'walk' ? cockpit.walk : rig.cockpitLook;
      tmpQ.setFromEuler(euler.set(ang.pitch, ang.yaw, 0, 'YXZ'));
      camera.quaternion.copy(attitude(flight)).multiply(tmpQ);
      camera.up.set(0, 1, 0).applyQuaternion(bodyQ);
      camera.fov = rig.view === 'walk' ? CAMERA.walkFov : THREE.MathUtils.lerp(CAMERA.cockpitFov, CAMERA.inspectFov, rig.inspectBlend);
      camera.updateProjectionMatrix();
      return;
    }

    if (rig.view === 'orbit' || flight.crashed) {
      orbitAngle += dt * (flight.crashed ? 0.15 : 0.12);
      const r = Math.max(spec.body.length, spec.wing.semiSpan * 2) * (flight.crashed ? 1.6 : 1.05) + 8;
      camera.position.set(flight.pos.x + Math.sin(orbitAngle) * r, flight.pos.y + r * 0.28, flight.pos.z + Math.cos(orbitAngle) * r);
      const floor = world.groundHeight(camera.position.x, camera.position.z) + CAMERA.groundClearance;
      camera.position.y = Math.max(camera.position.y, floor);
      camera.up.set(0, 1, 0);
      camera.lookAt(flight.pos.x, flight.pos.y + spec.body.radius * 0.5, flight.pos.z);
      camera.fov = CAMERA.fovBase;
      camera.updateProjectionMatrix();
      return;
    }

    // Chase.
    const ch = spec.chase;
    const shot = rig.shot;
    followFrame(flight, tmpQ);
    if (snap) followQ.copy(tmpQ);
    else followQ.slerp(tmpQ, 1 - Math.exp(-CAMERA.rotSpring * dt));
    tmpV.set((shot?.x ?? 0) * ch.distance, ch.height * (shot?.y ?? 1), ch.distance * (shot?.z ?? 1));
    // The mouse swing: round the aircraft's vertical, then up or down, in the follow frame.
    const o = rig.chaseOrbit;
    if (o.yaw !== 0 || o.pitch !== 0) {
      const r = tmpV.length();
      const base = Math.atan2(tmpV.y, Math.hypot(tmpV.x, tmpV.z));
      const el = THREE.MathUtils.clamp(base + o.pitch, -0.35, 1.35);
      const az = Math.atan2(tmpV.x, tmpV.z) + o.yaw;
      tmpV.set(Math.sin(az) * Math.cos(el) * r, Math.sin(el) * r, Math.cos(az) * Math.cos(el) * r);
    }
    tmpV.applyQuaternion(followQ);
    if (snap) offset.copy(tmpV);
    else offset.lerp(tmpV, 1 - Math.exp(-CAMERA.spring * dt));
    camera.position.copy(flight.pos).add(offset);
    if (flight.stall > 0.05 && !flight.onGround) {
      const s = CAMERA.stallShake * ch.distance * flight.stall;
      camera.position.x += (Math.random() - 0.5) * s;
      camera.position.y += (Math.random() - 0.5) * s;
    }
    const floor = world.groundHeight(camera.position.x, camera.position.z) + CAMERA.groundClearance + spec.body.radius;
    if (camera.position.y < floor) camera.position.y = floor;
    look.set(0, ch.height * 0.25 + (shot?.lookY ?? 0) * ch.height, -ch.lookAhead * (shot?.lookZ ?? 1)).applyQuaternion(followQ).add(flight.pos);
    camera.up.set(0, 1, 0).applyQuaternion(followQ);
    camera.lookAt(look);
    const fast = smoothstep(flight.f.rotateSpeed * 0.6, flight.f.vne, flight.airspeed);
    camera.fov = shot?.fov ?? THREE.MathUtils.lerp(CAMERA.fovBase, CAMERA.fovFast, fast);
    camera.updateProjectionMatrix();
  };

  return rig;
}
