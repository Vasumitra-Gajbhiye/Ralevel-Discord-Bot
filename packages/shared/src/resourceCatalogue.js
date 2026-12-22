/**
 * Study links offered by /resource. A checked-in snapshot, because ralevel.com
 * has no public catalogue export yet (see "Resource finder" in docs/systems.md
 * for the update procedure and the export we would like).
 *
 * Only add a link after opening it signed out and reading the page: several
 * ralevel.com practice pages return 200 with placeholder text. Every alias must
 * describe something the page really covers. Admins can withdraw a link at any
 * time in Settings → Study tools without a deploy.
 *
 * - `ref` is the Cambridge topic number: "2" for a topic, "2.1" for a lesson.
 * - `level` is "AS", "A2" (the A Level only half) or null for both.
 * - `paper` is only set on question papers and mark schemes.
 * - `collection` marks pages that list several resources.
 */
const { STUDY_COURSES, STUDY_SOURCES } = require("./studySources");

const VERIFIED_ON = "2026-12-22";
const RALEVEL = "r/alevel";
const CAMBRIDGE = "Cambridge International";
const FREE = "Free, no sign-in";
const MIXED = "Free to open, but it links to other sites that may charge";

// Links unchecked for this long are shown with a warning.
const STALE_AFTER_DAYS = 180;
const DAY_MS = 24 * 60 * 60 * 1000;

const ALLOWED_HOSTS = new Set([
  "ralevel.com",
  "www.cambridgeinternational.org",
  "periodic-table.rsc.org",
]);

const RESOURCE_KINDS = {
  notes: "Notes",
  practice: "Practice",
  flashcards: "Flashcards",
  glossary: "Glossary",
  // Community answers, which come from the database (see answerRecord)
  answer: "Reviewed answer",
  "question-paper": "Question paper",
  "mark-scheme": "Mark scheme",
  archive: "Browse archive",
  syllabus: "Official syllabus",
  data: "Official data and formulas",
  "periodic-table": "Interactive periodic table",
};

function resource(fields) {
  return {
    level: null,
    ref: null,
    aliases: [],
    years: null,
    publisher: RALEVEL,
    access: FREE,
    collection: false,
    paper: null,
    published: true,
    verifiedOn: VERIFIED_ON,
    ...fields,
  };
}

/* ================= PHYSICS 9702 LESSONS ================= */

const PHYSICS_NOTES = "https://ralevel.com/learn/cambridge/as-level/physics/9702";

