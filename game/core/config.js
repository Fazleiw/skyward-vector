// Every tuning constant for Skyward Vector lives here: the world and its regions, the airfields,
// the cities, the fleet (geometry, livery, flight constants, cockpit), sorties, palette, lighting,
// camera, HUD, score, the modes, combat and travel. Distances are metres, speeds m/s, angles
// radians unless a name says otherwise. The HUD converts to knots and feet with UNITS and nowhere
// else. Plain data only: this file is core/ and becomes one Luau ModuleScript of tables.

const DEG = Math.PI / 180;

export const SEED = 1126;

export const UNITS = {
  DEG,
  KT: 1.943844, // m/s -> knots
  FT: 3.28084, // m -> feet
  FPM: 196.8504, // m/s -> feet per minute
};

// ---------------------------------------------------------------------------------------------
// World. x east, z south (north is -z, the renderer's forward). The volcanic archipelago sits
// around the origin; the mainland coast with Jakarta, Surabaya and Denpasar runs along the south.
export const WORLD = {
  size: 24000, // the coarse heightfield spans x and z in [-12000, 12000]
  grid: 320, // coarse cells per side (75 m)
  patchSize: 6000, // the fine patch around the active field
  patchGrid: 320, // fine cells per side (18.75 m)
  seaLevel: 0,
  seabed: -46,
  deepSeabed: -90,
  shelfDepth: -4,
  beachWidth: 0.07,
  islands: [
    { name: 'Calder', x: 0, z: 700, rx: 1340, rz: 1400, height: 120, rough: 1.0 },
    { name: 'Westreach', x: -2300, z: 450, rx: 640, rz: 820, height: 165, rough: 1.2 },
    { name: 'Emberkey', x: 2400, z: 1250, rx: 760, rz: 600, height: 140, rough: 1.1 },
    { name: 'Garam', x: 3700, z: 4060, rx: 2100, rz: 380, height: 60, rough: 0.7 }, // forms the Surabaya strait
  ],
  spine: {
    ax: -2500, az: -1950, bx: 2300, bz: -1650,
    width: 520, height: 440,
    saddleX: -350, saddleHeight: 92, saddleWidth: 560,
  },
  crater: { x: 520, z: 420, coneRadius: 740, peak: 450, rimRadius: 230, depth: 175 },
  // Mainland: the coastline is coastZ(x) in geography.js; inland the plain rises to volcanoes.
  mainland: {
    coastBase: 5200,
    coastWaves: [[300, 2100, 0.4], [180, 830, 1.7]], // amplitude, wavelength/2pi, phase
    plainHeight: 22,
    plainDepth: 2600, // metres inland before the hills start
    hillHeight: 380,
    edgeTaper: 11300, // |x| where the mainland starts to drop into the sea
    volcanoes: [
      { x: -4300, z: 10600, radius: 2600, peak: 1350 },
      { x: 5600, z: 10900, radius: 2900, peak: 1550 },
    ],
  },
  boundary: 11800, // past this the HUD warns the pilot to turn back
  fog: { near: 2400, far: 15000 },
  cloudHeight: 2400,
  forest: { count: 2600, minHeight: 6, maxHeight: 210, maxSlope: 0.55 },
  gateTube: 2.6,
  gateMinClearance: 70,
  craterPassHeight: 85,
};

// ---------------------------------------------------------------------------------------------
// Airfields. Runway positions on the mainland are given as x plus metres inland of the coast,
// resolved by geography.js. heading is the landing/take-off direction from threshold 1.
export const FIELDS = [
  {
    id: 'calder', name: 'Calder Strip', region: 'Archipelago', style: 'strip',
    runways: [{ x: -350, z: 950, heading: 0, length: 1500, width: 30, elevation: 14 }],
    sortie: 'archipelago',
  },
  {
    // Runway 27: landing west, so a short final has the skyline, Monas and the bay ahead and right.
    id: 'jakarta', name: 'Jakarta International', region: 'Jakarta', style: 'international',
    runways: [{ x: -2700, inland: 2600, heading: 270 * DEG, length: 3800, width: 60, elevation: 9 }],
    sortie: 'jakarta',
  },
  {
    id: 'surabaya', name: 'Surabaya Regional', region: 'Surabaya', style: 'regional',
    runways: [
      { x: 3400, inland: 2900, heading: 100 * DEG, length: 2700, width: 45, elevation: 12 },
      { x: 4500, inland: 2700, heading: 160 * DEG, length: 1600, width: 30, elevation: 12 },
    ],
    sortie: 'surabaya',
  },
  {
    id: 'denpasar', name: 'Denpasar Coastal', region: 'Denpasar', style: 'regional',
    runways: [{ x: 10200, inland: 1600, heading: 180 * DEG, length: 2900, width: 45, elevation: 6 }],
    sortie: 'denpasar',
  },
];

export const RUNWAY = {
  flattenCore: 90,
  flattenMargin: 160,
  lightSpacing: 60,
  papiDistance: 300,
  glideSlope: 3 * DEG,
};

// ---------------------------------------------------------------------------------------------
// Cities on the mainland coast. Positions are x plus metres inland of the coast.
export const CITIES = [
  {
    id: 'jakarta', name: 'Jakarta', x: -7600, inland: 700, radius: 3100, elevation: 6,
    density: 1.0, towerHeight: 230, midHeight: 70, towers: 170, mid: 900, low: 2600,
    river: [[-6300, -120], [-6450, 900], [-6150, 2100], [-6700, 3600]], // x, metres inland
    port: { x: -9300, width: 900, reach: 650 },
    landmarks: ['twinTowers', 'obelisk', 'stadium', 'bridge'],
    // Landmark sites in metres from the city centre (x east, z south) and their heights. They are
    // drawn taller than life so they still read from a runway 6 km away.
    obelisk: { dx: 2200, dz: 640, plinth: 14, shaft: 230, flame: 40, width: 15 },
    twinTowers: { dx: 620, dz: -420, height: 420, spire: 70 },
  },
  {
    id: 'surabaya', name: 'Surabaya', x: 3500, inland: 1200, radius: 2100, elevation: 6,
    density: 0.75, towerHeight: 120, midHeight: 46, towers: 40, mid: 520, low: 1600,
    shipyard: { x: 5200, width: 1000 },
    landmarks: ['strait-bridge'],
  },
  {
    id: 'denpasar', name: 'Denpasar', x: 8300, inland: 900, radius: 1700, elevation: 5,
    density: 0.5, towerHeight: 0, midHeight: 18, towers: 0, mid: 160, low: 1500,
    resort: { from: 6900, to: 9900 },
    terraces: { x: 8400, inland: 3200, radius: 1600 },
    landmarks: [],
  },
];

