// ============================================================================
// Legacy URL prefixes of the school backend (before the merge it served these
// directly under /api). Inside unisole-engine the module lives at /api/school,
// and the engine rewrites these old URLs to it so existing frontends keep
// working (turn off with SCHOOL_LEGACY_ROUTES=false once the frontend calls
// /api/school/...).
//
// This list is also read by scripts/check-module-boundaries.mjs in the engine
// root, which fails CI if an engine route starts using one of these prefixes.
// Add a prefix here whenever a new top-level router is mounted in app.js.
// ============================================================================

const LEGACY_ROOT = '/api';

const LEGACY_PREFIXES = [
  '/questions',
  '/telemetry',
  '/analytics',
  '/handwritten',
  '/reports',
  '/upload',
  '/notifications',
  '/assessments',
  '/curriculum',
  '/voice-tutor',
  '/tenant',
  '/templates',
  '/content',
  '/modules',
  '/dpp',
  '/study-board',
  '/doubts',
  '/notices',
  '/mistakes',
  '/tutor',
  '/ncert-library',
  '/question-bank',
  '/tests-dpps'
];

module.exports = { LEGACY_ROOT, LEGACY_PREFIXES };
