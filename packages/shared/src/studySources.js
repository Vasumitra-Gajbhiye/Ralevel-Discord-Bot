/**
 * Courses and official sources behind the study reference cards. Kept apart
 * from the cards so other study features can reuse the same records.
 *
 * `edition` is what the linked PDF says about itself. `page` numbers used with
 * these sources are PDF pages, which match the printed ones.
 *
 * Only add a link after opening it signed out, and set `verifiedOn` to that day.
 */

const STUDY_COURSES = {
  9701: { code: "9701", name: "Chemistry", board: "Cambridge International" },
  9702: { code: "9702", name: "Physics", board: "Cambridge International" },
  9708: { code: "9708", name: "Economics", board: "Cambridge International" },
};

const CAMBRIDGE = "Cambridge International";
const VERIFIED_ON = "2026-12-22";

const CHEMISTRY_2025 =
  "https://www.cambridgeinternational.org/Images/664563-2025-2027-syllabus.pdf";
const CHEMISTRY_2028 =
  "https://www.cambridgeinternational.org/Images/744624-2028-2030-syllabus.pdf";
const PHYSICS_2025 =
  "https://www.cambridgeinternational.org/Images/664565-2025-2027-syllabus.pdf";
const PHYSICS_2028 =
  "https://www.cambridgeinternational.org/Images/744626-2028-2030-syllabus.pdf";
const ECONOMICS_2026 =
  "https://www.cambridgeinternational.org/Images/697423-2026-2028-syllabus.pdf";
const ECONOMICS_2029 =
  "https://www.cambridgeinternational.org/Images/764392-2029-syllabus.pdf";

function cambridgeSource(course, kind, title, years, edition, url) {
  return { title, publisher: CAMBRIDGE, course, kind, years, edition, url, verifiedOn: VERIFIED_ON };
}

const V2_2026 = "Version 2, October 2026";
const V1_2025 = "Version 1, September 2025";

const STUDY_SOURCES = {
  "cambridge-9701-2025": cambridgeSource(
    "9701", "syllabus", "9701 syllabus", "2025–2027", V2_2026, CHEMISTRY_2025,
  ),
  "cambridge-9701-2028": cambridgeSource(
    "9701", "syllabus", "9701 syllabus", "2028–2030", V1_2025, CHEMISTRY_2028,
  ),
  "cambridge-9702-2025": cambridgeSource(
    "9702", "syllabus", "9702 syllabus", "2025–2027", V2_2026, PHYSICS_2025,
  ),
  "cambridge-9702-2028": cambridgeSource(
    "9702", "syllabus", "9702 syllabus", "2028–2030", V1_2025, PHYSICS_2028,
  ),
  "cambridge-9708-2026": cambridgeSource(
    "9708", "syllabus", "9708 syllabus", "2026–2028", "Version 2, December 2025", ECONOMICS_2026,
  ),
  "cambridge-9708-2029": cambridgeSource(
    "9708", "syllabus", "9708 syllabus", "2029", V2_2026, ECONOMICS_2029,
  ),
  // Not separate booklets: these are sections of the syllabuses above.
  "cambridge-9701-2025-data": cambridgeSource(
    "9701", "data", "9701 Data section", "2025–2027", V2_2026, `${CHEMISTRY_2025}#page=80`,
  ),
  "cambridge-9701-2028-data": cambridgeSource(
    "9701", "data", "9701 Data section", "2028–2030", V1_2025, `${CHEMISTRY_2028}#page=80`,
  ),
  "cambridge-9702-2025-data": cambridgeSource(
    "9702", "data", "9702 Data and formulae", "2025–2027", V2_2026, `${PHYSICS_2025}#page=58`,
  ),
  "cambridge-9702-2028-data": cambridgeSource(
    "9702", "data", "9702 Data and formulas", "2028–2030", V1_2025, `${PHYSICS_2028}#page=58`,
  ),
  "rsc-periodic-table": {
    title: "RSC Periodic Table",
    publisher: "Royal Society of Chemistry",
    course: null,
    kind: "periodic-table",
    years: null,
    edition: null,
    url: "https://periodic-table.rsc.org/",
    verifiedOn: VERIFIED_ON,
  },
  "ciaaw-abridged-weights": {
    title: "Abridged Standard Atomic Weights 2024",
    publisher: "CIAAW/IUPAC",
    course: null,
    kind: "atomic-weights",
    years: null,
    edition: "2024",
    url: "https://www.ciaaw.org/abridged-atomic-weights.htm",
    verifiedOn: VERIFIED_ON,
  },
};

/** Official data pages for a course, newest syllabus last. */
function getCourseDataSources(course) {
  return Object.values(STUDY_SOURCES).filter(
    (s) => s.course === course && s.kind === "data",
  );
}

module.exports = { STUDY_COURSES, STUDY_SOURCES, getCourseDataSources };