// ---------------------------------------------------------------------------------------------
// The fleet. One builder in aircraft.js reads geometry from these specs; flight.js reads
// flight; cockpit.js reads cockpit. Model space: nose toward -z, up +y, right wing +x, origin
// at the centre of gravity. Names are original.
export const FLEET = {
  kestrel: {
    id: 'kestrel', name: 'SV-2 Kestrel', role: 'Light single prop · trainer', tag: 'SV-2',
    category: 'civil', classLabel: 'Light single',
    body: { length: 7.82, radius: 0.64, noseZ: -3.52, nose: 'cowl', noseLength: 0.15, tailLength: 0.56, tailTip: 0.12, tailRise: 0.08, heightScale: 1.12, canopy: 'bubble', cabin: null, hump: null },
    wing: { semiSpan: 5.3, root: 0.35, rootChord: 1.81, tipChord: 0.7, rootLE: -0.95, sweep: 11.4 * DEG, dihedral: 5 * DEG, y: -0.42, thickness: 0.17, segments: 1, winglet: null, tipAccent: 4.5 },
    tail: { type: 'H', finHeight: 1.05, finBelow: 0.42, finRootChord: 0.68, finTipChord: 0.3, finSweep: 20 * DEG, finLE: 3.5, stabSpan: 1.9, stabRootChord: 0.91, stabTipChord: 0.48, stabSweep: 11 * DEG, stabLE: 3.25, stabY: 0.08 },
    engines: [{ kind: 'nose-prop', z: -3.55, propRadius: 1.12, blades: 3 }],
    gear: { nose: { z: -2.55, attachY: -0.5, radius: 0.22, wheels: 1 }, mains: [{ x: 1.55, z: 0.25, attachY: -0.38, radius: 0.28, wheels: 1, fold: 'in' }] },
    livery: { top: 0xece5d3, bottom: 0xece5d3, cheat: 0xd8492a, accent: 0xd8492a, trim: 0x23303d, engine: 0xd8492a, glazing: 0x1d3446 },
    chase: { distance: 15, height: 3.8, lookAhead: 24 },
    cockpit: {
      eye: [0, 0.98, -0.35], deck: { width: 1.05, floor: 0.12, ceiling: 1.35, front: -1.2, back: 0.45 },
      seats: 1, panel: 'steam', overhead: false, door: false, crewRest: false, cabin: null, canopy: true,
      walk: null, seatedReason: 'SEATED UNDER THE CANOPY',
    },
    flight: {
      massEmpty: 2450, fuelMass: 160, wingArea: 12,
      CL0: 0.2, CLalpha: 4.8, alphaStall: 15 * DEG, CLpostStall: 0.78, stallFalloff: 7 * DEG,
      CD0: 0.028, inducedK: 0.05, CDgear: 0.014, CDstall: 0.32, sideForce: 2.6,
      engine: { kind: 'prop', count: 1, power: 360000, thrustStatic: 8500, efficiency: 0.8, idle: 700, max: 2700, spool: 1.5, unit: 'RPM' },
      rotateSpeed: 62, approachSpeed: 60, vne: 128, gLimit: 4.5, gLimitNeg: -2.0, gDamage: 16, overspeedDamage: 6,
      fuelBurnFull: 1 / 540, fuelBurnIdle: 0.12,
      pitchRate: 0.95, rollRate: 1.9, yawRate: 0.42, controlTau: 0.16,
      authoritySpeed: 70, authorityMin: 0.12, authorityMax: 1.25,
      alphaStability: 2.3, alphaTrim: 2.5 * DEG, betaStability: 2.1,
      gearHeight: 1.25, rollingMu: 0.028, brakeMu: 0.55, bellyMu: 0.7, steerRate: 0.55,
      tailStrike: 13 * DEG, gearTime: 3.2,
      touchSoft: 1.0, touchSafe: 3.0, touchHard: 5.5, touchMaxBank: 14 * DEG, touchMaxPitch: 14 * DEG, touchMinPitch: -4 * DEG,
      stoppedSpeed: 1.5, minRunway: 800, climbAglFt: 500, flex: 0, speedScale: 1,
    },
  },
  // The ultralight: a glazed pod slung under a strut-braced high wing, a slim tail boom and a
  // two-blade tractor prop. Light enough that the hop challenge is flown at 40 knots and 50 feet.
  // The prop axis sits at the model origin, so gearHeight - propRadius is the tip's ground clearance.
  capung: {
    id: 'capung', name: 'SV-1 Capung', role: 'Ultralight · glazed pod, high wing · short field', tag: 'SV-1',
    category: 'civil', classLabel: 'Ultralight',
    body: { length: 5.6, radius: 0.42, noseZ: -2.35, nose: 'cowl', noseLength: 0.16, tailLength: 0.62, tailTip: 0.12, tailRise: 0.18, heightScale: 1.12, canopy: 'pod', cabin: null, hump: null },
    wing: { semiSpan: 4.9, root: 0.0, rootChord: 1.32, tipChord: 0.9, rootLE: -0.72, sweep: 0, dihedral: 1.5 * DEG, y: 1.14, thickness: 0.12, segments: 1, winglet: null, tipAccent: 3.9, struts: { x: 2.1, bodyY: -0.3, bodyX: 0.34 } },
    tail: { type: 'conventional', finHeight: 0.95, finBelow: 0, finRootChord: 0.78, finTipChord: 0.4, finSweep: 22 * DEG, finLE: 2.0, stabSpan: 1.45, stabRootChord: 0.66, stabTipChord: 0.42, stabSweep: 6 * DEG, stabLE: 2.25, stabY: 0.02 },
    engines: [{ kind: 'nose-prop', z: -2.48, propRadius: 0.82, blades: 2, tip: 0xf0a02a }],
    gear: { nose: { z: -1.65, attachY: -0.36, radius: 0.17, wheels: 1 }, mains: [{ x: 0.95, z: 0.1, attachY: -0.34, radius: 0.22, wheels: 1, fold: 'fixed' }] },
    livery: { top: 0xf2f5ef, bottom: 0xf2f5ef, cheat: 0xf0a02a, accent: 0x1f8f80, trim: 0x2a3438, engine: 0x1f8f80, glazing: 0x2a4450 },
    chase: { distance: 12, height: 3.2, lookAhead: 18 },
    cockpit: {
      eye: [0, 0.9, -0.55], deck: { width: 0.82, floor: -0.35, ceiling: 1.06, front: -1.55, back: 0.25 },
      seats: 1, panel: 'ultralight', overhead: false, door: false, crewRest: false, cabin: null, canopy: true, showHull: true,
      walk: null, seatedReason: 'STRAPPED INTO THE POD',
    },
    flight: {
      massEmpty: 280, fuelMass: 40, wingArea: 13.5,
      CL0: 0.35, CLalpha: 4.6, alphaStall: 14 * DEG, CLpostStall: 0.75, stallFalloff: 6 * DEG,
      CD0: 0.062, inducedK: 0.06, CDgear: 0.02, CDstall: 0.34, sideForce: 3.0, // struts and fixed legs: a draggy, slow airframe
      engine: { kind: 'prop', count: 1, power: 30000, thrustStatic: 1500, efficiency: 0.72, idle: 900, max: 3300, spool: 0.9, unit: 'RPM' },
      rotateSpeed: 21, approachSpeed: 22, vne: 50, gLimit: 4.0, gLimitNeg: -2.0, gDamage: 14, overspeedDamage: 5,
      fuelBurnFull: 1 / 420, fuelBurnIdle: 0.1,
      pitchRate: 1.3, rollRate: 2.4, yawRate: 0.8, controlTau: 0.12,
      authoritySpeed: 26, authorityMin: 0.2, authorityMax: 1.3,
      alphaStability: 2.6, alphaTrim: 3 * DEG, betaStability: 2.6,
      gearHeight: 0.98, fixedGear: true, rollingMu: 0.035, brakeMu: 0.5, bellyMu: 0.65, steerRate: 0.8,
      tailStrike: 14 * DEG, gearTime: 1.2,
      touchSoft: 0.8, touchSafe: 2.2, touchHard: 3.6, touchMaxBank: 16 * DEG, touchMaxPitch: 16 * DEG, touchMinPitch: -6 * DEG,
      stoppedSpeed: 1.0, minRunway: 300, climbAglFt: 150, flex: 0, speedScale: 0.5,
    },
  },
  // The fighter: an original agile single-seat twin-engine jet with a bubble canopy, a pointed nose,
  // cheek intakes, a cropped delta wing and two canted fins. It flies the training range only; its
  // targets are game drones and range props, and its weapons are arcade abstractions.
  walet: {
    id: 'walet', name: 'SV-7 Walet', role: 'Agile twin-tail fighter · training range', tag: 'SV-7',
    category: 'fighter', classLabel: 'Fighter jet',
    body: { length: 14.6, radius: 0.78, noseZ: -7.6, nose: 'pointed', noseLength: 0.3, tailLength: 0.14, tailTip: 0.62, tailRise: 0.05, heightScale: 0.9, canopy: 'fighter', cabin: null, hump: null, intakes: { z: -2.6, length: 4.2 } },
    wing: { semiSpan: 4.7, root: 0.62, rootChord: 5.4, tipChord: 1.15, rootLE: -1.4, sweep: 42 * DEG, dihedral: -2 * DEG, y: -0.12, thickness: 0.16, segments: 1, winglet: null, tipAccent: 0 },
    tail: { type: 'twin', finHeight: 2.35, finBelow: 0, finRootChord: 2.5, finTipChord: 0.9, finSweep: 42 * DEG, finLE: 3.2, finX: 0.95, finCant: 22 * DEG, stabSpan: 2.7, stabRootChord: 2.1, stabTipChord: 0.8, stabSweep: 40 * DEG, stabLE: 4.4, stabY: -0.05 },
    engines: [{ kind: 'jet-internal', xs: [0.42], radius: 0.4 }],
    gear: { nose: { z: -4.6, attachY: -0.6, radius: 0.24, wheels: 1 }, mains: [{ x: 1.35, z: 0.9, attachY: -0.5, radius: 0.34, wheels: 1, fold: 'in' }] },
    livery: { top: 0x75828f, bottom: 0xb9c3cc, cheat: 0xf0a02a, accent: 0x3d4a57, trim: 0x22292f, engine: 0x4a4f55, glazing: 0x3a3320 },
    chase: { distance: 24, height: 5.5, lookAhead: 40 },
    cockpit: {
      eye: [0, 0.98, -4.15], deck: { width: 0.92, floor: -0.2, ceiling: 1.45, front: -5.2, back: -3.3 },
      seats: 1, panel: 'fighter', overhead: false, door: false, crewRest: false, cabin: null, canopy: true, showHull: false, glare: 0.2,
      walk: null, seatedReason: 'STRAPPED TO THE EJECTION SEAT',
    },
    flight: {
      massEmpty: 8600, fuelMass: 2600, wingArea: 32,
      CL0: 0.3, CLalpha: 3.7, alphaStall: 22 * DEG, CLpostStall: 0.7, stallFalloff: 8 * DEG,
      CD0: 0.021, inducedK: 0.11, CDgear: 0.02, CDstall: 0.3, sideForce: 2.2,
      engine: { kind: 'jet', count: 2, thrustStatic: 47000, lapse: 0.0009, idle: 0.24, spoolRate: 0.45, spoolTau: 0.7, unit: 'N1' },
      rotateSpeed: 74, approachSpeed: 72, vne: 290, gLimit: 8, gLimitNeg: -3, gDamage: 12, overspeedDamage: 4,
      fuelBurnFull: 1 / 480, fuelBurnIdle: 0.15,
      pitchRate: 1.5, rollRate: 3.6, yawRate: 0.45, controlTau: 0.12,
      authoritySpeed: 110, authorityMin: 0.12, authorityMax: 1.2,
      alphaStability: 2.2, alphaTrim: 2 * DEG, betaStability: 2.0,
      gearHeight: 1.62, rollingMu: 0.02, brakeMu: 0.5, bellyMu: 0.6, steerRate: 0.35,
      tailStrike: 13 * DEG, gearTime: 2.4,
      touchSoft: 1.0, touchSafe: 3.2, touchHard: 5.5, touchMaxBank: 10 * DEG, touchMaxPitch: 14 * DEG, touchMinPitch: -3 * DEG,
      stoppedSpeed: 1.5, minRunway: 1200, climbAglFt: 1000, flex: 0, speedScale: 2.2,
    },
  },
  kepodang: {
    id: 'kepodang', name: 'SV-8 Kepodang', role: 'Twin turboprop · regional', tag: 'SV-8',
    category: 'civil', classLabel: 'Regional airliner',
    body: { length: 27.2, radius: 1.42, noseZ: -12.0, nose: 'airliner', noseLength: 0.1, tailLength: 0.3, tailTip: 0.18, tailRise: 1.1, heightScale: 1.08, canopy: 'airliner', cabin: [0.3, 0.82], hump: null },
    wing: { semiSpan: 13.6, root: 0.9, rootChord: 2.7, tipChord: 1.45, rootLE: -1.5, sweep: 3 * DEG, dihedral: 0.5 * DEG, y: 1.32, thickness: 0.42, segments: 2, winglet: null, tipAccent: 0 },
    tail: { type: 'T', finHeight: 4.9, finBelow: 0, finRootChord: 4.0, finTipChord: 2.4, finSweep: 32 * DEG, finLE: 9.6, stabSpan: 3.9, stabRootChord: 1.9, stabTipChord: 1.1, stabSweep: 10 * DEG, stabLE: 0, stabY: 0 },
    engines: [{ kind: 'turboprop', xs: [4.2], drop: 0.3, radius: 0.6, length: 5.2, ahead: 2.6, propRadius: 1.95, blades: 6 }],
    gear: { nose: { z: -9.6, attachY: -1.05, radius: 0.36, wheels: 2 }, mains: [{ x: 1.75, z: 1.1, attachY: -1.0, radius: 0.48, wheels: 2, fold: 'up' }], sponsons: true },
    livery: { top: 0xf4f4f0, bottom: 0x2b5f8a, cheat: 0xf2a33a, accent: 0x2b5f8a, trim: 0x1d2a36, engine: 0xf4f4f0, glazing: 0x18232e },
    chase: { distance: 48, height: 11, lookAhead: 60 },
    cockpit: {
      eye: [-0.55, 0.55, -9.9], deck: { width: 2.2, floor: -0.45, ceiling: 1.25, front: -10.9, back: -8.2 },
      seats: 2, panel: 'glass', overhead: true, door: true, crewRest: false, glare: 0.2,
      cabin: { from: -8.0, to: 8.5, width: 2.5, floor: -0.85, ceiling: 1.15, seatsLeft: 2, seatsRight: 2, pitch: 0.8 },
      walk: [{ min: [-0.75, 0.75, -10.2], max: [0.75, 0.95, -8.5] }, { min: [-0.35, 0.75, -8.6], max: [0.35, 0.95, -7.6] }, { min: [-0.16, 0.62, -7.9], max: [0.16, 0.74, 7.6] }],
    },
    flight: {
      massEmpty: 17000, fuelMass: 3000, wingArea: 75,
      CL0: 0.55, CLalpha: 5.0, alphaStall: 17 * DEG, CLpostStall: 0.7, stallFalloff: 6 * DEG,
      CD0: 0.03, inducedK: 0.04, CDgear: 0.018, CDstall: 0.35, sideForce: 2.2,
      engine: { kind: 'turboprop', count: 2, power: 2400000, thrustStatic: 40000, efficiency: 0.8, idle: 820, max: 1200, spool: 0.8, unit: 'NP' },
      rotateSpeed: 57, approachSpeed: 60, vne: 150, gLimit: 2.5, gLimitNeg: -1.0, gDamage: 12, overspeedDamage: 5,
      fuelBurnFull: 1 / 840, fuelBurnIdle: 0.25,
      pitchRate: 0.42, rollRate: 0.6, yawRate: 0.22, controlTau: 0.42,
      authoritySpeed: 75, authorityMin: 0.1, authorityMax: 1.2,
      alphaStability: 1.6, alphaTrim: 1 * DEG, betaStability: 1.5,
      gearHeight: 2.1, rollingMu: 0.025, brakeMu: 0.5, bellyMu: 0.6, steerRate: 0.3,
      tailStrike: 10 * DEG, gearTime: 6,
      touchSoft: 0.8, touchSafe: 2.6, touchHard: 4.6, touchMaxBank: 8 * DEG, touchMaxPitch: 10 * DEG, touchMinPitch: -3 * DEG,
      stoppedSpeed: 1.5, minRunway: 1200, climbAglFt: 1000, flex: 0.01, speedScale: 1.3,
    },
  },
  alap: {
    id: 'alap', name: 'SV-9 Alap', role: 'Narrowbody twin jet', tag: 'SV-9',
    category: 'civil', classLabel: 'Narrowbody airliner',
    body: { length: 37.6, radius: 1.98, noseZ: -17.0, nose: 'airliner', noseLength: 0.1, tailLength: 0.27, tailTip: 0.2, tailRise: 1.3, heightScale: 1.06, canopy: 'airliner', cabin: [0.25, 0.86], hump: null },
    wing: { semiSpan: 17.0, root: 1.6, rootChord: 6.8, tipChord: 1.6, rootLE: -3.2, sweep: 27 * DEG, dihedral: 5.5 * DEG, y: -1.0, thickness: 0.5, segments: 2, winglet: { height: 2.4, cant: 10 * DEG, rootChord: 1.4, tipChord: 0.5, sweep: 35 * DEG }, tipAccent: 0 },
    tail: { type: 'conventional', finHeight: 6.0, finBelow: 0, finRootChord: 5.4, finTipChord: 1.9, finSweep: 38 * DEG, finLE: 13.4, stabSpan: 6.2, stabRootChord: 3.6, stabTipChord: 1.3, stabSweep: 30 * DEG, stabLE: 15.0, stabY: 0.4 },
    engines: [{ kind: 'fan', xs: [5.75], drop: 1.3, radius: 1.0, length: 4.3, ahead: 2.6 }],
    gear: { nose: { z: -12.5, attachY: -1.6, radius: 0.42, wheels: 2 }, mains: [{ x: 3.8, z: 1.6, attachY: -1.4, radius: 0.6, wheels: 2, fold: 'in' }] },
    livery: { top: 0xffffff, bottom: 0xc9ced4, cheat: 0x1aa59a, accent: 0x1aa59a, trim: 0x24323d, engine: 0x1aa59a, glazing: 0x161e26 },
    chase: { distance: 66, height: 15, lookAhead: 80 },
    cockpit: {
      eye: [-0.6, 0.75, -14.9], deck: { width: 3.0, floor: -0.45, ceiling: 1.45, front: -15.9, back: -12.9 },
      seats: 2, panel: 'glass', overhead: true, door: true, crewRest: false, glare: 0.3,
      cabin: { from: -12.6, to: 14, width: 3.5, floor: -0.95, ceiling: 1.35, seatsLeft: 3, seatsRight: 3, pitch: 0.8 },
      walk: [{ min: [-1.0, 0.95, -15.3], max: [1.0, 1.15, -13.2] }, { min: [-0.4, 0.95, -13.3], max: [0.4, 1.15, -12.2] }, { min: [-0.18, 0.56, -12.5], max: [0.18, 0.68, 13.0] }],
    },
    flight: {
      massEmpty: 56000, fuelMass: 10000, wingArea: 122,
      CL0: 0.7, CLalpha: 5.0, alphaStall: 15 * DEG, CLpostStall: 0.65, stallFalloff: 5 * DEG,
      CD0: 0.022, inducedK: 0.045, CDgear: 0.02, CDstall: 0.4, sideForce: 2.0,
      engine: { kind: 'jet', count: 2, thrustStatic: 120000, lapse: 0.0025, idle: 0.22, spoolRate: 0.14, spoolTau: 1.6, unit: 'N1' },
      rotateSpeed: 75, approachSpeed: 72, vne: 185, gLimit: 2.5, gLimitNeg: -1.0, gDamage: 10, overspeedDamage: 4,
      fuelBurnFull: 1 / 780, fuelBurnIdle: 0.18,
      pitchRate: 0.32, rollRate: 0.55, yawRate: 0.16, controlTau: 0.55,
      authoritySpeed: 95, authorityMin: 0.08, authorityMax: 1.25,
      alphaStability: 1.4, alphaTrim: 0, betaStability: 1.3,
      gearHeight: 3.2, rollingMu: 0.02, brakeMu: 0.45, bellyMu: 0.6, steerRate: 0.22,
      tailStrike: 11.5 * DEG, gearTime: 7,
      touchSoft: 0.8, touchSafe: 2.8, touchHard: 4.8, touchMaxBank: 7 * DEG, touchMaxPitch: 11 * DEG, touchMinPitch: -3 * DEG,
      stoppedSpeed: 1.5, minRunway: 2000, climbAglFt: 1500, flex: 0.02, speedScale: 1.7,
    },
  },
  rajawali: {
    id: 'rajawali', name: 'SV-40 Rajawali', role: 'Widebody four-engine · upper deck', tag: 'SV-40',
    category: 'civil', classLabel: 'Widebody airliner',
    body: { length: 70.6, radius: 3.25, noseZ: -30.0, nose: 'airliner', noseLength: 0.09, tailLength: 0.24, tailTip: 0.3, tailRise: 2.2, heightScale: 1.12, canopy: 'airliner', cabin: [0.22, 0.86], hump: { from: 0.63, to: 0.955, height: 2.5, deck: [0.7, 0.92] } },
    wing: { semiSpan: 32.2, root: 3.0, rootChord: 14.5, tipChord: 4.0, rootLE: -6.5, sweep: 37.5 * DEG, dihedral: 7 * DEG, y: -2.4, thickness: 1.0, segments: 3, winglet: { height: 1.9, cant: 28 * DEG, rootChord: 3.0, tipChord: 0.9, sweep: 45 * DEG }, tipAccent: 0 },
    tail: { type: 'conventional', finHeight: 11.5, finBelow: 0, finRootChord: 11, finTipChord: 3.5, finSweep: 45 * DEG, finLE: 27.5, stabSpan: 11, stabRootChord: 7.2, stabTipChord: 2.6, stabSweep: 37 * DEG, stabLE: 30.5, stabY: 0.6 },
    engines: [{ kind: 'fan', xs: [12.0, 21.3], drop: 2.1, radius: 1.45, length: 6.0, ahead: 3.8 }],
    gear: {
      nose: { z: -24.5, attachY: -2.8, radius: 0.62, wheels: 2 },
      mains: [
        { x: 5.6, z: 3.5, attachY: -2.6, radius: 0.66, wheels: 4, fold: 'in' },
        { x: 1.9, z: 7.0, attachY: -2.9, radius: 0.66, wheels: 4, fold: 'fwd' },
      ],
    },
    livery: { top: 0xf5f3ee, bottom: 0x2d3e63, cheat: 0xc9a227, accent: 0x2d3e63, trim: 0x1b2438, engine: 0xd9dce0, glazing: 0x141b26 },
    chase: { distance: 128, height: 30, lookAhead: 150 },
    cockpit: {
      eye: [-0.65, 3.55, -26.0], deck: { width: 3.6, floor: 2.45, ceiling: 4.75, front: -27.2, back: -23.4 },
      seats: 2, panel: 'glass', overhead: true, door: true, crewRest: true, glare: 0.3,
      cabin: { from: -23.2, to: -6.5, width: 4.0, floor: 2.3, ceiling: 4.6, seatsLeft: 2, seatsRight: 2, pitch: 1.0 },
      walk: [{ min: [-1.2, 4.0, -26.4], max: [1.2, 4.2, -23.8] }, { min: [-0.45, 4.0, -24.0], max: [0.45, 4.2, -22.6] }, { min: [-0.2, 3.8, -22.9], max: [0.2, 3.94, -7.4] }],
    },
    flight: {
      massEmpty: 300000, fuelMass: 60000, wingArea: 511,
      CL0: 0.85, CLalpha: 4.8, alphaStall: 14 * DEG, CLpostStall: 0.6, stallFalloff: 5 * DEG,
      CD0: 0.021, inducedK: 0.042, CDgear: 0.02, CDstall: 0.4, sideForce: 1.8,
      engine: { kind: 'jet', count: 4, thrustStatic: 250000, lapse: 0.0024, idle: 0.22, spoolRate: 0.11, spoolTau: 2.2, unit: 'N1' },
      rotateSpeed: 82, approachSpeed: 80, vne: 190, gLimit: 2.5, gLimitNeg: -1.0, gDamage: 8, overspeedDamage: 3,
      fuelBurnFull: 1 / 900, fuelBurnIdle: 0.18,
      pitchRate: 0.22, rollRate: 0.38, yawRate: 0.12, controlTau: 0.95,
      authoritySpeed: 105, authorityMin: 0.06, authorityMax: 1.2,
      alphaStability: 1.1, alphaTrim: 0, betaStability: 1.0,
      gearHeight: 5.6, rollingMu: 0.02, brakeMu: 0.42, bellyMu: 0.6, steerRate: 0.15,
      tailStrike: 11 * DEG, gearTime: 9,
      touchSoft: 0.8, touchSafe: 3.0, touchHard: 5.0, touchMaxBank: 7 * DEG, touchMaxPitch: 11 * DEG, touchMinPitch: -3 * DEG,
      stoppedSpeed: 1.5, minRunway: 3000, climbAglFt: 1500, flex: 0.035, speedScale: 1.8,
    },
  },
};

