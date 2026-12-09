import { pool } from "../db";

export interface InternshipModuleDef {
  title: string;
  description: string;
  hours: number;
}

export interface InternshipCourseDef {
  pathwayId: string;
  courseId: string;
  slug: string;
  title: string;
  shortDescription: string;
  streamGroup: "ARTS" | "COMMERCE" | "CS_IT" | "SCIENCE";
  streamLabel: string;
  eligibleProgramIds: string[];
  /** If non-empty, restricts or prioritizes matching stream IDs (e.g. B.Sc. CS vs B.Sc. Non-Med). */
  eligibleStreamIds?: string[];
  excludeStreamIds?: string[];
  duration: string;
  totalHours: number;
  pricePaise: number;
  basePaise: number;
  gstPaise: number;
  mrpPaise: number;
  highlights: string[];
  modules: InternshipModuleDef[];
}

export const INTERNSHIP_FEE_PAISE = 98800; // ₹988.00 incl. 18% GST
export const INTERNSHIP_BASE_PAISE = 83729; // ₹837.29 base fee
export const INTERNSHIP_GST_PAISE = 15071; // ₹150.71 (18% GST)

export const INTERNSHIP_COURSES: InternshipCourseDef[] = [
  // Stream 1: Arts & Humanities (BA / MA)
  {
    pathwayId: "pwy_int_ba_climate",
    courseId: "crs_int_ba_climate",
    slug: "internship-ba-climate-resilience-hp",
    title: "Climate Change, Economy & Community Resilience in Himachal Pradesh",
    shortDescription:
      "Field-based socio-economic research, community surveys, secondary data verification, and bilingual public awareness campaigns across Himachal Pradesh.",
    streamGroup: "ARTS",
    streamLabel: "Stream 1 · Arts & Humanities (BA / MA)",
    eligibleProgramIds: ["prg_ba", "prg_ma"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: [
      "6 Regional HP Themes (Agriculture, Tourism, Water, Livelihoods, Forests)",
      "Structured Surveys, Interviews & Bilingual Awareness Posters",
      "Individual Logbook, Field Report & Viva Voce",
    ],
    modules: [
      { title: "Module 1: Introduction to Climate Change & Environmental Challenges", description: "Weather vs. climate and Himalayan context (15 hrs)", hours: 15 },
      { title: "Module 2: Climate Change & Himachal Pradesh's Economy", description: "Agriculture, tourism, infrastructure, and livelihoods (20 hrs)", hours: 20 },
      { title: "Module 3: Research Methodology, Survey Design & Interview Techniques", description: "Questionnaires, ethics, and informed consent (15 hrs)", hours: 15 },
      { title: "Module 4: Field Research & Community Interaction", description: "Approved interviews, household surveys, and field notes (30 hrs)", hours: 30 },
      { title: "Module 5: Data Analysis, Report Writing & Awareness Campaign", description: "Percentages, charts, and bilingual posters (25 hrs)", hours: 25 },
      { title: "Module 6: Final Presentation, Project Submission & Viva Preparation", description: "Final report submission and viva-voce (15 hrs)", hours: 15 },
    ],
  },

  // Stream 2: Commerce & Management (B.Com / BBA / M.Com)
  {
    pathwayId: "pwy_int_bcom_msme",
    courseId: "crs_int_bcom_msme",
    slug: "internship-bcom-entrepreneurship-msme",
    title: "Entrepreneurship & MSME Growth (Track A: Financial & Market Analysis)",
    shortDescription:
      "Live MSME/startup problem-solving covering financial health, cost & pricing analysis, working capital, digital bookkeeping, and business development plans.",
    streamGroup: "COMMERCE",
    streamLabel: "Stream 2 · Commerce & Management (Track A — B.Com)",
    eligibleProgramIds: ["prg_bcom", "prg_mcom", "prg_bba"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: [
      "Live MSME / Startup Assignment in Teams of 3–5",
      "Financial Summaries, Costing & Working Capital Study",
      "MSME Business Development Report & Presentation",
    ],
    modules: [
      { title: "Module 1: Introduction to Entrepreneurship and MSMEs", description: "MSME ecosystem and business models (15 hrs)", hours: 15 },
      { title: "Module 2: Business Fundamentals, Financial Literacy and Management", description: "Revenue, expenses, cost structures, and cash flow (20 hrs)", hours: 20 },
      { title: "Module 3: Market Research and Business Analysis", description: "Target markets, competitor benchmarking, and pricing (15 hrs)", hours: 15 },
      { title: "Module 4: Real Business Project and Industry Interaction", description: "Live MSME diagnostics and stakeholder interviews (30 hrs)", hours: 30 },
      { title: "Module 5: Solution Development, Documentation and Business Planning", description: "Growth roadmap and AI-assisted business documentation (25 hrs)", hours: 25 },
      { title: "Module 6: Final Presentation and Project Evaluation", description: "Presentation to MSME owners, mentors, and faculty (15 hrs)", hours: 15 },
    ],
  },
  {
    pathwayId: "pwy_int_bba_strategy",
    courseId: "crs_int_bba_strategy",
    slug: "internship-bba-business-management-growth",
    title: "Business Management, Strategy & Growth Projects (Track B)",
    shortDescription:
      "Hands-on business strategy, digital marketing, sales pipeline mapping, customer acquisition, and operational workflow optimisation for live enterprises.",
    streamGroup: "COMMERCE",
    streamLabel: "Stream 2 · Commerce & Management (Track B — BBA)",
    eligibleProgramIds: ["prg_bba", "prg_bcom", "prg_mcom"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: [
      "Digital Marketing Audit & Brand Positioning",
      "Sales Pipeline & Customer Acquisition Strategy",
      "Operations Workflow & Growth Roadmap Deliverable",
    ],
    modules: [
      { title: "Module 1: Introduction to Entrepreneurship and MSMEs", description: "Growth stage challenges and value propositions (15 hrs)", hours: 15 },
      { title: "Module 2: Business Fundamentals, Financial Literacy and Management", description: "Unit economics, sales funnels, and operations (20 hrs)", hours: 20 },
      { title: "Module 3: Market Research and Business Analysis", description: "Customer surveys, digital audit, and competitor analysis (15 hrs)", hours: 15 },
      { title: "Module 4: Real Business Project and Industry Interaction", description: "Live enterprise diagnostics and customer research (30 hrs)", hours: 30 },
      { title: "Module 5: Solution Development, Documentation and Business Planning", description: "Acquisition, retention, and operational improvement plan (25 hrs)", hours: 25 },
      { title: "Module 6: Final Presentation and Project Evaluation", description: "Final pitch, report submission, and viva (15 hrs)", hours: 15 },
    ],
  },

  // Stream 3: Computer Applications & CS (BCA / B.Sc. CS / PGDCA / B.Tech)
  {
    pathwayId: "pwy_int_bca_industry",
    courseId: "crs_int_bca_industry",
    slug: "internship-bca-ml-engineering-industry",
    title: "Machine Learning Engineering & Real-World AI (Pathway A: Industry Projects)",
    shortDescription:
      "End-to-end Python, EDA, Scikit-learn ML models, hyperparameter tuning, Flask/FastAPI deployment, and GitHub portfolio projects (Churn, Forecasting, Credit Risk).",
    streamGroup: "CS_IT",
    streamLabel: "Stream 3 · Computer Applications & CS (Pathway A)",
    eligibleProgramIds: ["prg_bca", "prg_pgdca", "prg_btech", "prg_bsc"],
    eligibleStreamIds: ["str_bsc_cs", "str_btech_cse", "str_btech_cse_aids", "str_btech_it", "str_btech_aiml", "str_btech_ds"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: [
      "Python, NumPy, Pandas, Scikit-learn, Flask/FastAPI & GitHub",
      "Industry Projects: Churn, Demand Forecasting, Credit Risk, RecSys",
      "Working API Prototype + Technical Report & Viva",
    ],
    modules: [
      { title: "Module 1: AI, ML and Python Programming Foundations", description: "Python syntax, functions, data structures, and math basics (20 hrs)", hours: 20 },
      { title: "Module 2: Data Analysis, Statistics and Visualisation", description: "NumPy, Pandas, EDA, Matplotlib, and Seaborn (20 hrs)", hours: 20 },
      { title: "Module 3: Core Machine Learning Algorithms", description: "Regression, classification, clustering, PCA, and metrics (25 hrs)", hours: 25 },
      { title: "Module 4: Advanced ML Concepts and Model Evaluation", description: "Feature engineering, tuning, pipelines, and cross-validation (20 hrs)", hours: 20 },
      { title: "Module 5: Real-World Project Development (Industry Pathway)", description: "Dataset curation, benchmarking, and prototype build (25 hrs)", hours: 25 },
      { title: "Module 6: Documentation, Deployment Basics & Final Presentation", description: "Flask/FastAPI REST API, GitHub repo, and viva (10 hrs)", hours: 10 },
    ],
  },
  {
    pathwayId: "pwy_int_bca_himachal",
    courseId: "crs_int_bca_himachal",
    slug: "internship-bca-ml-engineering-himachal-ai",
    title: "Machine Learning Engineering & Real-World AI (Pathway B: Himachal Regional AI)",
    shortDescription:
      "Build applied ML models and APIs for regional challenges: Agricultural/Horticultural analytics, Tourism demand forecasting, Weather/Rainfall & Water quality.",
    streamGroup: "CS_IT",
    streamLabel: "Stream 3 · Computer Applications & CS (Pathway B)",
    eligibleProgramIds: ["prg_bca", "prg_pgdca", "prg_btech", "prg_bsc"],
    eligibleStreamIds: ["str_bsc_cs", "str_btech_cse", "str_btech_cse_aids", "str_btech_it", "str_btech_aiml", "str_btech_ds"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: [
      "Regional Datasets: Horticulture, Tourism, Weather, Water Quality",
      "Full Python + Scikit-learn + Flask/FastAPI + GitHub Stack",
      "Educational Prototype + Comparative Evaluation Report",
    ],
    modules: [
      { title: "Module 1: AI, ML and Python Programming Foundations", description: "Python syntax, data structures, and math basics (20 hrs)", hours: 20 },
      { title: "Module 2: Data Analysis, Statistics and Visualisation", description: "NumPy, Pandas, EDA, Matplotlib, and Seaborn (20 hrs)", hours: 20 },
      { title: "Module 3: Core Machine Learning Algorithms", description: "Supervised & unsupervised ML and evaluation (25 hrs)", hours: 25 },
      { title: "Module 4: Advanced ML Concepts and Model Evaluation", description: "Feature selection, imbalance handling, and pipelines (20 hrs)", hours: 20 },
      { title: "Module 5: Real-World Project Development (Himachal Regional AI)", description: "Regional AI prototype development and validation (25 hrs)", hours: 25 },
      { title: "Module 6: Documentation, Deployment Basics & Final Presentation", description: "Flask/FastAPI deployment, GitHub repo, and viva (10 hrs)", hours: 10 },
    ],
  },

  // Stream 4: Basic & Applied Sciences (B.Sc. Physics, Mathematics, Chemistry)
  {
    pathwayId: "pwy_int_bsc_physics",
    courseId: "crs_int_bsc_physics",
    slug: "internship-bsc-sciml-physics",
    title: "Scientific Machine Learning (SciML) — Track A: Physics",
    shortDescription:
      "Unite Newton's laws, ODEs/PDEs, heat transfer, SHM, and RLC circuits with Python numerical solvers and Physics-Informed Neural Networks (PINNs).",
    streamGroup: "SCIENCE",
    streamLabel: "Stream 4 · B.Sc. Sciences (Track A — Physics)",
    eligibleProgramIds: ["prg_bsc"],
    excludeStreamIds: ["str_bsc_cs"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: [
      "Python, NumPy, SciPy, PyTorch / DeepXDE & PINNs",
      "Projects: Constrained ODEs, 1D/2D Heat Equation, SHM, RLC Circuits",
      "9-Step Scientific Validation vs Analytical Solutions",
    ],
    modules: [
      { title: "Module 1: Python Programming and Scientific Computing Foundations", description: "NumPy, Pandas, Matplotlib, and Jupyter/Colab (20 hrs)", hours: 20 },
      { title: "Module 2: Mathematics, Numerical Methods and Scientific Modelling", description: "Linear algebra, differentiation/integration, ODEs/PDEs (20 hrs)", hours: 20 },
      { title: "Module 3: Data Analysis and Core Machine Learning", description: "Regression, trees, SVM, and neural network basics (20 hrs)", hours: 20 },
      { title: "Module 4: Scientific Machine Learning and Physics-Informed Learning (PINNs)", description: "ODE/PDE residuals in loss functions and surrogate models (25 hrs)", hours: 25 },
      { title: "Module 5: Subject-Specific Scientific Project Development (Physics)", description: "Physics simulation, PINN training, and benchmarking (25 hrs)", hours: 25 },
      { title: "Module 6: Technical Documentation and Final Presentation", description: "Validation report, GitHub repo, and viva (10 hrs)", hours: 10 },
    ],
  },
  {
    pathwayId: "pwy_int_bsc_math",
    courseId: "crs_int_bsc_math",
    slug: "internship-bsc-sciml-mathematics",
    title: "Scientific Machine Learning (SciML) — Track B: Mathematics",
    shortDescription:
      "Compare ML/PINN differential equation solvers against Euler & Runge-Kutta methods, study gradient descent convergence, and analyse truncation errors.",
    streamGroup: "SCIENCE",
    streamLabel: "Stream 4 · B.Sc. Sciences (Track B — Mathematics)",
    eligibleProgramIds: ["prg_bsc"],
    excludeStreamIds: ["str_bsc_cs"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: [
      "Euler & Runge-Kutta vs Neural Network Differential Solvers",
      "Optimisation, Nonlinear Dynamical Systems & Error Analysis",
      "Mathematical Formulation + Validation Report & Viva",
    ],
    modules: [
      { title: "Module 1: Python Programming and Scientific Computing Foundations", description: "NumPy, SciPy, Matplotlib, and Jupyter/Colab (20 hrs)", hours: 20 },
      { title: "Module 2: Mathematics, Numerical Methods and Scientific Modelling", description: "Numerical solvers, optimisation, and ODEs/PDEs (20 hrs)", hours: 20 },
      { title: "Module 3: Data Analysis and Core Machine Learning", description: "Function approximation and ML baselines (20 hrs)", hours: 20 },
      { title: "Module 4: Scientific Machine Learning and Physics-Informed Learning (PINNs)", description: "Physics-informed constraints and inverse problems (25 hrs)", hours: 25 },
      { title: "Module 5: Subject-Specific Scientific Project Development (Mathematics)", description: "Numerical benchmarking and error analysis project (25 hrs)", hours: 25 },
      { title: "Module 6: Technical Documentation and Final Presentation", description: "Scientific report, code repo, and viva (10 hrs)", hours: 10 },
    ],
  },
  {
    pathwayId: "pwy_int_bsc_chem",
    courseId: "crs_int_bsc_chem",
    slug: "internship-bsc-sciml-chemistry",
    title: "Scientific Machine Learning (SciML) — Track C: Chemistry",
    shortDescription:
      "Apply ML and computational modelling to molecular property prediction, chemical reaction kinetics (1st & 2nd order), material traits, and spectroscopy.",
    streamGroup: "SCIENCE",
    streamLabel: "Stream 4 · B.Sc. Sciences (Track C — Chemistry)",
    eligibleProgramIds: ["prg_bsc"],
    excludeStreamIds: ["str_bsc_cs"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: [
      "Molecular Property & Material Property Prediction",
      "Reaction Kinetics (1st/2nd Order) & Spectroscopic Analysis",
      "Python + SciPy + Scikit-learn/PyTorch Validation Report",
    ],
    modules: [
      { title: "Module 1: Python Programming and Scientific Computing Foundations", description: "NumPy, Pandas, Matplotlib, and Jupyter/Colab (20 hrs)", hours: 20 },
      { title: "Module 2: Mathematics, Numerical Methods and Scientific Modelling", description: "Rate equations, numerical integration, and optimisation (20 hrs)", hours: 20 },
      { title: "Module 3: Data Analysis and Core Machine Learning", description: "Descriptors, dimensionality reduction, and ML models (20 hrs)", hours: 20 },
      { title: "Module 4: Scientific Machine Learning and Physics-Informed Learning (PINNs)", description: "Constrained scientific models and reaction rate residuals (25 hrs)", hours: 25 },
      { title: "Module 5: Subject-Specific Scientific Project Development (Chemistry)", description: "Chemistry/material SciML project and validation (25 hrs)", hours: 25 },
      { title: "Module 6: Technical Documentation and Final Presentation", description: "Scientific report, GitHub repo, and viva (10 hrs)", hours: 10 },
    ],
  },
];

/**
 * Idempotently seeds the 8 structured 120-hour internship pathways, courses,
 * modules, and ₹988 offerings_pricing rows.
 */
export async function syncInternshipCourses(): Promise<{ synced: number }> {
  const client = await pool.connect();
  let synced = 0;

  try {
    await client.query("BEGIN");

    for (const def of INTERNSHIP_COURSES) {
      const metadataJson = JSON.stringify({
        isInternship: true,
        streamGroup: def.streamGroup,
        streamLabel: def.streamLabel,
        eligibleProgramIds: def.eligibleProgramIds,
        eligibleStreamIds: def.eligibleStreamIds || [],
        excludeStreamIds: def.excludeStreamIds || [],
        duration: def.duration,
        totalHours: def.totalHours,
        basePaise: def.basePaise,
        gstPaise: def.gstPaise,
        gstRate: 18,
        highlights: def.highlights,
      });

      // 1. Upsert Pathway
      await client.query(
        `INSERT INTO public.pathways (id, title, slug, short_description, description, price_paise, status, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, 'PUBLISHED', true)
         ON CONFLICT (id) DO UPDATE SET
           title = EXCLUDED.title,
           slug = EXCLUDED.slug,
           short_description = EXCLUDED.short_description,
           description = EXCLUDED.description,
           price_paise = EXCLUDED.price_paise,
           status = 'PUBLISHED',
           is_active = true,
           updated_at = NOW()`,
        [def.pathwayId, def.title, def.slug, def.shortDescription, def.shortDescription, def.pricePaise]
      );

      // 2. Upsert Course
      await client.query(
        `INSERT INTO public.courses (id, title, slug, short_description, description, price_paise, mrp_paise, metadata, status, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, 'PUBLISHED', true)
         ON CONFLICT (id) DO UPDATE SET
           title = EXCLUDED.title,
           slug = EXCLUDED.slug,
           short_description = EXCLUDED.short_description,
           description = EXCLUDED.description,
           price_paise = EXCLUDED.price_paise,
           mrp_paise = EXCLUDED.mrp_paise,
           metadata = EXCLUDED.metadata,
           status = 'PUBLISHED',
           is_active = true,
           updated_at = NOW()`,
        [
          def.courseId,
          def.title,
          `${def.slug}-course`,
          def.shortDescription,
          def.shortDescription,
          def.pricePaise,
          def.mrpPaise,
          metadataJson,
        ]
      );

      // 3. Link Pathway <-> Course
      await client.query(
        `INSERT INTO public.pathway_courses (pathway_id, course_id, position)
         VALUES ($1, $2, 1)
         ON CONFLICT (pathway_id, course_id) DO NOTHING`,
        [def.pathwayId, def.courseId]
      );

      // 4. Upsert 6 Modules (120 hours total) & link to Course
      for (let idx = 0; idx < def.modules.length; idx++) {
        const mod = def.modules[idx];
        const modId = `mod_${def.pathwayId.replace(/^pwy_/, "")}_m${idx + 1}`;
        const modSlug = `${def.slug}-m${idx + 1}`;
        await client.query(
          `INSERT INTO public.modules (id, title, slug, description, status, is_active)
           VALUES ($1, $2, $3, $4, 'PUBLISHED', true)
           ON CONFLICT (id) DO UPDATE SET
             title = EXCLUDED.title,
             slug = EXCLUDED.slug,
             description = EXCLUDED.description,
             status = 'PUBLISHED',
             is_active = true,
             updated_at = NOW()`,
          [modId, mod.title, modSlug, mod.description]
        );
        await client.query(
          `INSERT INTO public.course_modules (course_id, module_id, position)
           VALUES ($1, $2, $3)
           ON CONFLICT (course_id, module_id) DO UPDATE SET
             position = EXCLUDED.position`,
          [def.courseId, modId, idx + 1]
        );
      }

      // 5. Upsert Offerings Pricing (₹988 incl. 18% GST)
      await client.query(
        `INSERT INTO public.offerings_pricing
           (item_type, item_id, title, description, slug, price_paise, mrp_paise, currency, is_free, is_active, is_public, metadata)
         VALUES
           ('PATHWAY', $1, $2, $3, $4, $5, $6, 'INR', false, true, true, $7::jsonb)
         ON CONFLICT (item_type, item_id) DO UPDATE SET
           title = EXCLUDED.title,
           description = EXCLUDED.description,
           slug = EXCLUDED.slug,
           price_paise = EXCLUDED.price_paise,
           mrp_paise = EXCLUDED.mrp_paise,
           is_free = false,
           is_active = true,
           is_public = true,
           metadata = EXCLUDED.metadata,
           updated_at = NOW()`,
        [def.pathwayId, def.title, def.shortDescription, def.slug, def.pricePaise, def.mrpPaise, metadataJson]
      );

      synced++;
    }

    await client.query("COMMIT");
    return { synced };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
