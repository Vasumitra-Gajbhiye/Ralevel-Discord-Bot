/**
 * Exam board pages that /study grade-thresholds and /study exam-timetable link to. A checked-in
 * snapshot: the bot never fetches these pages, it only gives out the links.
 *
 * Only add a link after opening it signed out and reading the page. Take the
 * series, syllabus and board from the page itself, never from its URL or an older
 * link. Each publisher has exactly one host, so a Pearson link can never carry a
 * Cambridge label. Admins can withdraw a link in Settings → Study tools without a
 * deploy: IDs share that list with resourceCatalogue.js, so they must stay unique
 * across both. "Results guide" and "Timetable finder" in docs/systems.md have the
 * update steps.
 */
const { CAMBRIDGE_THRESHOLDS } = require("./cambridgeThresholds");
const { isResourceStale } = require("./resourceCatalogue");

const VERIFIED_ON = "2026-12-22";

const PUBLISHERS = {
  cambridge: { name: "Cambridge International", host: "www.cambridgeinternational.org" },
  pearson: { name: "Pearson", host: "qualifications.pearson.com" },
  aqa: { name: "AQA", host: "www.aqa.org.uk" },
  ocr: { name: "OCR", host: "www.ocr.org.uk" },
};

// Which study feature shows the link
const LINK_FEATURES = { results: "Results guide", timetable: "Timetable finder" };

/** "s26" -> "June 2026". j = January, m = March, s = June, w = the autumn series. */
function describeSeries(series, publisher) {
  const month = {
    j: "January",
    m: "March",
    s: "June",
    w: publisher === "cambridge" ? "November" : "October",
  }[series[0]];
  return `${month} 20${series.slice(1)}`;
}

function officialLink({ publisher, path, ...fields }) {
  return {
    publisher,
    url: `https://${PUBLISHERS[publisher].host}${path}`,
    series: null,
    syllabus: null,
    published: true,
    verifiedOn: VERIFIED_ON,
    ...fields,
  };
}

/* ================= RESULTS ================= */

const results = (fields) => officialLink({ feature: "results", ...fields });

const CAMBRIDGE_INDEX =
  "/programmes-and-qualifications/cambridge-advanced/cambridge-international-as-and-a-levels/grade-threshold-tables/";
// The page of each series lists the document of every syllabus. Newest first.
const CAMBRIDGE_SERIES_PAGES = {
  s26: "june-2026",
  m26: "march-2026",
  w25: "november-2025",
  s25: "june-2025",
  m25: "march-2025",
  w24: "november-2024",
  s24: "june-2024",
  m24: "march-2024",
  w23: "november-2023",
  s23: "june-2023",
  m23: "march-2023",
  w22: "november-2022-grade-threshold-tables",
  s22: "june2022",
  m22: "march-2022",
};

const CAMBRIDGE_RESULTS = [
  results({
    id: "results-cambridge",
    publisher: "cambridge",
    kind: "index",
    title: "All grade threshold tables",
    path: CAMBRIDGE_INDEX,
  }),
  results({
    id: "results-cambridge-weighting",
    publisher: "cambridge",
    kind: "guide",
    title: "How paper marks become a grade",
    path: "/support-and-training-for-schools/support-for-teachers/converting-component-marks-into-syllabus-grades/",
  }),
  ...Object.entries(CAMBRIDGE_SERIES_PAGES).map(([series, slug]) =>
    results({
      id: `results-cambridge-${series}`,
      publisher: "cambridge",
      kind: "series",
      series,
      title: `${describeSeries(series, "cambridge")} grade thresholds, every subject`,
      path: `${CAMBRIDGE_INDEX}${slug}/`,
    }),
  ),
  ...Object.entries(CAMBRIDGE_THRESHOLDS).map(([key, { file, combinations, carriedForward }]) => {
    const [syllabus, series] = key.split("-");
    return results({
      id: `results-cambridge-${key}`,
      publisher: "cambridge",
      kind: "document",
      series,
      syllabus,
      title: `${syllabus} grade thresholds, ${describeSeries(series, "cambridge")}`,
      path: `/Images/${file}.pdf`,
      combinations: combinations.split(" | "),
      carriedForward: carriedForward.split(" | ").filter(Boolean),
    });
  }),
];