// Hangar order: the civil travel fleet from lightest to heaviest, then the fighter on its own.
export const FLEET_ORDER = ['capung', 'kestrel', 'kepodang', 'alap', 'rajawali', 'walet'];

// Each airfield's sortie: a departure goal, five gates, then recovery to the same field.
// Gate alt is metres above sea level; world.js lifts any gate too close to the ground.
export const SORTIES = {
  archipelago: {
    departure: { kind: 'ridge', label: 'Cross the northern ridge' },
    gates: [
      { x: 300, z: -2550, alt: 260, name: 'north strait' },
      { x: 2750, z: -1050, alt: 230, name: 'spine end' },
      { x: 2000, z: 250, alt: 190, name: 'Emberkey sound' },
      { x: 520, z: 420, alt: 0, overCrater: true, name: 'crater pass' },
      { x: -1450, z: 1650, alt: 150, name: 'west channel' },
    ],
    finalDistance: 3200,
  },
  // Depart west from 27, turn out over the bay, loop the port, the stadium and the skyline, then a
  // downwind leg east along the coast and a final from the east with the city ahead.
  jakarta: {
    departure: { kind: 'coast', label: 'Climb out over the bay' },
    gates: [
      { x: -5600, z: 3800, alt: 480, name: 'bay outbound' },
      { x: -9400, z: 4300, alt: 420, name: 'container port' },
      { x: -9900, z: 7700, alt: 480, name: 'stadium' },
      { x: -7300, z: 6500, alt: 600, name: 'skyline' },
      { x: -1500, z: 3900, alt: 520, name: 'downwind' },
    ],
    finalDistance: 4000,
  },
  surabaya: {
    departure: { kind: 'coast', label: 'Climb out over the strait' },
    gates: [
      { x: 900, z: 4700, alt: 300, name: 'strait west' },
      { x: 3600, z: 4600, alt: 220, name: 'shipyards' },
      { x: 6600, z: 4500, alt: 260, name: 'strait east' },
      { x: 5200, z: 3300, alt: 320, name: 'Garam north' },
      { x: 1200, z: 6200, alt: 360, name: 'west downwind' },
    ],
    finalDistance: 5000,
  },
  denpasar: {
    departure: { kind: 'coast', label: 'Climb out to sea' },
    gates: [
      { x: 10600, z: 3200, alt: 400, name: 'reef' },
      { x: 7600, z: 4500, alt: 250, name: 'resort strip' },
      { x: 8200, z: 8400, alt: 0, overTerrain: 160, name: 'terraces' },
      { x: 11200, z: 8800, alt: 600, name: 'east ridge' },
      { x: 10200, z: 1800, alt: 500, name: 'sea final' },
    ],
    finalDistance: 4500,
  },
};

