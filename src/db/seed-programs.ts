import { pool } from "../db";

export interface ProgramSeedDef {
  id: string;
  code: string;
  name: string;
  aliases: string[];
  sortOrder: number;
  streams?: Array<{
    id: string;
    name: string;
    aliases: string[];
    sortOrder: number;
  }>;
}

export const CANONICAL_PROGRAMS: ProgramSeedDef[] = [
  {
    id: "prg_bca",
    code: "BCA",
    name: "BCA",
    aliases: [
      "bca",
      "b.c.a",
      "bachelor of computer applications",
      "batchelor of computer application",
      "bachelor of computer application",
    ],
    sortOrder: 1,
  },
  {
    id: "prg_btech",
    code: "BTECH",
    name: "B.Tech",
    aliases: [
      "btech",
      "b tech",
      "b.tech",
      "b . tech",
      "be",
      "b.e",
      "b.e.",
      "bachelor of technology",
      "bachelor of engineering",
    ],
    sortOrder: 2,
    streams: [
      {
        id: "str_btech_cse",
        name: "Computer Science & Engineering (CSE)",
        aliases: [
          "cse",
          "computer science engineering",
          "computer science and engineering",
          "computer science & engineering",
          "computer science & engineering (cse)",
        ],
        sortOrder: 1,
      },
      {
        id: "str_btech_cse_aids",
        name: "CSE (AI & DS)",
        aliases: [
          "cse ai ds",
          "cse ai-ds",
          "cse ai & ds",
          "cse(ai-ds)",
          "cse(ai&ds)",
          "cse/ai&ds",
          "in cse (ai & ds)",
          "cse artificial intelligence and data science",
          "artificial intelligence & data science",
          "artificial intelligence & data science (ai & ds)",
          "ai & ds",
          "ai-ds",
        ],
        sortOrder: 2,
      },
      {
        id: "str_btech_it",
        name: "Information Technology",
        aliases: ["it", "information technology"],
        sortOrder: 3,
      },
      {
        id: "str_btech_aiml",
        name: "AI & Machine Learning",
        aliases: [
          "ai & ml",
          "ai ml",
          "aiml",
          "ai and machine learning",
          "artificial intelligence and machine learning",
        ],
        sortOrder: 4,
      },
      {
        id: "str_btech_ds",
        name: "Data Science",
        aliases: ["ds", "data science", "data science and big data analytics"],
        sortOrder: 5,
      },
      {
        id: "str_btech_ece",
        name: "Electronics & Communication",
        aliases: ["ece", "electronics and communication", "electronics & communication"],
        sortOrder: 6,
      },
      {
        id: "str_btech_eee",
        name: "Electrical & Electronics",
        aliases: ["eee", "electrical and electronics", "electrical & electronics"],
        sortOrder: 7,
      },
      {
        id: "str_btech_me",
        name: "Mechanical",
        aliases: ["me", "mechanical", "mechanical engineering"],
        sortOrder: 8,
      },
      {
        id: "str_btech_ce",
        name: "Civil",
        aliases: ["ce", "civil", "civil engineering"],
        sortOrder: 9,
      },
      {
        id: "str_btech_cyber",
        name: "Cyber Security",
        aliases: [
          "cyber security",
          "cybersecurity",
          "cyber security and digital forensics",
        ],
        sortOrder: 10,
      },
    ],
  },
  {
    id: "prg_bsc",
    code: "BSC",
    name: "B.Sc",
    aliases: ["bsc", "b.sc", "b.sc.", "b sc", "bachelor of science"],
    sortOrder: 3,
    streams: [
      {
        id: "str_bsc_nm",
        name: "Non-Medical",
        aliases: ["non-medical", "non medical", "in non-medical", "non-med", "non med", "nm"],
        sortOrder: 1,
      },
      {
        id: "str_bsc_med",
        name: "Medical",
        aliases: ["medical", "in medical", "med"],
        sortOrder: 2,
      },
      {
        id: "str_bsc_cs",
        name: "Computer Science",
        aliases: ["computer science", "in computer science", "cs"],
        sortOrder: 3,
      },
      {
        id: "str_bsc_biotech",
        name: "Biotechnology (Hons)",
        aliases: ["biotechnology", "biotechnology hons", "honours in biotechnology", "biotech"],
        sortOrder: 4,
      },
      {
        id: "str_bsc_microbio",
        name: "Microbiology (Hons)",
        aliases: ["microbiology", "microbiology hons", "honours in microbiology"],
        sortOrder: 5,
      },
      {
        id: "str_bsc_phy",
        name: "Physics",
        aliases: ["physics", "bsc physics"],
        sortOrder: 6,
      },
      {
        id: "str_bsc_math",
        name: "Mathematics",
        aliases: ["mathematics", "maths", "bsc mathematics"],
        sortOrder: 7,
      },
      {
        id: "str_bsc_chem",
        name: "Chemistry",
        aliases: ["chemistry", "bsc chemistry"],
        sortOrder: 8,
      },
    ],
  },
  {
    id: "prg_ba",
    code: "BA",
    name: "BA",
    aliases: ["ba", "b.a", "b.a.", "bachelor of arts"],
    sortOrder: 4,
    streams: [
      {
        id: "str_ba_general",
        name: "General / Arts & Humanities",
        aliases: ["general", "arts", "humanities", "arts & humanities"],
        sortOrder: 1,
      },
      {
        id: "str_ba_phys_ed",
        name: "Physical Education",
        aliases: ["physical education", "pe", "phys ed", "sports"],
        sortOrder: 2,
      },
      {
        id: "str_ba_music",
        name: "Music",
        aliases: ["music", "vocal music", "instrumental music"],
        sortOrder: 3,
      },
    ],
  },
  {
    id: "prg_bcom",
    code: "BCOM",
    name: "B.Com",
    aliases: ["bcom", "b.com", "bachelor of commerce"],
    sortOrder: 5,
  },
  {
    id: "prg_bba",
    code: "BBA",
    name: "BBA",
    aliases: ["bba", "b.b.a", "bachelor of business administration"],
    sortOrder: 6,
  },
  {
    id: "prg_pgdca",
    code: "PGDCA",
    name: "PGDCA",
    aliases: ["pgdca", "post graduate diploma in computer applications"],
    sortOrder: 7,
  },
  {
    id: "prg_ma",
    code: "MA",
    name: "MA",
    aliases: ["ma", "m.a", "m.a.", "master of arts"],
    sortOrder: 8,
    streams: [
      { id: "str_ma_econ", name: "Economics", aliases: ["economics", "in economics"], sortOrder: 1 },
      { id: "str_ma_eng", name: "English", aliases: ["english", "in english"], sortOrder: 2 },
      { id: "str_ma_hist", name: "History", aliases: ["history", "in history"], sortOrder: 3 },
      {
        id: "str_ma_polsci",
        name: "Political Science",
        aliases: ["political science", "in political science", "pol science"],
        sortOrder: 4,
      },
      { id: "str_ma_geog", name: "Geography", aliases: ["geography", "in geography"], sortOrder: 5 },
      { id: "str_ma_hindi", name: "Hindi", aliases: ["hindi", "in hindi"], sortOrder: 6 },
    ],
  },
  {
    id: "prg_mcom",
    code: "MCOM",
    name: "M.Com",
    aliases: ["mcom", "m.com", "master of commerce"],
    sortOrder: 9,
  },
  {
    id: "prg_other",
    code: "OTHER",
    name: "Other",
    aliases: [],
    sortOrder: 10,
  },
];

/**
 * Idempotently seed canonical programs and program_streams (ON CONFLICT DO NOTHING so admin edits survive).
 */
export async function seedProgramsAndStreams(): Promise<void> {
  for (const prog of CANONICAL_PROGRAMS) {
    await pool.query(
      `INSERT INTO "public"."programs" ("id", "code", "name", "aliases", "sort_order", "is_active")
       VALUES ($1, $2, $3, $4::jsonb, $5, true)
       ON CONFLICT ("code") DO NOTHING`,
      [prog.id, prog.code, prog.name, JSON.stringify(prog.aliases), prog.sortOrder]
    );
    if (prog.streams) {
      for (const stream of prog.streams) {
        await pool.query(
          `INSERT INTO "public"."program_streams" ("id", "program_id", "name", "aliases", "sort_order", "is_active")
           VALUES ($1, $2, $3, $4::jsonb, $5, true)
           ON CONFLICT ("program_id", "name") DO NOTHING`,
          [stream.id, prog.id, stream.name, JSON.stringify(stream.aliases), stream.sortOrder]
        );
      }
    }
  }
}