const PEARSON_SUPPORT = "/en/support/support-topics/results-certification";
const PEARSON_PDFS = "/content/dam/pdf/Support/Grade-boundaries";

const OTHER_RESULTS = [
  results({
    id: "results-pearson-converter",
    publisher: "pearson",
    kind: "converter",
    title: "Raw mark and UMS converter",
    path: `${PEARSON_SUPPORT}/understanding-marks-and-grades/converting-marks-points-and-grades.html`,
  }),
  results({
    id: "results-pearson",
    publisher: "pearson",
    kind: "index",
    title: "Grade boundaries, every series",
    path: `${PEARSON_SUPPORT}/grade-boundaries.html`,
  }),
  results({
    id: "results-pearson-ial-s26",
    publisher: "pearson",
    kind: "series",
    qualification: "pearson-ial",
    series: "s26",
    title: "International A Level grade boundaries, June 2026",
    path: `${PEARSON_PDFS}/International-A-level/grade-boundaries-june-2026-international-advanced-level.pdf`,
  }),
  results({
    id: "results-pearson-uk-s26",
    publisher: "pearson",
    kind: "series",
    qualification: "pearson-uk",
    series: "s26",
    title: "UK AS and A Level grade boundaries, June 2026",
    path: `${PEARSON_PDFS}/A-level/grade-boundaries-june-2026-gce.pdf`,
  }),
  results({
    id: "results-aqa",
    publisher: "aqa",
    kind: "index",
    title: "Grade boundaries, every series",
    path: "/exams-administration/results-days/grade-boundaries",
  }),
  results({
    id: "results-aqa-s26",
    publisher: "aqa",
    kind: "series",
    qualification: "aqa",
    series: "s26",
    title: "A-level grade boundaries, June 2026",
    path: "/files/paCVKfw5La60f7r6i5pOHf/63cb28a7468d750e12f2f8859cba85fbf62213d3.pdf",
  }),
  results({
    id: "results-ocr",
    publisher: "ocr",
    kind: "index",
    title: "Grade boundaries, every series",
    path: "/administration/grade-boundaries/",
  }),
  results({
    id: "results-ocr-s26",
    publisher: "ocr",
    kind: "series",
    qualification: "ocr",
    series: "s26",
    title: "AS and A Level grade boundaries, June 2026",
    path: "/Images/760861-as-and-a-level-grade-boundaries-june-2026.pdf",
  }),
];

/* ================= TIMETABLES ================= */

// Boards revise timetables between results, so these are rechecked sooner.
const TIMETABLE_STALE_DAYS = 45;
const timetable = (fields) =>
  officialLink({ feature: "timetable", staleAfterDays: TIMETABLE_STALE_DAYS, ...fields });

const CAMBRIDGE_TIMETABLING =
  "/exam-administration/cambridge-exams-officers-guide/phase-1-preparation/timetabling-exams";

// `status` and `version` are what the document says about itself, on its cover and at
// the bottom of its pages: "final", "provisional", or null if it doesn't say.
const CAMBRIDGE_TIMETABLES = [
  ["1", "766278-june-2027-zone-1-timetable"],
  ["2", "766279-june-2027-zone-2-timetable"],
  ["3", "766281-june-2027-zone-3-timetable"],
  ["4", "766282-june-2027-zone-4-timetable"],
  ["5", "766283-june-2027-zone-5-timetable"],
  ["6", "766284-june-2027-zone-6-timetable"],
  ["uk", "766280-june-2027-zone-3-uk-timetable"],
].map(([zone, file]) =>
  timetable({
    id: `timetable-cambridge-s27-${zone}`,
    publisher: "cambridge",
    kind: "document",
    series: "s27",
    zone,
    status: "final",
    version: "Version 1, November 2026",
    title: `June 2027 timetable, ${zone === "uk" ? "UK centres" : `zone ${zone}`}`,
    path: `/Images/${file}.pdf`,
  }),
);

