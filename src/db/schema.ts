import {
  pgTable,
  index,
  check,
  varchar,
  integer,
  timestamp,
  unique,
  text,
  bigint,
  boolean,
  uniqueIndex,
  foreignKey,
  primaryKey,
  pgSequence,
  pgEnum,
  jsonb,
  smallint,
  uuid,
  date,
  numeric,
} from "drizzle-orm/pg-core";
import { sql, InferSelectModel, InferInsertModel } from "drizzle-orm";

// ============================================================
// ENUMS
// ============================================================

export const userRole = pgEnum("user_role", [
  "STUDENT",
  "MEMBER",
  "MENTOR",
  "COURSE_MANAGER",
  "PROGRAM_MANAGER",
  "ADMIN",
  "SUPER_ADMIN",
  "SALES",
]);
export const assignmentCategory = pgEnum("assignment_category", [
  "PRACTICE",
  "TEST",
]);
export const assignmentType = pgEnum("assignment_type", [
  "MCQ",
  "CODING_TEST",
  "SUBJECTIVE_TEST",
  "VIDEO_TEST",
  "PROJECT",
]);
export const submissionStatus = pgEnum("submission_status", [
  "DRAFT",
  "SUBMITTED",
  "UNDER_REVIEW",
  "GRADED",
  "RESUBMIT_REQUESTED",
]);
export const pathwayStatus = pgEnum("pathway_status", ["DRAFT", "PUBLISHED", "ARCHIVED"]);
export const contentStatus = pgEnum("content_status", ["DRAFT", "PUBLISHED", "ARCHIVED"]);
export const taskStatus = pgEnum("task_status", [
  "TODO",
  "IN_PROGRESS",
  "BLOCKED",
  "SUBMITTED_FOR_REVIEW",
  "CHANGES_REQUESTED",
  "COMPLETED",
]);
export const taskPriority = pgEnum("task_priority", [
  "LOW",
  "MEDIUM",
  "HIGH",
  "URGENT",
]);
export const taskActivityType = pgEnum("task_activity_type", [
  "COMMENT",
  "STATUS_CHANGE",
  "SUBMITTED",
  "CHANGES_REQUESTED",
  "APPROVED",
  "BLOCKED",
]);
export const enrollmentStatus = pgEnum("enrollment_status", [
  "PENDING",
  "ACTIVE",
  "CANCELLED",
  "EXPIRED",
]);
export const enrollmentSource = pgEnum("enrollment_source", [
  "PURCHASE",
  "ADMIN_MANUAL",
  "CAMPUS_SPONSORED",
  "FREE",
  "INVITE",
  "SURVEY",
]);
export const paymentStatus = pgEnum("payment_status", [
  "CREATED",
  "PENDING",
  "SUCCESS",
  "FAILED",
  "REFUNDED",
]);
export const orderStatus = pgEnum("order_status", [
  "PENDING",
  "PAID",
  "FAILED",
  "CANCELLED",
  "REFUNDED",
]);
export const itemType = pgEnum("item_type", [
  "PATHWAY",
  "COURSE",
  "WORKSHOP",
  "PROGRAM",
  "EVENT",
  "BUNDLE",
  "MERCHANDISE",
]);
export const discountType = pgEnum("discount_type", [
  "PERCENTAGE",
  "FLAT",
]);
export const otpChannel = pgEnum("otp_channel", ["SMS", "WHATSAPP"]);
export const otpStatus = pgEnum("otp_status", ["PENDING", "VERIFIED", "EXPIRED", "FAILED"]);
export const sessionStatus = pgEnum("session_status", [
  "DRAFT",
  "LIVE",
  "PAUSED",
  "ENDED",
]);
export const projectStatus = pgEnum("project_status", [
  "PLANNING",
  "ACTIVE",
  "ON_HOLD",
  "COMPLETED",
  "ARCHIVED",
]);
export const subProjectStatus = pgEnum("sub_project_status", [
  "TODO",
  "IN_PROGRESS",
  "BLOCKED",
  "COMPLETED",
]);
export const leadQuality = pgEnum("lead_quality", [
  "HOT",
  "WARM",
  "COLD",
  "POOR",
  "UNQUALIFIED",
]);
export const leadStatus = pgEnum("lead_status", [
  "NEW",
  "ATTEMPTED",
  "CONTACTED",
  "INTERESTED",
  "FOLLOW_UP_SCHEDULED",
  "DEMO_GIVEN",
  "CONVERTED",
  "LOST",
  "JUNK",
  "NOT_A_LEAD",
]);
export const leadSource = pgEnum("lead_source", [
  "PRESENTATION_SESSION",
  "COLLEGE_DRIVE",
  "PAMPHLET_SCAN",
  "PAMPHLET_QR",
  "SESSION_QR",
  "IAPT",
  "AI_WORKSHOP",
  "PROFESSOR_NETWORK",
  "NON_PAMPHLET",
  "ORGANIC",
  "DIRECT_WEB",
  "WEBSITE_INQUIRY",
  "REFERRAL",
  "MANUAL_IMPORT",
  "OTHER",
  "SURVEY",
]);
export const leadCallOutcome = pgEnum("lead_call_outcome", [
  "CONNECTED_INTERESTED",
  "CONNECTED_FOLLOW_UP",
  "CONNECTED_NOT_INTERESTED",
  "CONNECTED_CONVERTED",
  "BUSY_NO_ANSWER",
  "WRONG_NUMBER",
  "CALL_BACK_REQUESTED",
  "VOICEMAIL",
]);


// ============================================================
// SEQUENCES
// ============================================================

