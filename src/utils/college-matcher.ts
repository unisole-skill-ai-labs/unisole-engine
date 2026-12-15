import { VERIFIED_COLLEGES } from "../db/seed-verified-colleges";

export interface DbCollegeRow {
  id: string;
  name: string;
  shortName?: string | null;
  slug: string;
}

export interface CollegeMatchResult {
  matched: boolean;
  collegeId: string | null;
  collegeName: string | null;
  matchedSlug: string | null;
}

const EXTRA_ALIASES_BY_SLUG: Record<string, string[]> = {
  "rkmv-shimla": ["rkmv lakkar bazar", "rkmv college", "rkmv college shimla"],
  "gdc-kullu": ["gc kullu", "gdc kullu", "govt college kullu"],
  "gdc-sanjauli": ["gc sanjauli", "sanjauli college", "govt college sanjauli"],
  "gdc-mandi": ["vgc mandi", "vallabh college mandi", "gc mandi"],
  "vgc-mandi": ["vgc mandi", "vallabh college mandi", "gc mandi"],
  "rnt-gc-sarkaghat": [
    "rabindra nath tagore",
    "rnt",
    "rntgc",
    "rntgc sarkaghat",
    "rnt gdc sarkaghat",
    "rn tagore",
    "rnt sarkaghat",
    "tagore college sarkaghat",
  ],
};

const JUNK_COLLEGE_PATTERNS = new Set([
  "test",
  "testing",
  "na",
  "n a",
  "none",
  "nil",
  "null",
  "xyz",
  "asdf",
  "abc",
  "college",
  "university",
]);

const GENERIC_TOKENS = new Set([
  "govt",
  "government",
  "degree",
  "college",
  "post",
  "graduate",
  "pg",
  "gdc",
  "gc",
  "gpgc",
  "university",
  "institute",
  "of",
  "and",
  "the",
  "in",
  "at",
  "shimla",
  "himachal",
  "pradesh",
  "hp",
]);

// Single-word location names may match in Tier 1 (exact input = "Solan")
// but must NOT trigger Tier 2 substring matching inside e.g. "Shoolini University Solan".
const CITY_ONLY_TOKENS = new Set([
  "solan",
  "mandi",
  "kullu",
  "una",
  "chamba",
  "hamirpur",
  "bilaspur",
  "kangra",
  "palampur",
  "nahan",
  "rohru",
  "theog",
  "kotkhai",
  "chopal",
  "nerwa",
  "tikkar",
  "kumarsain",
  "nankhari",
  "rampur",
  "nalagarh",
  "sunni",
  "arki",
  "seema",
  "sundernagar",
  "dharamshala",
  "dharmshala",
  "nurpur",
  "paonta",
  "dalhousie",
]);

