import { CANONICAL_PROGRAMS, type ProgramSeedDef } from "../db/seed-programs";

export type MatchConfidence = "high" | "ambiguous" | "none";

export interface ProgramMatchResult {
  programId: string | null;
  programCode: string | null;
  programName: string | null;
  streamId: string | null;
  streamName: string | null;
  yearHint: number | null;
  confidence: MatchConfidence;
  reason?: string;
}

export interface MatcherProgramInput {
  id: string;
  code: string;
  name: string;
  aliases: string[];
  streams?: Array<{
    id: string;
    name: string;
    aliases: string[];
  }>;
}

const AMBIGUOUS_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /^(?:it|information technology(?:\s*\(it\))?)$/i,
    reason: "Ambiguous: IT without degree (B.Tech IT vs B.Sc vs Diploma)",
  },
  {
    pattern: /^computer applications(?:\s*\(bca\s*\/\s*mca\))?$/i,
    reason: "Ambiguous: Computer Applications (BCA / MCA)",
  },
  {
    pattern: /^management\s*(?:&|and)\s*business studies(?:\s*\(bba\s*\/\s*mba\))?$/i,
    reason: "Ambiguous: Management & Business Studies (BBA / MBA)",
  },
  {
    pattern: /^(?:other|others|other\s*\/\s*multidisciplinary|multidisciplinary)$/i,
    reason: "Ambiguous: Other / Multidisciplinary",
  },
  {
    pattern: /^(?:engineering\s+)?physics$/i,
    reason: "Ambiguous: Physics without degree (B.Sc vs B.Tech vs M.Sc)",
  },
  {
    pattern: /^(?:cse|computer science\s*(?:&|and)?\s*engineering(?:\s*\(cse\))?|cse\s*\(?\s*ai\s*(?:&|and|-)?\s*ds\s*\)?)$/i,
    reason: "Ambiguous: Engineering stream without degree",
  },
  {
    pattern: /^(?:ece|eee|mechanical(?:\s+engineering)?|civil(?:\s+engineering)?)$/i,
    reason: "Ambiguous: Engineering stream without degree",
  },
  {
    pattern: /^(?:electronics\s*(?:&|and)\s*communication(?:\s+engineering)?|electrical\s*(?:&|and)\s*electronics(?:\s+engineering)?)$/i,
    reason: "Ambiguous: Engineering stream without degree",
  },
  {
    pattern: /^(?:ai\s*(?:&|and)?\s*ml|artificial intelligence\s*(?:&|and)?\s*machine learning)$/i,
    reason: "Ambiguous: AI & ML without degree",
  },
  {
    pattern: /^(?:data science(?:\s*(?:&|and)\s*big data analytics)?|cyber\s*security(?:\s*(?:&|and)\s*digital forensics)?)$/i,
    reason: "Ambiguous: Stream without degree",
  },
];

function normalizeRaw(input: string): string {
  return input
    .toLowerCase()
    .replace(/[()[\]{},/\\|]+/g, " ")
    .replace(/\b([a-z])\s*\.\s*(?=[a-z])/g, "$1")
    .replace(/\.+/g, " ")
    .replace(/&/g, " and ")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractYearHint(raw: string): { yearHint: number | null; stripped: string } {
  let text = raw.trim();
  let yearHint: number | null = null;

  if (/\b(?:passed\s*out|passout|alumni|graduated)\b/i.test(text)) {
    yearHint = 0;
    text = text.replace(/\b(?:passed\s*out|passout|alumni|graduated)\b/gi, " ");
  }

  const semMatch =
    text.match(/\b(?:sem(?:ester)?)\s*[-:]?\s*(\d{1,2})\b/i) ||
    text.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s*sem(?:ester)?\b/i);
  if (semMatch) {
    const sem = parseInt(semMatch[1], 10);
    if (sem >= 1 && sem <= 12 && yearHint === null) {
      yearHint = Math.min(6, Math.ceil(sem / 2));
    }
    text = text.replace(semMatch[0], " ");
  }

  const yrMatch =
    text.match(/\b([1-6])(?:st|nd|rd|th)?\s*(?:year|yr)\b/i) ||
    text.match(/\b(?:year|yr)\s*[-:]?\s*([1-6])\b/i);
  if (yrMatch) {
    const yr = parseInt(yrMatch[1], 10);
    if (yr >= 1 && yr <= 6 && yearHint === null) {
      yearHint = yr;
    }
    text = text.replace(yrMatch[0], " ");
  }

  const wordMap: Record<string, number> = {
    first: 1,
    second: 2,
    third: 3,
    fourth: 4,
    fifth: 5,
    sixth: 6,
  };
  const wordMatch = text.match(/\b(first|second|third|fourth|fifth|sixth)\s*(?:year|yr)\b/i);
  if (wordMatch) {
    const yr = wordMap[wordMatch[1].toLowerCase()];
    if (yr && yearHint === null) {
      yearHint = yr;
    }
    text = text.replace(wordMatch[0], " ");
  }

  return {
    yearHint,
    stripped: text.replace(/\s+/g, " ").trim(),
  };
}

