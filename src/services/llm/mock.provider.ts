import { z } from "zod";
import { parseAndValidateWithSchema } from "./json-utils";
import {
  LlmGenerateRequest,
  LlmGenerateResult,
  LlmProvider,
  LlmProviderError,
} from "./types";

const DEFAULT_MOCK_QUIZ = {
  questions: [
    {
      id: "q-1",
      question: "What is the primary purpose of normalizing a relational database schema?",
      options: [
        "Eliminate redundant data and update anomalies",
        "Disable all foreign key constraints",
        "Store every table in a single text column",
        "Avoid using primary keys",
      ],
      correctOptionIndex: 0,
      explanation:
        "Normalization organizes tables and relationships to reduce data redundancy and prevent insert, update, and delete anomalies.",
      difficulty: "easy",
      sourceTimestampSec: 45,
      sourceQuote: "Normalization helps us remove duplicate data and avoid update anomalies.",
    },
    {
      id: "q-2",
      question: "Which SQL clause filters grouped rows after aggregation?",
      options: ["WHERE", "HAVING", "ORDER BY", "DISTINCT"],
      correctOptionIndex: 1,
      explanation:
        "HAVING filters groups created by GROUP BY, whereas WHERE filters individual rows before grouping.",
      difficulty: "medium",
      sourceTimestampSec: 120,
      sourceQuote: "Use HAVING when filtering on aggregate values after GROUP BY.",
    },
    {
      id: "q-3",
      question: "Why should a database index be used selectively on write-heavy tables?",
      options: [
        "Indexes prevent SELECT queries from running",
        "Each index adds write overhead on INSERT, UPDATE, and DELETE",
        "Indexes delete historical rows automatically",
        "Indexes require disabling transactions",
      ],
      correctOptionIndex: 1,
      explanation:
        "While indexes speed up reads, the database must update every index whenever indexed columns are modified.",
      difficulty: "hard",
      sourceTimestampSec: 210,
      sourceQuote: "Every extra index slows down writes because the B-tree must stay in sync.",
    },
  ],
};

function makeMockShortNotes(isHindi: boolean) {
  if (isHindi) {
    return {
      title: "PostgreSQL Indexing और Query Optimization के मुख्य नोट्स",
      overview:
        "यह लेक्चर PostgreSQL में B-Tree indexing और query execution plans को समझाने पर केंद्रित है। सही index चुनने से read latency कम होती है जबकि write overhead नियंत्रित रहता है।",
      key_concepts: [
        {
          term: "B-Tree Index",
          explanation: "PostgreSQL का डिफ़ॉल्ट balanced tree index जो equality और range queries को तेज़ करता है।",
        },
        {
          term: "EXPLAIN ANALYZE",
          explanation: "यह command query planner का वास्तविक execution time और scan strategy दिखाती है।",
        },
      ],
      key_definitions: [
        {
          term: "Sequential Scan",
          definition: "जब PostgreSQL पूरी table को row-by-row पढ़ता है।",
        },
      ],
      takeaways: [
        "अक्सर filter किए जाने वाले columns पर ही B-Tree index बनाएं।",
        "Write-heavy tables पर अनावश्यक indexes से बचें।",
        "Production query tune करने से पहले EXPLAIN ANALYZE चलाएं।",
      ],
      common_mistakes: [
        "हर column पर blind तरीके से index जोड़ देना जिससे INSERT/UPDATE धीमे हो जाते हैं।",
      ],
      quick_check: [
        {
          question: "PostgreSQL में range queries के लिए कौन सा index सबसे उपयुक्त है?",
          answer: "B-Tree index।",
        },
        {
          question: "Query का actual runtime देखने के लिए कौन सा command उपयोग होता है?",
          answer: "EXPLAIN ANALYZE।",
        },
        {
          question: "ज़्यादा indexes का write operations पर क्या असर पड़ता है?",
          answer: "INSERT, UPDATE और DELETE की speed कम होती है।",
        },
      ],
    };
  }
  return {
    title: "PostgreSQL Indexing & Query Planning Notes",
    overview:
      "This lecture covers how PostgreSQL uses B-Tree indexes and query execution plans to speed up read workloads. It also highlights the trade-off between faster lookups and additional write overhead.",
    key_concepts: [
      {
        term: "B-Tree Index",
        explanation:
          "The default balanced-tree index in PostgreSQL used for equality and range predicates.",
      },
      {
        term: "Composite Index Order",
        explanation:
          "Multi-column indexes follow the leftmost prefix rule, so column ordering determines which queries can use them.",
      },
    ],
    key_definitions: [
      {
        term: "Sequential Scan",
        definition: "Reading every heap page of a table when no selective index applies.",
      },
      {
        term: "Index Scan",
        definition: "Traversing an index structure to fetch only matching tuple pointers.",
      },
    ],
    takeaways: [
      "Index high-selectivity WHERE and JOIN columns rather than low-cardinality flags.",
      "Always inspect actual row counts and buffers with EXPLAIN ANALYZE.",
      "Every additional index increases INSERT, UPDATE, and DELETE maintenance cost.",
    ],
    common_mistakes: [
      "Creating redundant single-column indexes that are already covered by a composite index prefix.",
    ],
    quick_check: [
      {
        question: "Why does column order matter in a composite B-Tree index?",
        answer: "PostgreSQL can only use the index efficiently from the leftmost leading columns.",
      },
      {
        question: "Which command shows actual execution timings alongside planner estimates?",
        answer: "EXPLAIN ANALYZE.",
      },
      {
        question: "What happens to INSERT throughput when a table has too many indexes?",
        answer: "Write throughput drops because every index must be updated per row.",
      },
    ],
  };
}

