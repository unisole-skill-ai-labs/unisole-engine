// ============================================================================
// School module HTTP app (Express sub-app)
// ----------------------------------------------------------------------------
// All routes here are RELATIVE (no /api prefix). The host decides where the app
// is mounted:
//   - unisole-engine mounts it at /api/school   (plus legacy /api/* aliases)
//   - standalone server.js mounts it at /api    (URLs identical to before)
//
// Everything the school backend needs per request (CORS policy, 25 MB body
// limit, rate limits, persistence flush, JSON 404/error handler) lives inside
// this sub-app, so none of it leaks into the engine's routes and none of the
// engine's middleware runs for school requests.
// ============================================================================

const express = require('express');
const cors = require('cors');

const { env } = require('./config/env');
const persistence = require('./services/persistence');
const { securityHeaders, rateLimit, notFound, errorHandler } = require('./middleware/security');

const questionsRouter = require('./routes/questions');
const telemetryRouter = require('./routes/telemetry');
const analyticsRouter = require('./routes/analytics');
const handwrittenRouter = require('./routes/handwritten');
const reportsRouter = require('./routes/reports');
const uploadRouter = require('./routes/upload');
const notificationsRouter = require('./routes/notifications');
const assessmentsRouter = require('./routes/assessments');
const curriculumRouter = require('./routes/curriculum');
const voiceTutorRouter = require('./routes/voiceTutor');
const tenantRouter = require('./routes/tenant');
const contentRouter = require('./routes/content');
const modulesRouter = require('./routes/modules');
const teacherDppRouter = require('./routes/dpp');
const studyBoardRouter = require('./routes/studyBoard');
const doubtsRouter = require('./routes/doubts');
const noticesRouter = require('./routes/notices');
const mistakesRouter = require('./routes/mistakes');
const tutorRouter = require('./routes/tutor');
const ncertLibraryRouter = require('./routes/ncertLibrary');
const questionBankRouter = require('./routes/questionBank');
const testsDppsRouter = require('./routes/testsDpps');

const DEFAULT_LOCAL_ORIGINS = [
  'http://localhost:3008',
  'http://127.0.0.1:3008',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173'
];

// Routes that call AI services or read uploads get a stricter per-IP limit.
const COSTLY_PATHS = [
  '/questions/inject',
  '/questions/generate-ai',
  '/questions/generate-llm',
  '/study-board/doubt',
  '/tutor',
  '/study-board/lesson',
  '/ncert-library/ai',
  '/voice-tutor',
  '/handwritten',
  '/upload'
];

function buildCors() {
  const envOriginsRaw = [env('CORS_ORIGIN'), env('FRONTEND_URL')].filter(Boolean).join(',');
  const allowAllOrigins = !envOriginsRaw || envOriginsRaw.split(',').map(s => s.trim()).includes('*');
  const allowedOrigins = new Set([
    ...DEFAULT_LOCAL_ORIGINS,
    ...envOriginsRaw.split(',').map(s => s.trim().replace(/\/+$/, '')).filter(s => s && s !== '*')
  ]);
  return cors({
    origin: (origin, callback) => {
      if (!origin || allowAllOrigins) return callback(null, true);
      const clean = origin.replace(/\/+$/, '');
      if (allowedOrigins.has(clean)) return callback(null, true);
      return callback(new Error(`Origin ${origin} not allowed by CORS policy`));
    },
    credentials: true
  });
}

/**
 * @param {{ realtime?: { activeCount: () => number } }} [deps]
 */
function createSchoolApp({ realtime } = {}) {
  const app = express();
  app.disable('x-powered-by');

  app.use(buildCors());
  app.use(securityHeaders);
  app.use(express.json({ limit: '25mb' }));
  app.use(express.urlencoded({ extended: true, limit: '25mb' }));

  app.use(rateLimit({ windowMs: 60000, max: Number(process.env.RATE_LIMIT_PER_MINUTE) || 600, name: 'general' }));
  const costlyLimiter = rateLimit({ windowMs: 60000, max: Number(process.env.RATE_LIMIT_AI_PER_MINUTE) || 40, name: 'ai' });
  COSTLY_PATHS.forEach(p => app.use(p, costlyLimiter));

  // Save changed school data to PostgreSQL after every request that can change it.
  app.use(persistence.middleware);

  app.get('/health', (req, res) => {
    res.json({
      status: 'HEALTHY',
      service: 'Unisole AI School Scholar Assistant API Gateway',
      module: 'school',
      school: 'Unisole AI School',
      curriculumSupport: ['HP_BOARD', 'CBSE', 'JEE_MAIN', 'JEE_ADVANCED', 'NEET', 'OLYMPIAD'],
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      activeWebSockets: realtime ? realtime.activeCount() : 0,
      storage: persistence.status()
    });
  });

  app.use('/questions', questionsRouter);
  app.use('/telemetry', telemetryRouter);
  app.use('/analytics', analyticsRouter);
  app.use('/handwritten', handwrittenRouter);
  app.use('/reports', reportsRouter);
  app.use('/upload', uploadRouter);
  app.use('/notifications', notificationsRouter);
  app.use('/assessments', assessmentsRouter);
  app.use('/curriculum', curriculumRouter);
  app.use('/voice-tutor', voiceTutorRouter);
  // Multi-tenant dual-mode (Board vs Competitive) registry: /tenant/*, /templates/*
  app.use('/', tenantRouter);
  app.use('/content', contentRouter);
  app.use('/modules', modulesRouter);
  app.use('/dpp', teacherDppRouter);
  app.use('/study-board', studyBoardRouter);
  app.use('/doubts', doubtsRouter);
  app.use('/notices', noticesRouter);
  app.use('/mistakes', mistakesRouter);
  app.use('/tutor', tutorRouter);
  app.use('/ncert-library', ncertLibraryRouter);
  app.use('/question-bank', questionBankRouter);
  app.use('/tests-dpps', testsDppsRouter);

  // JSON 404 + error handling scoped to this module's URL space.
  app.use(notFound);
  app.use(errorHandler);

  return app;
}

module.exports = { createSchoolApp };
