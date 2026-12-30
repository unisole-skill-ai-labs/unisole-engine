import crypto from "crypto";
import { desc, eq, ilike, or, sql } from "drizzle-orm";
import QRCode from "qrcode";
import { z } from "zod";
import { db, pool } from "../db";
import { certificates } from "../db/schema";
import { ConflictError, NotFoundError, ValidationError } from "../errors";

export const CreateCertificateSchema = z.object({
  certificateNumber: z.string().trim().min(2).max(80),
  recipientName: z.string().trim().min(2).max(200),
  description: z.string().trim().min(3).max(2000),
  programName: z.string().trim().max(200).optional().nullable(),
  issuedAt: z.string().trim().max(32).optional().nullable(),
  status: z.enum(["ACTIVE", "REVOKED"]).default("ACTIVE"),
});

export const BatchGenerateNepSchema = z.object({
  batchId: z.string().trim().min(1).max(50),
  programName: z.string().trim().max(200).optional().nullable(),
  mentorName: z.string().trim().max(200).optional().nullable(),
  credits: z.number().int().min(1).max(20).default(4),
  durationHours: z.number().int().min(1).max(500).default(120),
  issuedAt: z.string().trim().max(32).optional().nullable(),
});

async function tableExists(tableName: string): Promise<boolean> {
  const res = await pool.query<{ exists: boolean }>(
    `SELECT to_regclass($1) IS NOT NULL AS exists`,
    [`public.${tableName}`]
  );
  return Boolean(res.rows[0]?.exists);
}

export const UpdateCertificateSchema = CreateCertificateSchema.partial();

function getVerifyBaseUrl(): string {
  const raw =
    process.env.SEO_BASE_URL ||
    process.env.PUBLIC_SITE_URL ||
    "https://unisole.org";
  return raw.replace(/\/+$/, "");
}

export function buildCertificateVerifyUrl(certificateNumber: string): string {
  return `${getVerifyBaseUrl()}/verify?cert=${encodeURIComponent(certificateNumber)}`;
}

