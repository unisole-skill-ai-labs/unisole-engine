import dotenv from "dotenv";

dotenv.config({ path: ".env.local" });
dotenv.config();

const REQUIRED_BASE = [
  "DATABASE_URL",
  "JWT_SECRET",
  "JWT_REFRESH_SECRET",
  "ALLOWED_ORIGINS",
  "CLIENT_URL",
  "SEO_URL",
];

const missing: string[] = [];

for (const key of REQUIRED_BASE) {
  if (!String(process.env[key] || "").trim()) {
    missing.push(key);
  }
}

const otpProvider = String(process.env.OTP_PROVIDER || "FAST2SMS").toUpperCase();
if (otpProvider === "FAST2SMS" && !String(process.env.FAST2SMS_API_KEY || "").trim()) {
  missing.push("FAST2SMS_API_KEY");
}

if (String(process.env.AI_FEATURES_ENABLED || "").toLowerCase() === "true") {
  const provider = String(process.env.LLM_PROVIDER || "gemini").toLowerCase();
  if (provider === "gemini" && !String(process.env.GEMINI_API_KEY || "").trim()) {
    missing.push("GEMINI_API_KEY");
  }
  if (provider === "groq" && !String(process.env.GROQ_API_KEY || "").trim()) {
    missing.push("GROQ_API_KEY");
  }
}

if (missing.length > 0) {
  console.error("Missing required production environment variables (names only):");
  for (const name of missing) {
    console.error(` - ${name}`);
  }
  process.exit(1);
}

console.log("OK: All required production environment variables are set.");