// Topic numbers match the 2025–2027 syllabus.
const PHYSICS_TOPICS = [
  {
    ref: "1",
    title: "Physical quantities and units",
    lessons: [
      ["Physical quantities", ["magnitude and unit", "estimates"]],
      ["SI units", ["base units", "derived units", "prefixes", "homogeneity", "homogeneous equations"]],
      [
        "Errors and uncertainties",
        ["systematic error", "random error", "zero error", "precision", "accuracy", "percentage uncertainty"],
      ],
      ["Scalars and vectors", ["scalar", "vector", "vector addition", "components"]],
    ],
  },
  {
    ref: "2",
    title: "Kinematics",
    lessons: [
      [
        "Equations of motion",
        ["suvat", "displacement-time graph", "velocity-time graph", "projectile", "free fall", "acceleration"],
      ],
    ],
  },
  {
    ref: "3",
    title: "Dynamics",
    lessons: [
      ["Momentum and Newton’s laws of motion", ["newtons second law", "mass and weight", "inertia", "resultant force"]],
      ["Non-uniform motion", ["terminal velocity", "drag", "air resistance", "friction"]],
      ["Linear momentum and its conservation", ["conservation of momentum", "collisions", "elastic collision", "inelastic collision"]],
    ],
  },
  {
    ref: "4",
    title: "Forces, density and pressure",
    lessons: [
      ["Turning effects of forces", ["moments", "torque of a couple", "centre of gravity"]],
      ["Equilibrium of forces", ["principle of moments", "vector triangle"]],
      ["Density and pressure", ["upthrust", "archimedes principle", "hydrostatic pressure"]],
    ],
  },
  {
    ref: "5",
    title: "Work, energy and power",
    lessons: [
      ["Energy conservation", ["work done", "efficiency", "power", "conservation of energy"]],
      ["Gravitational potential energy and kinetic energy", ["gpe", "ke"]],
    ],
  },
  {
    ref: "6",
    title: "Deformation of solids",
    lessons: [
      ["Stress and strain", ["hookes law", "spring constant", "young modulus", "limit of proportionality"]],
      ["Elastic and plastic behaviour", ["elastic limit", "elastic potential energy", "force-extension graph"]],
    ],
  },
  {
    ref: "7",
    title: "Waves",
    lessons: [
      [
        "Progressive waves",
        ["wave equation", "amplitude", "wavelength", "frequency", "phase difference", "intensity", "oscilloscope", "cro"],
      ],
      ["Transverse and longitudinal waves", ["compression", "rarefaction"]],
      ["Doppler effect for sound waves", ["observed frequency"]],
      ["Electromagnetic spectrum", ["em spectrum", "electromagnetic waves"]],
      ["Polarisation", ["polarization", "malus law", "polarising filter"]],
    ],
  },
  {
    ref: "8",
    title: "Superposition",
    lessons: [
      ["Stationary waves", ["standing waves", "node", "antinode"]],
      ["Diffraction", ["ripple tank"]],
      ["Interference", ["double slit", "double-slit", "young", "coherence", "path difference", "fringes"]],
      ["The diffraction grating", ["grating"]],
    ],
  },
  {
    ref: "9",
    title: "Electricity",
    lessons: [
      ["Electric current", ["charge carriers", "drift velocity", "number density"]],
      ["Potential difference and power", ["electrical power", "pd", "voltage"]],
      ["Resistance and resistivity", ["ohms law", "iv characteristics", "thermistor", "ldr", "light-dependent resistor"]],
    ],
  },
  {
    ref: "10",
    title: "D.C. circuits",
    lessons: [
      ["Practical circuits", ["electromotive force", "emf", "internal resistance", "circuit symbols"]],
      ["Kirchhoff’s laws", ["series and parallel resistors"]],
      ["Potential dividers", ["potentiometer", "galvanometer", "null method"]],
    ],
  },
  {
    ref: "11",
    title: "Particle physics",
    lessons: [
      [
        "Atoms, nuclei and radiation",
        ["isotopes", "nucleon number", "proton number", "alpha particle", "beta particle", "gamma radiation", "rutherford"],
      ],
      ["Fundamental particles", ["quarks", "leptons", "hadrons", "baryons", "mesons"]],
    ],
  },
];

/** "Kirchhoff’s laws" -> "kirchhoff-s-laws", as ralevel.com builds its paths. */
function slug(title) {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function physicsLesson(fields) {
  return resource({ course: "9702", kind: "notes", level: "AS", years: "2025–2027", ...fields });
}

const PHYSICS_LESSONS = PHYSICS_TOPICS.flatMap(({ ref, title, lessons }) => [
  physicsLesson({
    id: `9702-topic-${ref}`,
    ref,
    title,
    url: `${PHYSICS_NOTES}/${slug(title)}`,
    collection: true,
  }),
  ...lessons.map(([lesson, aliases], i) =>
    physicsLesson({
      id: `9702-lesson-${ref}-${i + 1}`,
      ref: `${ref}.${i + 1}`,
      title: lesson,
      aliases,
      url: `${PHYSICS_NOTES}/${slug(title)}/${slug(lesson)}`,
    }),
  ),
]);

/* ================= PHYSICS 9702 FLASHCARDS ================= */

const A2_DECKS = [
  ["12", "Motion in a circle", ["circular motion"]],
  ["13", "Gravitational fields"],
  ["14", "Temperature"],
  ["15", "Ideal gases"],
  ["16", "Thermodynamics"],
  ["17", "Oscillations", ["shm", "simple harmonic motion"]],
  ["18", "Electric fields"],
  ["19", "Capacitance", ["capacitors"]],
  ["20", "Magnetic fields"],
  ["21", "Alternating currents", ["ac"]],
  ["22", "Quantum physics"],
  ["23", "Nuclear physics", ["radioactive decay", "half-life"]],
  ["24", "Medical physics"],
];

const deck = (level) => ([ref, title, aliases = []]) =>
  resource({
    id: `9702-flashcards-${ref}`,
    course: "9702",
    kind: "flashcards",
    level,
    ref,
    title,
    aliases,
    // The D.C. circuits deck is the one path that isn't built from its title.
    url: `https://ralevel.com/flashcards/physics/${ref === "10" ? "dc-circuits" : slug(title)}`,
  });

const PHYSICS_DECKS = [
  ...PHYSICS_TOPICS.map(({ ref, title }) => deck("AS")([ref, title])),
  ...A2_DECKS.map(deck("A2")),
];

/* ================= WHOLE-COURSE PAGES ================= */

const yearRange = (from, to, skip = []) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i).filter((y) => !skip.includes(y));

