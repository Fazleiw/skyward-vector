// Explicit visual profiles. These values are deliberately data-only so switching quality never
// rebuilds the simulation or aircraft, and tests can prove that the tiers differ meaningfully.
export const QUALITY_ORDER = ['low', 'medium', 'high'];

export const QUALITY_PROFILES = Object.freeze({
  low: Object.freeze({
    id: 'low', label: 'Low', renderScale: 0.65, antialias: false,
    shadows: false, shadowMap: 512, clouds: false, cloudDetail: 0,
    reflections: false, reflectionStrength: 0, waterNormals: false, surfaceDetail: 0,
  }),
  medium: Object.freeze({
    id: 'medium', label: 'Medium', renderScale: 0.9, antialias: true,
    shadows: true, shadowMap: 1024, clouds: true, cloudDetail: 0.35,
    reflections: true, reflectionStrength: 0.58, waterNormals: true, surfaceDetail: 0.28,
  }),
  high: Object.freeze({
    id: 'high', label: 'High', renderScale: 1, antialias: true,
    shadows: true, shadowMap: 2048, clouds: true, cloudDetail: 1,
    reflections: true, reflectionStrength: 1, waterNormals: true, surfaceDetail: 0.85,
  }),
});

export function qualityProfile(value) {
  return QUALITY_PROFILES[String(value || '').toLowerCase()] || QUALITY_PROFILES.medium;
}

export function nextQuality(value) {
  const i = QUALITY_ORDER.indexOf(qualityProfile(value).id);
  return QUALITY_ORDER[(i + 1) % QUALITY_ORDER.length];
}
