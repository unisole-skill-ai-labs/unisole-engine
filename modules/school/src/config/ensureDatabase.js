// ============================================================================
// Prepare the school module's place in PostgreSQL on start-up
// ----------------------------------------------------------------------------
// 1. If SCHOOL_DATABASE_URL names a database that does not exist yet, create
//    it (only needed when the school module is pointed at a separate
//    database; with the merged setup it is the engine's existing database).
// 2. Create the school schema ("school" by default) if it is missing.
// Never drops or alters anything. Turn the database creation off with
// SCHOOL_DATABASE_AUTO_CREATE=false.
// ============================================================================
const { env } = require('./env');
const { ensureSchema, schoolSchema } = require('./dbSchema');

function sslFor(url) {
  if (/[?&]sslmode=/.test(url)) return undefined;
  const sslEnv = String(env('DATABASE_SSL') || '').toLowerCase();
  const wantSsl = sslEnv === 'true' || (sslEnv !== 'false' && process.env.NODE_ENV === 'production');
  return wantSsl ? { rejectUnauthorized: false } : false;
}

async function createDatabase(url, Client) {
  const target = new URL(url);
  const dbName = decodeURIComponent(target.pathname.replace(/^\//, ''));
  if (!dbName) return false;
  target.pathname = '/postgres';
  const admin = new Client({ connectionString: target.toString(), ssl: sslFor(url), connectionTimeoutMillis: 5000 });
  try {
    await admin.connect();
    await admin.query(`CREATE DATABASE "${dbName.replace(/"/g, '""')}"`);
    console.log(`[SCHOOL][DATABASE] Created database "${dbName}" for the school module.`);
    return true;
  } catch (err) {
    console.warn(`[SCHOOL][DATABASE] Could not create database "${dbName}": ${err.message}`);
    return false;
  } finally {
    try { await admin.end(); } catch (e) { /* ignore */ }
  }
}

async function ensureDatabaseExists() {
  const url = env('DATABASE_URL');
  if (!url) return 'no-url';
  let Client;
  try { ({ Client } = require('pg')); } catch (e) { return 'no-pg'; }

  const connect = async () => {
    const c = new Client({ connectionString: url, ssl: sslFor(url), connectionTimeoutMillis: 5000 });
    await c.connect();
    return c;
  };

  let client;
  try {
    client = await connect();
  } catch (err) {
    if (err.code !== '3D000') return 'unreachable'; // 3D000 = database does not exist
    if (String(env('DATABASE_AUTO_CREATE') || '').toLowerCase() === 'false') return 'missing';
    if (!(await createDatabase(url, Client))) return 'create-failed';
    try { client = await connect(); } catch (e) { return 'unreachable'; }
  }
  try {
    await ensureSchema(client);
    console.log(`[SCHOOL][DATABASE] Schema "${schoolSchema()}" is ready.`);
    return 'ready';
  } catch (err) {
    console.warn(`[SCHOOL][DATABASE] Could not create schema "${schoolSchema()}": ${err.message}`);
    return 'schema-failed';
  } finally {
    try { await client.end(); } catch (e) { /* ignore */ }
  }
}

module.exports = { ensureDatabaseExists };
