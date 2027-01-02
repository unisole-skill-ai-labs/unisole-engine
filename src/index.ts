import http from "http";
import express from "express";
import cors from "cors";
import compression from "compression";
import dotenv from "dotenv";

dotenv.config({ path: ".env.local" });
dotenv.config();

import { Server as SocketIOServer } from "socket.io";
import { authRouter } from "./routes/auth";
import { adminRouter } from "./routes/admin";
import { lmsRouter } from "./routes/lms";
import { collegeRouter } from "./routes/college";
import { publicRouter } from "./routes/public";
import { webhooksRouter } from "./routes/webhooks";
import { iaptRouter } from "./routes/iapt";
import { internshipRouter } from "./routes/internship";
import { workshopRouter } from "./routes/workshop";
import { formsPublicRouter } from "./routes/forms";
import { ordersRouter } from "./routes/orders";
import { paymentsRouter } from "./routes/payments";
import { smartboardRouter } from "./routes/smartboard";
import { v2Router } from "./routes/v2";
import { googleWorkspaceRouter } from "./routes/google-workspace";
import { googleWorkspaceStreamRouter } from "./routes/google-workspace-stream";
import { notFound } from "./middleware/not-found";
import { errorHandler } from "./middleware/error-handler";
import { setupPresentationSocket } from "./socket/presentation.socket";
import { pool, db } from "./db";
import { initializeDatabase } from "./db/init";
import { startDeadlineNotificationScheduler } from "./services/notifications.service";
import { markStaleProcessingGenerationsFailed } from "./services/ai-generation.service";
import { paymentsService } from "./services/payments.service";
import { startAnalyticsScheduler } from "./services/analytics.service";
import { startMeetSyncScheduler } from "./services/meet-sync-worker.service";
import path from "path";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { courseModules, moduleLessons, lessons, modules } from "./db/schema";
import { pathwaysService } from "./services/pathways.service";
import { ensureBcaPythonModuleSetup } from "./services/mandatory-python.service";
import { pricingService } from "./services/pricing.service";
import { enrollmentsService } from "./services/enrollments.service";
import { logFileStorageStartupStatus } from "./services/file-storage.service";
import {
  mountModules,
  attachModulesRealtime,
  initModules,
  stopModulesRealtime,
  shutdownModules,
  modulesStatus,
} from "./platform";

const app = express();
app.set("trust proxy", process.env.TRUSTED_PROXY || ["loopback", "linklocal", "uniquelocal"]);

// Platform modules (modules/*, e.g. @unisole/school at /api/school) are mounted
// FIRST so their requests never pass through the engine's global middleware
// below, and engine requests never pass through theirs. See src/platform.
mountModules(app);
const server = http.createServer(app);

const corsOriginsEnv = (process.env.CORS_ALLOWED_ORIGINS || "").trim();
const allowedOrigins = corsOriginsEnv
  ? corsOriginsEnv.split(",").map((s) => s.trim()).filter(Boolean)
  : null;
const corsOriginOption = allowedOrigins && allowedOrigins.length > 0 ? allowedOrigins : "*";

// Initialize Real-time Socket.io Engine
const io = new SocketIOServer(server, {
  cors: {
    origin: corsOriginOption,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE"],
  },
});
setupPresentationSocket(io);
// Plain-WebSocket hubs of modules take every upgrade that is not /socket.io.
attachModulesRealtime(server);

app.use(cors({ origin: corsOriginOption, maxAge: 86400 }));
app.use(compression({ threshold: 1024 }));
app.use(
  express.json({
    limit: "15mb",
    verify: (req: any, _res, buf) => {
      req.rawBody = buf;
    },
  })
);

app.get("/", (_req, res) => {
  res.json({
    status: "ok",
    service: "Unisole Engine API",
    version: "2.0.0",
    health: "/health",
  });
});
app.get("/health", (_req, res) => res.json({ status: "ok" }));
app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
app.get("/api/platform/modules", (_req, res) => res.json({ status: "ok", modules: modulesStatus() }));

// Route Groups
app.use("/api/auth", authRouter);
app.use("/api/admin", adminRouter);
app.use("/api/lms", lmsRouter);
app.use("/api/college", collegeRouter);
app.use("/api/smartboard", smartboardRouter);
app.use("/api/public", publicRouter);
app.use("/api/orders", ordersRouter);
app.use("/api/payments", paymentsRouter);
app.use("/api/webhooks", webhooksRouter);
app.use("/api/iapt", iaptRouter);
app.use("/api/v1/iapt", iaptRouter);
app.use("/api/internship", internshipRouter);
app.use("/api/v1/internship", internshipRouter);
app.use("/api/workshop", workshopRouter);
app.use("/api/public/workshop", workshopRouter);
app.use("/api/forms", formsPublicRouter);
app.use("/api/public/forms", formsPublicRouter);
app.use("/api/surveys", formsPublicRouter);
app.use("/api/public/surveys", formsPublicRouter);
app.use("/api/v2", v2Router);
app.use("/api/google-workspace/stream", googleWorkspaceStreamRouter);
app.use("/api/google-workspace", googleWorkspaceRouter);


app.use(notFound);
app.use(errorHandler);