export const usersIdSeq = pgSequence("users_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const otpVerificationsIdSeq = pgSequence("otp_verifications_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const collegesIdSeq = pgSequence("colleges_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const branchesIdSeq = pgSequence("branches_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const categoriesIdSeq = pgSequence("categories_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const pathwaysIdSeq = pgSequence("pathways_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const coursesIdSeq = pgSequence("courses_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const modulesIdSeq = pgSequence("modules_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const lessonsIdSeq = pgSequence("lessons_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const enrollmentsIdSeq = pgSequence("enrollments_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const paymentsIdSeq = pgSequence("payments_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const ordersIdSeq = pgSequence("orders_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const orderItemsIdSeq = pgSequence("order_items_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const offeringsPricingIdSeq = pgSequence("offerings_pricing_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const couponsIdSeq = pgSequence("coupons_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const presentationsIdSeq = pgSequence("presentations_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const presentationSessionsIdSeq = pgSequence(
  "presentation_sessions_id_seq",
  {
    startWith: "1",
    increment: "1",
    minValue: "1",
    maxValue: "9223372036854775807",
    cache: "1",
    cycle: false,
  }
);
export const presentationLeadsIdSeq = pgSequence(
  "presentation_leads_id_seq",
  {
    startWith: "1",
    increment: "1",
    minValue: "1",
    maxValue: "9223372036854775807",
    cache: "1",
    cycle: false,
  }
);
export const teamDepartmentsIdSeq = pgSequence("team_departments_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const projectsIdSeq = pgSequence("projects_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const subProjectsIdSeq = pgSequence("sub_projects_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const tasksIdSeq = pgSequence("tasks_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const taskSubtasksIdSeq = pgSequence("task_subtasks_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const taskTemplatesIdSeq = pgSequence("task_templates_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const taskCommentsIdSeq = pgSequence("task_comments_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const dailyEodLogsIdSeq = pgSequence("daily_eod_logs_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const iaptNainRegistrationsIdSeq = pgSequence("iapt_nain_registrations_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const leadsIdSeq = pgSequence("leads_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});
export const leadCallLogsIdSeq = pgSequence("lead_call_logs_id_seq", {
  startWith: "1",
  increment: "1",
  minValue: "1",
  maxValue: "9223372036854775807",
  cache: "1",
  cycle: false,
});


// ============================================================
// 1. USERS
// ============================================================

export const users = pgTable(
  "users",
  {
    id: varchar({ length: 50 })
      .default(sql`('usr_'::text || nextval('users_id_seq'::regclass))`)
      .primaryKey()
      .notNull(),
    phone: varchar({ length: 20 }).notNull(),
    username: varchar({ length: 100 }),
    password: varchar({ length: 255 }),
    mustChangePassword: boolean("must_change_password").default(false).notNull(),
    passwordUpdatedAt: timestamp("password_updated_at", { withTimezone: true, mode: "string" }),
    failedLoginCount: integer("failed_login_count").default(0).notNull(),
    lockedUntil: timestamp("locked_until", { withTimezone: true, mode: "string" }),
    passwordExpiresAt: timestamp("password_expires_at", { withTimezone: true, mode: "string" }),
    name: varchar({ length: 150 }),
    email: varchar({ length: 255 }),
    avatar: text(),
    collegeId: varchar("college_id", { length: 50 }),
    collegeName: varchar("college_name", { length: 200 }),
    branch: varchar({ length: 100 }),
    programId: varchar("program_id", { length: 50 }),
    streamId: varchar("stream_id", { length: 50 }),
    yearOfStudy: smallint("year_of_study"),
    programSource: varchar("program_source", { length: 30 }),
    universityRollNumber: varchar("university_roll_number", { length: 64 }),
    departmentId: varchar("department_id", { length: 50 }),
    designation: varchar({ length: 150 }),
    role: userRole().default("STUDENT").notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    signupSource: varchar("signup_source", { length: 50 }).default("NON_PAMPHLET").notNull(),
    signupSessionCode: varchar("signup_session_code", { length: 50 }),
    signupCollegeId: varchar("signup_college_id", { length: 50 }),
    signupCollegeName: varchar("signup_college_name", { length: 200 }),
    driveFolderId: varchar("drive_folder_id", { length: 120 }),
    metadata: jsonb("metadata").default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_users_is_active").using("btree", table.isActive.asc().nullsLast()),
    index("idx_users_role").using("btree", table.role.asc().nullsLast()),
    index("idx_users_username").using("btree", table.username.asc().nullsLast()),
    index("idx_users_signup_source").using("btree", table.signupSource.asc().nullsLast()),
    index("idx_users_signup_session").using("btree", table.signupSessionCode.asc().nullsLast()),
    index("idx_users_role_created").on(table.role, table.createdAt),
    index("idx_users_college_id").using("btree", table.collegeId.asc().nullsLast()),
    index("idx_users_program_id").using("btree", table.programId.asc().nullsLast()),
    unique("uq_users_phone").on(table.phone),
    foreignKey({
      columns: [table.collegeId],
      foreignColumns: [colleges.id],
      name: "fk_users_college",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.programId],
      foreignColumns: [programs.id],
      name: "fk_users_program",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.streamId],
      foreignColumns: [programStreams.id],
      name: "fk_users_stream",
    }).onDelete("set null"),
    check(
      "chk_users_year_of_study",
      sql`year_of_study IS NULL OR (year_of_study >= 0 AND year_of_study <= 6)`
    ),
  ]
);

// ============================================================
// 2. OTP VERIFICATIONS
// ============================================================

export const otpVerifications = pgTable(
  "otp_verifications",
  {
    id: varchar({ length: 50 })
      .default(sql`('otp_'::text || nextval('otp_verifications_id_seq'::regclass))`)
      .primaryKey()
      .notNull(),
    phone: varchar({ length: 20 }).notNull(),
    otp: varchar({ length: 20 }).notNull(),
    otpHash: varchar("otp_hash", { length: 255 }),
    channel: otpChannel().notNull(),
    status: otpStatus().default("PENDING").notNull(),
    attempts: integer().default(0).notNull(),
    maxAttempts: integer("max_attempts").default(5).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "string" }).notNull(),
    verifiedAt: timestamp("verified_at", { withTimezone: true, mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_otp_expires_at").using("btree", table.expiresAt.asc().nullsLast()),
    index("idx_otp_phone").using("btree", table.phone.asc().nullsLast()),
    index("idx_otp_status").using("btree", table.status.asc().nullsLast()),
    check("chk_otp_attempts", sql`attempts >= 0`),
    check("chk_otp_max_attempts", sql`max_attempts > 0`),
  ]
);

// ============================================================
// 3. COLLEGES
// ============================================================

export const colleges = pgTable(
  "colleges",
  {
    id: varchar({ length: 50 })
      .default(sql`('clg_'::text || nextval('colleges_id_seq'::regclass))`)
      .primaryKey()
      .notNull(),
    name: varchar({ length: 200 }).notNull(),
    slug: varchar({ length: 220 }).notNull(),
    shortName: varchar("short_name", { length: 100 }),
    description: text(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_colleges_is_active").using("btree", table.isActive.asc().nullsLast()),
    unique("uq_colleges_slug").on(table.slug),
  ]
);

// ============================================================
// 3b. BRANCHES
// ============================================================

export const branches = pgTable(
  "branches",
  {
    id: varchar({ length: 50 })
      .default(sql`('brn_'::text || nextval('branches_id_seq'::regclass))`)
      .primaryKey()
      .notNull(),
    collegeId: varchar("college_id", { length: 50 }),
    name: varchar({ length: 200 }).notNull(),
    code: varchar({ length: 100 }),
    description: text(),
    programId: varchar("program_id", { length: 50 }),
    streamId: varchar("stream_id", { length: 50 }),
    programSource: varchar("program_source", { length: 30 }),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_branches_college").using("btree", table.collegeId.asc().nullsLast()),
    index("idx_branches_is_active").using("btree", table.isActive.asc().nullsLast()),
    index("idx_branches_program_id").using("btree", table.programId.asc().nullsLast()),
    foreignKey({
      columns: [table.collegeId],
      foreignColumns: [colleges.id],
      name: "fk_branches_college",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.programId],
      foreignColumns: [programs.id],
      name: "fk_branches_program",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.streamId],
      foreignColumns: [programStreams.id],
      name: "fk_branches_stream",
    }).onDelete("set null"),
  ]
);

// ============================================================
// 4. CATEGORIES
// ============================================================

export const categories = pgTable(
  "categories",
  {
    id: varchar({ length: 50 })
      .default(sql`('cat_'::text || nextval('categories_id_seq'::regclass))`)
      .primaryKey()
      .notNull(),
    name: varchar({ length: 150 }).notNull(),
    slug: varchar({ length: 180 }).notNull(),
    description: text(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_categories_is_active").using("btree", table.isActive.asc().nullsLast()),
    unique("uq_categories_name").on(table.name),
    unique("uq_categories_slug").on(table.slug),
  ]
);

// ============================================================
// 5. PATHWAYS
// ============================================================

export const pathways = pgTable(
  "pathways",
  {
    id: varchar({ length: 50 })
      .default(sql`('pwy_'::text || nextval('pathways_id_seq'::regclass))`)
      .primaryKey()
      .notNull(),
    title: varchar({ length: 250 }).notNull(),
    slug: varchar({ length: 280 }).notNull(),
    shortDescription: varchar("short_description", { length: 500 }),
    description: text(),
    pricePaise: bigint("price_paise", { mode: "number" }).default(0).notNull(),
    status: pathwayStatus().default("DRAFT").notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_pathways_is_active").using("btree", table.isActive.asc().nullsLast()),
    index("idx_pathways_status").using("btree", table.status.asc().nullsLast()),
    unique("uq_pathways_slug").on(table.slug),
    check("chk_pathways_price", sql`price_paise >= 0`),
  ]
);

// ============================================================
// 6. PATHWAY ↔ CATEGORY
// ============================================================

export const pathwayCategories = pgTable(
  "pathway_categories",
  {
    pathwayId: varchar("pathway_id", { length: 50 }).notNull(),
    categoryId: varchar("category_id", { length: 50 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_pathway_categories_category").using(
      "btree",
      table.categoryId.asc().nullsLast()
    ),
    foreignKey({
      columns: [table.pathwayId],
      foreignColumns: [pathways.id],
      name: "fk_pathway_categories_pathway",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.categoryId],
      foreignColumns: [categories.id],
      name: "fk_pathway_categories_category",
    }).onDelete("restrict"),
    primaryKey({
      columns: [table.pathwayId, table.categoryId],
      name: "pathway_categories_pkey",
    }),
  ]
);

// ============================================================
// 7. PATHWAY ↔ COLLEGE
// ============================================================

export const pathwayColleges = pgTable(
  "pathway_colleges",
  {
    pathwayId: varchar("pathway_id", { length: 50 }).notNull(),
    collegeId: varchar("college_id", { length: 50 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_pathway_colleges_college").using(
      "btree",
      table.collegeId.asc().nullsLast()
    ),
    foreignKey({
      columns: [table.pathwayId],
      foreignColumns: [pathways.id],
      name: "fk_pathway_colleges_pathway",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.collegeId],
      foreignColumns: [colleges.id],
      name: "fk_pathway_colleges_college",
    }).onDelete("cascade"),
    primaryKey({
      columns: [table.pathwayId, table.collegeId],
      name: "pathway_colleges_pkey",
    }),
  ]
);

// ============================================================
// 8. COURSES
// ============================================================

export const courses = pgTable(
  "courses",
  {
    id: varchar({ length: 50 })
      .default(sql`('crs_'::text || nextval('courses_id_seq'::regclass))`)
      .primaryKey()
      .notNull(),
    title: varchar({ length: 250 }).notNull(),
    slug: varchar({ length: 280 }).notNull(),
    shortDescription: varchar("short_description", { length: 500 }),
    description: text(),
    pricePaise: bigint("price_paise", { mode: "number" }).default(0).notNull(),
    mrpPaise: bigint("mrp_paise", { mode: "number" }).default(0).notNull(),
    metadata: jsonb("metadata").default(sql`'{}'::jsonb`),
    status: contentStatus().default("DRAFT").notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_courses_is_active").using("btree", table.isActive.asc().nullsLast()),
    index("idx_courses_status").using("btree", table.status.asc().nullsLast()),
    unique("uq_courses_slug").on(table.slug),
    check("chk_courses_price", sql`price_paise >= 0`),
  ]
);

// ============================================================
// 9. PATHWAY ↔ COURSE
// ============================================================

export const pathwayCourses = pgTable(
  "pathway_courses",
  {
    pathwayId: varchar("pathway_id", { length: 50 }).notNull(),
    courseId: varchar("course_id", { length: 50 }).notNull(),
    position: integer().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_pathway_courses_course").using("btree", table.courseId.asc().nullsLast()),
    foreignKey({
      columns: [table.pathwayId],
      foreignColumns: [pathways.id],
      name: "fk_pathway_courses_pathway",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.courseId],
      foreignColumns: [courses.id],
      name: "fk_pathway_courses_course",
    }).onDelete("restrict"),
    primaryKey({
      columns: [table.pathwayId, table.courseId],
      name: "pathway_courses_pkey",
    }),
    unique("uq_pathway_courses_position").on(table.pathwayId, table.position),
    check("chk_pathway_courses_position", sql`"position" > 0`),
  ]
);

// ============================================================
// 10. MODULES
// ============================================================

export const modules = pgTable(
  "modules",
  {
    id: varchar({ length: 50 })
      .default(sql`('mod_'::text || nextval('modules_id_seq'::regclass))`)
      .primaryKey()
      .notNull(),
    title: varchar({ length: 250 }).notNull(),
    slug: varchar({ length: 280 }).notNull(),
    description: text(),
    status: contentStatus().default("DRAFT").notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    unlockAt: timestamp("unlock_at", { withTimezone: true, mode: "string" }),
    lockAt: timestamp("lock_at", { withTimezone: true, mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_modules_is_active").using("btree", table.isActive.asc().nullsLast()),
    index("idx_modules_status").using("btree", table.status.asc().nullsLast()),
    unique("uq_modules_slug").on(table.slug),
  ]
);

// ============================================================
// 11. COURSE ↔ MODULE
// ============================================================

export const courseModules = pgTable(
  "course_modules",
  {
    courseId: varchar("course_id", { length: 50 }).notNull(),
    moduleId: varchar("module_id", { length: 50 }).notNull(),
    position: integer().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_course_modules_module").using("btree", table.moduleId.asc().nullsLast()),
    foreignKey({
      columns: [table.courseId],
      foreignColumns: [courses.id],
      name: "fk_course_modules_course",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.moduleId],
      foreignColumns: [modules.id],
      name: "fk_course_modules_module",
    }).onDelete("restrict"),
    primaryKey({
      columns: [table.courseId, table.moduleId],
      name: "course_modules_pkey",
    }),
    unique("uq_course_modules_position").on(table.courseId, table.position),
    check("chk_course_modules_position", sql`"position" > 0`),
  ]
);

// ============================================================
// 12. LESSONS
// ============================================================

export const lessons = pgTable(
  "lessons",
  {
    id: varchar({ length: 50 })
      .default(sql`('les_'::text || nextval('lessons_id_seq'::regclass))`)
      .primaryKey()
      .notNull(),
    title: varchar({ length: 250 }).notNull(),
    slug: varchar({ length: 280 }).notNull(),
    description: text(),
    content: text(),
    videoUrl: text("video_url"),
    videoProvider: varchar("video_provider", { length: 20 }).default("YOUTUBE").notNull(),
    videoStatus: varchar("video_status", { length: 20 }).default("NONE").notNull(),
    videoHlsPath: text("video_hls_path"),
    videoError: text("video_error"),
    videoUpdatedAt: timestamp("video_updated_at", { withTimezone: true, mode: "string" }),
    durationMinutes: integer("duration_minutes"),
    status: contentStatus().default("DRAFT").notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    unlockAt: timestamp("unlock_at", { withTimezone: true, mode: "string" }),
    lockAt: timestamp("lock_at", { withTimezone: true, mode: "string" }),
    deadlineAt: timestamp("deadline_at", { withTimezone: true, mode: "string" }),
    assignmentAttachment: jsonb("assignment_attachment"),
    lessonResources: jsonb("lesson_resources").default([]).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_lessons_is_active").using("btree", table.isActive.asc().nullsLast()),
    index("idx_lessons_status").using("btree", table.status.asc().nullsLast()),
    unique("uq_lessons_slug").on(table.slug),
    check("chk_lessons_duration", sql`(duration_minutes IS NULL) OR (duration_minutes >= 0)`),
  ]
);

// ============================================================
// 13. MODULE ↔ LESSON
// ============================================================

export const moduleLessons = pgTable(
  "module_lessons",
  {
    moduleId: varchar("module_id", { length: 50 }).notNull(),
    lessonId: varchar("lesson_id", { length: 50 }).notNull(),
    position: integer().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_module_lessons_lesson").using("btree", table.lessonId.asc().nullsLast()),
    foreignKey({
      columns: [table.moduleId],
      foreignColumns: [modules.id],
      name: "fk_module_lessons_module",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.lessonId],
      foreignColumns: [lessons.id],
      name: "fk_module_lessons_lesson",
    }).onDelete("restrict"),
    primaryKey({
      columns: [table.moduleId, table.lessonId],
      name: "module_lessons_pkey",
    }),
    unique("uq_module_lessons_position").on(table.moduleId, table.position),
    check("chk_module_lessons_position", sql`"position" > 0`),
  ]
);

// ============================================================
// 14. ENROLLMENTS & ENTITLEMENTS (Polymorphic)
// ============================================================

export const enrollments = pgTable(
  "enrollments",
  {
    id: varchar({ length: 50 })
      .default(sql`('enr_'::text || nextval('enrollments_id_seq'::regclass))`)
      .primaryKey()
      .notNull(),
    userId: varchar("user_id", { length: 50 }).notNull(),
    pathwayId: varchar("pathway_id", { length: 50 }), // nullable for non-pathway enrollments
    itemType: itemType("item_type").default("PATHWAY").notNull(),
    itemId: varchar("item_id", { length: 100 }),
    orderId: varchar("order_id", { length: 50 }),
    paymentId: varchar("payment_id", { length: 50 }),
    status: enrollmentStatus().default("PENDING").notNull(),
    source: enrollmentSource("source").default("PURCHASE").notNull(),
    metadata: jsonb("metadata").default(sql`'{}'::jsonb`),
    enrolledAt: timestamp("enrolled_at", { withTimezone: true, mode: "string" }),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_enrollments_pathway").using("btree", table.pathwayId.asc().nullsLast()),
    index("idx_enrollments_user").using("btree", table.userId.asc().nullsLast()),
    index("idx_enrollments_user_pathway").on(table.userId, table.pathwayId),
    index("idx_enrollments_item").using("btree", table.itemType.asc().nullsLast(), table.itemId.asc().nullsLast()),
    index("idx_enrollments_order").using("btree", table.orderId.asc().nullsLast()),
    index("idx_enrollments_user_status").using(
      "btree",
      table.userId.asc().nullsLast(),
      table.status.asc().nullsLast()
    ),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "fk_enrollments_user",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.pathwayId],
      foreignColumns: [pathways.id],
      name: "fk_enrollments_pathway",
    }).onDelete("set null"),
  ]
);

// ============================================================
// 15. DYNAMIC OFFERINGS & PRODUCT PRICING CATALOG
// ============================================================

export const offeringsPricing = pgTable(
  "offerings_pricing",
  {
    id: varchar({ length: 50 })
      .default(sql`('prc_'::text || nextval('offerings_pricing_id_seq'::regclass))`)
      .primaryKey()
      .notNull(),
    itemType: itemType("item_type").notNull(),
    itemId: varchar("item_id", { length: 100 }).notNull(),
    title: varchar({ length: 255 }).notNull(),
    description: text(),
    slug: varchar({ length: 220 }),
    pricePaise: bigint("price_paise", { mode: "number" }).default(0).notNull(),
    mrpPaise: bigint("mrp_paise", { mode: "number" }).default(0).notNull(),
    currency: varchar({ length: 3 }).default("INR").notNull(),
    isFree: boolean("is_free").default(false).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    isPublic: boolean("is_public").default(true).notNull(),
    metadata: jsonb("metadata").default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_offerings_pricing_item").using("btree", table.itemType.asc().nullsLast(), table.itemId.asc().nullsLast()),
    index("idx_offerings_pricing_is_active").using("btree", table.isActive.asc().nullsLast()),
    uniqueIndex("uq_offerings_pricing_item").using("btree", table.itemType.asc().nullsLast(), table.itemId.asc().nullsLast()),
  ]
);

// ============================================================
// 15b. PROMO CODES & DISCOUNT COUPONS
// ============================================================

export const coupons = pgTable(
  "coupons",
  {
    id: varchar({ length: 50 })
      .default(sql`('cpn_'::text || nextval('coupons_id_seq'::regclass))`)
      .primaryKey()
      .notNull(),
    code: varchar({ length: 50 }).notNull().unique(),
    description: text(),
    discountType: discountType("discount_type").default("PERCENTAGE").notNull(),
    discountValue: integer("discount_value").notNull(), // percentage (e.g. 50 for 50%) or paise (e.g. 50000 for ₹500)
    maxDiscountPaise: bigint("max_discount_paise", { mode: "number" }),
    minOrderPaise: bigint("min_order_paise", { mode: "number" }).default(0).notNull(),
    maxUses: integer("max_uses"),
    usedCount: integer("used_count").default(0).notNull(),
    applicableItemTypes: jsonb("applicable_item_types").default(sql`'[]'::jsonb`).notNull(),
    applicableItemIds: jsonb("applicable_item_ids").default(sql`'[]'::jsonb`).notNull(),
    validFrom: timestamp("valid_from", { withTimezone: true, mode: "string" }),
    validUntil: timestamp("valid_until", { withTimezone: true, mode: "string" }),
    isActive: boolean("is_active").default(true).notNull(),
    createdById: varchar("created_by_id", { length: 50 }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_coupons_code").using("btree", table.code.asc().nullsLast()),
    index("idx_coupons_is_active").using("btree", table.isActive.asc().nullsLast()),
    foreignKey({
      columns: [table.createdById],
      foreignColumns: [users.id],
      name: "fk_coupons_creator",
    }).onDelete("set null"),
  ]
);

// ============================================================
// 15c. COMMERCIAL ORDERS (Invoicing & Checkout)
// ============================================================

export const orders = pgTable(
  "orders",
  {
    id: varchar({ length: 50 })
      .default(sql`('ord_'::text || nextval('orders_id_seq'::regclass))`)
      .primaryKey()
      .notNull(),
    orderNumber: varchar("order_number", { length: 60 }),
    razorpayOrderId: varchar("razorpay_order_id", { length: 150 }),
    userId: varchar("user_id", { length: 50 }),
    customerName: varchar("customer_name", { length: 150 }),
    customerPhone: varchar("customer_phone", { length: 20 }),
    customerEmail: varchar("customer_email", { length: 255 }),
    subtotalPaise: bigint("subtotal_paise", { mode: "number" }).default(0).notNull(),
    discountPaise: bigint("discount_paise", { mode: "number" }).default(0).notNull(),
    couponCode: varchar("coupon_code", { length: 50 }),
    totalPaise: bigint("total_paise", { mode: "number" }).default(0).notNull(),
    currency: varchar({ length: 3 }).default("INR").notNull(),
    status: orderStatus().default("PENDING").notNull(),
    isPayLater: boolean("is_pay_later").default(false).notNull(),
    dueDate: timestamp("due_date", { withTimezone: true, mode: "string" }),
    notes: text(),
    metadata: jsonb("metadata").default(sql`'{}'::jsonb`),
    paidAt: timestamp("paid_at", { withTimezone: true, mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_orders_user").using("btree", table.userId.asc().nullsLast()),
    index("idx_orders_status").using("btree", table.status.asc().nullsLast()),
    index("idx_orders_number").using("btree", table.orderNumber.asc().nullsLast()),
    index("idx_orders_rzp").using("btree", table.razorpayOrderId.asc().nullsLast()),
    index("idx_orders_phone").using("btree", table.customerPhone.asc().nullsLast()),
    index("idx_orders_created_at").using("btree", table.createdAt.desc().nullsLast()),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "fk_orders_user",
    }).onDelete("set null"),
  ]
);


// ============================================================
// 15d. ORDER LINE ITEMS
// ============================================================

export const orderItems = pgTable(
  "order_items",
  {
    id: varchar({ length: 50 })
      .default(sql`('ord_item_'::text || nextval('order_items_id_seq'::regclass))`)
      .primaryKey()
      .notNull(),
    orderId: varchar("order_id", { length: 50 }).notNull(),
    itemType: itemType("item_type").notNull(),
    itemId: varchar("item_id", { length: 100 }).notNull(),
    itemTitle: varchar("item_title", { length: 255 }).notNull(),
    unitPricePaise: bigint("unit_price_paise", { mode: "number" }).default(0).notNull(),
    quantity: integer().default(1).notNull(),
    totalPricePaise: bigint("total_price_paise", { mode: "number" }).default(0).notNull(),
    metadata: jsonb("metadata").default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_order_items_order").using("btree", table.orderId.asc().nullsLast()),
    index("idx_order_items_item").using("btree", table.itemType.asc().nullsLast(), table.itemId.asc().nullsLast()),
    foreignKey({
      columns: [table.orderId],
      foreignColumns: [orders.id],
      name: "fk_order_items_order",
    }).onDelete("cascade"),
  ]
);

// ============================================================
// 15e. GATEWAY PAYMENTS & TRANSACTIONS
// ============================================================

export const payments = pgTable(
  "payments",
  {
    id: varchar({ length: 50 })
      .default(sql`('pay_'::text || nextval('payments_id_seq'::regclass))`)
      .primaryKey()
      .notNull(),
    userId: varchar("user_id", { length: 50 }).notNull(),
    orderId: varchar("order_id", { length: 50 }),
    enrollmentId: varchar("enrollment_id", { length: 50 }),
    pathwayId: varchar("pathway_id", { length: 50 }), // nullable
    itemType: itemType("item_type").default("PATHWAY"),
    itemId: varchar("item_id", { length: 100 }),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    currency: varchar({ length: 3 }).default("INR").notNull(),
    status: paymentStatus().default("CREATED").notNull(),
    provider: varchar({ length: 50 }).default("RAZORPAY").notNull(),
    providerOrderId: varchar("provider_order_id", { length: 150 }),
    providerPaymentId: varchar("provider_payment_id", { length: 150 }),
    providerSignature: varchar("provider_signature", { length: 500 }),
    failureReason: text("failure_reason"),
    metadata: jsonb("metadata").default(sql`'{}'::jsonb`),
    paidAt: timestamp("paid_at", { withTimezone: true, mode: "string" }),
    refundedAt: timestamp("refunded_at", { withTimezone: true, mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_payments_order").using("btree", table.orderId.asc().nullsLast()),
    index("idx_payments_enrollment").using("btree", table.enrollmentId.asc().nullsLast()),
    index("idx_payments_pathway").using("btree", table.pathwayId.asc().nullsLast()),
    index("idx_payments_item").using("btree", table.itemType.asc().nullsLast(), table.itemId.asc().nullsLast()),
    index("idx_payments_provider_order").using(
      "btree",
      table.providerOrderId.asc().nullsLast()
    ),
    index("idx_payments_provider_payment").using(
      "btree",
      table.providerPaymentId.asc().nullsLast()
    ),
    index("idx_payments_status").using("btree", table.status.asc().nullsLast()),
    index("idx_payments_user").using("btree", table.userId.asc().nullsLast()),
    uniqueIndex("uq_payments_provider_order")
      .using("btree", table.providerOrderId.asc().nullsLast())
      .where(sql`(provider_order_id IS NOT NULL)`),
    uniqueIndex("uq_payments_provider_payment")
      .using("btree", table.providerPaymentId.asc().nullsLast())
      .where(sql`(provider_payment_id IS NOT NULL)`),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "fk_payments_user",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.orderId],
      foreignColumns: [orders.id],
      name: "fk_payments_order",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.enrollmentId],
      foreignColumns: [enrollments.id],
      name: "fk_payments_enrollment",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.pathwayId],
      foreignColumns: [pathways.id],
      name: "fk_payments_pathway",
    }).onDelete("set null"),
    check("chk_payments_amount", sql`amount_paise >= 0`),
    check("chk_payments_currency", sql`(currency)::text = 'INR'::text`),
  ]
);

// ============================================================
// 16. PRESENTATIONS
// ============================================================

export const presentations = pgTable(
  "presentations",
  {
    id: varchar({ length: 50 })
      .default(sql`('pres_'::text || nextval('presentations_id_seq'::regclass))`)
      .primaryKey()
      .notNull(),
    collegeId: varchar("college_id", { length: 50 }),
    collegeName: varchar("college_name", { length: 200 }),
    title: varchar({ length: 255 }).notNull(),
    description: text(),
    theme: varchar({ length: 50 }).default("dark").notNull(),
    slides: jsonb().default(sql`'[]'::jsonb`).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdById: varchar("created_by_id", { length: 50 }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_presentations_is_active").using(
      "btree",
      table.isActive.asc().nullsLast()
    ),
    index("idx_presentations_college").using(
      "btree",
      table.collegeId.asc().nullsLast()
    ),
    foreignKey({
      columns: [table.collegeId],
      foreignColumns: [colleges.id],
      name: "fk_presentations_college",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.createdById],
      foreignColumns: [users.id],
      name: "fk_presentations_created_by",
    }).onDelete("set null"),
  ]
);

// ============================================================
// 17. PRESENTATION SESSIONS
// ============================================================

export const presentationSessions = pgTable(
  "presentation_sessions",
  {
    id: varchar({ length: 50 })
      .default(
        sql`('sess_'::text || nextval('presentation_sessions_id_seq'::regclass))`
      )
      .primaryKey()
      .notNull(),
    presentationId: varchar("presentation_id", { length: 50 }).notNull(),
    collegeId: varchar("college_id", { length: 50 }).notNull(),
    collegeName: varchar("college_name", { length: 200 }),
    sessionCode: varchar("session_code", { length: 20 }).notNull(),
    status: sessionStatus().default("DRAFT").notNull(),
    currentSlideIndex: integer("current_slide_index").default(0).notNull(),
    isQuizActive: boolean("is_quiz_active").default(false).notNull(),
    isAnswerRevealed: boolean("is_answer_revealed").default(false).notNull(),
    isLeaderboardActive: boolean("is_leaderboard_active")
      .default(false)
      .notNull(),
    quizStartedAt: timestamp("quiz_started_at", {
      withTimezone: true,
      mode: "string",
    }),
    quizTimeLimit: integer("quiz_time_limit").default(30).notNull(),
    activeAttendeesCount: integer("active_attendees_count")
      .default(0)
      .notNull(),
    startedAt: timestamp("started_at", {
      withTimezone: true,
      mode: "string",
    }),
    endedAt: timestamp("ended_at", { withTimezone: true, mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_presentation_sessions_code").using(
      "btree",
      table.sessionCode.asc().nullsLast()
    ),
    index("idx_presentation_sessions_status").using(
      "btree",
      table.status.asc().nullsLast()
    ),
    unique("uq_presentation_sessions_code").on(table.sessionCode),
    foreignKey({
      columns: [table.presentationId],
      foreignColumns: [presentations.id],
      name: "fk_sessions_presentation",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.collegeId],
      foreignColumns: [colleges.id],
      name: "fk_sessions_college",
    }).onDelete("cascade"),
  ]
);

// ============================================================
// 18. PRESENTATION LEADS
// ============================================================

export const presentationLeads = pgTable(
  "presentation_leads",
  {
    id: varchar({ length: 50 })
      .default(
        sql`('lead_'::text || nextval('presentation_leads_id_seq'::regclass))`
      )
      .primaryKey()
      .notNull(),
    sessionId: varchar("session_id", { length: 50 }).notNull(),
    collegeId: varchar("college_id", { length: 50 }).notNull(),
    userId: varchar("user_id", { length: 50 }),
    name: varchar({ length: 150 }).notNull(),
    phone: varchar({ length: 20 }).notNull(),
    email: varchar({ length: 255 }),
    branch: varchar({ length: 100 }),
    yearOfStudy: varchar("year_of_study", { length: 50 }),
    totalScore: integer("total_score").default(0).notNull(),
    rank: integer(),
    streak: integer().default(0).notNull(),
    responses: jsonb().default(sql`'{}'::jsonb`).notNull(),
    joinedAt: timestamp("joined_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_presentation_leads_session").using(
      "btree",
      table.sessionId.asc().nullsLast()
    ),
    index("idx_presentation_leads_phone").using(
      "btree",
      table.phone.asc().nullsLast()
    ),
    index("idx_presentation_leads_score").using(
      "btree",
      table.totalScore.desc().nullsLast()
    ),
    foreignKey({
      columns: [table.sessionId],
      foreignColumns: [presentationSessions.id],
      name: "fk_leads_session",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.collegeId],
      foreignColumns: [colleges.id],
      name: "fk_leads_college",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "fk_leads_user",
    }).onDelete("set null"),
  ]
);

// ============================================================
// 12. TEAM & TASK MANAGEMENT TABLES
// ============================================================

export const teamDepartments = pgTable(
  "team_departments",
  {
    id: varchar({ length: 50 })
      .default(
        sql`('dept_'::text || nextval('team_departments_id_seq'::regclass))`
      )
      .primaryKey()
      .notNull(),
    name: varchar({ length: 150 }).notNull(),
    code: varchar({ length: 50 }).notNull().unique(),
    color: varchar({ length: 30 }).default("#6366f1").notNull(),
    description: text(),
    leadId: varchar("lead_id", { length: 50 }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.leadId],
      foreignColumns: [users.id],
      name: "fk_dept_lead",
    }).onDelete("set null"),
  ]
);