export function normalizeCollegeText(value: string | null | undefined): string {
  return (value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\bg\s*d\s*c\b/g, "gdc")
    .replace(/\bg\s*c\b/g, "gdc")
    .replace(/\bgovt\b/g, "government")
    .replace(/\buniv\b/g, "university")
    .replace(/\bravindra\b/g, "rabindra")
    .replace(/\brabindranath\b/g, "rabindra nath")
    .replace(/\bdharmshala\b/g, "dharamshala")
    .replace(/\bjawalaji\b/g, "jawalamukhi")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Matches free-text college names (e.g. from Google Forms) against canonical colleges.
 * - Tier 1: Exact normalized match on name, shortName, or aliases
 * - Tier 2: Unique distinctive alias/shortName substring match
 * - Tier 3: Unmatched / ambiguous -> collegeId: null, collegeName preserved if valid
 */
export function matchCollegeText(
  rawInput: string | null | undefined,
  dbColleges: DbCollegeRow[] = []
): CollegeMatchResult {
  const trimmed = (rawInput || "").trim();
  const normalized = normalizeCollegeText(trimmed);

  if (!normalized || trimmed.length < 2 || JUNK_COLLEGE_PATTERNS.has(normalized)) {
    return { matched: false, collegeId: null, collegeName: null, matchedSlug: null };
  }

  const dbBySlug = new Map<string, DbCollegeRow>();
  const dbByNormName = new Map<string, DbCollegeRow>();
  for (const row of dbColleges) {
    dbBySlug.set(row.slug, row);
    dbByNormName.set(normalizeCollegeText(row.name), row);
    if (row.shortName) {
      dbByNormName.set(normalizeCollegeText(row.shortName), row);
    }
  }

  // Tier 1: Exact match against DB colleges directly
  const directDb = dbByNormName.get(normalized);
  if (directDb) {
    return {
      matched: true,
      collegeId: directDb.id,
      collegeName: directDb.name,
      matchedSlug: directDb.slug,
    };
  }

  // Build normalized term sets for all VERIFIED_COLLEGES
  const candidates = VERIFIED_COLLEGES.map((def) => {
    const terms = new Set<string>([
      normalizeCollegeText(def.name),
      normalizeCollegeText(def.shortName),
      ...(def.aliases || []).map(normalizeCollegeText),
      ...(EXTRA_ALIASES_BY_SLUG[def.slug] || []).map(normalizeCollegeText),
    ]);
    terms.delete("");
    return { def, terms };
  });

  // Tier 1b: Exact match against VERIFIED_COLLEGES aliases
  const exactHits = candidates.filter((c) => c.terms.has(normalized));
  if (exactHits.length === 1) {
    const hit = exactHits[0].def;
    const dbRow = dbBySlug.get(hit.slug) || dbByNormName.get(normalizeCollegeText(hit.name));
    return {
      matched: true,
      collegeId: dbRow?.id || null,
      collegeName: dbRow?.name || hit.name,
      matchedSlug: hit.slug,
    };
  }

  // Tier 2: Unique word-boundary substring match on distinctive aliases/shortNames
  const paddedInput = ` ${normalized} `;
  const tokenHits = candidates.filter(({ terms }) => {
    for (const term of terms) {
      if (term.length < 3 || GENERIC_TOKENS.has(term) || CITY_ONLY_TOKENS.has(term)) continue;
      if (paddedInput.includes(` ${term} `)) {
        return true;
      }
    }
    return false;
  });

  if (tokenHits.length === 1) {
    const hit = tokenHits[0].def;
    const dbRow = dbBySlug.get(hit.slug) || dbByNormName.get(normalizeCollegeText(hit.name));
    return {
      matched: true,
      collegeId: dbRow?.id || null,
      collegeName: dbRow?.name || hit.name,
      matchedSlug: hit.slug,
    };
  }

  // Tier 2b: Reverse unique token-set match across all 66 colleges
  // e.g. "Rabindra Nath Tagore", "Ravindra Nath Tagore", "Lal Bahadur Shastri", "Vallabh", "MLSM"
  const distinctiveTokens = normalized
    .split(" ")
    .filter((t) => t.length >= 3 && !GENERIC_TOKENS.has(t) && !CITY_ONLY_TOKENS.has(t));

  if (distinctiveTokens.length > 0) {
    const reverseHits = candidates.filter(({ terms }) => {
      const combined = ` ${Array.from(terms).join(" ")} `;
      return distinctiveTokens.every((tok) => combined.includes(` ${tok} `));
    });

    if (reverseHits.length === 1) {
      const hit = reverseHits[0].def;
      const dbRow = dbBySlug.get(hit.slug) || dbByNormName.get(normalizeCollegeText(hit.name));
      return {
        matched: true,
        collegeId: dbRow?.id || null,
        collegeName: dbRow?.name || hit.name,
        matchedSlug: hit.slug,
      };
    }
  }

  // Tier 3: Unmatched or ambiguous -> preserve cleaned text for manual verification
  return {
    matched: false,
    collegeId: null,
    collegeName: trimmed.slice(0, 150),
    matchedSlug: null,
  };
}
