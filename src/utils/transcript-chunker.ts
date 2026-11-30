export interface RawTranscriptChunk {
  index: number;
  totalChunks: number;
  overlapText: string;
  chunkText: string;
  wordCount: number;
}

const STOP_WORDS = new Set([
  "the", "and", "for", "that", "this", "with", "you", "are", "was", "were",
  "have", "has", "had", "not", "but", "from", "they", "will", "would", "can",
  "could", "what", "when", "where", "which", "who", "how", "why", "all", "any",
  "some", "one", "two", "out", "into", "about", "then", "than", "them", "these",
  "those", "just", "like", "your", "our", "their", "there", "here", "very",
  "more", "also", "only", "been", "being", "each", "other", "such", "does",
  "did", "doing", "done", "use", "used", "using", "make", "made", "know",
  "okay", "right", "now", "well", "let", "lets", "see", "look", "so", "hai",
  "hain", "kar", "karna", "karke", "kiya", "hoti", "hota", "hote", "nahi",
  "aur", "kya", "hum", "aap", "main", "mein", "theek", "thik", "abhi", "yahan",
  "wahan", "toh", "bhi", "isko", "usko", "jaise", "agar", "matlab", "dekho",
]);

/**
 * Extracts recurring domain/technical words across the full transcript
 * so every chunk shares a consistent vocabulary context.
 */
export function extractCommonContextWords(
  normalizedText: string,
  lessonTitle = "",
  limit = 25
): string[] {
  const counts = new Map<string, { display: string; count: number }>();

  const addToken = (raw: string, boost = 1) => {
    const cleaned = raw.replace(/^[^a-zA-Z0-9_+#.]+|[^a-zA-Z0-9_+#.()]+$/g, "");
    if (cleaned.length < 3) return;
    const lower = cleaned.toLowerCase();
    if (STOP_WORDS.has(lower)) return;
    if (/^\d+$/.test(lower)) return;
    const existing = counts.get(lower);
    if (existing) {
      existing.count += boost;
    } else {
      counts.set(lower, { display: cleaned, count: boost });
    }
  };

  for (const token of lessonTitle.split(/\s+/)) {
    addToken(token, 5);
  }
  for (const token of normalizedText.split(/\s+/)) {
    // Prioritize English/technical identifiers, PascalCase, camelCase, snake_case, or () calls
    if (/[a-zA-Z]/.test(token)) {
      const boost = /[A-Z_().]/.test(token) ? 2 : 1;
      addToken(token, boost);
    }
  }

  return Array.from(counts.values())
    .filter((entry) => entry.count >= 2)
    .sort((a, b) => b.count - a.count)
    .slice(0, limit)
    .map((entry) => entry.display);
}

/**
 * Splits a normalized transcript into sequential word-bounded chunks
 * with overlapping "common words" from the end of the previous chunk
 * so context is preserved across boundaries.
 */
export function splitTranscriptWithOverlap(
  normalizedText: string,
  opts?: {
    maxChunks?: number;
    overlapWords?: number;
  }
): RawTranscriptChunk[] {
  const words = normalizedText.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const hasNonAscii = /[^\x00-\x7F]/.test(normalizedText);
  const baseChunkWords = hasNonAscii ? 550 : 850;
  const maxChunks = opts?.maxChunks ?? 12;
  const chunkWords = Math.max(baseChunkWords, Math.ceil(words.length / maxChunks));
  const overlapWords = Math.min(opts?.overlapWords ?? 100, Math.floor(chunkWords * 0.2));

  const slices: Array<{ overlapText: string; chunkText: string; wordCount: number }> = [];
  let start = 0;

  while (start < words.length) {
    const end = Math.min(words.length, start + chunkWords);
    const overlapStart = start === 0 ? 0 : Math.max(0, start - overlapWords);
    const overlapText = start === 0 ? "" : words.slice(overlapStart, start).join(" ");
    const chunkText = words.slice(start, end).join(" ");
    slices.push({
      overlapText,
      chunkText,
      wordCount: end - start,
    });
    if (end >= words.length) break;
    start = end;
  }

  const totalChunks = slices.length;
  return slices.map((s, idx) => ({
    index: idx + 1,
    totalChunks,
    overlapText: s.overlapText,
    chunkText: s.chunkText,
    wordCount: s.wordCount,
  }));
}

