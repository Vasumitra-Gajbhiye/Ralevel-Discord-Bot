/**
 * Understands /resource searches and picks catalogue entries for them. Pure
 * functions: restrictions, withdrawals and messages are handled by the caller.
 */
const { getResourceTitle } = require("@ralevel/shared/resourceCatalogue");
const { STUDY_COURSES } = require("@ralevel/shared/studySources");
const { PAPER_COUNTS, isSeriesOver, parseCambridgePaper } = require("@ralevel/shared/cambridgePapers");
const { COURSE_WORDS, OTHER_BOARDS, plain } = require("./studyReference");

const RESOURCE_COURSES = Object.keys(STUDY_COURSES);
const MAX_ALTERNATIVES = 2;

// Subjects the catalogue doesn't cover. Leaves out words like "law" and
// "history" that also appear in Physics, Chemistry or Economics topics.
const OTHER_SUBJECTS =
  /\b(?:maths?|mathematics|biology|bio|computer science|accounting|accounts|psychology|sociology|geography|english)\b/;

// Course codes can be all that says a search isn't for Cambridge. A paper number
// can follow: "WPH11/01", "9PH0-02" and "WPH1101" all count.
const PEARSON_CODES = [
  "[wxy][a-z]{2}\\d{2}(?:\\d{2})?", // International A Level: WPH11, or XPH11 and YPH11 for the award
  "[wxy](?:ph|ch|ec)[\\s-]\\d{2}", // "WPH 11"
  "[1689][a-z]{2}0\\d{0,2}", // UK A Level, AS and GCSE: 9PH0, 8PH0, 1PH0 and the older 6PH01
  "4[a-z]{2}1", // International GCSE: 4PH1
].join("|");
const EDEXCEL = new RegExp(`\\b(?:edexcels?|pearsons?|ial|${PEARSON_CODES})\\b`);
// H556 and H156 are A Level and AS, J249 is GCSE.
const OCR_CODES = /\b[hj][0-6]\d{2}(?:0\d)?\b/;
// Pearson's name for its course, unless the search also says it's Cambridge.
const INTERNATIONAL_A_LEVEL = /\binternational\s+a(?:dvanced)?[\s-]*levels?\b/;
const CAMBRIDGE = /\b(?:cambridge|caie|cie|9\d{3})\b/;

const KIND_WORDS = [
  ["periodic-table", /\bperiodic\s*tables?\b/g],
  ["data", /\b(?:data|formulae?|formulas?)\s*(?:and\s*formulas?e?\s*)?(?:sheets?|booklets?|sections?|lists?)\b/g],
  ["archive", /\bpast\s*papers?\b|\bpapers\b|\barchives?\b/g],
  ["syllabus", /\b(?:syllabus(?:es)?|specifications?|specs?)\b/g],
  ["flashcards", /\bflash\s*cards?\b|\bdecks?\b/g],
  ["glossary", /\bglossary\b|\bdefinitions?\b/g],
  ["practice", /\b(?:practi[cs]e|questions?|mcqs?|worksheets?|topicals?|exercises?)\b/g],
  ["notes", /\b(?:notes?|lessons?)\b/g],
];
const KIND_ORDER = [
  "notes",
  "answer",
  "practice",
  "flashcards",
  "glossary",
  "question-paper",
  "mark-scheme",
  "archive",
  "syllabus",
  "data",
  "periodic-table",
];

const A2_LEVEL = /\ba2\b(?:[\s-]*levels?)?/g;
const AS_LEVEL = /\bas\b(?:[\s-]*levels?)?/g;
// Words that never change what is being asked for.
const FILLER_WORDS =
  /\b(?:cambridge|caie|cie|a[\s-]?levels?|\d{1,2}[\s-]*marks?|revision|revise|resources?|study|find|get|need|please|pls|help|me|i|my|a|an|the|for|of|on|in|to|with|and|or|about|any|some|good|free|how|do|does|what|is|are|topics?|chapters?)\b/g;

/* ================= READING THE SEARCH ================= */

/** Remove `pattern` (global) from the text and say whether it was there. */
function strip(state, pattern) {
  const before = state.text;
  state.text = state.text.replace(pattern, " ");
  return state.text !== before;
}

