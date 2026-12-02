// ============================================================================
// Module contract test: the school module mounted the way unisole-engine
// mounts it (hosted mode, /api/school, shared HTTP server).
//   node scripts/test_module_contract.js
// Checks:
//   1. hosted mode never reads the engine's DATABASE_URL
//   2. routes answer under /api/school, 404s stay JSON and module-scoped
//   3. school middleware (security headers, CORS) does not leak to host routes
//   4. WebSocket hub answers on non-/socket.io paths and ignores /socket.io
//   5. init / health / shutdown lifecycle
// ============================================================================
const http = require('http');
const express = require('express');
const WebSocket = require('ws');

// The engine's database. The school module must NOT use it.
process.env.DATABASE_URL = 'postgres://engine:engine@127.0.0.1:1/engine_db_must_not_be_used';
delete process.env.SCHOOL_DATABASE_URL;
process.env.KAFKA_ENABLED = 'false';
// Production-style origin rules: deployed frontends only, no localhost.
process.env.SCHOOL_CORS_ORIGIN = 'https://school.example.com,https://unisole-school-*.vercel.app';
process.env.SCHOOL_ALLOW_LOCALHOST_ORIGINS = 'false';

const { createSchoolModule, LEGACY_PREFIXES } = require('../src/index');

let passed = 0;
let failed = 0;
let finished = false;
// Never let the process end quietly before the summary (would look like a pass).
process.on('exit', (code) => {
  if (!finished && code === 0) { console.log('FAIL test ended before the summary'); process.exitCode = 1; }
});
function check(name, ok, extra) {
  if (ok) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${extra ? ' :: ' + extra : ''}`); }
}

function wsProbe(url, origin) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, origin ? { handshakeTimeout: 1500, origin } : { handshakeTimeout: 1500 });
    let done = false;
    const finish = (v) => { if (!done) { done = true; try { ws.terminate(); } catch (e) { /* ignore */ } resolve(v); } };
    ws.on('message', (m) => { try { finish(JSON.parse(m.toString()).type); } catch (e) { finish('bad-json'); } });
    ws.on('error', () => finish('error'));
    setTimeout(() => finish('timeout'), 2500);
  });
}

const keepAlive = setInterval(() => {}, 1000);
(async () => {
  console.log('School module contract test');
  const school = createSchoolModule({ hosted: true, basePath: '/api/school' });

  check('contract shape', school.name === 'school' && typeof school.init === 'function' && typeof school.app === 'function');
  check('legacy prefixes exported', Array.isArray(school.legacy.prefixes) && school.legacy.prefixes.length === LEGACY_PREFIXES.length);

  const host = express();
  host.use(school.basePath, school.app);
  host.get('/api/engine-only', (req, res) => res.json({ owner: 'engine' }));
  const server = http.createServer(host);
  school.attachRealtime(server, { shouldHandle: (req) => !(req.url || '').startsWith('/socket.io') });

  await school.init();
  const storage = school.health().storage || {};
  check('hosted mode ignores engine DATABASE_URL (memory store)', storage.mode === 'memory', JSON.stringify(storage));

  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  let r = await fetch(`${base}/api/school/health`);
  let body = await r.json();
  check('GET /api/school/health -> 200', r.status === 200 && body.module === 'school');

  r = await fetch(`${base}/api/school/tenant/list`);
  check('GET /api/school/tenant/list -> 200', r.status === 200);

  r = await fetch(`${base}/api/school/does-not-exist`);
  body = await r.json().catch(() => ({}));
  check('unknown school URL -> JSON 404 from module', r.status === 404 && body.success === false);

  r = await fetch(`${base}/api/engine-only`);
  check('host route untouched by school security headers', r.status === 200 && !r.headers.get('x-frame-options'));

  check('WebSocket on / reaches school hub', (await wsProbe(base.replace('http', 'ws') + '/')) === 'CONNECTION_ESTABLISHED');
  check('WebSocket on /ws/school reaches school hub', (await wsProbe(base.replace('http', 'ws') + '/ws/school')) === 'CONNECTION_ESTABLISHED');
  const preflight = async (origin) => (await fetch(`${base}/api/school/health`, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' } })).status;
  check('CORS: listed origin allowed', (await preflight('https://school.example.com')) === 204);
  check('CORS: wildcard Vercel origin allowed', (await preflight('https://unisole-school-git-staging-team.vercel.app')) === 204);
  check('CORS: unknown origin refused', (await preflight('https://evil.example.org')) === 403);
  check('CORS: localhost refused when SCHOOL_ALLOW_LOCALHOST_ORIGINS=false', (await preflight('http://localhost:3008')) === 403);
  check('WebSocket from localhost origin refused', (await wsProbe(base.replace('http', 'ws') + '/ws/school', 'http://localhost:3008')) !== 'CONNECTION_ESTABLISHED');
  check('WebSocket from allowed origin accepted', (await wsProbe(base.replace('http', 'ws') + '/ws/school', 'https://school.example.com')) === 'CONNECTION_ESTABLISHED');
  check('WebSocket on /socket.io is left to the host', (await wsProbe(base.replace('http', 'ws') + '/socket.io/?EIO=4&transport=websocket')) !== 'CONNECTION_ESTABLISHED');

  school.stopRealtime();
  server.close();
  if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
  await school.shutdown();
  check('shutdown completes', school.health().status === 'stopped');

  finished = true;
  console.log(`Module contract: ${passed} passed, ${failed} failed`);
  clearInterval(keepAlive);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
