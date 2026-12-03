import "dotenv/config";
import fs from "fs";
import path from "path";
import { pool } from "../db";
import { matchProgramText, type MatcherProgramInput } from "../utils/program-matcher";

function csvEscape(val: unknown): string {
  if (val === null || val === undefined) return "";
  const s = String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function parseArgs(argv: string[]) {
  const apply = argv.includes("--apply");
  const rollback = argv.includes("--rollback");
  const yes = argv.includes("--yes");
  let outPath: string | null = null;
  const outIdx = argv.indexOf("--out");
  if (outIdx !== -1 && argv[outIdx + 1]) {
    outPath = argv[outIdx + 1];
  }
  return { apply, rollback, yes, outPath };
}

async function loadCatalog(): Promise<MatcherProgramInput[]> {
  const [pRes, sRes] = await Promise.all([
    pool.query(`SELECT id, code, name, aliases FROM public.programs WHERE is_active = true ORDER BY sort_order ASC`),
    pool.query(`SELECT id, program_id, name, aliases FROM public.program_streams WHERE is_active = true ORDER BY sort_order ASC`),
  ]);

  const streamsByProg = new Map<string, Array<{ id: string; name: string; aliases: string[] }>>();
  for (const s of sRes.rows) {
    const list = streamsByProg.get(s.program_id) || [];
    list.push({
      id: s.id,
      name: s.name,
      aliases: Array.isArray(s.aliases) ? s.aliases : [],
    });
    streamsByProg.set(s.program_id, list);
  }

  return pRes.rows.map((p) => ({
    id: p.id,
    code: p.code,
    name: p.name,
    aliases: Array.isArray(p.aliases) ? p.aliases : [],
    streams: streamsByProg.get(p.id) || [],
  }));
}

async function runRollback() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const brRes = await client.query(
      `UPDATE public.branches
       SET program_id = NULL, stream_id = NULL, program_source = NULL, updated_at = NOW()
       WHERE program_source = 'backfill_v1'`
    );
    const usrRes = await client.query(
      `UPDATE public.users
       SET program_id = NULL, stream_id = NULL, program_source = NULL, updated_at = NOW()
       WHERE program_source = 'backfill_v1'`
    );
    await client.query("COMMIT");
    console.log(
      `Rollback complete: cleared backfill_v1 on ${brRes.rowCount ?? 0} branches and ${usrRes.rowCount ?? 0} users.`
    );
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function main() {
  const { apply, rollback, yes, outPath } = parseArgs(process.argv.slice(2));

  if (apply && rollback) {
    console.error("Error: Cannot specify both --apply and --rollback.");
    process.exit(1);
  }

  if (process.env.NODE_ENV === "production" && (apply || rollback) && !yes) {
    console.error("Refusing to mutate production database without --yes flag.");
    process.exit(1);
  }

  if (rollback) {
    await runRollback();
    return;
  }

  const catalog = await loadCatalog();
  if (catalog.length === 0) {
    console.error("No active programs found in public.programs. Run database init/seed first.");
    process.exit(1);
  }

  const [branchesRes, usersRes] = await Promise.all([
    pool.query(
      `SELECT id, college_id, name, program_id
       FROM public.branches
       WHERE program_id IS NULL
       ORDER BY id ASC`
    ),
    pool.query(
      `SELECT id, branch, program_id, year_of_study
       FROM public.users
       WHERE program_id IS NULL AND branch IS NOT NULL AND TRIM(branch) <> ''
       ORDER BY id ASC`
    ),
  ]);

  const reportRows: string[][] = [
    ["table", "row_id", "college_id", "raw_text", "confidence", "matched_program", "matched_stream", "year_hint", "reason"],
  ];

  const stats = {
    branchesTotal: branchesRes.rows.length,
    branchesHigh: 0,
    branchesAmbiguous: 0,
    branchesNone: 0,
    usersTotal: usersRes.rows.length,
    usersHigh: 0,
    usersAmbiguous: 0,
    usersNone: 0,
  };

  const branchUpdates: Array<{ id: string; programId: string; streamId: string | null }> = [];
  const userUpdates: Array<{ id: string; programId: string; streamId: string | null; yearHint: number | null }> = [];

  for (const row of branchesRes.rows) {
    const match = matchProgramText(row.name, catalog);
    if (match.confidence === "high" && match.programId) {
      stats.branchesHigh++;
      branchUpdates.push({ id: row.id, programId: match.programId, streamId: match.streamId });
    } else if (match.confidence === "ambiguous") {
      stats.branchesAmbiguous++;
    } else {
      stats.branchesNone++;
    }
    reportRows.push([
      "branches",
      row.id,
      row.college_id ?? "NULL",
      row.name,
      match.confidence,
      match.programName ?? "",
      match.streamName ?? "",
      match.yearHint !== null ? String(match.yearHint) : "",
      match.reason ?? "",
    ]);
  }

  for (const row of usersRes.rows) {
    const match = matchProgramText(row.branch, catalog);
    if (match.confidence === "high" && match.programId) {
      stats.usersHigh++;
      userUpdates.push({
        id: row.id,
        programId: match.programId,
        streamId: match.streamId,
        yearHint: row.year_of_study === null ? match.yearHint : null,
      });
    } else if (match.confidence === "ambiguous") {
      stats.usersAmbiguous++;
    } else {
      stats.usersNone++;
    }
    reportRows.push([
      "users",
      row.id,
      "",
      row.branch,
      match.confidence,
      match.programName ?? "",
      match.streamName ?? "",
      match.yearHint !== null ? String(match.yearHint) : "",
      match.reason ?? "",
    ]);
  }

  if (outPath) {
    const absOut = path.resolve(outPath);
    fs.mkdirSync(path.dirname(absOut), { recursive: true });
    const csvContent = reportRows.map((r) => r.map(csvEscape).join(",")).join("\n") + "\n";
    fs.writeFileSync(absOut, csvContent, "utf8");
    console.log(`Dry-run review CSV written to ${absOut}`);
  }

  console.log("Program Backfill Summary:", JSON.stringify({ mode: apply ? "apply" : "dry-run", ...stats }));

  if (apply) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      let brApplied = 0;
      for (const u of branchUpdates) {
        const res = await client.query(
          `UPDATE public.branches
           SET program_id = $2, stream_id = $3, program_source = 'backfill_v1', updated_at = NOW()
           WHERE id = $1 AND program_id IS NULL`,
          [u.id, u.programId, u.streamId]
        );
        brApplied += res.rowCount ?? 0;
      }

      let usrApplied = 0;
      for (const u of userUpdates) {
        const res = await client.query(
          `UPDATE public.users
           SET program_id = $2,
               stream_id = COALESCE(stream_id, $3),
               year_of_study = CASE WHEN year_of_study IS NULL AND $4::smallint IS NOT NULL THEN $4::smallint ELSE year_of_study END,
               program_source = 'backfill_v1',
               updated_at = NOW()
           WHERE id = $1 AND program_id IS NULL`,
          [u.id, u.programId, u.streamId, u.yearHint]
        );
        usrApplied += res.rowCount ?? 0;
      }

      await client.query("COMMIT");
      console.log(`Applied backfill_v1 to ${brApplied} branches and ${usrApplied} users.`);
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }
}

main()
  .catch((err) => {
    console.error("Backfill failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await pool.end();
  });