export const taskTemplates = pgTable(
  "task_templates",
  {
    id: varchar({ length: 50 })
      .default(
        sql`('tmpl_'::text || nextval('task_templates_id_seq'::regclass))`
      )
      .primaryKey()
      .notNull(),
    title: varchar({ length: 255 }).notNull(),
    departmentId: varchar("department_id", { length: 50 }),
    description: text(),
    defaultChecklist: jsonb("default_checklist")
      .default(sql`'[]'::jsonb`)
      .notNull(),
    guidelinesUrl: text("guidelines_url"),
    estimatedHours: integer("estimated_hours").default(2),
    createdById: varchar("created_by_id", { length: 50 }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.departmentId],
      foreignColumns: [teamDepartments.id],
      name: "fk_template_dept",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.createdById],
      foreignColumns: [users.id],
      name: "fk_template_creator",
    }).onDelete("set null"),
  ]
);

export const projects = pgTable(
  "projects",
  {
    id: varchar({ length: 50 })
      .default(sql`('proj_'::text || nextval('projects_id_seq'::regclass))`)
      .primaryKey()
      .notNull(),
    code: varchar({ length: 50 }).notNull().unique(),
    name: varchar({ length: 255 }).notNull(),
    description: text(),
    departmentId: varchar("department_id", { length: 50 }),
    leadId: varchar("lead_id", { length: 50 }),
    createdById: varchar("created_by_id", { length: 50 }),
    status: projectStatus().default("ACTIVE").notNull(),
    priority: taskPriority().default("MEDIUM").notNull(),
    isHidden: boolean("is_hidden").default(false).notNull(),
    startDate: timestamp("start_date", { withTimezone: true, mode: "string" }),
    targetEndDate: timestamp("target_end_date", { withTimezone: true, mode: "string" }),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "string" }),
    color: varchar({ length: 30 }).default("#6366f1").notNull(),
    icon: varchar({ length: 50 }).default("folder").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_projects_dept").using("btree", table.departmentId.asc().nullsLast()),
    index("idx_projects_status").using("btree", table.status.asc().nullsLast()),
    index("idx_projects_is_hidden").using("btree", table.isHidden.asc().nullsLast()),
    index("idx_projects_lead").using("btree", table.leadId.asc().nullsLast()),
    foreignKey({
      columns: [table.departmentId],
      foreignColumns: [teamDepartments.id],
      name: "fk_projects_dept",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.leadId],
      foreignColumns: [users.id],
      name: "fk_projects_lead",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.createdById],
      foreignColumns: [users.id],
      name: "fk_projects_creator",
    }).onDelete("set null"),
  ]
);

