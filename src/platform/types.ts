/**
 * Platform module contract.
 *
 * unisole-engine is a modular monolith: one process, one port, one deploy, but
 * each business area that another team owns is a self-contained module under
 * `modules/<name>/` with its own package.json, dependencies, tests and env
 * namespace. The engine only talks to a module through this contract.
 */
import type { Express } from "express";
import type { IncomingMessage, Server } from "http";

export interface PlatformModule {
  /** Unique short name, e.g. "school". Used in logs, health and env (SCHOOL_*). */
  name: string;
  /** URL prefix the module's app is mounted at, e.g. "/api/school". */
  basePath: string;
  /** Self-contained Express sub-app: owns its CORS, body limits, auth, errors. */
  app: Express;
  /** Old URLs that are rewritten to basePath (kept for frontends not migrated yet). */
  legacy?: { root: string; prefixes: string[] };
  /** Connect databases, load state. Called once before the server listens. */
  init?(): Promise<void>;
  /** Attach WebSocket handling to the shared HTTP server. */
  attachRealtime?(server: Server, opts?: { shouldHandle?: (req: IncomingMessage) => boolean }): void;
  /** Drop WebSocket clients so the HTTP server can close. Called first on shutdown. */
  stopRealtime?(): void;
  /** Flush and close resources (DB pools). Called after the HTTP server closed. */
  shutdown?(): Promise<void>;
  /** Extra status for /api/platform/modules. */
  health?(): Record<string, unknown>;
}

export type ModuleStatus = "loaded" | "ready" | "failed" | "stopped";

export interface LoadedModule {
  module: PlatformModule;
  status: ModuleStatus;
  error?: string;
}
