// The hands-off hold that flies the aircraft while the pilot is out of the seat: wings level and the
// altitude it had when the pilot stood up. It only writes the stick (pitch and roll); the throttle
// and the gear stay exactly where the pilot left them, so walking back to the seat changes
// nothing but who holds the controls. On the ground it holds the brakes and the stick centred.
// Pure core: state is a plain object the caller keeps, the flight model is read, never written.
import { clamp } from './noise.js';

export function engageHold(flight) {
  return { altitude: flight.altitude, heading: flight.heading };
}

// Stick commands for this frame. The PD gains are gentle on purpose: a widebody and a turboprop
// both settle without porpoising, and nothing here can pull past a quarter of full stick in pitch.
export function holdControls(hold, flight) {
  if (flight.onGround) return { pitch: 0, roll: 0, yaw: 0, brake: true };
  const bankRate = -flight.omega.z;
  const roll = clamp(-(flight.bank * 2.2 + bankRate * 1.1), -0.6, 0.6);
  const altError = clamp(hold.altitude - flight.altitude, -60, 60);
  const pitch = clamp(altError * 0.006 - flight.verticalSpeed * 0.05 - flight.omega.x * 1.4, -0.25, 0.25);
  return { pitch, roll, yaw: 0, brake: false };
}