async function bootstrap() {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_MOCK_OTP === "true") {
    console.warn("[SECURITY] ALLOW_MOCK_OTP is set in production and is completely ignored.");
  }
  try {
    const res = await pool.query("SELECT 1 as connected");
    if (res.rows?.[0]?.connected) {
      console.log("[BOOTSTRAP] PostgreSQL Database connection established successfully.");
    }

    // 1. Direct Idempotent DDL Execution (Guarantees all tables, sequences, enums, FKs, and columns exist)
    await initializeDatabase();
    startDeadlineNotificationScheduler();

    try {
      const recovered = await markStaleProcessingGenerationsFailed();
      if (recovered > 0) {
        console.warn(`[BOOTSTRAP] Marked ${recovered} stale AI generation job(s) as FAILED.`);
      }
    } catch (aiBootErr: any) {
      console.warn("[BOOTSTRAP] Warning recovering stale AI generations:", aiBootErr?.message || aiBootErr);
    }

    // 2. Run Drizzle ORM official migrations if available
    try {
      const migrationsFolder = path.resolve(process.cwd(), "drizzle");
      await migrate(db, { migrationsFolder });
      console.log("[BOOTSTRAP] Drizzle migrations applied successfully.");
    } catch (migErr: any) {
      // Direct DDL in initializeDatabase ensures schema integrity
    }

    // 3. Drizzle ORM: Sync Canonical Pathways and Pricing directly to PostgreSQL tables
    try {
      const pwyResult = await pathwaysService.syncCanonicalPathways();
      console.log(`[BOOTSTRAP] Drizzle synced ${pwyResult.synced}/${pwyResult.total} canonical pathways to database.`);
      const prcResult = await pricingService.syncCanonicalOfferings();
      console.log(`[BOOTSTRAP] Drizzle synced ${prcResult.total} canonical offerings pricing to database.`);
    } catch (syncErr: any) {
      console.warn("[BOOTSTRAP] Warning during canonical pathways sync:", syncErr);
    }

    // 3b. Link shared Python Lectures module (mod_16) into BCA internship courses & clean up legacy wrapper
    try {
      const mpy = await ensureBcaPythonModuleSetup();
      console.log(
        `[BOOTSTRAP] Linked Python module (mod_16) into ${mpy.linkedCourses.length} BCA courses: ${mpy.linkedCourses.join(", ") || "none"} (legacyRemoved=${mpy.legacyRemoved}).`
      );
    } catch (mpyErr: any) {
      console.warn("[BOOTSTRAP] Warning linking Python module into BCA courses:", mpyErr?.message || mpyErr);
    }

    // 4. Purge legacy dummy modules & lessons so users manually author their courses
    try {
      await db.delete(courseModules).where(sql`"module_id" LIKE 'mod_cs_%'`);
      await db.delete(moduleLessons).where(sql`"module_id" LIKE 'mod_cs_%' OR "lesson_id" LIKE 'les_cs_%'`);
      await db.delete(lessons).where(sql`"id" LIKE 'les_cs_%'`);
      await db.delete(modules).where(sql`"id" LIKE 'mod_cs_%'`);
      console.log("[BOOTSTRAP] Successfully purged legacy dummy curriculum modules & lessons.");
    } catch (purgeErr: any) {
      console.warn("[BOOTSTRAP] Note on dummy curriculum cleanup:", purgeErr?.message || purgeErr);
    }

    // 5. Auto-sync any orphaned PURCHASE enrollments in non-production environments
    if (process.env.NODE_ENV !== "production") {
      try {
        await enrollmentsService.syncOrphanedEnrollments();
      } catch (syncErr: any) {
        console.warn("[BOOTSTRAP] Warning during enrollments order sync:", syncErr);
      }
    }
  } catch (err) {
    console.error("[BOOTSTRAP] Database bootstrap error:", err);
  }


  // 6. Start platform modules (school, ...). A failing module answers 503 on its
  //    own URLs and never stops the engine.
  await initModules();

  const PORT = Number(process.env.PORT ?? 3000);
  try {
    logFileStorageStartupStatus();
  } catch (storageErr: any) {
    console.error("[BOOTSTRAP] Fatal storage configuration error:", storageErr?.message || storageErr);
    process.exit(1);
  }
  server.listen(PORT, () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });

  // Background Razorpay reconciliation sweeper (every 5 minutes)
  const paymentSweeperTimer = setInterval(() => {
    void paymentsService.sweepPendingGatewayPayments().catch((err) => {
      console.warn("[PaymentsSweeper] Interval sweep error:", err);
    });
  }, 5 * 60 * 1000);
  const initialSweepTimeout = setTimeout(() => {
    void paymentsService.sweepPendingGatewayPayments().catch(() => {});
  }, 30 * 1000);

  // In-house analytics partition ensure, daily rollup & retention scheduler
  const stopAnalyticsScheduler = startAnalyticsScheduler();
  // Auto-sync Google Meet recordings, transcripts & attendance into lectures (every 3 min)
  const stopMeetSyncScheduler = startMeetSyncScheduler();

  const shutdown = async (signal: string) => {
    console.log(`[SHUTDOWN] Received ${signal}. Closing HTTP server and DB pool...`);
    clearInterval(paymentSweeperTimer);
    clearTimeout(initialSweepTimeout);
    stopAnalyticsScheduler();
    stopMeetSyncScheduler();
    stopModulesRealtime();
    server.close(async () => {
      await shutdownModules();
      try {
        await pool.end();
        console.log("[SHUTDOWN] Database pool closed successfully.");
      } catch (err) {
        console.error("[SHUTDOWN] Error closing DB pool:", err);
      }
      process.exit(0);
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

bootstrap();
