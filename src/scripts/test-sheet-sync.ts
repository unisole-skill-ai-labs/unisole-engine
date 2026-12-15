import assert from "assert";
import { matchCollegeText, type DbCollegeRow } from "../utils/college-matcher";
import {
  mapGoogleFormAcademicBranch,
  mapGoogleFormSubjectToStreamId,
  matchInternshipPathwayTitle,
  parseGoogleFormYearOfStudy,
} from "../services/internship.service";

const sampleDbColleges: DbCollegeRow[] = [
  {
    id: "col_rkmv",
    name: "Rajkiya Kanya Mahavidyalaya (RKMV), Shimla",
    shortName: "RKMV Shimla",
    slug: "rkmv-shimla",
  },
  {
    id: "col_kullu",
    name: "Government Degree College, Kullu",
    shortName: "GDC Kullu",
    slug: "gdc-kullu",
  },
  {
    id: "col_sanjauli",
    name: "Center of Excellence, Government College Sanjauli",
    shortName: "GDC Sanjauli",
    slug: "gdc-sanjauli",
  },
  {
    id: "col_rnt",
    name: "Rabindra Nath Tagore Government College, Sarkaghat",
    shortName: "RNT GC Sarkaghat",
    slug: "rnt-gc-sarkaghat",
  },
  {
    id: "col_mlsm",
    name: "Maharaja Lakshman Sen Memorial (MLSM) College, Sundernagar",
    shortName: "MLSM College Sundernagar",
    slug: "mlsm-college-sundernagar",
  },
  {
    id: "col_lbs",
    name: "Lal Bahadur Shastri Government Degree College, Saraswati Nagar (Sawra), Jubbal",
    shortName: "LBS GDC Saraswati Nagar",
    slug: "lbs-gdc-saraswati-nagar-jubbal",
  },
];

// 1. College matching tests (exact, alias, messy real sheet values, ambiguous, junk, unknown)
assert.strictEqual(matchCollegeText("RKMV", sampleDbColleges).collegeId, "col_rkmv");
assert.strictEqual(matchCollegeText("RKMV shimla", sampleDbColleges).collegeId, "col_rkmv");
assert.strictEqual(matchCollegeText("RKMV lakkar bazar", sampleDbColleges).collegeId, "col_rkmv");
assert.strictEqual(matchCollegeText("Gc kullu", sampleDbColleges).collegeId, "col_kullu");
assert.strictEqual(matchCollegeText("G.C. Kullu", sampleDbColleges).collegeId, "col_kullu");
assert.strictEqual(matchCollegeText("GDC Sanjauli", sampleDbColleges).collegeId, "col_sanjauli");
assert.strictEqual(matchCollegeText("Rabindra Nath Tagore", sampleDbColleges).collegeId, "col_rnt");
assert.strictEqual(matchCollegeText("Ravindra Nath Tagore College", sampleDbColleges).collegeId, "col_rnt");
assert.strictEqual(matchCollegeText("Rabindranath Tagore", sampleDbColleges).collegeId, "col_rnt");
assert.strictEqual(matchCollegeText("RNT", sampleDbColleges).collegeId, "col_rnt");
assert.strictEqual(matchCollegeText("RNTGC Sarkaghat", sampleDbColleges).collegeId, "col_rnt");
assert.strictEqual(matchCollegeText("RNT.GC.SARKAGHAT", sampleDbColleges).collegeId, "col_rnt");
assert.strictEqual(matchCollegeText("RNT GOVT. COLLEGE SARKAGHAT MANDI", sampleDbColleges).collegeId, "col_rnt");
assert.strictEqual(matchCollegeText("Government College kullu ", sampleDbColleges).collegeId, "col_kullu");
assert.strictEqual(matchCollegeText("MLSM", sampleDbColleges).collegeId, "col_mlsm");
assert.strictEqual(matchCollegeText("Lal Bahadur Shastri", sampleDbColleges).collegeId, "col_lbs");

