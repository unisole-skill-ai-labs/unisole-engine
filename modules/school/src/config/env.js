// ============================================================================
// School module environment access
// ----------------------------------------------------------------------------
// The school module runs in two ways:
//   1. hosted   - mounted inside unisole-engine (one process, one port)
//   2. standalone - `npm run dev -w @unisole/school` (its own process, port 5050)
//
// When hosted, the engine owns generic keys such as DATABASE_URL and PORT, so
// the school module must NOT read them. For those SHARED keys the module reads
// SCHOOL_<KEY> only (e.g. SCHOOL_DATABASE_URL). Standalone, it reads
// SCHOOL_<KEY> first and falls back to the plain key, exactly like before.
//
// School-only keys (GEMINI_*, GROQ_*, KAFKA_*, WHATSAPP_*, RATE_LIMIT_* ...)
// do not clash with the engine and are read as-is; SCHOOL_<KEY> still wins
// when it is set.
// ============================================================================

const SHARED_KEYS = new Set([
  'DATABASE_URL',
  'DATABASE_SSL',
  'DATABASE_REQUIRED',
  'DATABASE_SCHEMA',
  'DATABASE_POOL_MAX',
  'ALLOW_LOCALHOST_ORIGINS',
  'CORS_ORIGIN',
  'FRONTEND_URL',
  'DATA_DIR',
  'TRUST_PROXY',
  'PORT'
]);

let hosted = false;

function setHosted(value) {
  hosted = Boolean(value);
}

function isHosted() {
  return hosted;
}

function env(name) {
  const scoped = process.env[`SCHOOL_${name}`];
  if (scoped !== undefined && scoped !== '') return scoped;
  if (hosted && SHARED_KEYS.has(name)) return undefined;
  return process.env[name];
}

module.exports = { env, setHosted, isHosted, SHARED_KEYS };
