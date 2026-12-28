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
  streamGroup: "ARTS" | "COMMERCE" | "CS_IT" | "SCIENCE_PCM" | "SCIENCE_MED" | "BIOTECH" | "COMMON" | "CUSTOM";
  streamLabel: string;
  subject?: "Physics" | "Mathematics" | "Chemistry";
  eligibleProgramIds: string[];
  eligibleStreamIds?: string[];
  excludeStreamIds?: string[];
  duration: string;
  totalHours: number;
  pricePaise: number;
  basePaise: number;
  gstPaise: number;
  mrpPaise: number;
  isPublic?: boolean;
  highlights: string[];
  modules: InternshipModuleDef[];
}

export const INTERNSHIP_FEE_PAISE = 98800; // ₹988.00 incl. 18% GST
export const INTERNSHIP_BASE_PAISE = 83729; // ₹837.29 base fee
export const INTERNSHIP_GST_PAISE = 15071; // ₹150.71 (18% GST)

const BA_MODULES: InternshipModuleDef[] = [
  { title: "Module 1: Introduction to Climate Change & Environmental Challenges", description: "Weather vs. climate and Himalayan context (15 hrs)", hours: 15 },
  { title: "Module 2: Climate Change & Himachal Pradesh's Economy", description: "Agriculture, tourism, infrastructure, and livelihoods (20 hrs)", hours: 20 },
  { title: "Module 3: Research Methodology, Survey Design & Interview Techniques", description: "Questionnaires, ethics, and informed consent (15 hrs)", hours: 15 },
  { title: "Module 4: Field Research & Community Interaction", description: "Approved interviews, household surveys, and field notes (30 hrs)", hours: 30 },
  { title: "Module 5: Data Analysis, Report Writing & Awareness Campaign", description: "Percentages, charts, and bilingual posters (25 hrs)", hours: 25 },
  { title: "Module 6: Final Presentation, Project Submission & Viva Preparation", description: "Final report submission and viva-voce (15 hrs)", hours: 15 },
];

const COMMERCE_MODULES: InternshipModuleDef[] = [
  { title: "Module 1: Introduction to Entrepreneurship and MSMEs", description: "MSME ecosystem and business models (15 hrs)", hours: 15 },
  { title: "Module 2: Business Fundamentals, Financial Literacy and Management", description: "Revenue, expenses, cost structures, and cash flow (20 hrs)", hours: 20 },
  { title: "Module 3: Market Research and Business Analysis", description: "Target markets, competitor benchmarking, and pricing (15 hrs)", hours: 15 },
  { title: "Module 4: Real Business Project and Industry Interaction", description: "Live MSME diagnostics and stakeholder interviews (30 hrs)", hours: 30 },
  { title: "Module 5: Solution Development, Documentation and Business Planning", description: "Growth roadmap and AI-assisted business documentation (25 hrs)", hours: 25 },
  { title: "Module 6: Final Presentation and Project Evaluation", description: "Presentation to MSME owners, mentors, and faculty (15 hrs)", hours: 15 },
];

const TECH_MODULES: InternshipModuleDef[] = [
  { title: "Module 1: AI, ML and Python Programming Foundations", description: "Python syntax, functions, data structures, and math basics (20 hrs)", hours: 20 },
  { title: "Module 2: Data Analysis, Statistics and Visualisation", description: "NumPy, Pandas, EDA, Matplotlib, and Seaborn (20 hrs)", hours: 20 },
  { title: "Module 3: Core Machine Learning Algorithms", description: "Regression, classification, clustering, PCA, and metrics (25 hrs)", hours: 25 },
  { title: "Module 4: Advanced ML Concepts and Model Evaluation", description: "Feature engineering, tuning, pipelines, and cross-validation (20 hrs)", hours: 20 },
  { title: "Module 5: Real-World Project Development", description: "Dataset curation, benchmarking, and prototype build (25 hrs)", hours: 25 },
  { title: "Module 6: Documentation, Deployment Basics & Final Presentation", description: "Flask/FastAPI REST API, GitHub repo, and viva (10 hrs)", hours: 10 },
];

const SCIENCE_MODULES: InternshipModuleDef[] = [
  { title: "Module 1: Python Programming and Scientific Computing Foundations", description: "NumPy, Pandas, Matplotlib, and Jupyter/Colab (20 hrs)", hours: 20 },
  { title: "Module 2: Mathematics, Numerical Methods and Scientific Modelling", description: "Scientific formulation, numerical methods, and modelling (20 hrs)", hours: 20 },
  { title: "Module 3: Data Analysis and Core Machine Learning", description: "Regression, trees, SVM, and neural network basics (20 hrs)", hours: 20 },
  { title: "Module 4: Scientific Machine Learning & Domain Constraints", description: "PINNs, domain residuals, and surrogate models (25 hrs)", hours: 25 },
  { title: "Module 5: Subject-Specific Scientific Project Development", description: "Simulation/dataset modelling, training, and benchmarking (25 hrs)", hours: 25 },
  { title: "Module 6: Technical Documentation and Final Presentation", description: "Validation report, GitHub repo, and viva (10 hrs)", hours: 10 },
];