// ---------------------------------------------------------------------------------------------
export const PALETTE = {
  skyZenith: 0x2a63ad,
  skyHorizon: 0xc6d6e0,
  sunGlow: 0xffd9a0,
  sun: 0xfff1d6,
  fog: 0xc6d6e0,
  sea: 0x1b6385,
  seabed: 0x0a2c45,
  deepWater: 0x123a52,
  shallow: 0x3a9a9a,
  sand: 0xd8c08a,
  grass: 0x5e8c39,
  forest: 0x3c6428,
  paddy: 0x7fb040,
  rock: 0x6a5c50,
  ash: 0x3b3431,
  snow: 0xf1f0ea,
  urban: 0x8a8578,
  cloud: 0xffffff,
  edgeLight: 0xfff4d0,
  thresholdLight: 0x48ff7a,
  endLight: 0xff4a3a,
  taxiLight: 0x3a8cff,
  gate: 0x6acbff, // a ring still to come
  gateNext: 0xffc23a, // the ring to fly next
  gateDone: 0x7d9a8c, // a ring already flown
  hud: '#a8ffd2',
  hudDim: 'rgba(168, 255, 210, 0.55)',
  hudPlate: 'rgba(6, 16, 22, 0.55)',
  hudAmber: '#ffbf4a',
  hudRed: '#ff5b4c',
  hudSky: '#3a78c0',
  hudGround: '#7a5434',
};