function makeMockAssignment() {
  return {
    title: "Benchmarking Composite Indexes in PostgreSQL",
    brief:
      "Design and benchmark a realistic PostgreSQL table with 100,000 synthetic rows, compare Sequential Scan vs Composite B-Tree Index performance using EXPLAIN ANALYZE, and document the write-amplification trade-off.",
    learning_objectives: [
      "Analyze query plans using EXPLAIN ANALYZE",
      "Apply the leftmost prefix rule to composite index design",
      "Measure write latency impact of extra indexes",
    ],
    deliverables: [
      "SQL migration and seed script for the benchmark table",
      "Before/after EXPLAIN ANALYZE outputs in a short Markdown report",
    ],
    steps: [
      "Create an orders table with status, created_at, and customer_id columns.",
      "Populate 100,000 rows and run EXPLAIN ANALYZE on a filtered range query.",
      "Add a composite index on (customer_id, created_at) and re-run the benchmark.",
      "Measure bulk INSERT duration with 0 vs 4 indexes and summarize findings.",
    ],
    constraints: [
      "Run locally on PostgreSQL 16+ without external cloud services.",
      "Include exact execution times in milliseconds from EXPLAIN ANALYZE.",
    ],
    estimated_time_minutes: 60,
    rubric: [
      {
        criterion: "Index Design & Prefix Ordering",
        weight: 40,
        levels: [
          { score: 40, description: "Optimal composite index matching query predicates." },
          { score: 20, description: "Index created but column order is suboptimal." },
        ],
      },
      {
        criterion: "Benchmark Evidence & Analysis",
        weight: 40,
        levels: [
          { score: 40, description: "Clear before/after EXPLAIN ANALYZE plans and write comparison." },
          { score: 20, description: "Partial metrics without write-overhead analysis." },
        ],
      },
      {
        criterion: "Reproducibility & Clarity",
        weight: 20,
        levels: [
          { score: 20, description: "Clean SQL scripts and concise engineering summary." },
          { score: 10, description: "Scripts require manual fixes to run." },
        ],
      },
    ],
    resources_hint: [
      "Review the PostgreSQL EXPLAIN ANALYZE documentation section on Index Scans.",
      "Use generate_series() to populate deterministic synthetic rows.",
    ],
    questions: [
      {
        id: "q1",
        question: "Explain why a Sequential Scan can outperform an Index Scan on small tables or low-selectivity predicates.",
        marks: 10,
        hint: "Compare random I/O cost vs sequential page reads.",
      },
      {
        id: "q2",
        question: "Write the SQL command to create a composite B-Tree index for filtering by status and sorting by created_at DESC.",
        marks: 15,
        hint: "Order the columns from equality predicate to sort column.",
      },
      {
        id: "q3",
        question: "Run EXPLAIN ANALYZE before and after adding the index and summarize the execution time and buffer hits difference.",
        marks: 25,
        hint: "Include actual time and Buffers: shared hit/read in your report.",
      },
    ],
    submission_format: "Git repository URL or Gist link containing SQL scripts and report.md",
  };
}

