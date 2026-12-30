import { pool } from "../db";

export interface VerifiedCollegeDef {
  name: string;
  shortName: string;
  slug: string;
  aliases?: string[];
  description?: string;
}

/**
 * Canonical 66 verified colleges & universities (HP + partner institutions).
 * Flagship slugs (gdc-sanjauli, gdc-sunni, pg-govt-college-bilaspur,
 * mlsm-college-sundernagar, govt-college-seema-rohru, vgc-mandi, govt-college-arki)
 * are preserved verbatim to match presentations.service.ts ensureFlagshipDecks().
 */
export const VERIFIED_COLLEGES: VerifiedCollegeDef[] = [
  {
    name: "G. B. Pant Memorial Government Post Graduate College, Rampur Bushahr",
    shortName: "GBPM GPGC Rampur",
    slug: "gbpm-gpgc-rampur-bushahr",
    aliases: ["gdc rampur", "rampur bushahr", "gb pant rampur"],
  },
  {
    name: "Government College, Seema (Rohru)",
    shortName: "GC Seema (Rohru)",
    slug: "govt-college-seema-rohru",
    aliases: ["seema college", "govt college seema (rohru)", "gc seema (rohru)", "gc seema"],
  },
  {
    name: "Lal Bahadur Shastri Government Degree College, Saraswati Nagar (Sawra), Jubbal",
    shortName: "LBS GDC Saraswati Nagar",
    slug: "lbs-gdc-saraswati-nagar-jubbal",
    aliases: ["lbs gdc saraswati nagar", "gdc saraswati nagar", "gdc sawra", "gdc jubbal"],
  },
  {
    name: "Government Degree College, Theog",
    shortName: "GDC Theog",
    slug: "gdc-theog",
    aliases: ["government degree college theog", "govt degree college theog", "theog college"],
  },
  {
    name: "DAV Centenary College, Kotkhai",
    shortName: "DAV Kotkhai",
    slug: "dav-centenary-college-kotkhai",
    aliases: ["dav college kotkhai", "dav kotkhai"],
  },
  {
    name: "Atal Bihari Vajpayee Government Degree College, Sunni",
    shortName: "ABV GDC Sunni",
    slug: "gdc-sunni",
    aliases: [
      "atal bihari vajpayee govt degree college, sunni",
      "abv govt degree college sunni",
      "abv gdc sunni",
      "gdc sunni",
      "sunni college",
    ],
  },
  {
    name: "Government Degree College, Chopal",
    shortName: "GDC Chopal",
    slug: "gdc-chopal",
    aliases: ["govt degree college chopal"],
  },
  {
    name: "Government Degree College, Nerwa",
    shortName: "GDC Nerwa",
    slug: "gdc-nerwa",
    aliases: ["govt degree college nerwa"],
  },
  {
    name: "Government Degree College, Tikkar",
    shortName: "GDC Tikkar",
    slug: "gdc-tikkar",
    aliases: ["govt degree college tikkar"],
  },
  {
    name: "Government Degree College, Kumarsain",
    shortName: "GDC Kumarsain",
    slug: "gdc-kumarsain",
    aliases: ["govt degree college kumarsain"],
  },
  {
    name: "Government Degree College, Nankhari",
    shortName: "GDC Nankhari",
    slug: "gdc-nankhari",
    aliases: ["govt degree college nankhari"],
  },
  {
    name: "Centre of Excellence, Government College, Sanjauli",
    shortName: "GDC Sanjauli",
    slug: "gdc-sanjauli",
    aliases: [
      "centre of excellence government college, sanjauli",
      "centre of excellence govt college sanjauli",
      "centre of excellence sanjauli shimla",
      "coe sanjauli, shimla",
      "g.d.c sanjauli",
      "gdc sanjauli",
      "gc ,sanjauli",
      "gc sanjauli",
      "govt degree college sanjuli",
      "govt. degree college sanjauli shimla",
      "govt college sanjauli",
      "government college sanjauli",
      "sanjauli college",
      "coe sanjauli",
    ],
  },
  {
    name: "Rajiv Gandhi Government Degree College, Chaura Maidan (Kotshera)",
    shortName: "RGGDC Kotshera",
    slug: "rggdc-kotshera-shimla",
    aliases: [
      "rajiv gandhi government degree college",
      "kotshera college",
      "rggdc kotshera",
      "chaura maidan college",
      "kotshera",
    ],
  },
  {
    name: "Rajkiya Kanya Mahavidyalaya (RKMV), Shimla",
    shortName: "RKMV Shimla",
    slug: "rkmv-shimla",
    aliases: ["rkmv", "rkmv shimla", "rajkiya kanya mahavidyalaya", "rajkiya kanya mahavidyalaya shimla"],
  },
  {
    name: "Government Degree College, Solan",
    shortName: "GDC Solan",
    slug: "gdc-solan",
    aliases: [
      "solan",
      "solan hp",
      "g d c solan",
      "gdc solan",
      "gdp clg solan",
      "gc solan",
      "degree college ,solan",
      "degree college solan",
      "digree college solan",
      "government college solan",
      "government college solan hp",
      "government degree college solan",
      "government degree college solan (hp)",
      "govt .degree college solan",
      "govt college solan",
      "govt degree college solan",
      "govt.college solan",
      "govt.degree college solan",
      "govt. degree college solan",
    ],
  },
  {
    name: "Government Degree College, Nalagarh",
    shortName: "GDC Nalagarh",
    slug: "gdc-nalagarh",
    aliases: ["govt degree college nalagarh"],
  },
  {
    name: "Government College, Arki",
    shortName: "GC Arki",
    slug: "govt-college-arki",
    aliases: ["government college arki", "govt college arki", "gc arki", "arki college"],
  },
  {
    name: "Government Degree College, Kandaghat",
    shortName: "GDC Kandaghat",
    slug: "gdc-kandaghat",
    aliases: ["govt degree college kandaghat"],
  },
  {
    name: "Government Degree College, Dharampur",
    shortName: "GDC Dharampur",
    slug: "gdc-dharampur",
    aliases: ["govt degree college dharampur"],
  },
  {
    name: "Government Post Graduate College, Bilaspur",
    shortName: "PG GDC Bilaspur",
    slug: "pg-govt-college-bilaspur",
    aliases: [
      "pg govt college bilaspur",
      "pg gdc bilaspur",
      "post graduate government college bilaspur",
      "gpgc bilaspur",
    ],
  },
  {
    name: "Swami Vivekanand Government College, Ghumarwin",
    shortName: "SVGC Ghumarwin",
    slug: "svgc-ghumarwin",
    aliases: ["gdc ghumarwin", "ghumarwin college"],
  },
  {
    name: "Netaji Subhash Chander Bose Memorial (NSCBM) Government College, Hamirpur",
    shortName: "NSCBM GC Hamirpur",
    slug: "nscbm-gc-hamirpur",
    aliases: ["nscbm hamirpur", "gdc hamirpur", "hamirpur college"],
  },
  {
    name: "Sidharth Government Degree College, Nadaun",
    shortName: "SGDC Nadaun",
    slug: "sgdc-nadaun",
    aliases: ["gdc nadaun", "sidharth college nadaun"],
  },
  {
    name: "Thakur Jagdev Chand Memorial (TJCM) Government Degree College, Sujanpur Tihra",
    shortName: "TJCM GDC Sujanpur Tihra",
    slug: "tjcm-gdc-sujanpur-tihra",
    aliases: ["gdc sujanpur tihra", "gdc sujanpur"],
  },
  {
    name: "Government College, Barsar",
    shortName: "GC Barsar",
    slug: "gc-barsar",
    aliases: ["gdc barsar"],
  },
  {
    name: "Government College, Bhoranj (Tarkwari)",
    shortName: "GC Bhoranj",
    slug: "gc-bhoranj-tarkwari",
    aliases: ["gdc bhoranj", "gc tarkwari"],
  },
  {
    name: "Government Degree College, Kullu",
    shortName: "GDC Kullu",
    slug: "gdc-kullu",
    aliases: ["govt degree college kullu", "kullu college"],
  },
  {
    name: "Government Post Graduate College, Dharamshala",
    shortName: "GPGC Dharamshala",
    slug: "gpgc-dharamshala",
    aliases: ["gdc dharamshala", "pg college dharamshala", "dharamshala college"],
  },
  {
    name: "Pandit Sant Ram Government Degree College, Baijnath",
    shortName: "PSR GDC Baijnath",
    slug: "psr-gdc-baijnath",
    aliases: ["gdc baijnath", "baijnath college"],
  },
  {
    name: "Government College, Dhaliara",
    shortName: "GC Dhaliara",
    slug: "gc-dhaliara",
    aliases: ["gdc dhaliara"],
  },
  {
    name: "Government College, Indora",
    shortName: "GC Indora",
    slug: "gc-indora",
    aliases: ["gdc indora"],
  },
  {
    name: "Freedom Fighter Pandit Susheel Rattan Government Degree College, Jawalamukhi (Jawalaji)",
    shortName: "GDC Jawalamukhi",
    slug: "gdc-jawalamukhi",
    aliases: ["gdc jawalaji", "jawalamukhi college"],
  },
  {
    name: "Vallabh Government College, Mandi",
    shortName: "VGC Mandi",
    slug: "vgc-mandi",
    aliases: ["vallabh government college mandi", "vgc mandi", "govt college mandi", "gdc mandi"],
  },
  {
    name: "Rajiv Gandhi Memorial Government Post Graduate College, Jogindernagar",
    shortName: "RGM GPGC Jogindernagar",
    slug: "rgm-gpgc-jogindernagar",
    aliases: ["gdc jogindernagar", "rgm college jogindernagar"],
  },
  {
    name: "Maharaja Lakshman Sen Memorial (MLSM) College, Sundernagar",
    shortName: "MLSM College Sundernagar",
    slug: "mlsm-college-sundernagar",
    aliases: ["m.l.s.m. college sundernagar", "mlsm sundernagar", "mlsm college"],
  },
  {
    name: "Rabindra Nath Tagore Government College, Sarkaghat",
    shortName: "RNT GC Sarkaghat",
    slug: "rnt-gc-sarkaghat",
    aliases: ["gdc sarkaghat", "sarkaghat college"],
  },
  {
    name: "Government Degree College Baldwara, District Mandi (HP)",
    shortName: "GDC Baldwara",
    slug: "gdc-baldwara",
    aliases: [
      "gdc baldwara",
      "govt degree college baldwara",
      "government degree college baldwara",
      "baldwara college",
      "gdc baldwara mandi",
    ],
  },
  {
    name: "Dr. Sarvepalli Radhakrishnan Govt. Degree College, Dharampur, Distt. Mandi (HP) - 175040",
    shortName: "DSR GDC Dharampur (Mandi)",
    slug: "dsr-gdc-dharampur-mandi",
    aliases: [
      "dr sarvepalli radhakrishnan govt degree college dharampur distt mandi himachal pradesh pin 175040",
      "dr sarvepalli radhakrishnan govt degree college dharampur",
      "dr. sarvepalli radhakrishnan government degree college dharampur",
      "dsr gdc dharampur mandi",
      "gdc dharampur mandi",
      "dharampur mandi college",
    ],
  },
  {
    name: "Dr. Yashwant Singh Parmar Government Post Graduate College, Nahan",
    shortName: "YSP GPGC Nahan",
    slug: "ysp-gpgc-nahan",
    aliases: ["gdc nahan", "ys parmar college nahan"],
  },
  {
    name: "Shree Guru Gobind Singh Ji Government College, Paonta Sahib",
    shortName: "SGGSJ GC Paonta Sahib",
    slug: "sggsj-gc-paonta-sahib",
    aliases: ["gdc paonta sahib", "paonta sahib college"],
  },
  {
    name: "Government Degree College, Shillai",
    shortName: "GDC Shillai",
    slug: "gdc-shillai",
  },
  {
    name: "Government Post Graduate College, Chamba (Sultanpur)",
    shortName: "GPGC Chamba",
    slug: "gpgc-chamba",
    aliases: ["gdc chamba", "chamba college"],
  },
  {
    name: "Shaheed Captain Vikram Batra Government College, Palampur",
    shortName: "SCVB GC Palampur",
    slug: "scvb-gc-palampur",
    aliases: ["gdc palampur", "palampur college"],
  },
  {
    name: "Government Post Graduate College, Una",
    shortName: "GPGC Una",
    slug: "gpgc-una",
    aliases: ["gdc una", "una college"],
  },
  {
    name: "Maharana Pratap Government Degree College, Amb",
    shortName: "MP GDC Amb",
    slug: "mp-gdc-amb",
    aliases: ["gdc amb"],
  },
  {
    name: "Government Degree College, Nagrota Surian",
    shortName: "GDC Nagrota Surian",
    slug: "gdc-nagrota-surian",
  },
  {
    name: "Government Degree College, Kotla Behar",
    shortName: "GDC Kotla Behar",
    slug: "gdc-kotla-behar",
  },
  {
    name: "Government Degree College, Kotli",
    shortName: "GDC Kotli",
    slug: "gdc-kotli",
  },
  {
    name: "Government Degree College, Rewalsar",
    shortName: "GDC Rewalsar",
    slug: "gdc-rewalsar",
  },
  {
    name: "Government Degree College, Baroh",
    shortName: "GDC Baroh",
    slug: "gdc-baroh",
  },
  {
    name: "Wazir Ram Singh Government Post Graduate College, Dehri",
    shortName: "WRS GPGC Dehri",
    slug: "wrs-gpgc-dehri",
    aliases: ["gdc dehri"],
  },
  {
    name: "Government Degree College, Dehra",
    shortName: "GDC Dehra",
    slug: "gdc-dehra",
  },
  {
    name: "Government Degree College, Banjar",
    shortName: "GDC Banjar",
    slug: "gdc-banjar",
  },
  {
    name: "Government Degree College, Banikhet",
    shortName: "GDC Banikhet",
    slug: "gdc-banikhet",
  },
  {
    name: "Government Degree College, Bassa (Gohar)",
    shortName: "GDC Bassa (Gohar)",
    slug: "gdc-bassa-gohar",
    aliases: ["gdc gohar", "gdc bassa"],
  },
  {
    name: "Government Degree College, Bangana",
    shortName: "GDC Bangana",
    slug: "gdc-bangana",
  },
  {
    name: "Government Degree College, Jaisinghpur",
    shortName: "GDC Jaisinghpur",
    slug: "gdc-jaisinghpur",
  },
  {
    name: "Government Degree College, Haripur (Guler)",
    shortName: "GDC Haripur (Guler)",
    slug: "gdc-haripur-guler",
  },
  {
    name: "Government Degree College, Khundian",
    shortName: "GDC Khundian",
    slug: "gdc-khundian",
  },
  {
    name: "Government Degree College, Lanj",
    shortName: "GDC Lanj",
    slug: "gdc-lanj",
  },
  {
    name: "Government Degree College, Dadasiba",
    shortName: "GDC Dadasiba",
    slug: "gdc-dadasiba",
  },
  {
    name: "Government Degree College, Reckong Peo",
    shortName: "GDC Reckong Peo",
    slug: "gdc-reckong-peo",
  },
  {
    name: "Government Hydro Engineering College, Bandla, Bilaspur",
    shortName: "GHEC Bandla",
    slug: "ghec-bandla-bilaspur",
    aliases: [
      "government hydro engineering college bandla, bilaspur",
      "government hydro engineering college bandla, bilaspur hp",
      "government hydro engineering college bandla, bilaspur, hp",
      "govt hydro engineering college bandla",
      "govt hydro engineering college /bandla bilaspur",
      "govt. hydro engineering college bandla",
      "govt. hydro engineering college bandla bilaspur",
      "govt.hydro engineering college bandla bilaspur himachal pradesh",
      "ghec bandla",
      "hydro engineering college bandla",
    ],
  },
  {
    name: "Himachal Pradesh University (HPU), Shimla",
    shortName: "HPU Shimla",
    slug: "hpu-shimla",
    aliases: ["himachal pradesh university", "hpu", "hpu shimla"],
  },
  {
    name: "University Institute of Technology (UIT), Himachal Pradesh University, Shimla",
    shortName: "UIT HPU Shimla",
    slug: "uit-hpu-shimla",
    aliases: ["uit shimla", "uit hpu"],
  },
  {
    name: "Bahra University, Waknaghat (Solan)",
    shortName: "Bahra University",
    slug: "bahra-university-solan",
    aliases: ["bahra university", "bahra university solan"],
  },
  {
    name: "Indian Institute of Technology (IIT) Delhi",
    shortName: "IIT Delhi",
    slug: "iit-delhi",
    aliases: ["iit delhi", "indian institute of technology delhi"],
  },
  {
    name: "National Institute of Technology (NIT) Hamirpur",
    shortName: "NIT Hamirpur",
    slug: "nit-hamirpur",
    aliases: ["nit hamirpur", "national institute of technology hamirpur"],
  },
];

