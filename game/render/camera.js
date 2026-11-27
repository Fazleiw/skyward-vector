// The camera rig. Chase: a spring that sits behind and above the aircraft, follows its heading
// and pitch but only a quarter of its roll (so the horizon never whips), widens the field of view
// with speed, buffets in the stall and never dips into the terrain. Cockpit: the pilot's eye in
// the seat. Walk: the standing pilot's eye from the cockpit's clamped walker. Orbit: a slow turn
// around the parked aircraft for the hangar. Crash: a slow orbit around the wreck.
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
  const rig = {
    view: 'chase',
    // Optional overrides for scripted shots: offset multipliers and an extra look offset.
    shot: null,
    cockpitLook: { yaw: 0, pitch: -0.08 },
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
      const eye = rig.view === 'walk' ? cockpit.walkEye() : cockpit.seatEye.clone();
      camera.position.copy(model.group.localToWorld(eye));
      const ang = rig.view === 'walk' ? cockpit.walk : rig.cockpitLook;
      tmpQ.setFromEuler(euler.set(ang.pitch, ang.yaw, 0, 'YXZ'));
      camera.quaternion.copy(attitude(flight)).multiply(tmpQ);
      camera.up.set(0, 1, 0).applyQuaternion(bodyQ);
      camera.fov = rig.view === 'walk' ? CAMERA.walkFov : CAMERA.cockpitFov;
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
    tmpV.set((shot?.x ?? 0) * ch.distance, ch.height * (shot?.y ?? 1), ch.distance * (shot?.z ?? 1)).applyQuaternion(followQ);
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
