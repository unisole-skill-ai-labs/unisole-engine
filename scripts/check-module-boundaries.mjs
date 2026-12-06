#!/usr/bin/env node
// =============================================================================
// Module boundary check (runs in CI and via `npm run check:boundaries`)
// -----------------------------------------------------------------------------
// Keeps the modular monolith modular, so the engine team and module teams can
// work at the same time without stepping on each other:
//
//  1. Engine code (src/) may import a module ONLY by its package name
//     (e.g. "@unisole/school") and ONLY from src/platform/registry.ts.
//     No deep imports ("@unisole/school/src/...") and no "../modules/..." paths.
//  2. Module code (modules/<name>/) may not import files outside its own
//     folder (no reaching into the engine's src/ or another module).
//  3. Engine routes must not take URL prefixes that a module still serves as
//     legacy aliases (modules/<name>/src/legacyRoutes.js), nor its basePath.
// =============================================================================
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const errors = [];

function walk(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, exts, out);
    else if (exts.includes(path.extname(entry.name))) out.push(full);
  }
  return out;
}

const IMPORT_RE = /(?:import\s[^'"]*?from\s*|import\s*\(\s*|require\s*\(\s*|import\s+)['"]([^'"]+)['"]/g;
function importsOf(file) {
  const src = fs.readFileSync(file, "utf8");
  const found = [];
  let m;
  while ((m = IMPORT_RE.exec(src))) {
    const line = src.slice(0, m.index).split("\n").length;
    found.push({ spec: m[1], line });
  }
  return found;
}
const rel = (p) => path.relative(ROOT, p);

// ---- discover modules -------------------------------------------------------
const modulesDir = path.join(ROOT, "modules");
const modules = fs.existsSync(modulesDir)
  ? fs.readdirSync(modulesDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && fs.existsSync(path.join(modulesDir, d.name, "package.json")))
      .map((d) => {
        const dir = path.join(modulesDir, d.name);
        const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
        return { name: d.name, dir, pkg: pkg.name };
      })
  : [];
const modulePkgs = new Set(modules.map((m) => m.pkg));

// ---- rule 1: engine -> module imports ---------------------------------------
const REGISTRY = path.join(ROOT, "src", "platform", "registry.ts");
for (const file of walk(path.join(ROOT, "src"), [".ts", ".js", ".mts", ".cts"])) {
  for (const { spec, line } of importsOf(file)) {
    if (spec.startsWith(".")) {
      const target = path.resolve(path.dirname(file), spec);
      if (target.startsWith(modulesDir + path.sep)) {
        errors.push(`${rel(file)}:${line} imports "${spec}" by path. Use the package name from src/platform/registry.ts only.`);
      }
      continue;
    }
    const pkg = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
    if (!modulePkgs.has(pkg)) continue;
    if (spec !== pkg) errors.push(`${rel(file)}:${line} deep-imports "${spec}". Only the public entry "${pkg}" is allowed.`);
    if (file !== REGISTRY) errors.push(`${rel(file)}:${line} imports module "${pkg}". Only src/platform/registry.ts may load modules.`);
  }
}

// ---- rule 2: module -> outside imports --------------------------------------
for (const mod of modules) {
  for (const file of walk(mod.dir, [".js", ".cjs", ".mjs", ".ts"])) {
    for (const { spec, line } of importsOf(file)) {
      if (!spec.startsWith(".")) {
        if (modulePkgs.has(spec.split("/").slice(0, 2).join("/")) && !spec.startsWith(mod.pkg)) {
          errors.push(`${rel(file)}:${line} imports another module "${spec}". Modules talk through the engine, not to each other.`);
        }
        continue;
      }
      const target = path.resolve(path.dirname(file), spec);
      if (!target.startsWith(mod.dir + path.sep) && target !== mod.dir) {
        errors.push(`${rel(file)}:${line} imports "${spec}", which is outside modules/${mod.name}/.`);
      }
    }
  }
}

// ---- rule 3: URL prefix collisions -------------------------------------------
const engineIndex = fs.readFileSync(path.join(ROOT, "src", "index.ts"), "utf8");
const enginePaths = [...engineIndex.matchAll(/app\.(?:use|get|post|put|patch|delete|all)\(\s*["'`]([^"'`]+)["'`]/g)].map((m) => m[1]);
const under = (p, prefix) => p === prefix || p.startsWith(prefix + "/");
for (const mod of modules) {
  const legacyFile = path.join(mod.dir, "src", "legacyRoutes.js");
  const basePath = `/api/${mod.name}`;
  const reserved = [basePath];
  if (fs.existsSync(legacyFile)) {
    const { LEGACY_ROOT, LEGACY_PREFIXES } = require(legacyFile);
    reserved.push(...LEGACY_PREFIXES.map((p) => LEGACY_ROOT + p));
  }
  for (const p of enginePaths) {
    for (const r of reserved) {
      if (under(p, r)) errors.push(`src/index.ts mounts "${p}", which belongs to module "${mod.name}" (${r}). Pick another prefix or retire the legacy alias first.`);
    }
  }
}

if (errors.length) {
  console.error(`Module boundary check FAILED (${errors.length}):`);
  for (const e of errors) console.error("  - " + e);
  process.exit(1);
}
console.log(`Module boundary check passed: ${modules.length} module(s) [${modules.map((m) => m.pkg).join(", ")}], ${enginePaths.length} engine routes checked.`);
