// Type contract of @unisole/school for TypeScript hosts (unisole-engine).
import type { Express } from "express";
import type { IncomingMessage, Server } from "http";

export interface SchoolModuleOptions {
  /** true when mounted inside unisole-engine (default). Shared env keys then need the SCHOOL_ prefix. */
  hosted?: boolean;
  /** URL prefix the host mounts the app at (default "/api/school"). */
  basePath?: string;
}

export interface SchoolModule {
  name: "school";
  basePath: string;
  app: Express;
  legacy: { root: string; prefixes: string[] };
  init(): Promise<void>;
  attachRealtime(server: Server, opts?: { shouldHandle?: (req: IncomingMessage) => boolean }): void;
  stopRealtime(): void;
  shutdown(): Promise<void>;
  health(): Record<string, unknown>;
}

export function createSchoolModule(options?: SchoolModuleOptions): SchoolModule;
export const LEGACY_ROOT: string;
export const LEGACY_PREFIXES: string[];
