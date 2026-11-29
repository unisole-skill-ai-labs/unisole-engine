// ============================================================================
// STANDALONE runner for the school module
// ----------------------------------------------------------------------------
// In production the school module runs inside unisole-engine (see the engine's
// src/platform). This file lets the school team run and test the module on its
// own, with exactly the same URLs as before the merge:
//   http://localhost:5050/api/...   and   ws://localhost:5050
//
//   npm run dev -w @unisole/school        (from the engine root)
//   npm run dev                           (from modules/school)
// ============================================================================
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
require('dotenv').config();
const http = require('http');
const express = require('express');

const { createSchoolModule } = require('./index');
const { env } = require('./config/env');
const { notFound, errorHandler } = require('./middleware/security');

const school = createSchoolModule({ hosted: false, basePath: '/api' });

const app = express();
app.disable('x-powered-by');
const trustProxy = env('TRUST_PROXY');
if (trustProxy) app.set('trust proxy', trustProxy === 'true' ? 1 : trustProxy);

app.get('/', (req, res) => {
  res.json({
    success: true,
    service: 'Unisole AI School Scholar Assistant API & WebSocket Gateway',
    mode: 'standalone-backend',
    health: '/api/health',
    timestamp: new Date().toISOString()
  });
});
app.use('/api', school.app);
app.use(notFound);
app.use(errorHandler);

const server = http.createServer(app);
school.attachRealtime(server);

const PORT = env('PORT') || 5050;

async function bootstrap() {
  console.log('------------------------------------------------------------');
  console.log('BOOTSTRAPPING HAPS-AI SCHOLAR ASSISTANT (STANDALONE)');
  console.log('------------------------------------------------------------');
  await school.init();
  server.listen(PORT, () => {
    console.log(`[SERVER] HAPS-AI Gateway listening on port ${PORT}`);
    console.log(`[SERVER] Health endpoint: http://localhost:${PORT}/api/health`);
    console.log(`[SERVER] WebSocket server live at ws://localhost:${PORT}`);
  });
}

// Graceful shutdown: stop accepting requests, save pending changes, close the database pool.
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[SERVER] ${signal} received. Saving data and shutting down...`);
  const force = setTimeout(() => process.exit(1), 10000);
  if (force.unref) force.unref();
  server.close(async () => {
    await school.shutdown();
    process.exit(0);
  });
  school._internal.realtime.close();
}
process.on('unhandledRejection', (reason) => {
  console.error('[SERVER] Unhandled promise rejection:', reason && reason.stack ? reason.stack : reason);
});

if (require.main === module) {
  ['SIGTERM', 'SIGINT'].forEach(sig => process.on(sig, () => shutdown(sig)));
  bootstrap().catch(err => {
    console.error('[SERVER] Startup failed:', err.message);
    process.exit(1);
  });
} else {
  // Required by a test script: connect the database layer only (as before the merge).
  school._internal.db.initDatabase();
}

module.exports = { app, server };