export const certificatesService = {
  async list(search?: string) {
    const q = (search || "").trim();
    const rows = q
      ? await db
          .select()
          .from(certificates)
          .where(
            or(
              ilike(certificates.certificateNumber, `%${q}%`),
              ilike(certificates.recipientName, `%${q}%`),
              ilike(certificates.description, `%${q}%`)
            )
          )
          .orderBy(desc(certificates.createdAt))
      : await db
          .select()
          .from(certificates)
          .orderBy(desc(certificates.createdAt));

    return rows.map((r) => ({
      ...r,
      verifyUrl: buildCertificateVerifyUrl(r.certificateNumber),
    }));
  },

  async getById(id: string) {
    const [row] = await db
      .select()
      .from(certificates)
      .where(eq(certificates.id, id))
      .limit(1);
    if (!row) throw new NotFoundError("Certificate not found");
    return {
      ...row,
      verifyUrl: buildCertificateVerifyUrl(row.certificateNumber),
    };
  },

  async create(input: unknown, userId?: string) {
    const parsed = CreateCertificateSchema.safeParse(input ?? {});
    if (!parsed.success) {
      throw new ValidationError("Invalid certificate data", parsed.error.flatten());
    }

    const certNum = parsed.data.certificateNumber.trim();
    const [existing] = await db
      .select({ id: certificates.id })
      .from(certificates)
      .where(sql`UPPER(${certificates.certificateNumber}) = UPPER(${certNum})`)
      .limit(1);

    if (existing) {
      throw new ConflictError(`Certificate number "${certNum}" already exists.`);
    }

    const id = `cert_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
    const now = new Date().toISOString();
    const [inserted] = await db
      .insert(certificates)
      .values({
        id,
        certificateNumber: certNum,
        recipientName: parsed.data.recipientName.trim(),
        description: parsed.data.description.trim(),
        programName: parsed.data.programName?.trim() || null,
        issuedAt: parsed.data.issuedAt?.trim() || now.slice(0, 10),
        status: parsed.data.status,
        createdBy: userId || null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    return {
      ...inserted,
      verifyUrl: buildCertificateVerifyUrl(inserted.certificateNumber),
    };
  },

  async update(id: string, input: unknown) {
    const parsed = UpdateCertificateSchema.safeParse(input ?? {});
    if (!parsed.success) {
      throw new ValidationError("Invalid certificate update", parsed.error.flatten());
    }

    const existing = await this.getById(id);
    if (
      parsed.data.certificateNumber &&
      parsed.data.certificateNumber.trim().toUpperCase() !==
        existing.certificateNumber.toUpperCase()
    ) {
      const [dup] = await db
        .select({ id: certificates.id })
        .from(certificates)
        .where(
          sql`UPPER(${certificates.certificateNumber}) = UPPER(${parsed.data.certificateNumber.trim()})`
        )
        .limit(1);
      if (dup) {
        throw new ConflictError(
          `Certificate number "${parsed.data.certificateNumber.trim()}" already exists.`
        );
      }
    }

    const [updated] = await db
      .update(certificates)
      .set({
        ...(parsed.data.certificateNumber !== undefined
          ? { certificateNumber: parsed.data.certificateNumber.trim() }
          : {}),
        ...(parsed.data.recipientName !== undefined
          ? { recipientName: parsed.data.recipientName.trim() }
          : {}),
        ...(parsed.data.description !== undefined
          ? { description: parsed.data.description.trim() }
          : {}),
        ...(parsed.data.programName !== undefined
          ? { programName: parsed.data.programName?.trim() || null }
          : {}),
        ...(parsed.data.issuedAt !== undefined
          ? { issuedAt: parsed.data.issuedAt?.trim() || null }
          : {}),
        ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(certificates.id, id))
      .returning();

    return {
      ...updated,
      verifyUrl: buildCertificateVerifyUrl(updated.certificateNumber),
    };
  },

  async remove(id: string) {
    const existing = await this.getById(id);
    await db.delete(certificates).where(eq(certificates.id, existing.id));
    return { deleted: true, id: existing.id };
  },

  async generateQrPayload(id: string) {
    const cert = await this.getById(id);
    const url = cert.verifyUrl;
    const [svg, pngDataUrl] = await Promise.all([
      QRCode.toString(url, {
        type: "svg",
        margin: 2,
        width: 320,
        color: { dark: "#0f172a", light: "#ffffff" },
      }),
      QRCode.toDataURL(url, {
        margin: 2,
        width: 512,
        color: { dark: "#0f172a", light: "#ffffff" },
      }),
    ]);
    return {
      certificateNumber: cert.certificateNumber,
      verifyUrl: url,
      svg,
      pngDataUrl,
    };
  },

  async verifyPublic(rawNumber: string) {
    const certNum = String(rawNumber || "").trim();
    if (!certNum) {
      throw new ValidationError("Certificate number is required.");
    }
    const [row] = await db
      .select()
      .from(certificates)
      .where(sql`UPPER(${certificates.certificateNumber}) = UPPER(${certNum})`)
      .limit(1);

    if (!row) {
      throw new NotFoundError(
        `No certificate found matching "${certNum}". Please check the certificate number and try again.`
      );
    }

    const isActive = row.status === "ACTIVE";
    return {
      verified: isActive,
      revoked: !isActive,
      issuer: "Unisole Skill AI Labs",
      statement: isActive
        ? `To Whomsoever It May Concern: This is to formally certify that Unisole Skill AI Labs verifies Certificate No. ${row.certificateNumber}, duly awarded to ${row.recipientName}.`
        : `Certificate No. ${row.certificateNumber} is currently marked as revoked in Unisole Skill AI Labs records.`,
      certificate: {
        certificateNumber: row.certificateNumber,
        recipientName: row.recipientName,
        description: row.description,
        programName: row.programName,
        issuedAt: row.issuedAt,
        status: row.status,
        verifyUrl: buildCertificateVerifyUrl(row.certificateNumber),
      },
    };
  },

  async listNepBatches() {
    if (!(await tableExists("internship_batches"))) {
      return [];
    }
    const res = await pool.query(
      `SELECT
         b.id,
         b.name,
         b.status,
         p.title AS "pathwayTitle",
         m.name AS "mentorName",
         COALESCE(cnt.student_count, 0)::int AS "studentCount"
       FROM public.internship_batches b
       LEFT JOIN public.pathways p ON p.id = b.pathway_id
       LEFT JOIN public.users m ON m.id = b.mentor_id
       LEFT JOIN (
         SELECT batch_id, COUNT(*)::int AS student_count
         FROM public.internship_batch_members
         GROUP BY batch_id
       ) cnt ON cnt.batch_id = b.id
       ORDER BY b.created_at DESC`
    );
    return res.rows;
  },

  async batchGenerateForNep(input: unknown, userId?: string) {
    const parsed = BatchGenerateNepSchema.safeParse(input ?? {});
    if (!parsed.success) {
      throw new ValidationError("Invalid batch generation request", parsed.error.flatten());
    }

    if (!(await tableExists("internship_batches"))) {
      throw new NotFoundError("Internship batches module is not initialized.");
    }

    const { batchId, credits, durationHours } = parsed.data;
    const issuedAt = parsed.data.issuedAt?.trim() || new Date().toISOString().slice(0, 10);
    const year = issuedAt.slice(0, 4) || String(new Date().getFullYear());

    const batchRes = await pool.query<{
      id: string;
      name: string;
      pathway_title: string | null;
      mentor_name: string | null;
    }>(
      `SELECT
         b.id,
         b.name,
         p.title AS pathway_title,
         m.name AS mentor_name
       FROM public.internship_batches b
       LEFT JOIN public.pathways p ON p.id = b.pathway_id
       LEFT JOIN public.users m ON m.id = b.mentor_id
       WHERE b.id = $1
       LIMIT 1`,
      [batchId]
    );
    const batch = batchRes.rows[0];
    if (!batch) {
      throw new NotFoundError("Batch not found.");
    }

    const programName =
      parsed.data.programName?.trim() ||
      batch.pathway_title ||
      `NEP 2025 Internship — ${batch.name}`;
    const mentorName =
      parsed.data.mentorName?.trim() || batch.mentor_name || "External Mentor, UNISOLE Skill AI Labs";

    const hasReports = await tableExists("internship_reports");
    const hasLogbook = await tableExists("internship_logbook_entries");

    const marksSelect = hasReports
      ? `(SELECT r.total_marks::float FROM public.internship_reports r WHERE r.user_id = u.id ORDER BY r.updated_at DESC LIMIT 1) AS total_marks,`
      : `NULL::float AS total_marks,`;
    const hoursSelect = hasLogbook
      ? `COALESCE((SELECT SUM(lb.hours_completed)::float FROM public.internship_logbook_entries lb WHERE lb.user_id = u.id AND lb.status = 'VERIFIED'), 0) AS verified_hours,`
      : `0::float AS verified_hours,`;

    const rosterRes = await pool.query<{
      user_id: string;
      name: string | null;
      college_name: string | null;
      roll_number: string | null;
      total_marks: number | null;
      verified_hours: number;
    }>(
      `SELECT
         u.id AS user_id,
         u.name,
         ir.college_name,
         COALESCE(ir.university_roll_number, u.university_roll_number) AS roll_number,
         ${marksSelect}
         ${hoursSelect}
         bm.assigned_at
       FROM public.internship_batch_members bm
       JOIN public.users u ON u.id = bm.user_id
       LEFT JOIN public.internship_registrations ir ON ir.user_id = bm.user_id
       WHERE bm.batch_id = $1
       ORDER BY u.name ASC NULLS LAST`,
      [batchId]
    );

    const batchCode = batch.id.replace(/[^a-zA-Z0-9]/g, "").slice(-6).toUpperCase() || "BATCH";
    const created: any[] = [];
    let skipped = 0;
    let seq = 1;

    for (const student of rosterRes.rows) {
      const recipientName = (student.name || "").trim();
      if (!recipientName) {
        skipped += 1;
        continue;
      }

      const [existing] = await db
        .select({ id: certificates.id })
        .from(certificates)
        .where(
          sql`LOWER(TRIM(${certificates.recipientName})) = LOWER(TRIM(${recipientName})) AND LOWER(TRIM(COALESCE(${certificates.programName}, ''))) = LOWER(TRIM(${programName}))`
        )
        .limit(1);

      if (existing) {
        skipped += 1;
        continue;
      }

      let certNum = `UNI-NEP-${year}-${batchCode}-${String(seq).padStart(3, "0")}`;
      seq += 1;

      const [dupNum] = await db
        .select({ id: certificates.id })
        .from(certificates)
        .where(sql`UPPER(${certificates.certificateNumber}) = UPPER(${certNum})`)
        .limit(1);
      if (dupNum) {
        certNum = `UNI-NEP-${year}-${batchCode}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
      }

      const marksText =
        student.total_marks !== null && student.total_marks !== undefined
          ? `Marks Obtained: ${student.total_marks}/100.`
          : "Evaluation Pending.";
      const hoursText =
        student.verified_hours > 0
          ? `Verified Logbook Hours: ${student.verified_hours}/${durationHours} hrs.`
          : `Duration: ${durationHours} Hours.`;
      const rollText = student.roll_number ? ` Roll No.: ${student.roll_number}.` : "";
      const collegeText = student.college_name ? ` (${student.college_name})` : "";

      const description = `Successfully completed the HPU NEP 2025 Online Internship (${credits} Credits / ${durationHours} Hours) under batch "${batch.name}"${collegeText}.${rollText} ${hoursText} ${marksText} External Mentor: ${mentorName}. Ref: Notification No. 7-1/2025-HPU (Acad).`;

      const id = `cert_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
      const now = new Date().toISOString();
      const [inserted] = await db
        .insert(certificates)
        .values({
          id,
          certificateNumber: certNum,
          recipientName,
          description,
          programName,
          issuedAt,
          status: "ACTIVE",
          createdBy: userId || null,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      created.push({
        ...inserted,
        verifyUrl: buildCertificateVerifyUrl(inserted.certificateNumber),
      });
    }

    return {
      batchName: batch.name,
      generated: created.length,
      skipped,
      certificates: created,
    };
  },
};