function buildAliasCandidates(aliases: string[], name: string, code?: string): string[] {
  const set = new Set<string>();
  const add = (val: string) => {
    const n = normalizeRaw(val);
    if (n) set.add(n);
  };
  add(name);
  if (code) add(code);
  for (const a of aliases) add(a);
  return Array.from(set).sort((a, b) => b.length - a.length);
}

function stripLeadingOrWholeAlias(normalizedText: string, alias: string): { matched: boolean; remainder: string } {
  if (normalizedText === alias) {
    return { matched: true, remainder: "" };
  }
  if (normalizedText.startsWith(alias + " ")) {
    return { matched: true, remainder: normalizedText.slice(alias.length).trim() };
  }
  const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const wordRe = new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`);
  if (wordRe.test(normalizedText)) {
    const rem = normalizedText.replace(wordRe, " ").replace(/\s+/g, " ").trim();
    return { matched: true, remainder: rem };
  }
  return { matched: false, remainder: normalizedText };
}

export function matchProgramText(
  rawInput: string | null | undefined,
  catalog: MatcherProgramInput[] = CANONICAL_PROGRAMS as ProgramSeedDef[]
): ProgramMatchResult {
  if (!rawInput || !rawInput.trim()) {
    return {
      programId: null,
      programCode: null,
      programName: null,
      streamId: null,
      streamName: null,
      yearHint: null,
      confidence: "none",
      reason: "Empty input",
    };
  }

  const trimmed = rawInput.trim();
  const { yearHint, stripped } = extractYearHint(trimmed);

  const normOriginal = normalizeRaw(stripped);
  for (const rule of AMBIGUOUS_PATTERNS) {
    if (rule.pattern.test(stripped) || rule.pattern.test(normOriginal)) {
      return {
        programId: null,
        programCode: null,
        programName: null,
        streamId: null,
        streamName: null,
        yearHint,
        confidence: "ambiguous",
        reason: rule.reason,
      };
    }
  }

  if (!normOriginal) {
    return {
      programId: null,
      programCode: null,
      programName: null,
      streamId: null,
      streamName: null,
      yearHint,
      confidence: "none",
      reason: "Only year/semester token present",
    };
  }

  for (const prog of catalog) {
    if (prog.code === "OTHER") continue;
    const progAliases = buildAliasCandidates(prog.aliases, prog.name, prog.code);

    for (const alias of progAliases) {
      const { matched, remainder } = stripLeadingOrWholeAlias(normOriginal, alias);
      if (!matched) continue;

      let matchedStreamId: string | null = null;
      let matchedStreamName: string | null = null;

      if (remainder && prog.streams && prog.streams.length > 0) {
        let cleanRem = remainder;
        for (const extraAlias of progAliases) {
          const res = stripLeadingOrWholeAlias(cleanRem, extraAlias);
          if (res.matched) {
            cleanRem = res.remainder;
          }
        }

        if (cleanRem) {
          for (const stream of prog.streams) {
            const streamAliases = buildAliasCandidates(stream.aliases, stream.name);
            for (const sAlias of streamAliases) {
              const sRes = stripLeadingOrWholeAlias(cleanRem, sAlias);
              if (sRes.matched && (!sRes.remainder || sRes.remainder === "hons" || sRes.remainder === "honours")) {
                matchedStreamId = stream.id;
                matchedStreamName = stream.name;
                break;
              }
            }
            if (matchedStreamId) break;
          }
        }
      }

      return {
        programId: prog.id,
        programCode: prog.code,
        programName: prog.name,
        streamId: matchedStreamId,
        streamName: matchedStreamName,
        yearHint,
        confidence: "high",
      };
    }
  }

  return {
    programId: null,
    programCode: null,
    programName: null,
    streamId: null,
    streamName: null,
    yearHint,
    confidence: "none",
    reason: "No canonical program alias matched",
  };
}