const TIMETABLES = [
  ...CAMBRIDGE_TIMETABLES,
  // Only the March series page links this one, and it links no other zone. The file
  // name has no year, so a later March may replace it: read the cover again before
  // reusing this record for another series.
  timetable({
    id: "timetable-cambridge-m27-4",
    publisher: "cambridge",
    kind: "document",
    series: "m27",
    zone: "4",
    status: "final",
    version: "Version 1, July 2026",
    title: "March 2027 timetable, zone 4",
    path: "/Images/686092-cambridge-final-examination-timetable.pdf",
  }),
  timetable({
    id: "timetable-cambridge-march",
    publisher: "cambridge",
    kind: "march-index",
    title: "March series documents",
    path: "/exam-administration/march-series/",
  }),
  timetable({
    id: "timetable-cambridge",
    publisher: "cambridge",
    kind: "index",
    title: "Exam timetables, every zone",
    path: `${CAMBRIDGE_TIMETABLING}/exam-timetables/`,
  }),
  timetable({
    id: "timetable-cambridge-zones",
    publisher: "cambridge",
    kind: "zones",
    title: "Find your administrative zone",
    path: `${CAMBRIDGE_TIMETABLING}/administrative-zone/`,
  }),
  timetable({
    id: "timetable-cambridge-key-times",
    publisher: "cambridge",
    kind: "key-times",
    title: "Key Times",
    path: `${CAMBRIDGE_TIMETABLING}/key-times/`,
  }),
  timetable({
    id: "timetable-pearson",
    publisher: "pearson",
    kind: "index",
    title: "Exam timetables",
    path: "/en/support/support-topics/exams/exam-timetables.html",
  }),
  timetable({
    id: "timetable-pearson-start-times",
    publisher: "pearson",
    kind: "start-times",
    title: "International start times",
    path: "/en/support/support-topics/exams/exam-timetables/international-start-times.html",
  }),
  timetable({
    id: "timetable-aqa",
    publisher: "aqa",
    kind: "index",
    title: "Dates and timetables",
    path: "/exams-administration/dates-and-timetables",
  }),
  timetable({
    id: "timetable-ocr",
    publisher: "ocr",
    kind: "index",
    title: "Key dates and timetables",
    path: "/administration/key-dates-and-timetables/",
  }),
];

const OFFICIAL_LINKS = [...CAMBRIDGE_RESULTS, ...OTHER_RESULTS, ...TIMETABLES];

/* ================= CHECKS ================= */

/** Only https on the publisher's own host: no lookalikes, ports or credentials. */
function isAllowedOfficialUrl(value, publisher) {
  try {
    const url = new URL(value);
    return (
      Boolean(PUBLISHERS[publisher]) &&
      url.protocol === "https:" &&
      url.hostname === PUBLISHERS[publisher].host &&
      !url.port &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

function isUsableOfficialLink(link) {
  return Boolean(
    link?.published === true &&
      link.id &&
      link.title?.trim() &&
      LINK_FEATURES[link.feature] &&
      isAllowedOfficialUrl(link.url, link.publisher) &&
      /^\d{4}-\d{2}-\d{2}$/.test(link.verifiedOn),
  );
}

/** Usable links that no admin has withdrawn. */
function getActiveOfficialLinks(study, links = OFFICIAL_LINKS) {
  const withdrawn = new Set(study?.withdrawnResources ?? []);
  return links.filter((link) => isUsableOfficialLink(link) && !withdrawn.has(link.id));
}

module.exports = {
  LINK_FEATURES,
  OFFICIAL_LINKS,
  PUBLISHERS,
  TIMETABLE_STALE_DAYS,
  describeSeries,
  getActiveOfficialLinks,
  isAllowedOfficialUrl,
  isOfficialLinkStale: isResourceStale,
  isUsableOfficialLink,
};