export const subProjects = pgTable(
  "sub_projects",
  {
    id: varchar({ length: 50 })
      .default(sql`('sproj_'::text || nextval('sub_projects_id_seq'::regclass))`)
      .primaryKey()
      .notNull(),
    projectId: varchar("project_id", { length: 50 }).notNull(),
    name: varchar({ length: 255 }).notNull(),
    description: text(),
    leadId: varchar("lead_id", { length: 50 }),
    status: subProjectStatus().default("TODO").notNull(),
    orderIndex: integer("order_index").default(0).notNull(),
    startDate: timestamp("start_date", { withTimezone: true, mode: "string" }),
    targetEndDate: timestamp("target_end_date", { withTimezone: true, mode: "string" }),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_sub_projects_project").using("btree", table.projectId.asc().nullsLast()),
    index("idx_sub_projects_status").using("btree", table.status.asc().nullsLast()),
    foreignKey({
      columns: [table.projectId],
      foreignColumns: [projects.id],
      name: "fk_sub_projects_project",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.leadId],
      foreignColumns: [users.id],
      name: "fk_sub_projects_lead",
    }).onDelete("set null"),
  ]
);

export const tasks = pgTable(
  "tasks",
  {
    id: varchar({ length: 50 })
      .default(sql`('task_'::text || nextval('tasks_id_seq'::regclass))`)
      .primaryKey()
      .notNull(),
    title: varchar({ length: 255 }).notNull(),
    description: text(),
    status: taskStatus().default("TODO").notNull(),
    priority: taskPriority().default("MEDIUM").notNull(),
    projectId: varchar("project_id", { length: 50 }),
    subProjectId: varchar("sub_project_id", { length: 50 }),
    assigneeId: varchar("assignee_id", { length: 50 }),
    reporterId: varchar("reporter_id", { length: 50 }),
    departmentId: varchar("department_id", { length: 50 }),
    templateId: varchar("template_id", { length: 50 }),
    dueDate: timestamp("due_date", { withTimezone: true, mode: "string" }),
    estimatedHours: integer("estimated_hours"),
    submissionProofUrl: text("submission_proof_url"),
    submissionNotes: text("submission_notes"),
    blockedReason: text("blocked_reason"),
    relatedEntityType: varchar("related_entity_type", { length: 50 }), // 'COLLEGE', 'PATHWAY', 'PRESENTATION', etc.
    relatedEntityId: varchar("related_entity_id", { length: 50 }),
    relatedEntityName: varchar("related_entity_name", { length: 255 }),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_tasks_assignee").using("btree", table.assigneeId.asc().nullsLast()),
    index("idx_tasks_status").using("btree", table.status.asc().nullsLast()),
    index("idx_tasks_department").using("btree", table.departmentId.asc().nullsLast()),
    index("idx_tasks_project").using("btree", table.projectId.asc().nullsLast()),
    index("idx_tasks_sub_project").using("btree", table.subProjectId.asc().nullsLast()),
    index("idx_tasks_due_date").using("btree", table.dueDate.asc().nullsLast()),
    foreignKey({
      columns: [table.projectId],
      foreignColumns: [projects.id],
      name: "fk_tasks_project",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.subProjectId],
      foreignColumns: [subProjects.id],
      name: "fk_tasks_sub_project",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.assigneeId],
      foreignColumns: [users.id],
      name: "fk_tasks_assignee",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.reporterId],
      foreignColumns: [users.id],
      name: "fk_tasks_reporter",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.departmentId],
      foreignColumns: [teamDepartments.id],
      name: "fk_tasks_dept",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.templateId],
      foreignColumns: [taskTemplates.id],
      name: "fk_tasks_template",
    }).onDelete("set null"),
  ]
);

export const taskSubtasks = pgTable(
  "task_subtasks",
  {
    id: varchar({ length: 50 })
      .default(
        sql`('stask_'::text || nextval('task_subtasks_id_seq'::regclass))`
      )
      .primaryKey()
      .notNull(),
    taskId: varchar("task_id", { length: 50 }).notNull(),
    title: varchar({ length: 255 }).notNull(),
    isCompleted: boolean("is_completed").default(false).notNull(),
    orderIndex: integer("order_index").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_subtasks_task").using("btree", table.taskId.asc().nullsLast()),
    foreignKey({
      columns: [table.taskId],
      foreignColumns: [tasks.id],
      name: "fk_subtasks_task",
    }).onDelete("cascade"),
  ]
);

export const taskComments = pgTable(
  "task_comments",
  {
    id: varchar({ length: 50 })
      .default(
        sql`('tcomm_'::text || nextval('task_comments_id_seq'::regclass))`
      )
      .primaryKey()
      .notNull(),
    taskId: varchar("task_id", { length: 50 }).notNull(),
    userId: varchar("user_id", { length: 50 }).notNull(),
    content: text().notNull(),
    activityType: taskActivityType("activity_type").default("COMMENT").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_comments_task").using("btree", table.taskId.asc().nullsLast()),
    foreignKey({
      columns: [table.taskId],
      foreignColumns: [tasks.id],
      name: "fk_comments_task",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "fk_comments_user",
    }).onDelete("cascade"),
  ]
);

export const dailyEodLogs = pgTable(
  "daily_eod_logs",
  {
    id: varchar({ length: 50 })
      .default(
        sql`('eod_'::text || nextval('daily_eod_logs_id_seq'::regclass))`
      )
      .primaryKey()
      .notNull(),
    userId: varchar("user_id", { length: 50 }).notNull(),
    logDate: varchar("log_date", { length: 10 }).notNull(), // 'YYYY-MM-DD'
    completedSummary: text("completed_summary").notNull(),
    planTomorrow: text("plan_tomorrow").notNull(),
    blockers: text("blockers"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_eod_user").using("btree", table.userId.asc().nullsLast()),
    index("idx_eod_date").using("btree", table.logDate.asc().nullsLast()),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "fk_eod_user",
    }).onDelete("cascade"),
  ]
);

// ============================================================
// IAPT NAIN REGISTRATIONS
// ============================================================

export const iaptNainRegistrations = pgTable(
  "iapt_nain_registrations",
  {
    id: varchar({ length: 50 })
      .default(
        sql`('nain_'::text || nextval('iapt_nain_registrations_id_seq'::regclass))`
      )
      .primaryKey()
      .notNull(),
    userId: varchar("user_id", { length: 50 }).notNull(),
    name: varchar("name", { length: 150 }).notNull(),
    phone: varchar("phone", { length: 20 }).notNull(),
    category: varchar("category", { length: 100 }).notNull(),
    institution: varchar("institution", { length: 255 }).notNull(),
    cityState: varchar("city_state", { length: 150 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("uq_iapt_nain_user_id").on(table.userId),
    index("idx_iapt_nain_phone").using("btree", table.phone.asc().nullsLast()),
    index("idx_iapt_nain_institution").using("btree", table.institution.asc().nullsLast()),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "fk_iapt_nain_user",
    }).onDelete("cascade"),
  ]
);

// ============================================================
// 19. CRM LEADS
// ============================================================

