// ============================================================================
// SQL schema-safety test (merged database)
// ----------------------------------------------------------------------------
// The school module shares one PostgreSQL database with the engine. Every SQL
// file of the school module must stay inside the "school" schema:
//   - it pins `SET search_path TO school;` before its first real statement,
//   - every DROP / TRUNCATE names a school.<table> explicitly,
//   - it never mentions the engine's "public" schema,
//   - it does not need database extensions (CREATE EXTENSION is refused).
// Background: the old schema.sql began with `DROP TABLE IF EXISTS users CASCADE`;
// on the merged database that would drop the ENGINE's users table.
//   node scripts/test_sql_schema_safety.js
// ============================================================================
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (e.name.endsWith('.sql')) out.push(p);
  }
  return out;
}

let passed = 0; let failed = 0;
for (const file of walk(ROOT)) {
  const rel = path.relative(ROOT, file);
  const sql = fs.readFileSync(file, 'utf8');
  const code = sql.split('\n').filter(l => !l.trim().startsWith('--')).join('\n');
  const problems = [];
  const firstStmt = code.split(';').map(s => s.trim()).filter(Boolean);
  const pinIdx = firstStmt.findIndex(s => /^SET\s+search_path\s+TO\s+school$/i.test(s));
  const firstOther = firstStmt.findIndex(s => !/^CREATE\s+SCHEMA\s+IF\s+NOT\s+EXISTS\s+school$/i.test(s) && !/^SET\s+search_path/i.test(s));
  if (pinIdx === -1 || (firstOther !== -1 && firstOther < pinIdx)) problems.push('does not start with SET search_path TO school');
  for (const m of code.matchAll(/\b(DROP\s+TABLE(?:\s+IF\s+EXISTS)?|TRUNCATE(?:\s+TABLE)?)\s+([a-z0-9_."]+)/gi)) {
    if (!/^"?school"?\./i.test(m[2])) problems.push(`${m[1]} ${m[2]} is not qualified with school.`);
  }
  if (/\bpublic\s*\./i.test(code)) problems.push('mentions the engine schema "public"');
  if (/CREATE\s+EXTENSION/i.test(code)) problems.push('creates a database extension');
  if (problems.length) { failed += 1; console.log(`  FAIL  ${rel}\n        - ${problems.join('\n        - ')}`); }
  else { passed += 1; console.log(`  PASS  ${rel}`); }
}
console.log(`SQL schema safety: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