// Two times of day. Dusk lights the city facades, streets and cockpit displays.
export const TIME_OF_DAY = {
  day: {
    sunAzimuth: 215 * DEG, sunElevation: 26 * DEG,
    zenith: 0x2559a3, horizon: 0xb2c9dc, glow: 0xffd9a0, sun: 0xfff1d6, fog: 0xb6cbdc,
    sunIntensity: 2.4, hemiSky: 0xcfe2ff, hemiGround: 0x4a4436, hemiIntensity: 0.95,
    cloudLit: 0xffffff, cloudShade: 0x9aa6b4, seaColor: 0x1d7196, seaHorizon: 0x0f3f68, exposure: 1.0, night: 0,
    fogNear: 5000, fogFar: 26000,
  },
  dusk: {
    sunAzimuth: 292 * DEG, sunElevation: 2.5 * DEG,
    zenith: 0x1a2650, horizon: 0xe7926a, glow: 0xff9a52, sun: 0xffb070, fog: 0x8a6f7a,
    sunIntensity: 1.1, hemiSky: 0x6a6fa8, hemiGround: 0x2a2228, hemiIntensity: 0.55,
    cloudLit: 0xffb08a, cloudShade: 0x4a4560, seaColor: 0x23314e, seaHorizon: 0x1c2446, exposure: 1.1, night: 1,
    fogNear: 3000, fogFar: 18000,
  },
};