/** The subject's sections on ralevel.com, plus Cambridge's own past paper page. */
function coursePages({ course, page, worksheetTitle, worksheetAliases = [], archiveYears }) {
  const { name } = STUDY_COURSES[course];
  const url = `https://ralevel.com/resources/${page}`;
  const collection = (fields) => resource({ course, collection: true, access: MIXED, ...fields });
  return [
    collection({
      id: `${course}-notes`,
      kind: "notes",
      title: `${name} community notes`,
      url: `${url}#notes`,
    }),
    collection({
      id: `${course}-worksheets`,
      kind: "practice",
      title: worksheetTitle,
      aliases: ["worksheets", "topical questions", ...worksheetAliases],
      url: `${url}#worksheets`,
    }),
    collection({
      id: `${course}-official-papers`,
      kind: "archive",
      title: `Cambridge ${name} past papers`,
      publisher: CAMBRIDGE,
      access: FREE,
      url: `https://www.cambridgeinternational.org/programmes-and-qualifications/cambridge-international-as-and-a-level-${page}-${course}/past-papers/`,
    }),
    collection({
      id: `${course}-papers`,
      kind: "archive",
      title: `${name} past papers by year`,
      access: FREE,
      url: `${url}?board=CAIE#papers`,
      // Years the page has a Cambridge paper set for.
      archiveYears,
    }),
  ];
}

const COURSE_PAGES = [
  resource({
    id: "9702-as-notes",
    course: "9702",
    kind: "notes",
    level: "AS",
    title: "Physics 9702 AS lessons",
    years: "2025–2027",
    url: PHYSICS_NOTES,
    collection: true,
  }),
  ...coursePages({
    course: "9702",
    page: "physics",
    worksheetTitle: "Physics worksheets and topical questions",
    archiveYears: yearRange(2010, 2025),
  }),
  resource({
    id: "9702-flashcards",
    course: "9702",
    kind: "flashcards",
    title: "Physics flashcards, all topics",
    url: "https://ralevel.com/flashcards/physics",
    collection: true,
  }),
  resource({
    id: "9702-glossary",
    course: "9702",
    kind: "glossary",
    level: "AS",
    title: "Physics glossary",
    aliases: ["definitions", "key terms"],
    url: `${PHYSICS_NOTES}/glossary`,
  }),
  ...coursePages({
    course: "9701",
    page: "chemistry",
    worksheetTitle: "Chemistry worksheets and topical questions",
    archiveYears: yearRange(2010, 2025),
  }),
  ...coursePages({
    course: "9708",
    page: "economics",
    worksheetTitle: "Economics worksheets and essay toolkit",
    worksheetAliases: ["essays", "essay technique", "evaluate", "evaluation"],
    // The page's 2017 and 2019 rows open the same file, so one of them is wrong.
    archiveYears: yearRange(2010, 2025, [2017, 2019]),
  }),
];

/* ================= SHARED WITH THE REFERENCE CARDS ================= */

const SOURCE_KINDS = { syllabus: "syllabus", data: "data", "periodic-table": "periodic-table" };

const REFERENCE_PAGES = Object.entries(STUDY_SOURCES)
  .filter(([, source]) => SOURCE_KINDS[source.kind])
  .map(([id, source]) =>
    resource({
      id,
      // The table has no course of its own, but it is Chemistry content.
      course: source.course ?? "9701",
      kind: SOURCE_KINDS[source.kind],
      title: source.years ? `${source.title} ${source.years}` : source.title,
      aliases: source.kind === "data" ? ["data booklet", "formula sheet", "data sheet"] : [],
      years: source.years,
      publisher: source.publisher,
      url: source.url,
      verifiedOn: source.verifiedOn,
    }),
  );

/* ================= RELEASED PAPERS ================= */

const PAPER_SERIES = { m: "February/March", s: "May/June", w: "October/November" };
const PAPER_TYPES = { qp: "question-paper", ms: "mark-scheme" };