export const leads = pgTable(
  "leads",
  {
    id: varchar({ length: 50 })
      .default(sql`('lead_'::text || nextval('leads_id_seq'::regclass))`)
      .primaryKey()
      .notNull(),
    name: varchar({ length: 150 }).notNull(),
    phone: varchar({ length: 20 }).notNull(),
    email: varchar({ length: 255 }),
    userId: varchar("user_id", { length: 50 }),
    collegeId: varchar("college_id", { length: 50 }),
    collegeName: varchar("college_name", { length: 200 }),
    branch: varchar({ length: 100 }),
    yearOfStudy: varchar("year_of_study", { length: 50 }),
    assignedToUserId: varchar("assigned_to_user_id", { length: 50 }),
    quality: leadQuality().default("WARM").notNull(),
    status: leadStatus().default("NEW").notNull(),
    source: leadSource().default("COLLEGE_DRIVE").notNull(),
    sourceDetails: jsonb("source_details").default(sql`'{}'::jsonb`).notNull(),
    callCount: integer("call_count").default(0).notNull(),
    lastCallAt: timestamp("last_call_at", { withTimezone: true, mode: "string" }),
    nextCallAt: timestamp("next_call_at", { withTimezone: true, mode: "string" }),
    convertedAt: timestamp("converted_at", { withTimezone: true, mode: "string" }),
    conversionValuePaise: bigint("conversion_value_paise", { mode: "number" }).default(0).notNull(),
    subStatus: varchar("sub_status", { length: 100 }),
    notes: text(),
    tags: jsonb().default(sql`'[]'::jsonb`).notNull(),
    createdById: varchar("created_by_id", { length: 50 }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_leads_phone").using("btree", table.phone.asc().nullsLast()),
    index("idx_leads_user").using("btree", table.userId.asc().nullsLast()),
    index("idx_leads_college").using("btree", table.collegeId.asc().nullsLast()),
    index("idx_leads_branch").using("btree", table.branch.asc().nullsLast()),
    index("idx_leads_assigned_to").using("btree", table.assignedToUserId.asc().nullsLast()),
    index("idx_leads_quality").using("btree", table.quality.asc().nullsLast()),
    index("idx_leads_status").using("btree", table.status.asc().nullsLast()),
    index("idx_leads_sub_status").using("btree", table.subStatus.asc().nullsLast()),
    index("idx_leads_next_call").using("btree", table.nextCallAt.asc().nullsLast()),
    index("idx_leads_created_at").using("btree", table.createdAt.desc().nullsLast()),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "fk_leads_user_account",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.collegeId],
      foreignColumns: [colleges.id],
      name: "fk_leads_college_ref",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.assignedToUserId],
      foreignColumns: [users.id],
      name: "fk_leads_assigned_user",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.createdById],
      foreignColumns: [users.id],
      name: "fk_leads_creator_user",
    }).onDelete("set null"),
  ]
);

// ============================================================
// 20. LEAD CALL LOGS & NOTES
// ============================================================

export const leadCallLogs = pgTable(
  "lead_call_logs",
  {
    id: varchar({ length: 50 })
      .default(sql`('clog_'::text || nextval('lead_call_logs_id_seq'::regclass))`)
      .primaryKey()
      .notNull(),
    leadId: varchar("lead_id", { length: 50 }).notNull(),
    callerUserId: varchar("caller_user_id", { length: 50 }).notNull(),
    callerName: varchar("caller_name", { length: 150 }).notNull(),
    callDurationSeconds: integer("call_duration_seconds").default(0).notNull(),
    outcome: leadCallOutcome().notNull(),
    subStatus: varchar("sub_status", { length: 100 }),
    notes: text().notNull(),
    previousQuality: leadQuality("previous_quality"),
    newQuality: leadQuality("new_quality"),
    previousStatus: leadStatus("previous_status"),
    newStatus: leadStatus("new_status"),
    scheduledNextCallAt: timestamp("scheduled_next_call_at", { withTimezone: true, mode: "string" }),
    recordingUrl: text("recording_url"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_call_logs_lead").using("btree", table.leadId.asc().nullsLast()),
    index("idx_call_logs_caller").using("btree", table.callerUserId.asc().nullsLast()),
    index("idx_call_logs_created_at").using("btree", table.createdAt.desc().nullsLast()),
    foreignKey({
      columns: [table.leadId],
      foreignColumns: [leads.id],
      name: "fk_call_logs_lead",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.callerUserId],
      foreignColumns: [users.id],
      name: "fk_call_logs_caller",
    }).onDelete("cascade"),
  ]
);

// ============================================================
// SURVEYS & RESPONSES
// ============================================================

export const forms = pgTable(
  "forms",
  {
    id: varchar({ length: 50 }).primaryKey().notNull(),
    slug: varchar({ length: 100 }).unique().notNull(),
    title: varchar({ length: 255 }).notNull(),
    description: text("description"),
    schema: jsonb("schema").default(sql`'{}'::jsonb`).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    metadata: jsonb("metadata").default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("idx_forms_slug").on(table.slug),
  ]
);

export const formResponses = pgTable(
  "form_responses",
  {
    id: varchar({ length: 50 }).primaryKey().notNull(),
    formId: varchar("form_id", { length: 50 }).notNull(),
    userId: varchar("user_id", { length: 50 }),
    leadId: varchar("lead_id", { length: 50 }),
    name: varchar({ length: 255 }),
    phone: varchar({ length: 50 }),
    email: varchar({ length: 255 }),
    collegeName: varchar("college_name", { length: 255 }),
    collegeId: varchar("college_id", { length: 50 }),
    stream: varchar({ length: 100 }),
    yearOfStudy: varchar("year_of_study", { length: 50 }),
    answers: jsonb("answers").default(sql`'{}'::jsonb`).notNull(),
    metadata: jsonb("metadata").default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_form_responses_form").on(table.formId),
    index("idx_form_responses_user").on(table.userId),
    index("idx_form_responses_lead").on(table.leadId),
    index("idx_form_responses_phone").on(table.phone),
    index("idx_form_responses_college").on(table.collegeName),
    index("idx_form_responses_stream").on(table.stream),
    foreignKey({
      columns: [table.formId],
      foreignColumns: [forms.id],
      name: "fk_form_responses_form",
    }).onDelete("cascade"),
  ]
);

// ============================================================
// LMS PROGRESS & SUBMISSIONS
// ============================================================

export const lessonProgress = pgTable(
  "lesson_progress",
  {
    id: varchar({ length: 50 }).primaryKey().notNull(),
    userId: varchar("user_id", { length: 50 }).notNull(),
    lessonId: varchar("lesson_id", { length: 50 }).notNull(),
    pathwayId: varchar("pathway_id", { length: 50 }),
    isCompleted: boolean("is_completed").default(true).notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "string" }),
    metadata: jsonb("metadata").default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_lesson_progress_user").on(table.userId),
    index("idx_lesson_progress_lesson").on(table.lessonId),
    index("idx_lesson_progress_pathway").on(table.pathwayId),
    index("idx_lesson_progress_user_pathway").on(table.userId, table.pathwayId),
    unique("uq_lesson_progress_user_lesson").on(table.userId, table.lessonId),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "fk_lesson_progress_user",
    }).onDelete("cascade"),
  ]
);

export const submissions = pgTable(
  "submissions",
  {
    id: varchar({ length: 50 }).primaryKey().notNull(),
    userId: varchar("user_id", { length: 50 }).notNull(),
    lessonId: varchar("lesson_id", { length: 50 }).notNull(),
    assignmentId: varchar("assignment_id", { length: 50 }),
    pathwayId: varchar("pathway_id", { length: 50 }),
    mentorId: varchar("mentor_id", { length: 50 }),
    type: varchar({ length: 50 }).default("assignment").notNull(), // "assignment" | "quiz" | "coding_test" | "subjective_test" | "video_test" | "project"
    title: varchar({ length: 255 }),
    submissionUrl: text("submission_url"),
    submissionText: text("submission_text"),
    codeSnippet: text("code_snippet"),
    videoUrl: text("video_url"),
    score: integer(),
    maxScore: integer("max_score").default(100),
    status: varchar({ length: 50 }).default("SUBMITTED").notNull(), // "DRAFT" | "SUBMITTED" | "UNDER_REVIEW" | "GRADED" | "RESUBMIT_REQUESTED"
    mentorFeedback: text("mentor_feedback"),
    evaluatedAt: timestamp("evaluated_at", { withTimezone: true, mode: "string" }),
    metadata: jsonb("metadata").default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_submissions_user").on(table.userId),
    index("idx_submissions_lesson").on(table.lessonId),
    index("idx_submissions_assignment").on(table.assignmentId),
    index("idx_submissions_mentor").on(table.mentorId),
    index("idx_submissions_pathway").on(table.pathwayId),
    index("idx_submissions_user_pathway").on(table.userId, table.pathwayId),
    index("idx_submissions_created_at").on(table.createdAt),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "fk_submissions_user",
    }).onDelete("cascade"),
  ]
);

// ============================================================
// PROGRAM MANAGERS & MENTORS
// ============================================================

export const programManagers = pgTable(
  "program_managers",
  {
    id: varchar({ length: 50 }).primaryKey().notNull(),
    userId: varchar("user_id", { length: 50 }).notNull(),
    collegeId: varchar("college_id", { length: 50 }),
    department: varchar({ length: 150 }),
    isActive: boolean("is_active").default(true).notNull(),
    metadata: jsonb("metadata").default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_pm_user").on(table.userId),
    index("idx_pm_college").on(table.collegeId),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "fk_pm_user",
    }).onDelete("cascade"),
  ]
);

export const mentors = pgTable(
  "mentors",
  {
    id: varchar({ length: 50 }).primaryKey().notNull(),
    userId: varchar("user_id", { length: 50 }).notNull(),
    specialization: varchar({ length: 255 }),
    bio: text(),
    officeHours: varchar("office_hours", { length: 255 }),
    isActive: boolean("is_active").default(true).notNull(),
    metadata: jsonb("metadata").default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_mentors_user").on(table.userId),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "fk_mentors_user",
    }).onDelete("cascade"),
  ]
);

export const mentorMentees = pgTable(
  "mentor_mentees",
  {
    id: varchar({ length: 50 }).primaryKey().notNull(),
    mentorId: varchar("mentor_id", { length: 50 }).notNull(),
    menteeId: varchar("mentee_id", { length: 50 }).notNull(),
    courseId: varchar("course_id", { length: 50 }),
    pathwayId: varchar("pathway_id", { length: 50 }),
    status: varchar({ length: 50 }).default("ACTIVE").notNull(),
    metadata: jsonb("metadata").default(sql`'{}'::jsonb`),
    assignedAt: timestamp("assigned_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_mentor_mentees_mentor").on(table.mentorId),
    index("idx_mentor_mentees_mentee").on(table.menteeId),
  ]
);

// ============================================================
// COURSE ASSIGNMENTS & TESTS (PRACTICE VS TEST)
// ============================================================

export const courseAssignments = pgTable(
  "course_assignments",
  {
    id: varchar({ length: 50 }).primaryKey().notNull(),
    courseId: varchar("course_id", { length: 50 }),
    moduleId: varchar("module_id", { length: 50 }),
    title: varchar({ length: 250 }).notNull(),
    slug: varchar({ length: 280 }).notNull(),
    description: text(),
    category: assignmentCategory().default("PRACTICE").notNull(), // PRACTICE | TEST
    type: assignmentType().default("MCQ").notNull(), // MCQ | CODING_TEST | SUBJECTIVE_TEST | VIDEO_TEST | PROJECT
    config: jsonb("config").default(sql`'{}'::jsonb`), // testCases, starterCode, mcqOptions, rubrics, videoDurationLimitSec
    maxScore: integer("max_score").default(100).notNull(),
    position: integer().default(1).notNull(),
    status: contentStatus().default("PUBLISHED").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_course_assignments_course").on(table.courseId),
    index("idx_course_assignments_module").on(table.moduleId),
    index("idx_course_assignments_category").on(table.category),
  ]
);

export const notes = pgTable(
  "notes",
  {
    id: varchar({ length: 50 }).primaryKey().notNull(),
    userId: varchar("user_id", { length: 50 }).notNull(),
    lessonId: varchar("lesson_id", { length: 50 }).notNull(),
    pathwayId: varchar("pathway_id", { length: 50 }),
    lessonTitle: varchar("lesson_title", { length: 255 }),
    content: text().notNull(),
    metadata: jsonb("metadata").default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_notes_user").on(table.userId),
    index("idx_notes_lesson").on(table.lessonId),
    index("idx_notes_pathway").on(table.pathwayId),
    unique("uq_notes_user_lesson").on(table.userId, table.lessonId),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "fk_notes_user",
    }).onDelete("cascade"),
  ]
);

