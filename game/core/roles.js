// Which airframe may fly which mode, and what happens when a pick does not fit. The fighter is the
// only aircraft on the training range and never flies travel; the civil fleet never sees combat;
// the hop belongs to the ultralight. Every entry point (hangar, URL, scripted shot) routes its
// aircraft/mode pair through route(), so a fighter never lands in a travel cabin by accident.
// Pure core: reads config tables only.
import { FLEET, FLEET_ORDER, MODES } from './config.js';

export function modeById(id) {
  return MODES.find((m) => m.id === id) || null;
}

// Does this mode accept this airframe?
export function modeAllows(mode, spec) {
  const m = typeof mode === 'string' ? modeById(mode) : mode;
  if (!m || !spec) return false;
  if (m.fleet === 'any') return true;
  if (m.fleet === 'civil' || m.fleet === 'fighter') return spec.category === m.fleet;
  return Array.isArray(m.fleet) && m.fleet.includes(spec.id);
}

export function allowedModes(spec) {
  return MODES.filter((m) => modeAllows(m, spec)).map((m) => m.id);
}

// What an airframe flies when nothing else is asked: the range for the fighter, the hop for the
// ultralight, a gate sortie for everything else.
export function defaultMode(spec) {
  if (spec.category === 'fighter') return 'combat';
  if (modeAllows('hop', spec)) return 'hop';
  return 'sortie';
}

// The first airframe in hangar order that a mode accepts.
export function defaultAircraft(modeId) {
  return FLEET_ORDER.find((id) => modeAllows(modeId, FLEET[id])) || FLEET_ORDER[0];
}

// Resolve a requested pair. `prefer` says which half of the request wins when the two disagree:
// 'aircraft' keeps the airframe and moves the mode (picking a card in the hangar), 'mode' keeps
// the mode and moves the airframe (picking a mode). Unknown ids fall back to defaults.
export function route(aircraftId, modeId, prefer = 'aircraft') {
  const known = FLEET[aircraftId] ? aircraftId : null;
  const mode = modeById(modeId) ? modeId : null;
  if (known && mode && modeAllows(mode, FLEET[known])) return { aircraft: known, mode, changed: false };
  if (prefer === 'mode' && mode) return { aircraft: defaultAircraft(mode), mode, changed: true };
  const aircraft = known || (mode ? defaultAircraft(mode) : 'rajawali');
  return { aircraft, mode: mode && modeAllows(mode, FLEET[aircraft]) ? mode : defaultMode(FLEET[aircraft]), changed: true };
}

// A start request from the URL (?aircraft=&mode=), either half possibly missing. An explicit mode
// always wins, because it names what to play: ?mode=combat, with or without an airliner named,
// flies the Walet on the range. With no mode the named aircraft is kept and flies its own default.
export function routeRequest(aircraftId, modeId) {
  const aircraft = FLEET[aircraftId] ? aircraftId : 'rajawali';
  return route(aircraft, modeId || defaultMode(FLEET[aircraft]), modeId ? 'mode' : 'aircraft');
}

// Can the pilot stand up and walk? Only in an airframe with a walkable deck, never in a seat that
// straps in, and only when the aircraft is parked or high enough to fly itself for a while.
// Returns { ok, reason }; the reason is shown on the HUD when the answer is no.
export function walkAllowed(spec, flight, minAglFt, ftPerMetre) {
  const c = spec.cockpit;
  if (!c.walk || !c.walk.length) return { ok: false, reason: `${c.seatedReason || 'SEATED'} · NO ROOM TO STAND · DRAG TO LOOK, I PANEL` };
  if (flight.crashed) return { ok: false, reason: 'AIRFRAME DOWN · R TO RESTART' };
  if (flight.onGround) {
    return flight.stopped ? { ok: true, reason: 'PARKED · BRAKES HELD' } : { ok: false, reason: 'STOP ON THE GROUND BEFORE LEAVING THE SEAT' };
  }
  if (flight.agl * ftPerMetre < minAglFt) return { ok: false, reason: `TOO LOW TO LEAVE THE SEAT · ABOVE ${minAglFt} FT AGL` };
  return { ok: true, reason: 'AUTOPILOT HOLDS WINGS LEVEL AND ALTITUDE' };
}
