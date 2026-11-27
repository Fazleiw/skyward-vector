// Deterministic tests for graphics profiles and heading-up radar projection.
import { QUALITY_PROFILES, QUALITY_ORDER, nextQuality, qualityProfile } from '../game/render/quality.js';
import { RADAR_RANGES_NM, radarContacts, projectRadarPoint } from '../game/hud/radar.js';

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` · ${detail}` : ''}`);
  if (!ok) failed++;
}

check('unknown quality safely defaults to medium', qualityProfile('wat').id === 'medium');
check('quality cycle is stable', nextQuality('low') === 'medium' && nextQuality('medium') === 'high' && nextQuality('high') === 'low');
check('render workload rises by tier', QUALITY_ORDER.every((id, i, a) => !i || QUALITY_PROFILES[id].renderScale > QUALITY_PROFILES[a[i - 1]].renderScale));
check('low disables expensive passes', !QUALITY_PROFILES.low.shadows && !QUALITY_PROFILES.low.clouds && !QUALITY_PROFILES.low.reflections && !QUALITY_PROFILES.low.waterNormals);
check('high has more shadow, reflection and surface detail than medium', QUALITY_PROFILES.high.shadowMap > QUALITY_PROFILES.medium.shadowMap && QUALITY_PROFILES.high.reflectionStrength > QUALITY_PROFILES.medium.reflectionStrength && QUALITY_PROFILES.high.surfaceDetail > QUALITY_PROFILES.medium.surfaceDetail && QUALITY_PROFILES.high.cloudDetail > QUALITY_PROFILES.medium.cloudDetail);

const ownship = { pos: { x: 100, z: 200 }, heading: 0 };
const ahead = projectRadarPoint(ownship, { x: 100, z: 200 - 1852 }, 2);
const right = projectRadarPoint(ownship, { x: 100 + 1852, z: 200 }, 2);
const behind = projectRadarPoint(ownship, { x: 100, z: 200 + 100 }, 2);
const far = projectRadarPoint(ownship, { x: 100, z: 200 - 4000 }, 2);
check('north heading plots north ahead', Math.abs(ahead.right) < 1e-9 && Math.abs(ahead.ahead - 0.5) < 1e-9);
check('north heading plots east right', Math.abs(right.right - 0.5) < 1e-9 && Math.abs(right.ahead) < 1e-9);
check('behind contact is detected', behind.behind && behind.inRange);
check('off-range contact is detected', !far.inRange && !far.behind);
const eastOwnship = { ...ownship, heading: 90 };
const eastAhead = projectRadarPoint(eastOwnship, { x: 100 + 1852, z: 200 }, 2);
check('projection rotates heading-up', Math.abs(eastAhead.right) < 1e-9 && Math.abs(eastAhead.ahead - 0.5) < 1e-9);
const drone = { id: 'real', kind: 'drone', alive: true, pos: { x: 0, z: 0 } };
const ground = { id: 'ground', kind: 'radar', alive: true, pos: { x: 0, z: 0 } };
const dead = { id: 'dead', kind: 'drone', alive: false, pos: { x: 0, z: 0 } };
const contacts = radarContacts({ targets: [drone, ground, dead], missile: { target: drone } });
check('only live simulated drones become contacts', contacts.length === 1 && contacts[0].id === 'real' && contacts[0].selected);
check('range set is practical and ordered', RADAR_RANGES_NM.join(',') === '2,5,10,20');

process.exit(failed ? 1 : 0);
