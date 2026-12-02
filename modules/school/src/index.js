// ============================================================================
// @unisole/school - public module contract
// ----------------------------------------------------------------------------
// This file is the ONLY thing the engine (or any other host) may import from
// the school module. Everything under src/ except this file is private to the
// school team and can change freely. The engine-side boundary check
// (scripts/check-module-boundaries.mjs) fails CI on deep imports.
//
// Contract (see src/index.d.ts):
//   createSchoolModule({ hosted }) -> {
//     name, basePath, app, legacy, init(), attachRealtime(server, opts),
//     stopRealtime(), shutdown(), health()
//   }
// ============================================================================

const { LEGACY_ROOT, LEGACY_PREFIXES } = require('./legacyRoutes');

function createSchoolModule({ hosted = true, basePath = '/api/school' } = {}) {
  // Must run before any other school file is loaded, because some of them read
  // the environment when they are first required.
  require('./config/env').setHosted(hosted);

  const db = require('./config/database');
  const persistence = require('./services/persistence');
  const { createRealtime } = require('./realtime');
  const { buildOriginPolicy } = require('./config/origins');
  const { createSchoolApp } = require('./app');
  const { initKafkaProducer } = require('./kafka/producer');
  const { initKafkaConsumer, setBroadcastCallback } = require('./kafka/consumer');

  const originPolicy = buildOriginPolicy();
  const realtime = createRealtime({ originPolicy });
  setBroadcastCallback(realtime.broadcast);
  const app = createSchoolApp({ realtime, originPolicy });

  const state = { status: 'created', error: null, startedAt: null };

  async function init() {
    state.status = 'starting';
    await require('./config/ensureDatabase').ensureDatabaseExists();
    db.initDatabase();
    // Load saved school data from PostgreSQL before accepting requests.
    await persistence.init();

    // Kafka is optional. Used only when KAFKA_ENABLED=true (or brokers are set
    // and it is not switched off). Started in the background so a slow broker
    // never blocks the HTTP server.
    const kafkaOn = String(process.env.KAFKA_ENABLED || '').toLowerCase();
    if (kafkaOn === 'true' || (kafkaOn !== 'false' && process.env.KAFKA_BROKERS)) {
      (async () => {
        try {
          await initKafkaProducer();
          await initKafkaConsumer();
        } catch (e) {
          console.warn('[SCHOOL] Kafka optional connection notice:', e.message);
        }
      })();
    } else {
      console.log('[SCHOOL] Kafka disabled: live events use the in-process stream.');
    }

    state.status = 'ready';
    state.startedAt = new Date().toISOString();
  }

  async function shutdown() {
    realtime.close();
    await persistence.shutdown();
    state.status = 'stopped';
  }

  function health() {
    return {
      status: state.status,
      activeWebSockets: realtime.activeCount(),
      localhostFrontendsAllowed: originPolicy.allowLocalhost,
      storage: persistence.status()
    };
  }

  return {
    name: 'school',
    basePath,
    app,
    legacy: { root: LEGACY_ROOT, prefixes: LEGACY_PREFIXES.slice() },
    init,
    attachRealtime: (server, opts) => realtime.attach(server, opts),
    stopRealtime: () => realtime.close(),
    shutdown,
    health,
    // Exposed for the standalone server and tests only.
    _internal: { realtime, persistence, db }
  };
}

module.exports = { createSchoolModule, LEGACY_ROOT, LEGACY_PREFIXES };