function makeMockStudyBoard() {
  return {
    hook: "Why can a 5-million-row SQL query drop from 1,800 ms to 2 ms with one index, yet slow down every checkout write?",
    prerequisites: [
      "Basic SQL SELECT, WHERE, and JOIN syntax",
      "Understanding of disk pages and memory buffers",
    ],
    big_idea:
      "A B-Tree index trades extra storage and write-time maintenance for logarithmic O(log N) read lookups by keeping a sorted pointer structure separate from the heap.",
    sections: [
      {
        heading: "How PostgreSQL Chooses a Scan",
        bullets: [
          "The query planner estimates selectivity using table statistics.",
          "High selectivity favors Index Scan; low selectivity favors Sequential Scan.",
        ],
        visual: {
          type: "flow",
          nodes: ["SQL Query", "Query Planner", "Index Scan", "Heap Fetch"],
          edges: [
            { from: "SQL Query", to: "Query Planner", label: "Parse" },
            { from: "Query Planner", to: "Index Scan", label: "Selective" },
            { from: "Index Scan", to: "Heap Fetch", label: "TID lookup" },
          ],
        },
      },
      {
        heading: "Scan Strategy Comparison",
        bullets: [
          "Choose the scan type based on percentage of rows matched.",
        ],
        visual: {
          type: "table",
          columns: ["Strategy", "Best For", "Write Cost"],
          rows: [
            ["Sequential Scan", "Large % of table", "None"],
            ["B-Tree Index Scan", "Point & range lookups", "Moderate"],
          ],
        },
      },
      {
        heading: "Index Lifecycle",
        bullets: ["Track how indexes evolve from creation to maintenance."],
        visual: {
          type: "timeline",
          items: [
            { label: "1. CREATE INDEX", detail: "Builds sorted B-Tree pages." },
            { label: "2. INSERT/UPDATE", detail: "Updates heap and all active indexes." },
            { label: "3. VACUUM", detail: "Reclaims dead index tuples." },
          ],
        },
      },
    ],
    analogy:
      "An index is like a book's back-of-book index: finding one term is instant, but every time you insert new paragraphs you must update the index pages too.",
    worked_example: {
      problem: "Optimize WHERE user_id = 42 AND created_at >= NOW() - INTERVAL '7 days'.",
      steps: [
        "Place equality column (user_id) first in the composite index.",
        "Place range column (created_at) second.",
        "Verify Index Cond in EXPLAIN ANALYZE.",
      ],
      answer: "CREATE INDEX idx_events_user_created ON events (user_id, created_at);",
    },
    misconceptions: [
      {
        myth: "Adding an index on every column always makes the database faster.",
        truth: "Unused or redundant indexes slow down writes and bloat memory/WAL.",
      },
    ],
    remember: [
      "Equality columns first, range columns second in composite B-Tree indexes.",
      "Always verify with EXPLAIN ANALYZE on realistic data volumes.",
    ],
  };
}

export class MockLlmProvider implements LlmProvider {
  readonly name = "mock" as const;
  readonly model: string;
  private readonly rawResponseFactory?: (req: LlmGenerateRequest) => string;

  constructor(opts?: { model?: string; rawResponseFactory?: (req: LlmGenerateRequest) => string }) {
    if (process.env.NODE_ENV === "production") {
      throw new LlmProviderError("MockLlmProvider cannot be used in production.", {
        status: 500,
        retryable: false,
        provider: "mock",
      });
    }
    this.model = opts?.model ?? "mock-deterministic-v1";
    this.rawResponseFactory = opts?.rawResponseFactory;
  }

  async generateStructured<T>(
    req: LlmGenerateRequest,
    schema: z.ZodType<T>
  ): Promise<LlmGenerateResult<T>> {
    if (process.env.NODE_ENV === "production") {
      throw new LlmProviderError("MockLlmProvider cannot be used in production.", {
        status: 500,
        retryable: false,
        provider: "mock",
      });
    }

    const start = Date.now();
    let rawJson: string;
    if (this.rawResponseFactory) {
      rawJson = this.rawResponseFactory(req);
    } else {
      const sys = req.systemPrompt || "";
      const usr = req.userPrompt || "";
      const isHindi = /Language:\s*hi\b/i.test(usr) || /[\u0900-\u097F]/.test(usr);
      if (sys.includes("quick_check") || usr.includes("Generation Type: SHORT_NOTES")) {
        rawJson = JSON.stringify(makeMockShortNotes(isHindi));
      } else if (
        (sys.includes("rubric") && sys.includes("submission_format")) ||
        usr.includes("Generation Type: ASSIGNMENT")
      ) {
        rawJson = JSON.stringify(makeMockAssignment());
      } else if (
        (sys.includes("worked_example") && sys.includes("misconceptions")) ||
        usr.includes("Generation Type: STUDY_BOARD")
      ) {
        rawJson = JSON.stringify(makeMockStudyBoard());
      } else {
        rawJson = JSON.stringify(DEFAULT_MOCK_QUIZ);
      }
    }

    const data = parseAndValidateWithSchema(rawJson, schema, this.name);

    return {
      data,
      provider: this.name,
      model: this.model,
      tokenUsage: {
        promptTokens: Math.ceil((req.systemPrompt.length + req.userPrompt.length) / 4),
        completionTokens: Math.ceil(rawJson.length / 4),
        totalTokens:
          Math.ceil((req.systemPrompt.length + req.userPrompt.length) / 4) +
          Math.ceil(rawJson.length / 4),
      },
      durationMs: Math.max(1, Date.now() - start),
    };
  }
}