function norm(value: string | null | undefined): string {
  return (value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Idempotently syncs all 66 verified colleges into public.colleges:
 * - Preserves canonical IDs & flagship slugs so presentations/decks never break
 * - Merges duplicate college rows by re-pointing foreign keys and setting is_active = false (never DELETE)
 * - Backfills internship_registrations where students typed a matching college via "Other"
 */
export async function syncVerifiedColleges(): Promise<{
  inserted: number;
  updated: number;
  mergedDuplicates: number;
  backfilledRegistrations: number;
}> {
  const client = await pool.connect();
  let inserted = 0;
  let updated = 0;
  let mergedDuplicates = 0;
  let backfilledRegistrations = 0;

  try {
    await client.query("BEGIN");

    const existingRes = await client.query<{
      id: string;
      name: string;
      slug: string;
      short_name: string | null;
      is_active: boolean;
    }>(`SELECT id, name, slug, short_name, is_active FROM public.colleges ORDER BY created_at ASC, id ASC`);

    const existingRows = existingRes.rows;
    const claimedIds = new Set<string>();

    for (const def of VERIFIED_COLLEGES) {
      const matchTerms = new Set<string>([
        norm(def.name),
        norm(def.shortName),
        ...(def.aliases || []).map(norm),
      ]);

      const matches = existingRows.filter((row) => {
        if (claimedIds.has(row.id)) return false;
        if (row.slug === def.slug) return true;
        return (
          matchTerms.has(norm(row.name)) ||
          (row.short_name ? matchTerms.has(norm(row.short_name)) : false)
        );
      });

      let canonicalId: string;

      if (matches.length > 0) {
        // Prefer the row whose slug already matches def.slug, otherwise the earliest row
        const primary = matches.find((m) => m.slug === def.slug) || matches[0];
        canonicalId = primary.id;
        claimedIds.add(canonicalId);

        // Keep existing slug if it's already a flagship slug, or set def.slug if free
        const slugTakenByOther = existingRows.some(
          (r) => r.id !== canonicalId && r.slug === def.slug
        );
        const nextSlug = slugTakenByOther ? primary.slug : def.slug;

        await client.query(
          `UPDATE public.colleges
           SET name = $2,
               short_name = $3,
               slug = $4,
               is_active = true,
               updated_at = NOW()
           WHERE id = $1`,
          [canonicalId, def.name, def.shortName, nextSlug]
        );
        updated++;

        // Merge any duplicate rows into canonicalId and soft-deactivate them
        const duplicates = matches.filter((m) => m.id !== canonicalId);
        for (const dup of duplicates) {
          claimedIds.add(dup.id);
          await mergeCollegeReferences(client, dup.id, canonicalId, def.name);
          await client.query(
            `UPDATE public.colleges
             SET is_active = false, updated_at = NOW()
             WHERE id = $1`,
            [dup.id]
          );
          mergedDuplicates++;
        }
      } else {
        const insRes = await client.query<{ id: string }>(
          `INSERT INTO public.colleges (name, short_name, slug, description, is_active)
           VALUES ($1, $2, $3, $4, true)
           ON CONFLICT (slug) DO UPDATE SET
             name = EXCLUDED.name,
             short_name = EXCLUDED.short_name,
             is_active = true,
             updated_at = NOW()
           RETURNING id`,
          [def.name, def.shortName, def.slug, def.description || null]
        );
        canonicalId = insRes.rows[0].id;
        claimedIds.add(canonicalId);
        inserted++;
      }

      // Sync denormalized college_name on existing internship_registrations for this canonicalId
      await client.query(
        `UPDATE public.internship_registrations
         SET college_name = $2, updated_at = NOW()
         WHERE college_id = $1 AND college_name <> $2`,
        [canonicalId, def.name]
      );

      // Backfill manual "Other" registrations whose typed college_name matches this college or its aliases
      const termsArray = Array.from(matchTerms).filter(Boolean);
      if (termsArray.length > 0) {
        const orphanRes = await client.query<{ id: string; college_name: string }>(
          `SELECT id, college_name FROM public.internship_registrations WHERE college_id IS NULL`
        );
        for (const reg of orphanRes.rows) {
          if (termsArray.includes(norm(reg.college_name))) {
            await client.query(
              `UPDATE public.internship_registrations
               SET college_id = $2, college_name = $3, updated_at = NOW()
               WHERE id = $1`,
              [reg.id, canonicalId, def.name]
            );
            backfilledRegistrations++;
          }
        }
      }
    }

    // Deactivate any college rows not in the 66 verified canonical colleges (never DELETE)
    const canonicalIdList = Array.from(claimedIds);
    await client.query(
      `UPDATE public.colleges
       SET is_active = false, updated_at = NOW()
       WHERE is_active = true AND NOT (id = ANY($1::text[]))`,
      [canonicalIdList]
    );

    await client.query("COMMIT");
    return { inserted, updated, mergedDuplicates, backfilledRegistrations };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function safeExec(client: any, sql: string, params: any[]): Promise<void> {
  await client.query("SAVEPOINT sp_college_merge");
  try {
    await client.query(sql, params);
    await client.query("RELEASE SAVEPOINT sp_college_merge");
  } catch (err: any) {
    await client.query("ROLLBACK TO SAVEPOINT sp_college_merge");
    await client.query("RELEASE SAVEPOINT sp_college_merge");
    // Ignore missing optional tables/columns (e.g. 42P01 undefined_table, 42703 undefined_column)
    if (err?.code === "42P01" || err?.code === "42703") {
      return;
    }
    throw err;
  }
}

async function mergeCollegeReferences(
  client: any,
  fromCollegeId: string,
  toCollegeId: string,
  canonicalName: string
): Promise<void> {
  await safeExec(
    client,
    `UPDATE public.users SET college_id = $2, college_name = $3, updated_at = NOW() WHERE college_id = $1`,
    [fromCollegeId, toCollegeId, canonicalName]
  );
  await safeExec(
    client,
    `UPDATE public.users SET signup_college_id = $2 WHERE signup_college_id = $1`,
    [fromCollegeId, toCollegeId]
  );
  await safeExec(
    client,
    `UPDATE public.branches SET college_id = $2, updated_at = NOW() WHERE college_id = $1`,
    [fromCollegeId, toCollegeId]
  );
  // Deduplicate pathway_colleges composite PK before re-pointing
  await safeExec(
    client,
    `DELETE FROM public.pathway_colleges pc
     WHERE pc.college_id = $1
       AND EXISTS (
         SELECT 1 FROM public.pathway_colleges existing
         WHERE existing.pathway_id = pc.pathway_id AND existing.college_id = $2
       )`,
    [fromCollegeId, toCollegeId]
  );
  await safeExec(
    client,
    `UPDATE public.pathway_colleges SET college_id = $2 WHERE college_id = $1`,
    [fromCollegeId, toCollegeId]
  );
  await safeExec(
    client,
    `UPDATE public.presentations SET college_id = $2, college_name = $3, updated_at = NOW() WHERE college_id = $1`,
    [fromCollegeId, toCollegeId, canonicalName]
  );
  await safeExec(
    client,
    `UPDATE public.presentation_sessions SET college_id = $2, updated_at = NOW() WHERE college_id = $1`,
    [fromCollegeId, toCollegeId]
  );
  await safeExec(
    client,
    `UPDATE public.presentation_leads SET college_id = $2 WHERE college_id = $1`,
    [fromCollegeId, toCollegeId]
  );
  await safeExec(
    client,
    `UPDATE public.leads SET college_id = $2, college_name = $3, updated_at = NOW() WHERE college_id = $1`,
    [fromCollegeId, toCollegeId, canonicalName]
  );
  await safeExec(
    client,
    `UPDATE public.survey_responses SET college_id = $2 WHERE college_id = $1`,
    [fromCollegeId, toCollegeId]
  );
  await safeExec(
    client,
    `UPDATE public.program_managers SET college_id = $2, updated_at = NOW() WHERE college_id = $1`,
    [fromCollegeId, toCollegeId]
  );
  await safeExec(
    client,
    `UPDATE public.internship_registrations
     SET college_id = $2, college_name = $3, updated_at = NOW()
     WHERE college_id = $1`,
    [fromCollegeId, toCollegeId, canonicalName]
  );
}
