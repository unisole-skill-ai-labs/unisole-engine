import "dotenv/config";
import fs from "fs";
import path from "path";
import { pool } from "../db";

function csvEscape(val: unknown): string {
  if (val === null || val === undefined) return "";
  const s = String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function parseArgs(argv: string[]) {
  const yes = argv.includes("--yes");
  let outPath = "internship-registrations.csv";
  const outIdx = argv.indexOf("--out");
  if (outIdx !== -1 && argv[outIdx + 1]) {
    outPath = argv[outIdx + 1];
  }
  return { yes, outPath };
}

async function main() {
  const { yes, outPath } = parseArgs(process.argv.slice(2));

  if (process.env.NODE_ENV === "production" && !yes) {
    console.error("Refusing to export production PII without --yes flag.");
    process.exit(1);
  }

  const res = await pool.query(
    `SELECT r.id AS registration_id,
            r.user_id,
            u.name AS student_name,
            u.phone,
            u.email,
            r.college_name,
            r.program_name,
            r.stream_name,
            r.year_of_study,
            r.created_at,
            r.updated_at
     FROM public.internship_registrations r
     JOIN public.users u ON u.id = r.user_id
     ORDER BY r.created_at DESC`
  );

  const headers = [
    "registration_id",
    "user_id",
    "student_name",
    "phone",
    "email",
    "college_name",
    "program_name",
    "stream_name",
    "year_of_study",
    "created_at",
    "updated_at",
  ];

  const lines = [headers.join(",")];
  for (const row of res.rows) {
    const yearLabel = row.year_of_study === 0 ? "Passed out" : String(row.year_of_study);
    lines.push(
      [
        row.registration_id,
        row.user_id,
        row.student_name ?? "",
        row.phone ?? "",
        row.email ?? "",
        row.college_name,
        row.program_name,
        row.stream_name ?? "",
        yearLabel,
        row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
        row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
      ]
        .map(csvEscape)
        .join(",")
    );
  }

  const absOut = path.resolve(outPath);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  fs.writeFileSync(absOut, lines.join("\n") + "\n", "utf8");
  console.log(`Exported ${res.rows.length} internship registrations to ${absOut}`);
}

main()
  .catch((err) => {
    console.error("Export failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await pool.end();
  });
