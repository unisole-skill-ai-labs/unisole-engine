/**
 * Module host: mounts modules into the engine's Express app and HTTP server
 * and runs their lifecycle. Keeps every module isolated from the engine and
 * from each other:
 *
 *  - Each module is mounted at its own basePath BEFORE the engine's global
 *    middleware (cors, express.json), so a module's requests are handled only
 *    by the module's own middleware stack, and the engine's are never touched.
 *  - A module that fails to start does not stop the engine: its URLs answer
 *    503 and /api/platform/modules shows the error.
 *  - WebSocket upgrades: /socket.io/* stays with the engine's Socket.IO; other
 *    upgrade paths go to modules that registered a realtime handler.
 */
import type { Express, NextFunction, Request, Response } from "express";
import type { Server } from "http";
import { createEnabledModules } from "./registry";
import type { LoadedModule } from "./types";

const loaded: LoadedModule[] = [];

function legacyRoutesEnabled(name: string): boolean {
  const v = process.env[`${name.toUpperCase()}_LEGACY_ROUTES`];
  return v === undefined || v === "" || v.toLowerCase() !== "false";
}

function matchesPrefix(url: string, prefix: string): boolean {
  if (!url.startsWith(prefix)) return false;
  const next = url.charAt(prefix.length);
  return next === "" || next === "/" || next === "?";
}

/** Create the enabled modules and mount them. Call right after `express()`. */
export function mountModules(app: Express): void {
  for (const module of createEnabledModules()) {
    const entry: LoadedModule = { module, status: "loaded" };
    loaded.push(entry);

    // 1. Legacy URL aliases: /api/questions -> /api/school/questions
    if (module.legacy && module.legacy.prefixes.length && legacyRoutesEnabled(module.name)) {
      const { root, prefixes } = module.legacy;
      const full = prefixes.map((p) => root + p);
      app.use((req: Request, res: Response, next: NextFunction) => {
        const url = req.url;
        for (const prefix of full) {
          if (matchesPrefix(url, prefix)) {
            req.url = module.basePath + url.slice(root.length);
            res.setHeader("X-Unisole-Legacy-Route", `${module.name}:${module.basePath}`);
            break;
          }
        }
        next();
      });
    }

    // 2. Guard: a failed or stopped module answers 503 instead of crashing.
    app.use(module.basePath, (req: Request, res: Response, next: NextFunction) => {
      if (entry.status === "failed") {
        res.status(503).json({ success: false, error: `The ${module.name} module is unavailable.`, module: module.name });
        return;
      }
      next();
    });

    // 3. The module's own sub-app.
    app.use(module.basePath, module.app);
    console.log(`[PLATFORM] Mounted module "${module.name}" at ${module.basePath}`);
  }
}

/** Route non-Socket.IO WebSocket upgrades to modules. */
export function attachModulesRealtime(server: Server): void {
  for (const { module } of loaded) {
    if (typeof module.attachRealtime === "function") {
      module.attachRealtime(server, {
        shouldHandle: (req) => !(req.url ?? "").startsWith("/socket.io"),
      });
      console.log(`[PLATFORM] Module "${module.name}" WebSocket hub attached (all non-/socket.io upgrades).`);
    }
  }
}

/** Start every module. A failing module is isolated, the engine keeps running. */
export async function initModules(): Promise<void> {
  for (const entry of loaded) {
    try {
      if (entry.module.init) await entry.module.init();
      entry.status = "ready";
      console.log(`[PLATFORM] Module "${entry.module.name}" ready.`);
    } catch (err: any) {
      entry.status = "failed";
      entry.error = err?.message || String(err);
      console.error(`[PLATFORM] Module "${entry.module.name}" failed to start; its routes return 503:`, entry.error);
    }
  }
}

/** Step 1 of shutdown: disconnect module WebSocket clients (they keep the HTTP server open). */
export function stopModulesRealtime(): void {
  for (const { module } of loaded) {
    try {
      module.stopRealtime?.();
    } catch (err: any) {
      console.error(`[PLATFORM] Error stopping realtime of module "${module.name}":`, err?.message || err);
    }
  }
}

/** Step 2 of shutdown (after server.close): flush data and close module resources. */
export async function shutdownModules(): Promise<void> {
  for (const entry of loaded) {
    try {
      if (entry.module.shutdown && entry.status !== "failed") await entry.module.shutdown();
      entry.status = "stopped";
    } catch (err: any) {
      console.error(`[PLATFORM] Error shutting down module "${entry.module.name}":`, err?.message || err);
    }
  }
}

export function modulesStatus() {
  return loaded.map(({ module, status, error }) => ({
    name: module.name,
    basePath: module.basePath,
    status,
    error,
    legacyRoutes: module.legacy && legacyRoutesEnabled(module.name) ? module.legacy.prefixes.map((p) => module.legacy!.root + p) : [],
    details: safeHealth(module),
  }));
}

function safeHealth(module: LoadedModule["module"]) {
  try {
    return module.health ? module.health() : undefined;
  } catch (err: any) {
    return { error: err?.message || String(err) };
  }
}
