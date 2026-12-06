import crypto from "crypto";
import { desc, eq, ilike, or, sql } from "drizzle-orm";
import QRCode from "qrcode";
import { z } from "zod";
import { db } from "../db";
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
};