export const calendarEvents = pgTable(
  "calendar_events",
  {
    id: varchar({ length: 50 }).primaryKey().notNull(),
    title: varchar("title", { length: 255 }).notNull(),
    description: text("description"),
    eventType: varchar("event_type", { length: 50 }).notNull().default("GENERAL"), // 'MILESTONE', 'LIVE_CLASS', 'DEADLINE', 'VIVA_1ON1', 'GENERAL'
    startTime: timestamp("start_time", { withTimezone: true, mode: "string" }).notNull(),
    endTime: timestamp("end_time", { withTimezone: true, mode: "string" }).notNull(),
    scope: varchar("scope", { length: 50 }).notNull().default("GLOBAL"), // 'GLOBAL', 'COURSE', 'COHORT', 'STUDENT'
    courseId: varchar("course_id", { length: 255 }),
    lessonId: varchar("lesson_id", { length: 255 }),
    mentorId: varchar("mentor_id", { length: 255 }),
    studentId: varchar("student_id", { length: 255 }),
    meetUrl: varchar("meet_url", { length: 500 }),
    colorScheme: varchar("color_scheme", { length: 50 }).default("blue"), // 'blue', 'purple', 'green', 'amber', 'rose', 'slate'
    createdBy: varchar("created_by", { length: 255 }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_calendar_events_start").on(table.startTime),
    index("idx_calendar_events_scope").on(table.scope),
    index("idx_calendar_events_course").on(table.courseId),
    index("idx_calendar_events_student").on(table.studentId),
  ]
);

export const ssoCodes = pgTable(
  "sso_codes",
  {
    id: varchar("id", { length: 50 }).primaryKey().notNull(),
    codeHash: varchar("code_hash", { length: 64 }).notNull(),
    userId: varchar("user_id", { length: 50 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "string" }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true, mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("uq_sso_codes_code_hash").on(table.codeHash),
    index("idx_sso_codes_code_hash").on(table.codeHash),
    index("idx_sso_codes_user_id").on(table.userId),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "fk_sso_codes_user",
    }).onDelete("cascade"),
  ]
);

// ============================================================
// SELECT TYPES (read from DB)
// ============================================================

export type User = InferSelectModel<typeof users>;
export type SsoCode = InferSelectModel<typeof ssoCodes>;
export type CalendarEvent = InferSelectModel<typeof calendarEvents>;
export type OtpVerification = InferSelectModel<typeof otpVerifications>;
export type College = InferSelectModel<typeof colleges>;
export type Branch = InferSelectModel<typeof branches>;
export type Category = InferSelectModel<typeof categories>;
export type Pathway = InferSelectModel<typeof pathways>;
export type PathwayCategory = InferSelectModel<typeof pathwayCategories>;
export type PathwayCollege = InferSelectModel<typeof pathwayColleges>;
export type Course = InferSelectModel<typeof courses>;
export type PathwayCourse = InferSelectModel<typeof pathwayCourses>;
export type Module = InferSelectModel<typeof modules>;
export type CourseModule = InferSelectModel<typeof courseModules>;
export type Lesson = InferSelectModel<typeof lessons>;
export type ModuleLesson = InferSelectModel<typeof moduleLessons>;
export type Enrollment = InferSelectModel<typeof enrollments>;
export type LessonProgress = InferSelectModel<typeof lessonProgress>;
export type Submission = InferSelectModel<typeof submissions>;

export const assignmentSubmissions = pgTable(
  "lesson_assignment_submissions",
  {
    id: varchar({ length: 50 }).primaryKey().notNull(),
    studentId: varchar("student_id", { length: 50 }).notNull(),
    assignmentId: varchar("assignment_id", { length: 50 }).notNull(),
    text: text("text"),
    attemptCount: integer("attempt_count").default(1).notNull(),
    files: jsonb("files").default(sql`'[]'::jsonb`).notNull(),
    links: jsonb("links").default(sql`'[]'::jsonb`).notNull(),
    reviewStatus: varchar("review_status", { length: 20 }).default("NOT_REVIEWED").notNull(),
    adminComment: text("admin_comment"),
    reviewedBy: varchar("reviewed_by", { length: 50 }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true, mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("uq_assignment_submissions_student_assignment").on(table.studentId, table.assignmentId),
    index("idx_assignment_submissions_assignment").on(table.assignmentId),
    index("idx_assignment_submissions_student").on(table.studentId),
    index("idx_assignment_submissions_status").on(table.reviewStatus),
    foreignKey({
      columns: [table.studentId],
      foreignColumns: [users.id],
      name: "fk_assignment_submissions_student",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.assignmentId],
      foreignColumns: [lessons.id],
      name: "fk_assignment_submissions_assignment",
    }).onDelete("cascade"),
  ]
);

export type AssignmentSubmission = InferSelectModel<typeof assignmentSubmissions>;
export type NewAssignmentSubmission = InferInsertModel<typeof assignmentSubmissions>;

export const liveAttendanceSessions = pgTable(
  "live_attendance_sessions",
  {
    id: varchar({ length: 50 }).primaryKey().notNull(),
    pathwayId: varchar("pathway_id", { length: 50 }).notNull(),
    title: varchar({ length: 255 }).notNull(),
    meetingCode: varchar("meeting_code", { length: 120 }),
    sessionDate: timestamp("session_date", { withTimezone: true, mode: "string" }).notNull(),
    durationSeconds: integer("duration_seconds").default(0).notNull(),
    sourceFileName: varchar("source_file_name", { length: 255 }),
    sourceFormat: varchar("source_format", { length: 20 }).default("CSV").notNull(),
    totalParticipantsRaw: integer("total_participants_raw").default(0).notNull(),
    matchedCount: integer("matched_count").default(0).notNull(),
    unmatchedCount: integer("unmatched_count").default(0).notNull(),
    uploadedBy: varchar("uploaded_by", { length: 50 }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_live_attendance_sessions_pathway").using("btree", table.pathwayId.asc().nullsLast()),
    index("idx_live_attendance_sessions_date").using("btree", table.sessionDate.desc().nullsLast()),
  ]
);

export const liveAttendanceRecords = pgTable(
  "live_attendance_records",
  {
    id: varchar({ length: 50 }).primaryKey().notNull(),
    sessionId: varchar("session_id", { length: 50 }).notNull(),
    pathwayId: varchar("pathway_id", { length: 50 }).notNull(),
    studentId: varchar("student_id", { length: 50 }).notNull(),
    rawName: varchar("raw_name", { length: 255 }),
    cleanedName: varchar("cleaned_name", { length: 255 }),
    status: varchar({ length: 20 }).default("PRESENT").notNull(),
    firstSeenAt: varchar("first_seen_at", { length: 64 }),
    attendedDurationSeconds: integer("attended_duration_seconds").default(0).notNull(),
    attendedPercentage: integer("attended_percentage").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("uq_live_attendance_session_student").using(
      "btree",
      table.sessionId.asc().nullsLast(),
      table.studentId.asc().nullsLast()
    ),
    index("idx_live_attendance_records_student").using("btree", table.studentId.asc().nullsLast()),
    index("idx_live_attendance_records_pathway").using("btree", table.pathwayId.asc().nullsLast()),
    foreignKey({
      columns: [table.sessionId],
      foreignColumns: [liveAttendanceSessions.id],
      name: "fk_live_attendance_records_session",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.studentId],
      foreignColumns: [users.id],
      name: "fk_live_attendance_records_student",
    }).onDelete("cascade"),
  ]
);

export type LiveAttendanceSession = InferSelectModel<typeof liveAttendanceSessions>;
export type NewLiveAttendanceSession = InferInsertModel<typeof liveAttendanceSessions>;
export type LiveAttendanceRecord = InferSelectModel<typeof liveAttendanceRecords>;
export type NewLiveAttendanceRecord = InferInsertModel<typeof liveAttendanceRecords>;

export const smartboardNotes = pgTable(
  "smartboard_notes",
  {
    id: varchar({ length: 64 }).primaryKey().notNull(),
    studentId: varchar("student_id", { length: 50 }).notNull(),
    topicId: varchar("topic_id", { length: 120 }),
    title: varchar({ length: 255 }).notNull(),
    subject: varchar({ length: 120 }),
    diagramSpec: jsonb("diagram_spec").default(sql`'{}'::jsonb`).notNull(),
    steps: jsonb("steps").default(sql`'[]'::jsonb`).notNull(),
    tip: text(),
    summary: text(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_smartboard_notes_student").using("btree", table.studentId.asc().nullsLast()),
    foreignKey({
      columns: [table.studentId],
      foreignColumns: [users.id],
      name: "fk_smartboard_notes_student",
    }).onDelete("cascade"),
  ]
);

export type SmartboardNote = InferSelectModel<typeof smartboardNotes>;
export type NewSmartboardNote = InferInsertModel<typeof smartboardNotes>;
export type Note = InferSelectModel<typeof notes>;
export type ProgramManager = InferSelectModel<typeof programManagers>;
export type Mentor = InferSelectModel<typeof mentors>;
export type MentorMentee = InferSelectModel<typeof mentorMentees>;
export type CourseAssignment = InferSelectModel<typeof courseAssignments>;
export type Payment = InferSelectModel<typeof payments>;
export type Order = InferSelectModel<typeof orders>;
export type OrderItem = InferSelectModel<typeof orderItems>;
export type OfferingPricing = InferSelectModel<typeof offeringsPricing>;
export type Coupon = InferSelectModel<typeof coupons>;
export type Presentation = InferSelectModel<typeof presentations>;
export type PresentationSession = InferSelectModel<typeof presentationSessions> & { totalAttendeesCount?: number };
export type PresentationLead = InferSelectModel<typeof presentationLeads>;
export type TeamDepartment = InferSelectModel<typeof teamDepartments>;
export type Project = InferSelectModel<typeof projects>;
export type SubProject = InferSelectModel<typeof subProjects>;
export type TaskTemplate = InferSelectModel<typeof taskTemplates>;
export type Task = InferSelectModel<typeof tasks>;
export type TaskSubtask = InferSelectModel<typeof taskSubtasks>;
export type TaskComment = InferSelectModel<typeof taskComments>;
export type DailyEodLog = InferSelectModel<typeof dailyEodLogs>;
export type IaptNainRegistration = InferSelectModel<typeof iaptNainRegistrations>;
export type Lead = InferSelectModel<typeof leads>;
export type LeadCallLog = InferSelectModel<typeof leadCallLogs>;
export type Form = InferSelectModel<typeof forms>;
export type FormResponse = InferSelectModel<typeof formResponses>;

// ============================================================
// INSERT TYPES (write to DB)
// ============================================================

export type NewUser = InferInsertModel<typeof users>;
export type NewSsoCode = InferInsertModel<typeof ssoCodes>;
export type NewOtpVerification = InferInsertModel<typeof otpVerifications>;
export type NewCollege = InferInsertModel<typeof colleges>;
export type NewBranch = InferInsertModel<typeof branches>;
export type NewCategory = InferInsertModel<typeof categories>;
export type NewPathway = InferInsertModel<typeof pathways>;
export type NewPathwayCategory = InferInsertModel<typeof pathwayCategories>;
export type NewPathwayCollege = InferInsertModel<typeof pathwayColleges>;
export type NewCourse = InferInsertModel<typeof courses>;
export type NewPathwayCourse = InferInsertModel<typeof pathwayCourses>;
export type NewModule = InferInsertModel<typeof modules>;
export type NewCourseModule = InferInsertModel<typeof courseModules>;
export type NewLesson = InferInsertModel<typeof lessons>;
export type NewModuleLesson = InferInsertModel<typeof moduleLessons>;
export type NewEnrollment = InferInsertModel<typeof enrollments>;
export type NewLessonProgress = InferInsertModel<typeof lessonProgress>;
export type NewSubmission = InferInsertModel<typeof submissions>;
export type NewNote = InferInsertModel<typeof notes>;
export type NewCalendarEvent = InferInsertModel<typeof calendarEvents>;
export type NewProgramManager = InferInsertModel<typeof programManagers>;
export type NewMentor = InferInsertModel<typeof mentors>;
export type NewMentorMentee = InferInsertModel<typeof mentorMentees>;
export type NewCourseAssignment = InferInsertModel<typeof courseAssignments>;
export type NewPayment = InferInsertModel<typeof payments>;
export type NewOrder = InferInsertModel<typeof orders>;
export type NewOrderItem = InferInsertModel<typeof orderItems>;
export type NewOfferingPricing = InferInsertModel<typeof offeringsPricing>;
export type NewCoupon = InferInsertModel<typeof coupons>;
export type NewPresentation = InferInsertModel<typeof presentations>;
export type NewPresentationSession = InferInsertModel<typeof presentationSessions>;
export type NewPresentationLead = InferInsertModel<typeof presentationLeads>;
export type NewTeamDepartment = InferInsertModel<typeof teamDepartments>;
export type NewProject = InferInsertModel<typeof projects>;
export type NewSubProject = InferInsertModel<typeof subProjects>;
export type NewTaskTemplate = InferInsertModel<typeof taskTemplates>;
export type NewTask = InferInsertModel<typeof tasks>;
export type NewTaskSubtask = InferInsertModel<typeof taskSubtasks>;
export type NewTaskComment = InferInsertModel<typeof taskComments>;
export type NewDailyEodLog = InferInsertModel<typeof dailyEodLogs>;
export type NewIaptNainRegistration = InferInsertModel<typeof iaptNainRegistrations>;
export type NewLead = InferInsertModel<typeof leads>;
export type NewLeadCallLog = InferInsertModel<typeof leadCallLogs>;
export type NewForm = InferInsertModel<typeof forms>;
export type NewFormResponse = InferInsertModel<typeof formResponses>;

// ============================================================
// 36. LESSON TRANSCRIPTS & AI GENERATIONS
// ============================================================

export const lessonTranscripts = pgTable(
  "lesson_transcripts",
  {
    id: varchar({ length: 64 }).primaryKey().notNull(),
    lessonId: varchar("lesson_id", { length: 50 }).notNull(),
    version: integer().notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    sourceFormat: varchar("source_format", { length: 16 }).notNull(),
    language: varchar({ length: 16 }).default("en").notNull(),
    rawText: text("raw_text").notNull(),
    normalizedText: text("normalized_text").notNull(),
    segments: jsonb().default([]).notNull(),
    contentHash: varchar("content_hash", { length: 64 }).notNull(),
    tokenEstimate: integer("token_estimate").notNull(),
    wordCount: integer("word_count").default(0).notNull(),
    processedChunks: jsonb("processed_chunks"),
    processingStatus: varchar("processing_status", { length: 24 }).default("PENDING").notNull(),
    processingError: text("processing_error"),
    processedAt: timestamp("processed_at", { withTimezone: true, mode: "string" }),
    createdBy: varchar("created_by", { length: 64 }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_lesson_transcripts_lesson").using("btree", table.lessonId.asc().nullsLast()),
    index("idx_lesson_transcripts_hash").using("btree", table.contentHash.asc().nullsLast()),
    unique("uq_lesson_transcripts_lesson_version").on(table.lessonId, table.version),
    foreignKey({
      columns: [table.lessonId],
      foreignColumns: [lessons.id],
      name: "fk_lesson_transcripts_lesson",
    }).onDelete("cascade"),
  ]
);

export const lessonAiGenerations = pgTable(
  "lesson_ai_generations",
  {
    id: varchar({ length: 64 }).primaryKey().notNull(),
    lessonId: varchar("lesson_id", { length: 50 }).notNull(),
    transcriptId: varchar("transcript_id", { length: 64 }).notNull(),
    contentHash: varchar("content_hash", { length: 64 }).notNull(),
    generationType: varchar("generation_type", { length: 32 }).notNull(),
    status: varchar({ length: 24 }).default("QUEUED").notNull(),
    provider: varchar({ length: 32 }),
    model: varchar({ length: 100 }),
    promptVersion: varchar("prompt_version", { length: 32 }).notNull(),
    params: jsonb().default({}).notNull(),
    paramsHash: varchar("params_hash", { length: 64 }).notNull(),
    outputJson: jsonb("output_json"),
    editedJson: jsonb("edited_json"),
    tokenUsage: jsonb("token_usage"),
    errorMessage: text("error_message"),
    publishedLessonId: varchar("published_lesson_id", { length: 50 }),
    allowStudentDownload: boolean("allow_student_download").default(false).notNull(),
    publishedBy: varchar("published_by", { length: 64 }),
    publishedAt: timestamp("published_at", { withTimezone: true, mode: "string" }),
    deadlineAt: timestamp("deadline_at", { withTimezone: true, mode: "string" }),
    updatedBy: varchar("updated_by", { length: 64 }),
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "string" }),
    createdBy: varchar("created_by", { length: 64 }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_lesson_ai_gen_lesson").using("btree", table.lessonId.asc().nullsLast()),
    index("idx_lesson_ai_gen_cache").using(
      "btree",
      table.contentHash.asc().nullsLast(),
      table.generationType.asc().nullsLast(),
      table.promptVersion.asc().nullsLast(),
      table.model.asc().nullsLast(),
      table.paramsHash.asc().nullsLast()
    ),
    index("idx_lesson_ai_gen_created_at").using("btree", table.createdAt.asc().nullsLast()),
    foreignKey({
      columns: [table.lessonId],
      foreignColumns: [lessons.id],
      name: "fk_lesson_ai_gen_lesson",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.transcriptId],
      foreignColumns: [lessonTranscripts.id],
      name: "fk_lesson_ai_gen_transcript",
    }).onDelete("cascade"),
  ]
);