export const LIGHTING = {
  shadowSize: 90, // metres covered by the sun's shadow camera around a light aircraft
  shadowMap: 2048,
};

export const CAMERA = {
  near: 0.25,
  far: 60000,
  spring: 5.0, // per second, how hard the chase camera pulls toward its slot
  rotSpring: 4.0,
  fovBase: 60,
  fovFast: 74,
  stallShake: 0.012, // fraction of chase distance at full stall
  groundClearance: 3.0,
  cockpitFov: 70,
  walkFov: 75,
  walkSpeed: 1.6,
  crouchDrop: 0.55,
  mouseSensitivity: 0.0025,
  // Seated free-look: how far the head turns, and how far the torso leans out when it does.
  lookYawMax: 2.6,
  lookPitchMin: -1.05,
  lookPitchMax: 1.1,
  leanSide: 0.11, // metres sideways at a full shoulder check
  leanForward: 0.06,
  inspectFov: 46, // panel inspect zooms the eye onto the instruments
  inspectPitch: -0.42,
  chaseOrbitPitchMin: -0.5,
  chaseOrbitPitchMax: 1.2,
  // Leaving the seat: never below this height in the air, and only stopped on the ground.
  walkMinAglFt: 400,
};

export const HUD = {
  font: 'ui-monospace, Menlo, Consolas, monospace',
  margin: 18,
  tapeHeight: 300,
  tapeWidth: 78,
  aiRadius: 56,
  minimapSize: 168,
  // The primary readouts (speed, altitude, heading) are drawn this large and lit, so they
  // still read when the whole frame is shrunk to a 240 px thumbnail.
  primarySize: 58,
  glow: '#5dffb4',
  glowBlur: 16,
};