// Released by Cambridge on each course's public past paper page. The syllabus,
// component and series come from the cover of each PDF, not from its file name:
// 9702/31's mark scheme is named "june-2023" but its cover says May/June 2024.
// [component, question paper, mark scheme]
const JUNE_2024 = {
  9701: [
    ["11", "567201-june-2024-question-paper-11", "567193-june-2024-mark-scheme-paper-11"],
    ["21", "567197-june-2024-question-paper-21", "567189-june-2024-mark-scheme-paper-21"],
    ["31", "567199-june-2024-question-paper-31", "567190-june-2024-mark-scheme-paper-31"],
    ["41", "606634-june-2024-question-paper-41", "606629-june-2024-mark-scheme-paper-41"],
    ["51", "606635-june-2024-question-paper-51", "606630-june-2024-mark-scheme-paper-51"],
  ],
  9702: [
    ["11", "567870-june-2024-question-paper-11", "567865-june-2024-mark-scheme-paper-11"],
    ["21", "567868-june-2024-question-paper-21", "567863-june-2024-mark-scheme-paper-21"],
    ["31", "567869-june-2024-question-paper-31", "567864-june-2023-mark-scheme-paper-31"],
    ["41", "567871-june-2024-question-paper-41", "567866-june-2024-mark-scheme-paper-41"],
    ["51", "567872-june-2024-question-paper-51", "567867-june-2024-mark-scheme-paper-51"],
  ],
  9708: [
    ["11", "567341-june-2024-question-paper-11", "567337-june-2024-mark-scheme-paper-11"],
    ["21", "567342-june-2024-question-paper-21", "567338-june-2024-mark-scheme-paper-21"],
    ["31", "567343-june-2024-question-paper-31", "567339-june-2024-mark-scheme-paper-31"],
    ["41", "673738-june-2024-question-paper-41", "673736-june-2024-mark-scheme-paper-41"],
  ],
};

function paperRecord({ course, component, series, year, type, url, ...rest }) {
  return resource({
    id: `${course}-${series}${String(year).slice(2)}-${type}-${component}`,
    course,
    kind: PAPER_TYPES[type],
    title: `${course}/${component} ${PAPER_SERIES[series]} ${year} ${RESOURCE_KINDS[PAPER_TYPES[type]].toLowerCase()}`,
    publisher: CAMBRIDGE,
    url,
    paper: { component, series, year, type },
    ...rest,
  });
}

const PAPERS = Object.entries(JUNE_2024).flatMap(([course, rows]) =>
  rows.flatMap(([component, ...files]) =>
    ["qp", "ms"].map((type, i) =>
      paperRecord({
        course,
        component,
        series: "s",
        year: 2024,
        type,
        url: `https://www.cambridgeinternational.org/Images/${files[i]}.pdf`,
      }),
    ),
  ),
);

/**
 * A published community answer. `topicRef` is its topic number: it isn't `ref`,
 * because an answer explains one thing and never covers the whole topic.
 */
const answerRecord = (fields) => resource({ kind: "answer", ...fields });

const RESOURCES = [
  ...COURSE_PAGES,
  ...PHYSICS_LESSONS,
  ...PHYSICS_DECKS,
  ...REFERENCE_PAGES,
  ...PAPERS,
];

/* ================= CHECKS ================= */

function isAllowedResourceUrl(value) {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      ALLOWED_HOSTS.has(url.hostname) &&
      !url.port &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

/** Drops drafts, blank rows and unexpected links, whatever the catalogue came from. */
function isUsableResource(entry) {
  return Boolean(
    entry?.published === true &&
      entry.id &&
      entry.title?.trim() &&
      STUDY_COURSES[entry.course] &&
      RESOURCE_KINDS[entry.kind] &&
      isAllowedResourceUrl(entry.url) &&
      /^\d{4}-\d{2}-\d{2}$/.test(entry.verifiedOn),
  );
}

/** Usable resources that no admin has withdrawn. */
function getActiveResources(study, resources = RESOURCES) {
  const withdrawn = new Set(study?.withdrawnResources ?? []);
  return resources.filter((r) => isUsableResource(r) && !withdrawn.has(r.id));
}

/** "2.1 Equations of motion" */
function getResourceTitle({ ref, title }) {
  return ref ? `${ref} ${title}` : title;
}

/** Whether nobody has checked the link for so long that it may have moved. */
function isResourceStale({ verifiedOn, staleAfterDays = STALE_AFTER_DAYS }, now = new Date()) {
  return now.getTime() - Date.parse(`${verifiedOn}T00:00:00Z`) > staleAfterDays * DAY_MS;
}

module.exports = {
  RESOURCES,
  RESOURCE_KINDS,
  PAPER_SERIES,
  STALE_AFTER_DAYS,
  paperRecord,
  answerRecord,
  isAllowedResourceUrl,
  isUsableResource,
  getActiveResources,
  getResourceTitle,
  isResourceStale,
};
