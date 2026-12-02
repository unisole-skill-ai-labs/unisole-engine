#!/usr/bin/env node
// =============================================================================
// Database isolation check for the merged database (CI + manual use)
// -----------------------------------------------------------------------------
// The engine and the school module share ONE PostgreSQL database:
//   - engine tables      -> schema "public"
//   - school module data -> schema "school" (SCHOOL_DATABASE_SCHEMA)
// This script connects with DATABASE_URL and fails if:
//   1. the school schema or its school_records table is missing,
//   2. a school-only table (not also an engine table name) shows up in "public",
//   3. the school schema holds a table the school module does not own
//      (owned = school_records + tables created by modules/school/**/*.sql).
// The same table NAME in both schemas (e.g. engine public.users and the
// school's legacy school.users) is fine: that is what the schemas are for.
// Usage: DATABASE_URL=postgres://... node scripts/check-database-isolation.mjs
// =============================================================================
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const require = createRequire(import.meta.url);
const { Client } = require("pg");

const url = process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL is not set."); process.exit(2); }
const schoolSchema = (process.env.SCHOOL_DATABASE_SCHEMA || "school").toLowerCase();

function sqlTables(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sqlTables(p, out);
    else if (e.name.endsWith(".sql")) {
      const src = fs.readFileSync(p, "utf8");
      for (const m of src.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:"?[a-z_]+"?\.)?"?([a-z0-9_]+)"?/gi)) out.push(m[1].toLowerCase());
    }
  }
  return out;
}
const SCHOOL_TABLES = [...new Set(["school_records", ...sqlTables(path.join(ROOT, "modules", "school"))])];
const engineSchemaSrc = fs.readFileSync(path.join(ROOT, "src", "db", "schema.ts"), "utf8");
const ENGINE_TABLES = [...engineSchemaSrc.matchAll(/pgTable\(\s*["'`]([a-z0-9_]+)["'`]/g)].map((m) => m[1]);

const client = new Client({ connectionString: url });
await client.connect();
const errors = [];
try {
  const tablesIn = async (schema) =>
    (await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema = $1", [schema])).rows.map((r) => r.table_name);
  const schemaExists = (await client.query("SELECT 1 FROM information_schema.schemata WHERE schema_name = $1", [schoolSchema])).rowCount > 0;
  if (!schemaExists) errors.push(`schema "${schoolSchema}" does not exist`);
  const pub = await tablesIn("public");
  const sch = schemaExists ? await tablesIn(schoolSchema) : [];
  if (!sch.includes("school_records")) errors.push(`table "school_records" is missing from schema "${schoolSchema}"`);
  for (const t of SCHOOL_TABLES) {
    if (pub.includes(t) && !ENGINE_TABLES.includes(t)) errors.push(`school table "${t}" found in schema "public" (belongs in "${schoolSchema}")`);
  }
  for (const t of sch) {
    if (!SCHOOL_TABLES.includes(t)) errors.push(`table "${t}" in schema "${schoolSchema}" is not a school table (engine tables belong in "public")`);
  }
  console.log(`public: ${pub.length} tables (engine defines ${ENGINE_TABLES.length}); ${schoolSchema}: ${sch.length} tables [${sch.join(", ")}]`);
} finally {
  await client.end();
}
if (errors.length) {
  console.error("Database isolation check FAILED:\n  - " + errors.join("\n  - "));
  process.exit(1);
}
console.log("Database isolation check passed.");