export const SCORE = {
  gate: 250,
  gateRunBonus: 750,
  gateRunPar: 180,
  timeBonus: 5,
  departureBonus: 500,
  landingMax: 1500,
  centrelineMax: 300,
  stopBonus: 400,
};

// The ways to fly, picked in the hangar. `fleet` says which airframes may fly a mode: the fighter
// is the only one on the training range and never flies travel; the hop belongs to the ultralight.
// core/roles.js routes any aircraft/mode pair (hangar, URL, shot) through this table.
export const MODES = [
  { id: 'hop', name: 'Capung hop', blurb: 'one-minute challenge: take off short, thread 4 low rings, land on the spot', fleet: ['capung'] },
  { id: 'sortie', name: 'Gate sortie', blurb: 'depart, fly five gates, recover to the field', fleet: 'any' },
  { id: 'travel', name: 'Travel', blurb: 'free flight, no clock: find the named places of the archipelago', fleet: 'civil' },
  { id: 'combat', name: 'Fighter range', blurb: 'SV-7 Walet: splash 3 target drones and 2 range props, recover', fleet: 'fighter' },
];

// The Capung hop: a compact first challenge that teaches throttle, rotation and a spot landing in
// about a minute. Distances are metres along the main runway from the start position and across
// (right +); ring centre heights are above the ground under them, and never less than the radius
// plus 3 m. Out along the runway through four low slalom rings, a teardrop turn, and back to touch
// down in the painted box and stop.
export const HOP = {
  liftoffLine: 160, // be airborne before this line for the short-field bonus
  rings: [
    { along: 330, across: 0, agl: 15 },
    { along: 580, across: -22, agl: 19 },
    { along: 830, across: 22, agl: 23 },
    { along: 1060, across: -18, agl: 21 },
  ],
  radius: 11, // ring radius in metres, widened for larger spans
  spot: { along: 330, length: 70, width: 22 }, // the landing box, flown into from the far end
  score: { base: 3000, perSecond: 18, missed: 450, liftoff: 300, spotMax: 1200, spotFalloff: 160, softMax: 500 },
  par: 75,
  storageKey: 'skyward-vector.hop-best.v1',
};

