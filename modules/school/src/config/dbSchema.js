// ============================================================================
// PostgreSQL schema of the school module
// ----------------------------------------------------------------------------
// Since the database merge, the school module shares the engine's database
// ("unisole") but keeps ALL of its tables in its own schema, "school" by
// default (SCHOOL_DATABASE_SCHEMA). Every school connection sets
//   search_path = school
// so unqualified table names (school_records, ...) always resolve inside the
// school schema and can never read or write the engine's tables in "public".
// ============================================================================
const { env } = require('./env');

const SCHEMA_RE = /^[a-z_][a-z0-9_]{0,62}$/;
const DEFAULT_SCHEMA = 'school';

function schoolSchema() {
  const raw = String(env('DATABASE_SCHEMA') || DEFAULT_SCHEMA).trim().toLowerCase();
  if (!SCHEMA_RE.test(raw)) {
    throw new Error(`Invalid SCHOOL_DATABASE_SCHEMA "${raw}": use lowercase letters, digits and underscores.`);
  }
  if (raw === 'public') {
    throw new Error('SCHOOL_DATABASE_SCHEMA may not be "public": that schema belongs to the engine.');
  }
  return raw;
}

// libpq startup option, passed as `options` to pg Pool/Client.
function searchPathOption() {
  return `-c search_path=${schoolSchema()}`;
}

async function ensureSchema(client) {
  await client.query(`CREATE SCHEMA IF NOT EXISTS "${schoolSchema()}"`);
}

module.exports = { schoolSchema, searchPathOption, ensureSchema, DEFAULT_SCHEMA };