// Ambiguous / generic -> should not force a wrong collegeId
assert.strictEqual(matchCollegeText("Shimla", sampleDbColleges).collegeId, null);
assert.strictEqual(matchCollegeText("Government College", sampleDbColleges).collegeId, null);

// Junk -> cleared
assert.strictEqual(matchCollegeText("test", sampleDbColleges).collegeName, null);
assert.strictEqual(matchCollegeText("a", sampleDbColleges).collegeName, null);

// Unlisted college -> collegeId null, preserves trimmed name
const unlisted = matchCollegeText("Shoolini University Solan", sampleDbColleges);
assert.strictEqual(unlisted.collegeId, null);
assert.strictEqual(unlisted.collegeName, "Shoolini University Solan");

// 2. Year of study parsing
assert.strictEqual(parseGoogleFormYearOfStudy("1st Year"), 1);
assert.strictEqual(parseGoogleFormYearOfStudy("2nd Year"), 2);
assert.strictEqual(parseGoogleFormYearOfStudy("3rd Year"), 3);
assert.strictEqual(parseGoogleFormYearOfStudy("4th Year"), 4);
assert.strictEqual(parseGoogleFormYearOfStudy("Other"), 0);
assert.strictEqual(parseGoogleFormYearOfStudy(""), null);

// 3. Academic branch mapping
assert.deepStrictEqual(mapGoogleFormAcademicBranch("BA – Arts & Humanities"), {
  programId: "prg_ba",
  streamId: null,
});
assert.deepStrictEqual(mapGoogleFormAcademicBranch("B.Com / BBA – Commerce & Management"), {
  programId: "prg_bcom",
  streamId: null,
});
assert.deepStrictEqual(
  mapGoogleFormAcademicBranch("BCA – Computer Applications & Computer Science"),
  { programId: "prg_bca", streamId: null }
);
assert.deepStrictEqual(
  mapGoogleFormAcademicBranch("B.Sc. – Physics / Mathematics / Chemistry"),
  { programId: "prg_bsc", streamId: null }
);
assert.deepStrictEqual(mapGoogleFormAcademicBranch("B.Sc. Medical – Botany / Zoology"), {
  programId: "prg_bsc",
  streamId: "str_bsc_med",
});
assert.deepStrictEqual(mapGoogleFormAcademicBranch("Biotechnology"), {
  programId: "prg_bsc",
  streamId: "str_bsc_biotech",
});

// 4. Subject -> B.Sc. stream mapping
assert.strictEqual(mapGoogleFormSubjectToStreamId("Chemistry"), "str_bsc_chem");
assert.strictEqual(mapGoogleFormSubjectToStreamId("Mathematics"), "str_bsc_math");
assert.strictEqual(mapGoogleFormSubjectToStreamId("Physics"), "str_bsc_phy");

// 5. Internship topic matching
const sampleCourses = [
  { pathwayId: "pwy_1", title: "Water Resources, Snowfall & Hydropower" },
  { pathwayId: "pwy_2", title: "Molecular Property Prediction" },
  { pathwayId: "pwy_3", title: "Machine Learning in Industry" },
];
assert.deepStrictEqual(
  matchInternshipPathwayTitle("Water Resources, Snowfall & Hydropower", sampleCourses),
  { selectedPathwayId: "pwy_1", customProjectTitle: null }
);
assert.deepStrictEqual(matchInternshipPathwayTitle("Other", sampleCourses), {
  selectedPathwayId: "pwy_int_custom_project",
  customProjectTitle: null,
});
assert.deepStrictEqual(matchInternshipPathwayTitle("My Custom AI Project", sampleCourses), {
  selectedPathwayId: "pwy_int_custom_project",
  customProjectTitle: "My Custom AI Project",
});

console.log("All Google Sheet sync matcher & mapper tests passed.");