export const INTERNSHIP_COURSES: InternshipCourseDef[] = [
  // =========================================================================
  // 1. BA – Arts & Humanities (6 Projects)
  // =========================================================================
  {
    pathwayId: "pwy_int_ba_agri",
    courseId: "crs_int_ba_agri",
    slug: "internship-ba-climate-agriculture",
    title: "Climate Change & Agriculture / Horticulture",
    shortDescription:
      "Study rainfall/temperature shifts, apple cultivation & flowering changes, irrigation stress, and climate-resilient farming in Himachal Pradesh.",
    streamGroup: "ARTS",
    streamLabel: "BA – Arts & Humanities",
    eligibleProgramIds: ["prg_ba", "prg_ma"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Farmer & Orchardist Interviews", "Secondary Data Verification", "Bilingual Awareness Brief"],
    modules: BA_MODULES,
  },
  {
    pathwayId: "pwy_int_ba_tourism",
    courseId: "crs_int_ba_tourism",
    slug: "internship-ba-climate-tourism",
    title: "Climate Change & Tourism Economy",
    shortDescription:
      "Investigate how extreme rainfall, road closures, and seasonal shifts impact hotels, homestays, taxis, and local tourism employment in HP.",
    streamGroup: "ARTS",
    streamLabel: "BA – Arts & Humanities",
    eligibleProgramIds: ["prg_ba", "prg_ma"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Tourism Operator Interviews", "Business Disruption Study", "Sustainable Tourism Report"],
    modules: BA_MODULES,
  },
  {
    pathwayId: "pwy_int_ba_weather",
    courseId: "crs_int_ba_weather",
    slug: "internship-ba-extreme-weather-economy",
    title: "Extreme Weather Events & Local Economy",
    shortDescription:
      "Document how landslides, floods, and supply-chain disruptions affect local markets, transporters, schools, and household coping mechanisms.",
    streamGroup: "ARTS",
    streamLabel: "BA – Arts & Humanities",
    eligibleProgramIds: ["prg_ba", "prg_ma"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Shopkeeper & Transporter Surveys", "Supply-Chain Disruption Mapping", "Locality Case Study"],
    modules: BA_MODULES,
  },
  {
    pathwayId: "pwy_int_ba_water",
    courseId: "crs_int_ba_water",
    slug: "internship-ba-water-snowfall-hydropower",
    title: "Water Resources, Snowfall & Hydropower",
    shortDescription:
      "Study perceived shifts in natural water springs, farm/household water availability, hydropower dependence, and community water conservation.",
    streamGroup: "ARTS",
    streamLabel: "BA – Arts & Humanities",
    eligibleProgramIds: ["prg_ba", "prg_ma"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Household Water-Use Surveys", "Local Spring Documentation", "Water Awareness Campaign"],
    modules: BA_MODULES,
  },
  {
    pathwayId: "pwy_int_ba_rural",
    courseId: "crs_int_ba_rural",
    slug: "internship-ba-climate-rural-livelihoods",
    title: "Climate Change & Rural Livelihoods",
    shortDescription:
      "Examine income uncertainty, role of women and local SHGs in adaptation, and awareness of government resilience schemes in rural households.",
    streamGroup: "ARTS",
    streamLabel: "BA – Arts & Humanities",
    eligibleProgramIds: ["prg_ba", "prg_ma"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Household Livelihood Surveys", "Adaptation Case Study", "Policy & Scheme Review"],
    modules: BA_MODULES,
  },
  {
    pathwayId: "pwy_int_ba_forests",
    courseId: "crs_int_ba_forests",
    slug: "internship-ba-forests-sustainable-communities",
    title: "Forests, Environment & Sustainable Communities",
    shortDescription:
      "Document forest fire impacts, waste management in tourist/rural zones, biodiversity conservation, and sustainable community practices.",
    streamGroup: "ARTS",
    streamLabel: "BA – Arts & Humanities",
    eligibleProgramIds: ["prg_ba", "prg_ma"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Environmental Observation Walks", "Waste Management Study", "Bilingual Posters & Action Notes"],
    modules: BA_MODULES,
  },
  {
    pathwayId: "pwy_int_ba_phys_ed",
    courseId: "crs_int_ba_phys_ed",
    slug: "internship-ba-physical-education",
    title: "Athlete Fitness, Nutrition and Injury Prevention Guidance",
    shortDescription:
      "Applied 120-hour internship focused on athlete fitness assessment, sports nutrition planning, and injury prevention guidance.",
    streamGroup: "ARTS",
    streamLabel: "BA – Physical Education",
    eligibleProgramIds: ["prg_ba"],
    eligibleStreamIds: ["str_ba_phys_ed"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Fitness & Wellness Assessment", "Nutrition & Recovery Plans", "Injury Prevention Practicum"],
    modules: [
      { title: "Module 1: Foundations of Physical Education & Sports Science", description: "Exercise physiology, biomechanics, and wellness fundamentals (15 hrs)", hours: 15 },
      { title: "Module 2: Athlete Fitness Assessment & Program Design", description: "Anthropometry, endurance/strength testing, and periodization (20 hrs)", hours: 20 },
      { title: "Module 3: Sports Nutrition, Hydration & Recovery", description: "Balanced nutrition planning, meal timing, and recovery protocols (20 hrs)", hours: 20 },
      { title: "Module 4: Injury Prevention & Field Practicum", description: "Warm-up routines, first-aid basics, and supervised coaching (30 hrs)", hours: 30 },
      { title: "Module 5: Progress Tracking & Report Writing", description: "Participant fitness logs, analysis, and structured documentation (20 hrs)", hours: 20 },
      { title: "Module 6: Final Presentation, Report Submission & Viva", description: "Final internship report submission and viva-voce evaluation (15 hrs)", hours: 15 },
    ],
  },
  {
    pathwayId: "pwy_int_ba_music",
    courseId: "crs_int_ba_music",
    slug: "internship-ba-music",
    title: "Music",
    shortDescription:
      "Applied 120-hour internship in music performance, composition, digital audio production, cultural documentation, and music education.",
    streamGroup: "ARTS",
    streamLabel: "BA – Music",
    eligibleProgramIds: ["prg_ba"],
    eligibleStreamIds: ["str_ba_music"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Performance & Production", "Folk & Classical Documentation", "Portfolio & Viva"],
    modules: [
      { title: "Module 1: Foundations of Music Theory & Cultural Heritage", description: "Core musical notation, ragas/scales, and regional traditions (15 hrs)", hours: 15 },
      { title: "Module 2: Vocal / Instrumental Practice & Performance Skills", description: "Technique drills, stage presence, and repertoire planning (20 hrs)", hours: 20 },
      { title: "Module 3: Digital Audio, Recording & Production Basics", description: "DAW workflows, mixing essentials, and acoustic recording (20 hrs)", hours: 20 },
      { title: "Module 4: Field Project & Music Documentation / Teaching", description: "Archival recordings, workshops, or community music sessions (30 hrs)", hours: 30 },
      { title: "Module 5: Portfolio Curation & Report Writing", description: "Audio/video portfolio assembly and structured internship report (20 hrs)", hours: 20 },
      { title: "Module 6: Final Showcase, Submission & Viva", description: "Live/recorded showcase, final report, and viva-voce evaluation (15 hrs)", hours: 15 },
    ],
  },

  // =========================================================================
  // 1B. Open to All Streams — Physical Education & Music (2 Projects)
  // =========================================================================
  {
    pathwayId: "pwy_int_common_phys_ed",
    courseId: "crs_int_common_phys_ed",
    slug: "internship-physical-education",
    title: "Physical Education",
    shortDescription:
      "Applied 120-hour internship in sports science, fitness assessment, wellness programming, and community physical education initiatives.",
    streamGroup: "COMMON",
    streamLabel: "Open to All Streams",
    eligibleProgramIds: [
      "prg_ba",
      "prg_ma",
      "prg_bcom",
      "prg_mcom",
      "prg_bba",
      "prg_bca",
      "prg_btech",
      "prg_bsc",
      "prg_pgdca",
      "prg_other",
    ],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Fitness & Wellness Assessment", "Community Sports Outreach", "Final Report & Viva"],
    modules: [
      { title: "Module 1: Foundations of Physical Education & Sports Science", description: "Exercise physiology, biomechanics, and wellness fundamentals (15 hrs)", hours: 15 },
      { title: "Module 2: Fitness Assessment & Training Program Design", description: "Anthropometry, endurance/strength testing, and periodization (20 hrs)", hours: 20 },
      { title: "Module 3: Sports Psychology, Nutrition & Injury Prevention", description: "Athlete mindset, recovery protocols, and first-aid basics (20 hrs)", hours: 20 },
      { title: "Module 4: Field Practicum & Community Fitness Outreach", description: "Supervised coaching, campus wellness drives, and activity logs (30 hrs)", hours: 30 },
      { title: "Module 5: Data Tracking, Report Writing & Campaign", description: "Participant progress analysis and structured documentation (20 hrs)", hours: 20 },
      { title: "Module 6: Final Presentation, Report Submission & Viva", description: "Final internship report submission and viva-voce evaluation (15 hrs)", hours: 15 },
    ],
  },
  {
    pathwayId: "pwy_int_common_music",
    courseId: "crs_int_common_music",
    slug: "internship-music",
    title: "Music",
    shortDescription:
      "Applied 120-hour internship in music performance, composition, digital audio production, cultural documentation, and music education.",
    streamGroup: "COMMON",
    streamLabel: "Open to All Streams",
    eligibleProgramIds: [
      "prg_ba",
      "prg_ma",
      "prg_bcom",
      "prg_mcom",
      "prg_bba",
      "prg_bca",
      "prg_btech",
      "prg_bsc",
      "prg_pgdca",
      "prg_other",
    ],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Performance & Production", "Folk & Classical Documentation", "Portfolio & Viva"],
    modules: [
      { title: "Module 1: Foundations of Music Theory & Cultural Heritage", description: "Core musical notation, ragas/scales, and regional traditions (15 hrs)", hours: 15 },
      { title: "Module 2: Vocal / Instrumental Practice & Performance Skills", description: "Technique drills, stage presence, and repertoire planning (20 hrs)", hours: 20 },
      { title: "Module 3: Digital Audio, Recording & Production Basics", description: "DAW workflows, mixing essentials, and acoustic recording (20 hrs)", hours: 20 },
      { title: "Module 4: Field Project & Music Documentation / Teaching", description: "Archival recordings, workshops, or community music sessions (30 hrs)", hours: 30 },
      { title: "Module 5: Portfolio Curation & Report Writing", description: "Audio/video portfolio assembly and structured internship report (20 hrs)", hours: 20 },
      { title: "Module 6: Final Showcase, Submission & Viva", description: "Live/recorded showcase, final report, and viva-voce evaluation (15 hrs)", hours: 15 },
    ],
  },

  // =========================================================================
  // 2. B.Com / BBA – Commerce & Management (4 Projects + Other)
  // =========================================================================
  {
    pathwayId: "pwy_int_comm_startup",
    courseId: "crs_int_comm_startup",
    slug: "internship-commerce-entrepreneurship-startup",
    title: "Entrepreneurship & Startup Development",
    shortDescription:
      "Work with early-stage startups to validate business models, value propositions, go-to-market plans, and scalable growth roadmaps.",
    streamGroup: "COMMERCE",
    streamLabel: "B.Com / BBA – Commerce & Management",
    eligibleProgramIds: ["prg_bcom", "prg_bba", "prg_mcom"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Live Startup Problem-Solving", "Business Model & GTM Strategy", "Final Pitch & Report"],
    modules: COMMERCE_MODULES,
  },
  {
    pathwayId: "pwy_int_comm_msme",
    courseId: "crs_int_comm_msme",
    slug: "internship-commerce-msme-growth",
    title: "MSME Growth & Business Development",
    shortDescription:
      "Diagnose operational bottlenecks, distribution expansion, digital adoption, and sales pipeline growth for local MSMEs.",
    streamGroup: "COMMERCE",
    streamLabel: "B.Com / BBA – Commerce & Management",
    eligibleProgramIds: ["prg_bcom", "prg_bba", "prg_mcom"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Live MSME Engagement", "Digital & Sales Pipeline Audit", "Actionable Growth Plan"],
    modules: COMMERCE_MODULES,
  },
  {
    pathwayId: "pwy_int_comm_market",
    courseId: "crs_int_comm_market",
    slug: "internship-commerce-market-research",
    title: "Market Research & Consumer Behaviour",
    shortDescription:
      "Conduct primary customer surveys, competitor benchmarking, brand positioning audits, and retention studies for regional businesses.",
    streamGroup: "COMMERCE",
    streamLabel: "B.Com / BBA – Commerce & Management",
    eligibleProgramIds: ["prg_bcom", "prg_bba", "prg_mcom"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Customer Satisfaction Surveys", "Competitor Benchmarking", "Marketing & Retention Report"],
    modules: COMMERCE_MODULES,
  },
  {
    pathwayId: "pwy_int_comm_finance",
    courseId: "crs_int_comm_finance",
    slug: "internship-commerce-financial-analysis",
    title: "Financial Analysis & Business Planning",
    shortDescription:
      "Analyse revenue, cost structures, working capital, pricing, and digital bookkeeping to prepare structured MSME financial plans.",
    streamGroup: "COMMERCE",
    streamLabel: "B.Com / BBA – Commerce & Management",
    eligibleProgramIds: ["prg_bcom", "prg_bba", "prg_mcom"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Cost & Profitability Analysis", "Working Capital Study", "Structured Business Plan"],
    modules: COMMERCE_MODULES,
  },

  // =========================================================================
  // 3. BCA / CS – Computer Applications & CS (5 Projects + Other)
  // =========================================================================
  {
    pathwayId: "pwy_int_bca_ml_industry",
    courseId: "crs_int_bca_ml_industry",
    slug: "internship-bca-ml-industry",
    title: "Machine Learning in Industry",
    shortDescription:
      "End-to-end Python, EDA, Scikit-learn models, hyperparameter tuning, and Flask/FastAPI deployment for churn, demand forecasting & credit risk.",
    streamGroup: "CS_IT",
    streamLabel: "BCA – Computer Applications & Computer Science",
    eligibleProgramIds: ["prg_bca", "prg_pgdca", "prg_btech", "prg_bsc"],
    eligibleStreamIds: ["str_bsc_cs", "str_btech_cse", "str_btech_cse_aids", "str_btech_it", "str_btech_aiml", "str_btech_ds"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Python, Pandas, Scikit-learn", "Flask / FastAPI REST Deployment", "GitHub Portfolio & Viva"],
    modules: TECH_MODULES,
  },
  {
    pathwayId: "pwy_int_bca_genai",
    courseId: "crs_int_bca_genai",
    slug: "internship-bca-generative-ai",
    title: "Generative AI",
    shortDescription:
      "Build practical LLM, prompt engineering, RAG (Retrieval-Augmented Generation), and FastAPI-backed Generative AI applications.",
    streamGroup: "CS_IT",
    streamLabel: "BCA – Computer Applications & Computer Science",
    eligibleProgramIds: ["prg_bca", "prg_pgdca", "prg_btech", "prg_bsc"],
    eligibleStreamIds: ["str_bsc_cs", "str_btech_cse", "str_btech_cse_aids", "str_btech_it", "str_btech_aiml", "str_btech_ds"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["LLMs, Embeddings & RAG Pipelines", "Working Prototype & API", "GitHub Portfolio & Report"],
    modules: TECH_MODULES,
  },
  {
    pathwayId: "pwy_int_bca_data_eng",
    courseId: "crs_int_bca_data_eng",
    slug: "internship-bca-data-engineering",
    title: "Data Engineering",
    shortDescription:
      "Design ETL/ELT pipelines, SQL & Python data workflows, data cleaning, schema modelling, and analytics-ready datasets.",
    streamGroup: "CS_IT",
    streamLabel: "BCA – Computer Applications & Computer Science",
    eligibleProgramIds: ["prg_bca", "prg_pgdca", "prg_btech", "prg_bsc"],
    eligibleStreamIds: ["str_bsc_cs", "str_btech_cse", "str_btech_cse_aids", "str_btech_it", "str_btech_aiml", "str_btech_ds"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Python & SQL ETL Pipelines", "Data Quality & Validation", "End-to-End Pipeline Project"],
    modules: TECH_MODULES,
  },
  {
    pathwayId: "pwy_int_bca_agentic",
    courseId: "crs_int_bca_agentic",
    slug: "internship-bca-agentic-ai",
    title: "Agentic AI",
    shortDescription:
      "Develop autonomous tool-using AI agents, multi-step reasoning workflows, evaluation harnesses, and API-served agent prototypes.",
    streamGroup: "CS_IT",
    streamLabel: "BCA – Computer Applications & Computer Science",
    eligibleProgramIds: ["prg_bca", "prg_pgdca", "prg_btech", "prg_bsc"],
    eligibleStreamIds: ["str_bsc_cs", "str_btech_cse", "str_btech_cse_aids", "str_btech_it", "str_btech_aiml", "str_btech_ds"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Tool-Calling & Multi-Agent Flows", "Agent Evaluation & Guardrails", "Deployed Prototype & GitHub"],
    modules: TECH_MODULES,
  },
  {
    pathwayId: "pwy_int_bca_cv",
    courseId: "crs_int_bca_cv",
    slug: "internship-bca-computer-vision",
    title: "Computer Vision",
    shortDescription:
      "Build image classification, object detection, and visual inspection prototypes (e.g., waste classification, quality & regional vision tasks).",
    streamGroup: "CS_IT",
    streamLabel: "BCA – Computer Applications & Computer Science",
    eligibleProgramIds: ["prg_bca", "prg_pgdca", "prg_btech", "prg_bsc"],
    eligibleStreamIds: ["str_bsc_cs", "str_btech_cse", "str_btech_cse_aids", "str_btech_it", "str_btech_aiml", "str_btech_ds"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Image Preprocessing & CNNs", "Inference API & Demo", "GitHub Portfolio & Viva"],
    modules: TECH_MODULES,
  },

  // =========================================================================
  // 4. B.Sc. – Physics, Mathematics & Chemistry (15 Projects: 5 per subject)
  // =========================================================================
  // 4A. Physics (5 Projects)
  {
    pathwayId: "pwy_int_bsc_phy_motion",
    courseId: "crs_int_bsc_phy_motion",
    slug: "internship-bsc-physics-motion-newtons-laws",
    title: "Predicting Physical Motion using Newton's Laws",
    shortDescription:
      "Model particle and rigid-body trajectories by embedding Newton's laws and constrained ODEs into Python numerical & ML solvers.",
    streamGroup: "SCIENCE_PCM",
    streamLabel: "B.Sc. Physics",
    subject: "Physics",
    eligibleProgramIds: ["prg_bsc"],
    eligibleStreamIds: ["str_bsc_phy", "str_bsc_nm"],
    excludeStreamIds: ["str_bsc_cs", "str_bsc_med", "str_bsc_biotech", "str_bsc_microbio"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Constrained ODEs & Newton's Laws", "Python, SciPy & PyTorch", "Validation Report & Viva"],
    modules: SCIENCE_MODULES,
  },
  {
    pathwayId: "pwy_int_bsc_phy_pinns",
    courseId: "crs_int_bsc_phy_pinns",
    slug: "internship-bsc-physics-odes-pinns",
    title: "Solving Differential Equations using PINNs",
    shortDescription:
      "Build Physics-Informed Neural Networks (PINNs) that embed differential equation residuals and boundary conditions directly into the loss function.",
    streamGroup: "SCIENCE_PCM",
    streamLabel: "B.Sc. Physics",
    subject: "Physics",
    eligibleProgramIds: ["prg_bsc"],
    eligibleStreamIds: ["str_bsc_phy", "str_bsc_nm"],
    excludeStreamIds: ["str_bsc_cs", "str_bsc_med", "str_bsc_biotech", "str_bsc_microbio"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["PyTorch / DeepXDE PINNs", "Analytical Benchmarking", "Scientific Report & Viva"],
    modules: SCIENCE_MODULES,
  },
  {
    pathwayId: "pwy_int_bsc_phy_heat",
    courseId: "crs_int_bsc_phy_heat",
    slug: "internship-bsc-physics-heat-transfer",
    title: "Heat Transfer Prediction & Simulation",
    shortDescription:
      "Simulate 1D/2D heat conduction and temperature distribution using finite-difference solvers and SciML surrogate models.",
    streamGroup: "SCIENCE_PCM",
    streamLabel: "B.Sc. Physics",
    subject: "Physics",
    eligibleProgramIds: ["prg_bsc"],
    eligibleStreamIds: ["str_bsc_phy", "str_bsc_nm"],
    excludeStreamIds: ["str_bsc_cs", "str_bsc_med", "str_bsc_biotech", "str_bsc_microbio"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["1D/2D Heat Equation PDE", "Surrogate Modelling", "Validation Report & Viva"],
    modules: SCIENCE_MODULES,
  },
  {
    pathwayId: "pwy_int_bsc_phy_osc",
    courseId: "crs_int_bsc_phy_osc",
    slug: "internship-bsc-physics-oscillatory-systems",
    title: "Predicting Oscillatory Systems",
    shortDescription:
      "Analyse Simple Harmonic Motion (SHM) and damped/forced oscillators with SciPy ODE solvers and physics-constrained ML.",
    streamGroup: "SCIENCE_PCM",
    streamLabel: "B.Sc. Physics",
    subject: "Physics",
    eligibleProgramIds: ["prg_bsc"],
    eligibleStreamIds: ["str_bsc_phy", "str_bsc_nm"],
    excludeStreamIds: ["str_bsc_cs", "str_bsc_med", "str_bsc_biotech", "str_bsc_microbio"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["SHM & Damped Oscillations", "Phase-Space Analysis", "Validation Report & Viva"],
    modules: SCIENCE_MODULES,
  },
  {
    pathwayId: "pwy_int_bsc_phy_circuits",
    courseId: "crs_int_bsc_phy_circuits",
    slug: "internship-bsc-physics-electrical-circuits",
    title: "Computational Study of Electrical Circuits",
    shortDescription:
      "Model RC and RLC transient differential equations and predict circuit responses using numerical and SciML techniques.",
    streamGroup: "SCIENCE_PCM",
    streamLabel: "B.Sc. Physics",
    subject: "Physics",
    eligibleProgramIds: ["prg_bsc"],
    eligibleStreamIds: ["str_bsc_phy", "str_bsc_nm"],
    excludeStreamIds: ["str_bsc_cs", "str_bsc_med", "str_bsc_biotech", "str_bsc_microbio"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["RC & RLC Differential Equations", "Transient Response Modelling", "Validation Report & Viva"],
    modules: SCIENCE_MODULES,
  },

  // 4B. Mathematics (5 Projects)
  {
    pathwayId: "pwy_int_bsc_math_odes",
    courseId: "crs_int_bsc_math_odes",
    slug: "internship-bsc-math-ml-vs-numerical",
    title: "Solving Differential Equations using ML vs. Numerical Methods",
    shortDescription:
      "Benchmark neural differential equation solvers against classical Euler and Runge-Kutta (RK4) methods on accuracy and stability.",
    streamGroup: "SCIENCE_PCM",
    streamLabel: "B.Sc. Mathematics",
    subject: "Mathematics",
    eligibleProgramIds: ["prg_bsc"],
    eligibleStreamIds: ["str_bsc_math", "str_bsc_nm"],
    excludeStreamIds: ["str_bsc_cs", "str_bsc_med", "str_bsc_biotech", "str_bsc_microbio"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Euler & Runge-Kutta vs ML", "Accuracy & Stability Benchmarks", "Mathematical Report & Viva"],
    modules: SCIENCE_MODULES,
  },
  {
    pathwayId: "pwy_int_bsc_math_approx",
    courseId: "crs_int_bsc_math_approx",
    slug: "internship-bsc-math-function-approximation",
    title: "Function Approximation using Neural Networks",
    shortDescription:
      "Study universal approximation, activation functions, interpolation vs extrapolation, and generalisation bounds in neural networks.",
    streamGroup: "SCIENCE_PCM",
    streamLabel: "B.Sc. Mathematics",
    subject: "Mathematics",
    eligibleProgramIds: ["prg_bsc"],
    eligibleStreamIds: ["str_bsc_math", "str_bsc_nm"],
    excludeStreamIds: ["str_bsc_cs", "str_bsc_med", "str_bsc_biotech", "str_bsc_microbio"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Generalisation & Approximation", "Python & PyTorch Experiments", "Mathematical Report & Viva"],
    modules: SCIENCE_MODULES,
  },
  {
    pathwayId: "pwy_int_bsc_math_opt",
    courseId: "crs_int_bsc_math_opt",
    slug: "internship-bsc-math-optimisation-gradient-descent",
    title: "Mathematical Optimisation & Gradient Descent",
    shortDescription:
      "Investigate convexity, step-size selection, momentum, Adam, and convergence rates across analytical and ML loss landscapes.",
    streamGroup: "SCIENCE_PCM",
    streamLabel: "B.Sc. Mathematics",
    subject: "Mathematics",
    eligibleProgramIds: ["prg_bsc"],
    eligibleStreamIds: ["str_bsc_math", "str_bsc_nm"],
    excludeStreamIds: ["str_bsc_cs", "str_bsc_med", "str_bsc_biotech", "str_bsc_microbio"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Gradient Descent Convergence", "Convex & Non-Convex Landscapes", "Mathematical Report & Viva"],
    modules: SCIENCE_MODULES,
  },
  {
    pathwayId: "pwy_int_bsc_math_nonlinear",
    courseId: "crs_int_bsc_math_nonlinear",
    slug: "internship-bsc-math-nonlinear-dynamical-systems",
    title: "Predicting Nonlinear Dynamical Systems",
    shortDescription:
      "Model coupled nonlinear ODEs, bifurcations, and chaotic/periodic trajectories using Python numerical integrators and SciML.",
    streamGroup: "SCIENCE_PCM",
    streamLabel: "B.Sc. Mathematics",
    subject: "Mathematics",
    eligibleProgramIds: ["prg_bsc"],
    eligibleStreamIds: ["str_bsc_math", "str_bsc_nm"],
    excludeStreamIds: ["str_bsc_cs", "str_bsc_med", "str_bsc_biotech", "str_bsc_microbio"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Coupled Nonlinear Systems", "Trajectory Prediction & Error", "Mathematical Report & Viva"],
    modules: SCIENCE_MODULES,
  },
  {
    pathwayId: "pwy_int_bsc_math_error",
    courseId: "crs_int_bsc_math_error",
    slug: "internship-bsc-math-numerical-error-analysis",
    title: "Numerical Approximation & Error Analysis",
    shortDescription:
      "Quantify truncation, discretisation, and rounding errors across numerical quadrature, differentiation, and ML surrogates.",
    streamGroup: "SCIENCE_PCM",
    streamLabel: "B.Sc. Mathematics",
    subject: "Mathematics",
    eligibleProgramIds: ["prg_bsc"],
    eligibleStreamIds: ["str_bsc_math", "str_bsc_nm"],
    excludeStreamIds: ["str_bsc_cs", "str_bsc_med", "str_bsc_biotech", "str_bsc_microbio"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Truncation & Discretisation Error", "Numerical Quadrature & ODEs", "Mathematical Report & Viva"],
    modules: SCIENCE_MODULES,
  },

  // 4C. Chemistry (5 Projects)
  {
    pathwayId: "pwy_int_bsc_chem_mol",
    courseId: "crs_int_bsc_chem_mol",
    slug: "internship-bsc-chem-molecular-property",
    title: "Molecular Property Prediction",
    shortDescription:
      "Predict solubility, boiling point, and physicochemical properties from molecular descriptors using Python and Scikit-learn.",
    streamGroup: "SCIENCE_PCM",
    streamLabel: "B.Sc. Chemistry",
    subject: "Chemistry",
    eligibleProgramIds: ["prg_bsc"],
    eligibleStreamIds: ["str_bsc_chem", "str_bsc_nm"],
    excludeStreamIds: ["str_bsc_cs", "str_bsc_med", "str_bsc_biotech", "str_bsc_microbio"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Molecular Descriptors & QSPR", "Solubility & Boiling Point ML", "Scientific Report & Viva"],
    modules: SCIENCE_MODULES,
  },
  {
    pathwayId: "pwy_int_bsc_chem_rxn",
    courseId: "crs_int_bsc_chem_rxn",
    slug: "internship-bsc-chem-reaction-data-analysis",
    title: "Chemical Reaction Data Analysis",
    shortDescription:
      "Analyse reactant combinations, temperature/catalyst conditions, and reaction yield modelling using exploratory data analysis and ML.",
    streamGroup: "SCIENCE_PCM",
    streamLabel: "B.Sc. Chemistry",
    subject: "Chemistry",
    eligibleProgramIds: ["prg_bsc"],
    eligibleStreamIds: ["str_bsc_chem", "str_bsc_nm"],
    excludeStreamIds: ["str_bsc_cs", "str_bsc_med", "str_bsc_biotech", "str_bsc_microbio"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Reaction Yield Modelling", "Condition Optimisation EDA", "Scientific Report & Viva"],
    modules: SCIENCE_MODULES,
  },
  {
    pathwayId: "pwy_int_bsc_chem_mat",
    courseId: "crs_int_bsc_chem_mat",
    slug: "internship-bsc-chem-material-properties",
    title: "Predicting Material Properties",
    shortDescription:
      "Build supervised ML models to predict hardness, electrical conductivity, and thermal traits of chemical materials.",
    streamGroup: "SCIENCE_PCM",
    streamLabel: "B.Sc. Chemistry",
    subject: "Chemistry",
    eligibleProgramIds: ["prg_bsc"],
    eligibleStreamIds: ["str_bsc_chem", "str_bsc_nm"],
    excludeStreamIds: ["str_bsc_cs", "str_bsc_med", "str_bsc_biotech", "str_bsc_microbio"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Conductivity & Thermal Traits", "Feature Importance Analysis", "Scientific Report & Viva"],
    modules: SCIENCE_MODULES,
  },
  {
    pathwayId: "pwy_int_bsc_chem_kinetics",
    courseId: "crs_int_bsc_chem_kinetics",
    slug: "internship-bsc-chem-reaction-kinetics",
    title: "Chemical Reaction Kinetics Modelling",
    shortDescription:
      "Model 1st-order and 2nd-order rate equations using SciPy ODE solvers and SciML rate-constant estimation.",
    streamGroup: "SCIENCE_PCM",
    streamLabel: "B.Sc. Chemistry",
    subject: "Chemistry",
    eligibleProgramIds: ["prg_bsc"],
    eligibleStreamIds: ["str_bsc_chem", "str_bsc_nm"],
    excludeStreamIds: ["str_bsc_cs", "str_bsc_med", "str_bsc_biotech", "str_bsc_microbio"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["1st & 2nd Order Rate Equations", "Inverse Rate-Constant Estimation", "Scientific Report & Viva"],
    modules: SCIENCE_MODULES,
  },
  {
    pathwayId: "pwy_int_bsc_chem_spectro",
    courseId: "crs_int_bsc_chem_spectro",
    slug: "internship-bsc-chem-spectroscopic-data",
    title: "Computational Analysis of Spectroscopic Data",
    shortDescription:
      "Apply PCA dimensionality reduction and classification algorithms to IR/UV-Vis spectroscopic datasets.",
    streamGroup: "SCIENCE_PCM",
    streamLabel: "B.Sc. Chemistry",
    subject: "Chemistry",
    eligibleProgramIds: ["prg_bsc"],
    eligibleStreamIds: ["str_bsc_chem", "str_bsc_nm"],
    excludeStreamIds: ["str_bsc_cs", "str_bsc_med", "str_bsc_biotech", "str_bsc_microbio"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["PCA & Spectral Classification", "Python & Scikit-learn", "Scientific Report & Viva"],
    modules: SCIENCE_MODULES,
  },

  // =========================================================================
  // 5. B.Sc. Medical – Botany & Zoology (1 Project)
  // =========================================================================
  {
    pathwayId: "pwy_int_bsc_med_crop",
    courseId: "crs_int_bsc_med_crop",
    slug: "internship-bsc-medical-crop-disease-detection",
    title: "Early Crop Disease and Pest Detection for Himachal Farmers",
    shortDescription:
      "Applied life-sciences and AI project studying regional crop/orchard diseases, pest symptoms, dataset curation, and early detection prototypes for HP farmers.",
    streamGroup: "SCIENCE_MED",
    streamLabel: "B.Sc. Medical – Botany & Zoology",
    eligibleProgramIds: ["prg_bsc"],
    eligibleStreamIds: ["str_bsc_med"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Botany & Pest Symptom Study", "Regional Crop Dataset & Detection", "Scientific Report & Viva"],
    modules: SCIENCE_MODULES,
  },

  // =========================================================================
  // 6. Biotechnology (1 Project)
  // =========================================================================
  {
    pathwayId: "pwy_int_bsc_biotech_protein",
    courseId: "crs_int_bsc_biotech_protein",
    slug: "internship-biotechnology-protein-enzyme-engineering",
    title: "Protein & Enzyme Engineering",
    shortDescription:
      "Computational biotechnology & AI project exploring protein sequences, structure-function relationships, enzyme stability, and predictive modelling.",
    streamGroup: "BIOTECH",
    streamLabel: "Biotechnology",
    eligibleProgramIds: ["prg_bsc"],
    eligibleStreamIds: ["str_bsc_biotech", "str_bsc_microbio"],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    highlights: ["Sequence & Structure Analysis", "Enzyme Property Modelling", "Scientific Report & Viva"],
    modules: SCIENCE_MODULES,
  },

  // =========================================================================
  // 7. Custom "Other" Project Track (Hidden from default list; used when student enters custom topic)
  // =========================================================================
  {
    pathwayId: "pwy_int_custom_project",
    courseId: "crs_int_custom_project",
    slug: "internship-custom-applied-project",
    title: "Custom Applied Internship Project (120 Hours)",
    shortDescription:
      "Student-proposed applied project track reviewed and mentored under the 120-hour structured internship framework.",
    streamGroup: "CUSTOM",
    streamLabel: "Custom Project Track",
    eligibleProgramIds: [],
    duration: "120 Hours (8–10 Weeks)",
    totalHours: 120,
    pricePaise: INTERNSHIP_FEE_PAISE,
    basePaise: INTERNSHIP_BASE_PAISE,
    gstPaise: INTERNSHIP_GST_PAISE,
    mrpPaise: 299900,
    isPublic: false,
    highlights: ["Custom Topic Scoped with Mentor", "120-Hour Logbook & Report", "Verified Completion Certificate"],
    modules: TECH_MODULES,
  },
];

const LEGACY_SEEDED_INTERNSHIP_IDS = [
  "pwy_int_ba_climate",
  "pwy_int_bcom_msme",
  "pwy_int_bba_strategy",
  "pwy_int_bca_industry",
  "pwy_int_bca_himachal",
  "pwy_int_bsc_physics",
  "pwy_int_bsc_math",
  "pwy_int_bsc_chem",
  "pwy_int_common_phys_ed",
  "pwy_int_common_music",
];

/**
 * Idempotently seeds the structured 120-hour internship pathways, courses,
 * modules, and ₹988 offerings_pricing rows (ON CONFLICT DO NOTHING so admin edits survive).
 */
export async function syncInternshipCourses(): Promise<{ synced: number }> {
  const client = await pool.connect();
  let synced = 0;

  try {
    await client.query("BEGIN");

    // Soft-deactivate superseded v1 seed IDs in both offerings_pricing and pathways
    await client.query(
      `UPDATE public.offerings_pricing
       SET is_active = false, is_public = false, updated_at = NOW()
       WHERE item_type = 'PATHWAY' AND item_id = ANY($1::text[])`,
      [LEGACY_SEEDED_INTERNSHIP_IDS]
    );
    await client.query(
      `UPDATE public.pathways
       SET is_active = false, status = 'DRAFT', updated_at = NOW()
       WHERE id = ANY($1::text[])`,
      [LEGACY_SEEDED_INTERNSHIP_IDS]
    );

    for (const def of INTERNSHIP_COURSES) {
      const isPublic = def.isPublic !== false;
      const metadataJson = JSON.stringify({
        isInternship: true,
        isCustomPlaceholder: def.streamGroup === "CUSTOM",
        streamGroup: def.streamGroup,
        streamLabel: def.streamLabel,
        subject: def.subject || null,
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

      // 1. Insert Pathway if not already present (preserve admin edits)
      await client.query(
        `INSERT INTO public.pathways (id, title, slug, short_description, description, price_paise, status, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, 'PUBLISHED', true)
         ON CONFLICT (id) DO NOTHING`,
        [def.pathwayId, def.title, def.slug, def.shortDescription, def.shortDescription, def.pricePaise]
      );

      // 2. Insert Course if not already present
      await client.query(
        `INSERT INTO public.courses (id, title, slug, short_description, description, price_paise, mrp_paise, metadata, status, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, 'PUBLISHED', true)
         ON CONFLICT (id) DO NOTHING`,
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

      // 4. Do NOT auto-seed empty placeholder modules (mod_int_*).
      //    Clean up any previously seeded empty mod_int_* modules that have 0 lessons attached.
      await client.query(
        `DELETE FROM public.course_modules cm
         USING public.modules m
         WHERE m.id = cm.module_id
           AND cm.course_id = $1
           AND m.id LIKE 'mod_int_%'
           AND NOT EXISTS (
             SELECT 1 FROM public.module_lessons ml WHERE ml.module_id = m.id
           )`,
        [def.courseId]
      );
      await client.query(
        `DELETE FROM public.modules m
         WHERE m.id LIKE 'mod_int_%'
           AND m.id LIKE $1
           AND NOT EXISTS (
             SELECT 1 FROM public.module_lessons ml WHERE ml.module_id = m.id
           )`,
        [`mod_${def.pathwayId.replace(/^pwy_/, "")}_m%`]
      );

      // 5. Insert Offerings Pricing (₹988 incl. 18% GST) if not already present,
      //    and ensure subject/eligibleStreamIds are synced for B.Sc. PCM seeded tracks.
      await client.query(
        `INSERT INTO public.offerings_pricing
           (item_type, item_id, title, description, slug, price_paise, mrp_paise, currency, is_free, is_active, is_public, metadata)
         VALUES
           ('PATHWAY', $1, $2, $3, $4, $5, $6, 'INR', false, true, $7, $8::jsonb)
         ON CONFLICT (item_type, item_id) DO UPDATE SET
           metadata = public.offerings_pricing.metadata || jsonb_build_object(
             'subject', ($8::jsonb)->'subject',
             'eligibleStreamIds', ($8::jsonb)->'eligibleStreamIds'
           ),
           updated_at = NOW()
         WHERE public.offerings_pricing.item_id LIKE 'pwy_int_bsc_%'`,
        [def.pathwayId, def.title, def.shortDescription, def.slug, def.pricePaise, def.mrpPaise, isPublic, metadataJson]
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