/**
 * @param {string} query
 * @param {{ level?: "AS" | "A2" | null, board?: string | null }} [options]
 * @returns {object} request:
 *  - `unsupported`: "board", "subject" or null
 *  - `edexcel`: it names Edexcel or one of its codes
 *  - `courses`: named courses, empty when none was named
 *  - `kind`, `level`, `ref` ("2.1"), `year`, `paper`, `words`
 */
function parseResourceQuery(query, { level = null, board = null } = {}) {
  const state = { text: plain(query).replace(/[_–—]/g, (c) => (c === "_" ? " " : "-")) };
  const codes = state.text.match(/\b(?!(?:19|20)\d\d\b)\d{4}\b/g) ?? [];
  const courses = RESOURCE_COURSES.filter((code) => COURSE_WORDS[code].test(state.text));

  const isCambridge = board === "cambridge" || CAMBRIDGE.test(state.text);
  const edexcel =
    EDEXCEL.test(state.text) || (!isCambridge && INTERNATIONAL_A_LEVEL.test(state.text));

  const request = {
    unsupported: null,
    edexcel,
    courses,
    kind: null,
    level,
    ref: null,
    year: null,
    paper: null,
    words: "",
  };
  if (edexcel || OTHER_BOARDS.test(state.text) || OCR_CODES.test(state.text)) {
    return { ...request, unsupported: "board" };
  }
  if (
    codes.some((code) => !RESOURCE_COURSES.includes(code)) ||
    (!courses.length && OTHER_SUBJECTS.test(state.text))
  ) {
    return { ...request, unsupported: "subject" };
  }

  // "2.1.3" is outcome 3 of 2.1; "topic 12" is a whole topic.
  const ref =
    state.text.match(/(?<![\d.])(\d{1,2}\.\d{1,2})(?:\.\d+)*(?!\d)/) ??
    state.text.match(/\b(?:topic|chapter|unit)\s*(\d{1,2})\b/);
  if (ref) {
    request.ref = ref[1];
    state.text = state.text.replace(ref[0], " ");
  }

  const { paper, year, rest } = parseCambridgePaper(state.text);
  state.text = rest;
  request.year = year;

  for (const code of RESOURCE_COURSES) {
    strip(state, new RegExp(COURSE_WORDS[code], "g"));
  }
  const kinds = KIND_WORDS.filter(([, pattern]) => strip(state, pattern)).map(([kind]) => kind);
  request.kind = kinds[0] ?? null;
  // "Paper 1 practice" wants practice, not a paper.
  if (paper && (!request.kind || request.kind === "archive" || paper.series || paper.type)) {
    request.paper = paper;
  }

  if (strip(state, A2_LEVEL)) request.level ??= "A2";
  if (strip(state, AS_LEVEL)) request.level ??= "AS";
  request.words = textKey(state.text.replace(FILLER_WORDS, " "));
  // "9702 2022" can only mean that year's papers.
  if (year && !request.paper && !request.kind && !request.ref && !request.words) {
    request.kind = "archive";
  }
  return request;
}