// Mission templates per mode; labels with {vr}, {climb} and the like are filled from the selected
// aircraft, the field's sortie and the combat roster.
const DEPARTURE = {
  id: 'departure', title: 'DEPARTURE',
  steps: [
    { id: 'throttle', label: 'Takeoff power set' },
    { id: 'rotate', label: 'Rotate at {vr} KT' },
    { id: 'gearUp', label: 'Gear up after lift-off' },
    { id: 'climb', label: 'Climb through {climb} FT AGL' },
    { id: 'depart', label: '{depart}' },
  ],
};
const RECOVERY = {
  id: 'recovery', title: 'RECOVERY',
  steps: [
    { id: 'turnBack', label: 'Turn back toward the field' },
    { id: 'gearDown', label: 'Gear down' },
    { id: 'lineUp', label: 'Line up on final for {rwy}' },
    { id: 'touchdown', label: 'Touch down on the runway' },
    { id: 'stop', label: 'Stop on the runway' },
  ],
};
export const MISSIONS = {
  sortie: [
    DEPARTURE,
    {
      id: 'gates', title: 'GATE RUN',
      steps: [
        { id: 'gate1', label: 'Gate 1 · {g1}' },
        { id: 'gate2', label: 'Gate 2 · {g2}' },
        { id: 'gate3', label: 'Gate 3 · {g3}' },
        { id: 'gate4', label: 'Gate 4 · {g4}' },
        { id: 'gate5', label: 'Gate 5 · {g5}' },
      ],
    },
    RECOVERY,
  ],
  combat: [
    DEPARTURE,
    {
      id: 'intercept', title: 'INTERCEPT',
      steps: [
        { id: 'kill1', label: 'Splash {t1}' },
        { id: 'kill2', label: 'Splash {t2}' },
        { id: 'kill3', label: 'Splash {t3}' },
        { id: 'kill4', label: 'Destroy {t4}' },
        { id: 'kill5', label: 'Destroy {t5}' },
      ],
    },
    RECOVERY,
  ],
};

// ---------------------------------------------------------------------------------------------
// Combat. Positions are in the home field's main-runway frame (along the landing direction from
// the runway centre, across to the right), so every field gets a range of the same shape.
export const COMBAT = {
  gun: {
    rounds: 480, rate: 14, muzzle: 880, ttl: 1.5, damage: 9, spread: 0.004,
    heatPerRound: 0.02, cool: 0.3, clearAt: 0.35, // heat 0..1; at 1 the gun locks out until it cools to clearAt
  },
  missile: {
    count: 4, lockCone: 5 * DEG, lockRange: 4200, lockTime: 1.1,
    speed: 310, accel: 120, turnRate: 0.75, ttl: 12, damage: 140, fuse: 14,
  },
  // A trigger pulled with nothing inside this cone and range costs points.
  dryCone: 12 * DEG, dryRange: 3000, dryPenalty: 40,
  drone: {
    names: ['KITE-1', 'KITE-2', 'KITE-3'], hp: 100, radius: 12, speed: 46, score: 600,
    fireRange: 1400, fireCone: 30 * DEG, fireEvery: 3.2, hitChance: 0.35, hitDamage: 6,
  },
  patrols: [
    { along: 3200, across: -1400, alt: 320, radius: 700, phase: 0.0 },
    { along: 4300, across: 900, alt: 420, radius: 850, phase: 2.1 },
    { along: 1800, across: 2200, alt: 280, radius: 600, phase: 4.2 },
  ],
  patrolClearance: 140, // drones orbit at least this far above the highest ground under their circle
  ground: {
    hp: 160, radius: 16, score: 450,
    flakRange: 1600, flakEvery: 4.5, hitChance: 0.3, hitDamage: 5,
  },
  groundTargets: [
    { name: 'RANGE RADAR', along: 0.32, across: -180, kind: 'radar' }, // along as a fraction of the runway length
    { name: 'RANGE LAUNCHER', along: -0.18, across: -230, kind: 'launcher' },
  ],
  // What a hit on the player can break besides the hull.
  engineHitChance: 0.22, engineThrust: 0.6,
  controlHitChance: 0.18, rollBias: 0.14,
  seed: 4401,
};

// ---------------------------------------------------------------------------------------------
// Travel: named places across the archipelago and the coast. A place is x/z, x plus metres
// inland of the coast, or a city landmark; world.js resolves them all to x/z.
export const TRAVEL = {
  radius: 750, // fly within this many metres (horizontally) to discover a place
  waypoints: [
    { id: 'crater', name: 'Calder crater', x: 520, z: 420 },
    { id: 'westreach', name: 'Westreach peaks', x: -2300, z: 450 },
    { id: 'saddle', name: 'Northern saddle', x: -350, z: -1800 },
    { id: 'emberkey', name: 'Emberkey sound', x: 2000, z: 250 },
    { id: 'garam', name: 'Garam strait', x: 3700, z: 4060 },
    { id: 'shipyards', name: 'Surabaya shipyards', x: 5200, inland: -100 },
    { id: 'terraces', name: 'Denpasar terraces', x: 8400, inland: 3200 },
    { id: 'crown', name: 'Ember Crown volcano', x: 5600, z: 10900 },
    { id: 'throne', name: 'Ash Throne volcano', x: -4300, z: 10600 },
    { id: 'monas', name: 'Monas obelisk', city: 'jakarta', landmark: 'obelisk' },
    { id: 'port', name: 'Jakarta container port', x: -9300, inland: -300 },
  ],
};
