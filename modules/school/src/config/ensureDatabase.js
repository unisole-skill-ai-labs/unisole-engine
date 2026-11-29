// ============================================================================
// Create the school module's PostgreSQL database on first start if missing.
// ----------------------------------------------------------------------------
// In the merged engine the school module uses its own database on the same
// PostgreSQL server (SCHOOL_DATABASE_URL, e.g. .../unisole_school). Existing
// servers were created with only the engine's database, so on the first start
// this connects to the server's "postgres" maintenance database and runs
// CREATE DATABASE. It never drops or alters anything.
// Turn off with SCHOOL_DATABASE_AUTO_CREATE=false (e.g. when the DB user has no
// CREATEDB right and the database is created by an admin instead).
// ============================================================================
const { env } = require('./env');

function sslFor(url) {
  if (/[?&]sslmode=/.test(url)) return undefined;
  const sslEnv = String(env('DATABASE_SSL') || '').toLowerCase();
  const wantSsl = sslEnv === 'true' || (sslEnv !== 'false' && process.env.NODE_ENV === 'production');
  return wantSsl ? { rejectUnauthorized: false } : false;
}

async function ensureDatabaseExists() {
  const url = env('DATABASE_URL');
  if (!url) return 'no-url';
  if (String(env('DATABASE_AUTO_CREATE') || '').toLowerCase() === 'false') return 'disabled';
  let Client;
  try { ({ Client } = require('pg')); } catch (e) { return 'no-pg'; }

  const probe = new Client({ connectionString: url, ssl: sslFor(url), connectionTimeoutMillis: 5000 });
  try {
    await probe.connect();
    await probe.end();
    return 'exists';
  } catch (err) {
    try { await probe.end(); } catch (e) { /* ignore */ }
    if (err.code !== '3D000') return 'unreachable'; // 3D000 = database does not exist
  }

  const target = new URL(url);
  const dbName = decodeURIComponent(target.pathname.replace(/^\//, ''));
  if (!dbName) return 'no-name';
  target.pathname = '/postgres';
  const admin = new Client({ connectionString: target.toString(), ssl: sslFor(url), connectionTimeoutMillis: 5000 });
  try {
    await admin.connect();
    await admin.query(`CREATE DATABASE "${dbName.replace(/"/g, '""')}"`);
    console.log(`[SCHOOL][DATABASE] Created database "${dbName}" for the school module.`);
    return 'created';
  } catch (err) {
    console.warn(`[SCHOOL][DATABASE] Could not create database "${dbName}": ${err.message}`);
    return 'create-failed';
  } finally {
    try { await admin.end(); } catch (e) { /* ignore */ }
  }
}

module.exports = { ensureDatabaseExists };
