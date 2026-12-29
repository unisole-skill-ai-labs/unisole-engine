/**
 * Module registry: the ONE place where the engine learns which modules exist.
 *
 * To add a module (e.g. a future "hostel" team):
 *   1. create modules/hostel with a package.json named @unisole/hostel whose
 *      main file exports a factory returning a PlatformModule;
 *   2. add `hostel: () => ...` below;
 *   3. add its legacy routes (if any) and owners to CODEOWNERS.
 *
 * ENABLED_MODULES (comma separated, default "school") picks which modules are
 * loaded. ENABLED_MODULES=none starts the engine alone; a disabled module's
 * code is never required.
 */
import type { PlatformModule } from "./types";

type ModuleFactory = () => PlatformModule;

const factories: Record<string, ModuleFactory> = {
  school: () => {
    // Lazy require: the school package is only loaded when enabled.
    const school = require("@unisole/school") as typeof import("@unisole/school");
    return school.createSchoolModule({ hosted: true, basePath: "/api/school" }) as unknown as PlatformModule;
  },
  "telegram-bot": () => {
    // Lazy require: only loaded when ENABLED_MODULES includes "telegram-bot".
    const tg = require("@unisole/telegram-bot") as typeof import("@unisole/telegram-bot");
    return tg.createTelegramBotModule({ hosted: true, basePath: "/api/telegram-bot" }) as unknown as PlatformModule;
  },
};

export const DEFAULT_ENABLED_MODULES = "school";

export function enabledModuleNames(): string[] {
  const raw = (process.env.ENABLED_MODULES ?? DEFAULT_ENABLED_MODULES).trim();
  if (!raw || raw.toLowerCase() === "none") return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function createEnabledModules(): PlatformModule[] {
  const modules: PlatformModule[] = [];
  for (const name of enabledModuleNames()) {
    const factory = factories[name];
    if (!factory) {
      console.warn(`[PLATFORM] Unknown module "${name}" in ENABLED_MODULES; skipped. Known: ${Object.keys(factories).join(", ")}`);
      continue;
    }
    modules.push(factory());
  }
  return modules;
}