export const lessonAiAuditLogs = pgTable(
  "lesson_ai_audit_logs",
  {
    id: varchar({ length: 64 }).primaryKey().notNull(),
    lessonId: varchar("lesson_id", { length: 50 }).notNull(),
    generationId: varchar("generation_id", { length: 64 }),
    generationType: varchar("generation_type", { length: 32 }).notNull(),
    action: varchar({ length: 24 }).notNull(),
    actorId: varchar("actor_id", { length: 64 }),
    metadata: jsonb().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_lesson_ai_audit_lesson").using("btree", table.lessonId.asc().nullsLast()),
    index("idx_lesson_ai_audit_gen").using("btree", table.generationId.asc().nullsLast()),
  ]
);

export const authAuditLogs = pgTable(
  "auth_audit_logs",
  {
    id: varchar({ length: 64 }).primaryKey().notNull(),
    actorUserId: varchar("actor_user_id", { length: 50 }),
    targetUserId: varchar("target_user_id", { length: 50 }),
    action: varchar({ length: 64 }).notNull(),
    ip: varchar({ length: 64 }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_auth_audit_target").using("btree", table.targetUserId.asc().nullsLast()),
    index("idx_auth_audit_created").using("btree", table.createdAt.asc().nullsLast()),
  ]
);

export const notifications = pgTable(
  "notifications",
  {
    id: varchar({ length: 64 }).primaryKey().notNull(),
    userId: varchar("user_id", { length: 50 }).notNull(),
    lessonId: varchar("lesson_id", { length: 50 }),
    courseId: varchar("course_id", { length: 50 }),
    type: varchar({ length: 40 }).default("DEADLINE_REMINDER").notNull(),
    milestone: varchar({ length: 24 }).notNull(),
    title: varchar({ length: 200 }).notNull(),
    message: text().notNull(),
    isRead: boolean("is_read").default(false).notNull(),
    readAt: timestamp("read_at", { withTimezone: true, mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("uq_notifications_user_lesson_milestone").on(
      table.userId,
      table.lessonId,
      table.milestone
    ),
    index("idx_notifications_user_read_created").on(
      table.userId,
      table.isRead,
      table.createdAt
    ),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "fk_notifications_user",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.lessonId],
      foreignColumns: [lessons.id],
      name: "fk_notifications_lesson",
    }).onDelete("cascade"),
  ]
);

export const certificates = pgTable(
  "certificates",
  {
    id: varchar({ length: 64 }).primaryKey().notNull(),
    certificateNumber: varchar("certificate_number", { length: 80 }).notNull(),
    recipientName: varchar("recipient_name", { length: 200 }).notNull(),
    description: text().notNull(),
    programName: varchar("program_name", { length: 200 }),
    issuedAt: varchar("issued_at", { length: 32 }),
    status: varchar({ length: 24 }).default("ACTIVE").notNull(),
    createdBy: varchar("created_by", { length: 64 }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("uq_certificates_number").on(table.certificateNumber),
    index("idx_certificates_number").using("btree", table.certificateNumber.asc().nullsLast()),
  ]
);
// ============================================================
// 3c. CANONICAL PROGRAMS, STREAMS & INTERNSHIP REGISTRATIONS
// ============================================================

export const programs = pgTable(
  "programs",
  {
    id: varchar({ length: 50 }).primaryKey().notNull(),
    code: varchar({ length: 30 }).notNull(),
    name: varchar({ length: 100 }).notNull(),
    aliases: jsonb("aliases").default(sql`'[]'::jsonb`).notNull(),
    sortOrder: integer("sort_order").default(0).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("uq_programs_code").on(table.code),
    index("idx_programs_active_sort").on(table.isActive, table.sortOrder),
  ]
);

export const programStreams = pgTable(
  "program_streams",
  {
    id: varchar({ length: 50 }).primaryKey().notNull(),
    programId: varchar("program_id", { length: 50 }).notNull(),
    name: varchar({ length: 120 }).notNull(),
    aliases: jsonb("aliases").default(sql`'[]'::jsonb`).notNull(),
    sortOrder: integer("sort_order").default(0).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("uq_program_streams_program_name").on(table.programId, table.name),
    index("idx_program_streams_program_active").on(table.programId, table.isActive, table.sortOrder),
    foreignKey({
      columns: [table.programId],
      foreignColumns: [programs.id],
      name: "fk_program_streams_program",
    }).onDelete("cascade"),
  ]
);

export const internshipRegistrations = pgTable(
  "internship_registrations",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    userId: varchar("user_id", { length: 50 }).notNull(),
    collegeId: varchar("college_id", { length: 50 }),
    collegeName: varchar("college_name", { length: 200 }).notNull(),
    programId: varchar("program_id", { length: 50 }),
    programName: varchar("program_name", { length: 150 }).notNull(),
    streamId: varchar("stream_id", { length: 50 }),
    streamName: varchar("stream_name", { length: 150 }),
    yearOfStudy: smallint("year_of_study").notNull(),
    universityRollNumber: varchar("university_roll_number", { length: 64 }),
    selectedPathwayId: varchar("selected_pathway_id", { length: 50 }),
    selectedPathwayTitle: varchar("selected_pathway_title", { length: 250 }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("uq_internship_registrations_user").on(table.userId),
    index("idx_internship_reg_college").using("btree", table.collegeId.asc().nullsLast()),
    index("idx_internship_reg_program").using("btree", table.programId.asc().nullsLast()),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "fk_internship_reg_user",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.collegeId],
      foreignColumns: [colleges.id],
      name: "fk_internship_reg_college",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.programId],
      foreignColumns: [programs.id],
      name: "fk_internship_reg_program",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.streamId],
      foreignColumns: [programStreams.id],
      name: "fk_internship_reg_stream",
    }).onDelete("set null"),
    check("chk_internship_year_of_study", sql`year_of_study >= 0 AND year_of_study <= 6`),
    check(
      "chk_internship_college_name",
      sql`college_id IS NOT NULL OR (length(trim(college_name)) BETWEEN 2 AND 150)`
    ),
    check(
      "chk_internship_program_name",
      sql`program_id IS NOT NULL OR (length(trim(program_name)) BETWEEN 2 AND 150)`
    ),
  ]
);

// ============================================================
// ENUM TYPE ALIASES
// ============================================================

export type ItemType = "PATHWAY" | "COURSE" | "WORKSHOP" | "PROGRAM" | "EVENT" | "BUNDLE" | "MERCHANDISE";
export type OrderStatus = "PENDING" | "PAID" | "FAILED" | "CANCELLED" | "REFUNDED";
export type DiscountType = "PERCENTAGE" | "FLAT";
export type EnrollmentSource = "PURCHASE" | "ADMIN_MANUAL" | "CAMPUS_SPONSORED" | "FREE" | "INVITE" | "SURVEY";
export type LeadSource =
  | "PRESENTATION_SESSION"
  | "COLLEGE_DRIVE"
  | "PAMPHLET_SCAN"
  | "PAMPHLET_QR"
  | "SESSION_QR"
  | "IAPT"
  | "AI_WORKSHOP"
  | "PROFESSOR_NETWORK"
  | "NON_PAMPHLET"
  | "ORGANIC"
  | "DIRECT_WEB"
  | "WEBSITE_INQUIRY"
  | "REFERRAL"
  | "MANUAL_IMPORT"
  | "OTHER"
  | "SURVEY";

export type LogbookStatus = "DRAFT" | "SUBMITTED" | "VERIFIED" | "NEEDS_REVISION";
export type LogbookActivityType = "THEORY" | "PRACTICAL" | "FIELD_WORK";