/** "Kirchhoff’s laws" -> "kirchhoffs laws" */
function textKey(value) {
  return plain(value).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** Nothing but a course or level was typed. */
function isEmptyRequest({ courses, kind, ref, year, paper, words }) {
  return !courses.length && !kind && !ref && !year && !paper && !words;
}

/* ================= MATCHING ================= */

function matchesWord(token, word) {
  if (word.length === 1 || /^\d+$/.test(word)) return token === word;
  if (token.startsWith(word)) return true;
  // "graphs" also finds "graph"; "stress" is left alone.
  return word.length > 4 && /[^s]s$/.test(word) && token.startsWith(word.slice(0, -1));
}

function includesWords(text, words) {
  const tokens = text.split(" ");
  return words.split(" ").every((word) => tokens.some((token) => matchesWord(token, word)));
}

/** 0 = exact, higher = weaker, null = no match. Titles always beat aliases. */
function wordRank(resource, words) {
  const title = textKey(resource.title);
  const aliases = resource.aliases.map(textKey);
  if (title === words) return 0;
  if (title.startsWith(`${words} `)) return 1;
  if (includesWords(title, words)) return 2;
  if (aliases.includes(words)) return 3;
  if (aliases.some((alias) => includesWords(alias, words))) return 4;
  return includesWords([title, ...aliases].join(" "), words) ? 5 : null;
}

function yearSpan(years) {
  const [from, to = from] = years.split("–").map(Number);
  return { from, to };
}

/** The year students revising now will sit: the next one once November is over. */
function examYear(now) {
  return now.getUTCFullYear() + (now.getUTCMonth() === 11 ? 1 : 0);
}

/** Syllabuses and paper sets are only useful for their years, so put the right one first. */
function yearRank(resource, year) {
  if (resource.kind === "archive") return resource.archiveYears?.includes(year) ? 0 : 1;
  if (!["syllabus", "data"].includes(resource.kind)) return 0;
  const { from, to } = yearSpan(resource.years);
  if (year >= from && year <= to) return 0;
  return year < from ? 1 : 2;
}

function compareRequest(request, now) {
  const year = request.year ?? examYear(now);
  return (a, b) =>
    a.rank - b.rank ||
    KIND_ORDER.indexOf(a.resource.kind) - KIND_ORDER.indexOf(b.resource.kind) ||
    yearRank(a.resource, year) - yearRank(b.resource, year);
}

/**
 * Everything that matches the whole request, best first. A topic number must be
 * equal: 2.1 never finds 2.10 or 12.1.
 */
function rankResources(request, resources, now) {
  const { courses, kind, level, ref, words } = request;
  return resources
    .filter(
      (r) =>
        !r.paper &&
        (!courses.length || courses.includes(r.course)) &&
        (!kind || r.kind === kind) &&
        (!level || !r.level || r.level === level),
    )
    .map((resource) => {
      if (ref) return { resource, rank: resource.ref === ref ? 0 : null };
      if (words) return { resource, rank: wordRank(resource, words) };
      // Only a course or a kind was named: whole-course pages.
      return { resource, rank: resource.ref || resource.topicRef ? null : 0 };
    })
    .filter(({ rank }) => rank !== null)
    .sort(compareRequest(request, now))
    .map(({ resource }) => resource);
}

/** Pages on the same topic, then the course's pages of the kind asked for. */
function relatedResources(best, request, resources, now) {
  const topic = best.ref?.split(".")[0];
  const sameTopic = resources.filter(
    (r) => topic && r.course === best.course && r.ref?.split(".")[0] === topic && r.ref !== best.ref,
  );
  const wholeTopic = sameTopic.filter((r) => !r.ref.includes("."));
  const base = { ...request, courses: [best.course], ref: null, words: "", level: best.level };
  return [
    ...wholeTopic.filter((r) => r.kind !== best.kind),
    ...rankResources({ ...base, kind: request.kind ?? best.kind }, resources, now),
    ...wholeTopic,
  ];
}

/**
 * A community answer on the topic that was asked for, to offer next to the page
 * that covers it. Never instead of it, and not when another kind was asked for.
 */
function answerOnTopic(best, { courses, kind, ref }, resources) {
  const topic = (ref ?? best.ref)?.split(".")[0];
  if (!topic || kind) return [];
  const course = courses[0] ?? best.course;
  return resources.filter((r) => r.topicRef === topic && r.course === course).slice(0, 1);
}

function pickResult({ matches, request, resources, now, fallback = null }) {
  const [best, ...others] = matches;
  const alternatives = [
    ...answerOnTopic(best, request, resources),
    ...others,
    ...relatedResources(best, request, resources, now),
  ].filter(
    (r, i, all) => r.id !== best.id && all.findIndex((x) => x.id === r.id) === i,
  );
  return { type: "result", best, alternatives: alternatives.slice(0, MAX_ALTERNATIVES), fallback };
}

/**
 * Loosen the request one step at a time. `fallback` says which part couldn't be
 * matched, so the reply never passes a near miss off as an exact match.
 */
function searchTopics(request, resources, now) {
  const [topic, lesson] = request.ref?.split(".") ?? [];
  const steps = [
    [null, request],
    request.kind && (request.ref || request.words) && ["kind", { ...request, kind: null }],
    request.level && request.words && ["level", { ...request, kind: null, level: null }],
    lesson && ["ref", { ...request, kind: null, level: null, ref: topic }],
    request.courses.length === 1 && ["topic", { ...request, level: null, ref: null, words: "" }],
    request.courses.length === 1 && ["topic", { ...request, kind: null, level: null, ref: null, words: "" }],
  ];
  for (const step of steps) {
    if (!step) continue;
    const [fallback, loosened] = step;
    const matches = rankResources(loosened, resources, now);
    if (matches.length) return pickResult({ matches, request, resources, now, fallback });
  }
  return { type: "none" };
}

/* ================= PAPERS ================= */

/** The past paper page opened at one year, when it has a paper set for it. */
function atYear(archive, year) {
  if (!archive.archiveYears?.includes(year)) return archive;
  const url = new URL(archive.url);
  url.searchParams.set("year", year);
  return { ...archive, title: `${archive.title}: ${year}`, url: url.href };
}

/** Papers from before the syllabus students are on now may include dropped topics. */
function isOlderSyllabus(course, year, resources, now) {
  const current = resources
    .filter((r) => r.course === course && r.kind === "syllabus")
    .map((r) => yearSpan(r.years))
    .sort((a, b) => a.from - b.from)
    .find(({ to }) => to >= examYear(now));
  return Boolean(current) && year < current.from;
}

/**
 * @returns {object} outcome with `course` and one of these types:
 *  - "paper": a verified link to exactly what was asked for
 *  - "paper-details": more details needed; `candidates` are verified papers that fit
 *  - "paper-missing": understood, but there is no verified link
 *  - "paper-other": an examiner report, insert or threshold, which aren't indexed
 *  - "paper-unreleased" and "paper-invalid", which have no `archives`
 */
function searchPapers(course, paper, resources, now) {
  const { component, series, year, type } = paper;
  if (component && Number(component[0]) > PAPER_COUNTS[course]) {
    return { type: "paper-invalid", course };
  }
  if (series && year && !isSeriesOver(series, year, now)) {
    return { type: "paper-unreleased", course };
  }

  const inCourse = resources.filter((r) => r.course === course);
  const archives = inCourse
    .filter((r) => r.kind === "archive")
    .sort((a, b) => yearRank(a, year) - yearRank(b, year))
    .map((r) => atYear(r, year));
  if (type === "other") return { type: "paper-other", course, archives };

  const candidates = inCourse.filter(
    ({ paper: p }) =>
      p &&
      (!component || p.component.startsWith(component)) &&
      (!series || p.series === series) &&
      (!year || p.year === year),
  );

  const missing = [];
  if (!component) missing.push("paper and variant");
  else if (component.length === 1) missing.push("variant");
  if (!series) missing.push("series");
  if (!year) missing.push("year");
  if (missing.length) {
    const wanted = candidates.filter((r) => !["qp", "ms"].includes(type) || r.paper.type === type);
    return { type: "paper-details", course, missing, candidates: wanted, archives };
  }

  // Candidates now agree on course, component, series and year, so a question
  // paper and mark scheme here are a true pair.
  const wantedType = type === "ms" ? "ms" : "qp";
  const best = candidates.find((r) => r.paper.type === wantedType);
  const pair = candidates.filter((r) => r !== best);
  const older = isOlderSyllabus(course, year, inCourse, now);
  if (!best) return { type: "paper-missing", course, pair, archives, older };
  return { type: "paper", course, best, pair, archives, older };
}

/* ================= SEARCH ================= */

/**
 * @param {object} request  from parseResourceQuery, supported boards and subjects only
 * @param {object[]} resources  active catalogue entries
 */
function searchResources(request, resources, now = new Date()) {
  const { courses, kind, ref, words, paper, year } = request;
  if (isEmptyRequest(request)) return { type: "none" };

  // "P1", "2.1 notes" and "past papers" mean something different in each course.
  const needsCourse =
    paper || ref || (!words && (year || (kind && kind !== "periodic-table")));
  if (courses.length !== 1 && needsCourse) {
    return { type: "choose-course", courses: courses.length ? courses : RESOURCE_COURSES };
  }
  if (paper) return searchPapers(courses[0], paper, resources, now);

  const outcome = searchTopics(request, resources, now);
  if (outcome.type !== "result" || !year) return outcome;
  return {
    ...outcome,
    best: atYear(outcome.best, year),
    alternatives: outcome.alternatives.map((r) => atYear(r, year)),
  };
}

/** Suggestions while typing. Never needs a complete request. */
function suggestResources(request, resources, now = new Date()) {
  const { courses, paper } = request;
  if (request.unsupported) return [];
  if (paper) {
    return (courses.length ? courses : RESOURCE_COURSES).flatMap((course) => {
      const outcome = searchPapers(course, paper, resources, now);
      if (outcome.type === "paper") return [outcome.best, ...outcome.pair];
      return [...(outcome.candidates ?? []), ...(outcome.pair ?? []), ...(outcome.archives ?? [])];
    });
  }
  const matches = rankResources(request, resources, now);
  if (matches.length || !request.kind) return matches;
  return rankResources({ ...request, kind: null }, resources, now);
}

/* ================= FREE TEXT ================= */

const singular = (word) => (word.length > 4 ? word.replace(/(?<=[^s])s$/, "") : word);
const phraseKey = (value) => ` ${textKey(value).split(" ").map(singular).join(" ")} `;

/**
 * The page on a topic that is named in a member's own words, or null. The whole
 * title or alias must be there, and the longest one wins: "terminal velocity"
 * beats "velocity". Never falls back to a page that only covers the course.
 */
function findResourceInText(text, course, resources) {
  const written = phraseKey(text);
  let best = null;
  for (const resource of resources) {
    if (resource.course !== course || !(resource.ref || resource.topicRef)) continue;
    for (const phrase of [resource.title, ...resource.aliases].map(phraseKey)) {
      const isBetter =
        !best ||
        phrase.length > best.length ||
        (phrase.length === best.length &&
          KIND_ORDER.indexOf(resource.kind) < KIND_ORDER.indexOf(best.resource.kind));
      if (written.includes(phrase) && isBetter) best = { resource, length: phrase.length };
    }
  }
  return best?.resource ?? null;
}

/** The approved topic that best matches a search's words, AS first, or null. */
function findTopicByWords({ courses, level, words }, topics) {
  if (!words) return null;
  const ranked = topics
    .filter((t) => (!courses.length || courses.includes(t.course)) && (!level || t.level === level))
    .map((topic) => ({ topic, rank: wordRank(topic, words) }))
    .filter(({ rank }) => rank !== null)
    .sort((a, b) => a.rank - b.rank);
  return ranked[0]?.topic ?? null;
}

/* ================= MENU VALUES ================= */

const REQUEST_VALUE =
  /^r:(\d{4}):([a-z-]*):(AS|A2)?:([\d.]*):(\d*):([msw]?):(\d*):([a-z]*):([01])$/;

/**
 * A request as a select menu value, for "which course?". Holds only the parsed
 * parts: never the words a member typed.
 */
function encodeRequest(course, { kind, level, ref, year, paper }) {
  return [
    "r",
    course,
    kind,
    level,
    ref,
    paper?.component,
    paper?.series,
    year,
    paper?.type,
    paper ? 1 : 0,
  ]
    .map((part) => part ?? "")
    .join(":");
}

function decodeRequest(value) {
  const match = String(value).match(REQUEST_VALUE);
  if (!match || !STUDY_COURSES[match[1]]) return null;
  const [, course, kind, level, ref, component, series, year, type, isPaper] = match;
  const yearNumber = year ? Number(year) : null;
  return {
    unsupported: null,
    edexcel: false,
    courses: [course],
    kind: kind || null,
    level: level || null,
    ref: ref || null,
    year: yearNumber,
    paper:
      isPaper === "1"
        ? { component: component || null, series: series || null, year: yearNumber, type: type || null }
        : null,
    words: "",
  };
}

module.exports = {
  RESOURCE_COURSES,
  getResourceTitle,
  parseResourceQuery,
  isEmptyRequest,
  searchResources,
  suggestResources,
  findResourceInText,
  findTopicByWords,
  encodeRequest,
  decodeRequest,
};