export const internshipLogbookEntries = pgTable(
  "internship_logbook_entries",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    userId: varchar("user_id", { length: 50 }).notNull(),
    pathwayId: varchar("pathway_id", { length: 50 }).notNull(),
    batchId: varchar("batch_id", { length: 50 }),
    weekNumber: smallint("week_number").notNull(),
    entryDate: date("entry_date", { mode: "string" }).notNull(),
    hoursCompleted: numeric("hours_completed", { precision: 5, scale: 2 }).notNull(),
    activityType: varchar("activity_type", { length: 24 }).default("PRACTICAL").notNull(),
    title: varchar("title", { length: 200 }),
    learningOutcome: text("learning_outcome"),
    location: varchar("location", { length: 200 }),
    startTime: varchar("start_time", { length: 16 }),
    endTime: varchar("end_time", { length: 16 }),
    lessonId: varchar("lesson_id", { length: 50 }),
    summary: text("summary").notNull(),
    proofUrl: text("proof_url"),
    status: varchar("status", { length: 24 }).default("DRAFT").notNull(),
    verifiedBy: varchar("verified_by", { length: 50 }),
    verifiedAt: timestamp("verified_at", { withTimezone: true, mode: "string" }),
    reviewerNote: text("reviewer_note"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_internship_logbook_user_pathway").using(
      "btree",
      table.userId.asc().nullsLast(),
      table.pathwayId.asc().nullsLast(),
      table.weekNumber.asc().nullsLast(),
      table.entryDate.asc().nullsLast()
    ),
    index("idx_internship_logbook_status").using(
      "btree",
      table.status.asc().nullsLast(),
      table.updatedAt.desc().nullsLast()
    ),
    index("idx_internship_logbook_batch").using("btree", table.batchId.asc().nullsLast()),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "fk_internship_logbook_user",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.pathwayId],
      foreignColumns: [pathways.id],
      name: "fk_internship_logbook_pathway",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.verifiedBy],
      foreignColumns: [users.id],
      name: "fk_internship_logbook_verified_by",
    }).onDelete("set null"),
    check("chk_internship_logbook_week", sql`week_number >= 1 AND week_number <= 52`),
    check("chk_internship_logbook_hours", sql`hours_completed > 0 AND hours_completed <= 168`),
    check(
      "chk_internship_logbook_status",
      sql`status IN ('DRAFT', 'SUBMITTED', 'VERIFIED', 'NEEDS_REVISION')`
    ),
  ]
);

export const assignmentDoubts = pgTable(
  "assignment_doubts",
  {
    id: varchar({ length: 64 }).primaryKey().notNull(),
    userId: varchar("user_id", { length: 50 }).notNull(),
    lessonId: varchar("lesson_id", { length: 50 }).notNull(),
    courseId: varchar("course_id", { length: 50 }),
    questionNumbers: jsonb("question_numbers").$type<number[]>().default(sql`'[]'::jsonb`).notNull(),
    doubtText: text("doubt_text").notNull(),
    status: varchar({ length: 24 }).default("OPEN").notNull(),
    adminReply: text("admin_reply"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true, mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_assignment_doubts_user_lesson").using(
      "btree",
      table.userId.asc().nullsLast(),
      table.lessonId.asc().nullsLast(),
      table.createdAt.desc().nullsLast()
    ),
    index("idx_assignment_doubts_lesson").using(
      "btree",
      table.lessonId.asc().nullsLast(),
      table.createdAt.desc().nullsLast()
    ),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "fk_assignment_doubts_user",
    }).onDelete("cascade"),
  ]
);

// ============================================================
// INTERNSHIP BATCHES & ROSTER (40–50 students / batch)
// ============================================================

export type InternshipBatchGrouping = "PROJECT" | "DOMAIN";
export type InternshipBatchStatus = "DRAFT" | "ACTIVE" | "COMPLETED" | "ARCHIVED";

export const internshipBatches = pgTable(
  "internship_batches",
  {
    id: varchar({ length: 50 }).primaryKey().notNull(),
    name: varchar({ length: 160 }).notNull(),
    groupingLevel: varchar("grouping_level", { length: 24 }).default("PROJECT").notNull(),
    pathwayId: varchar("pathway_id", { length: 50 }),
    collegeId: varchar("college_id", { length: 50 }),
    mentorId: varchar("mentor_id", { length: 50 }),
    supervisorId: varchar("supervisor_id", { length: 50 }),
    capacity: smallint("capacity").default(45).notNull(),
    meetingLink: varchar("meeting_link", { length: 500 }),
    scheduleText: varchar("schedule_text", { length: 250 }),
    status: varchar({ length: 24 }).default("ACTIVE").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_internship_batches_pathway").on(table.pathwayId),
    index("idx_internship_batches_college").on(table.collegeId),
    index("idx_internship_batches_mentor").on(table.mentorId),
    index("idx_internship_batches_supervisor").on(table.supervisorId),
    index("idx_internship_batches_status").on(table.status),
    foreignKey({
      columns: [table.pathwayId],
      foreignColumns: [pathways.id],
      name: "fk_internship_batches_pathway",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.collegeId],
      foreignColumns: [colleges.id],
      name: "fk_internship_batches_college",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.mentorId],
      foreignColumns: [users.id],
      name: "fk_internship_batches_mentor",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.supervisorId],
      foreignColumns: [users.id],
      name: "fk_internship_batches_supervisor",
    }).onDelete("set null"),
    check("chk_internship_batches_grouping", sql`grouping_level IN ('PROJECT', 'DOMAIN')`),
    check(
      "chk_internship_batches_status",
      sql`status IN ('DRAFT', 'ACTIVE', 'COMPLETED', 'ARCHIVED')`
    ),
    check("chk_internship_batches_capacity", sql`capacity >= 1 AND capacity <= 200`),
  ]
);

export const internshipBatchMembers = pgTable(
  "internship_batch_members",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    batchId: varchar("batch_id", { length: 50 }).notNull(),
    userId: varchar("user_id", { length: 50 }).notNull(),
    assignedBy: varchar("assigned_by", { length: 50 }),
    assignedAt: timestamp("assigned_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("uq_internship_batch_member").on(table.batchId, table.userId),
    index("idx_internship_batch_members_batch").on(table.batchId),
    index("idx_internship_batch_members_user").on(table.userId),
    foreignKey({
      columns: [table.batchId],
      foreignColumns: [internshipBatches.id],
      name: "fk_internship_batch_members_batch",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "fk_internship_batch_members_user",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.assignedBy],
      foreignColumns: [users.id],
      name: "fk_internship_batch_members_assigned_by",
    }).onDelete("set null"),
  ]
);

// ============================================================
// HPU NEP 2025 INTERNSHIP REPORTS & MARKS (50 Report + 50 Viva)
// ============================================================

export type InternshipReportStatus = "DRAFT" | "SUBMITTED" | "NEEDS_REVISION" | "APPROVED";

export const internshipReports = pgTable(
  "internship_reports",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    userId: varchar("user_id", { length: 50 }).notNull(),
    pathwayId: varchar("pathway_id", { length: 50 }).notNull(),
    batchId: varchar("batch_id", { length: 50 }),
    reportTitle: varchar("report_title", { length: 250 }),
    workProfile: text("work_profile"),
    learningSummary: text("learning_summary"),
    challengesFaced: text("challenges_faced"),
    draftFileUrl: varchar("draft_file_url", { length: 1000 }),
    status: varchar({ length: 24 }).default("DRAFT").notNull(),
    reportMarks: numeric("report_marks", { precision: 5, scale: 2 }),
    vivaMarks: numeric("viva_marks", { precision: 5, scale: 2 }),
    externalMentorMarks: numeric("external_mentor_marks", { precision: 5, scale: 2 }),
    totalMarks: numeric("total_marks", { precision: 5, scale: 2 }),
    reviewerNote: text("reviewer_note"),
    evaluatedBy: varchar("evaluated_by", { length: 50 }),
    evaluatedAt: timestamp("evaluated_at", { withTimezone: true, mode: "string" }),
    submittedAt: timestamp("submitted_at", { withTimezone: true, mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("uq_internship_reports_user_pathway").on(table.userId, table.pathwayId),
    index("idx_internship_reports_status").on(table.status),
    index("idx_internship_reports_pathway").on(table.pathwayId),
    index("idx_internship_reports_batch").on(table.batchId),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "fk_internship_reports_user",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.pathwayId],
      foreignColumns: [pathways.id],
      name: "fk_internship_reports_pathway",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.evaluatedBy],
      foreignColumns: [users.id],
      name: "fk_internship_reports_evaluated_by",
    }).onDelete("set null"),
    check(
      "chk_internship_reports_status",
      sql`status IN ('DRAFT', 'SUBMITTED', 'NEEDS_REVISION', 'APPROVED')`
    ),
    check(
      "chk_internship_reports_report_marks",
      sql`report_marks IS NULL OR (report_marks >= 0 AND report_marks <= 50)`
    ),
    check(
      "chk_internship_reports_viva_marks",
      sql`viva_marks IS NULL OR (viva_marks >= 0 AND viva_marks <= 50)`
    ),
    check(
      "chk_internship_reports_external_marks",
      sql`external_mentor_marks IS NULL OR (external_mentor_marks >= 0 AND external_mentor_marks <= 100)`
    ),
    check(
      "chk_internship_reports_total_marks",
      sql`total_marks IS NULL OR (total_marks >= 0 AND total_marks <= 100)`
    ),
  ]
);

export const notices = pgTable(
  "notices",
  {
    id: varchar({ length: 64 }).primaryKey().notNull(),
    senderId: varchar("sender_id", { length: 50 }).notNull(),
    senderRole: varchar("sender_role", { length: 32 }).notNull(),
    title: varchar({ length: 200 }).notNull(),
    body: text().notNull(),
    priority: varchar({ length: 16 }).default("NORMAL").notNull(),
    targetRoles: text("target_roles").array().notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_notices_sender_created").on(table.senderId, table.createdAt),
    index("idx_notices_active_created").on(table.isActive, table.createdAt),
    foreignKey({
      columns: [table.senderId],
      foreignColumns: [users.id],
      name: "fk_notices_sender",
    }).onDelete("cascade"),
    check(
      "chk_notices_priority",
      sql`priority IN ('NORMAL', 'IMPORTANT', 'URGENT')`
    ),
  ]
);

export const noticeReads = pgTable(
  "notice_reads",
  {
    noticeId: varchar("notice_id", { length: 64 }).notNull(),
    userId: varchar("user_id", { length: 50 }).notNull(),
    readAt: timestamp("read_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.noticeId, table.userId], name: "pk_notice_reads" }),
    index("idx_notice_reads_user").on(table.userId),
    foreignKey({
      columns: [table.noticeId],
      foreignColumns: [notices.id],
      name: "fk_notice_reads_notice",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "fk_notice_reads_user",
    }).onDelete("cascade"),
  ]
);

// ============================================================
// LMS V2 ADDITIVE TABLES (BATCH INBOX & MENTOR RATINGS)
// ============================================================

export const batchMessages = pgTable(
  "batch_messages",
  {
    id: varchar({ length: 50 }).primaryKey().notNull(),
    batchId: varchar("batch_id", { length: 50 }).notNull(),
    studentId: varchar("student_id", { length: 50 }).notNull(),
    senderUserId: varchar("sender_user_id", { length: 50 }).notNull(),
    senderRole: varchar("sender_role", { length: 20 }).notNull(),
    text: text().notNull(),
    attachmentLabel: varchar("attachment_label", { length: 500 }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_batch_messages_thread").on(table.batchId, table.studentId, table.createdAt),
    foreignKey({
      columns: [table.batchId],
      foreignColumns: [internshipBatches.id],
      name: "fk_batch_messages_batch",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.studentId],
      foreignColumns: [users.id],
      name: "fk_batch_messages_student",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.senderUserId],
      foreignColumns: [users.id],
      name: "fk_batch_messages_sender",
    }).onDelete("cascade"),
  ]
);

export const mentorRatings = pgTable(
  "mentor_ratings",
  {
    id: varchar({ length: 50 }).primaryKey().notNull(),
    mentorUserId: varchar("mentor_user_id", { length: 50 }).notNull(),
    studentId: varchar("student_id", { length: 50 }).notNull(),
    batchId: varchar("batch_id", { length: 50 }),
    lectureId: varchar("lecture_id", { length: 50 }),
    rating: smallint().notNull(),
    feedback: text(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_mentor_ratings_mentor").on(table.mentorUserId, table.createdAt),
    foreignKey({
      columns: [table.mentorUserId],
      foreignColumns: [users.id],
      name: "fk_mentor_ratings_mentor",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.studentId],
      foreignColumns: [users.id],
      name: "fk_mentor_ratings_student",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.batchId],
      foreignColumns: [internshipBatches.id],
      name: "fk_mentor_ratings_batch",
    }).onDelete("set null"),
  ]
);



