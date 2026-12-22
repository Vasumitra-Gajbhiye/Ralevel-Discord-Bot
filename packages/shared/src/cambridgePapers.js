/**
 * Reads Cambridge paper requests such as "9702/21 mj22 ms", "9702_s22_qp_21"
 * and "9708 paper 2". Cambridge only: other boards number papers differently,
 * so they need their own parser.
 */
const { PAPER_SERIES } = require("./resourceCatalogue");

// How many papers each course has: 9702 is Papers 1 to 5, 9708 is Papers 1 to 4.
const PAPER_COUNTS = { 9701: 5, 9702: 5, 9708: 4 };
const TYPE_LABELS = { qp: "question paper", ms: "mark scheme" };
// First month (0-based) after each series has finished.
const SERIES_OVER_FROM_MONTH = { m: 3, s: 6, w: 11 };

const SERIES = [
  { id: "m", words: "f\\/m|fm|feb(?:ruary)?(?:\\s*(?:\\/|-|and)?\\s*mar(?:ch)?)?|march", letter: "m" },
  { id: "s", words: "m\\/j|mj|may\\s*(?:\\/|-|and)?\\s*june?|june?|may|summer", letter: "s" },
  { id: "w", words: "o\\/n|oct(?:ober)?(?:\\s*(?:\\/|-|and)?\\s*nov(?:ember)?)?|nov(?:ember)?|winter", letter: "w" },
];
// Not "9.81" or the start of "2024".
const YEAR = "((?:20)?\\d{2})\\b(?!\\.)";

function fullYear(text) {
  const year = Number(text);
  if (text.length === 4) return year;
  return year > 60 ? 1900 + year : 2000 + year;
}

/**
 * Take the first match of `pattern` out of `state.text`. Matches are replaced
 * with a space so the words around them don't join up.
 */
function take(state, pattern) {
  const match = state.text.match(pattern);
  if (match) {
    const end = match.index + match[0].length;
    state.text = `${state.text.slice(0, match.index)} ${state.text.slice(end)}`;
  }
  return match;
}

function takeSeries(state) {
  for (const { id, words, letter } of SERIES) {
    // "mj22", "m/j/22", "june 2024", "s22", "on22"
    const match =
      take(state, new RegExp(`\\b(?:${words})\\s*[/-]?\\s*${YEAR}`)) ??
      take(state, new RegExp(`\\b(?:${id === "w" ? "on|" : ""}${letter})${YEAR}`));
    if (match) return { series: id, year: fullYear(match[1]) };
  }
  const year = take(state, /\b(20\d{2})\b/);
  for (const { id, words } of SERIES) {
    // Bare "may" and "march" are ordinary words unless there's a year.
    const alone = words.split("|").filter((w) => year || !/^(?:may|march)$/.test(w)).join("|");
    if (take(state, new RegExp(`\\b(?:${alone})\\b`))) {
      return { series: id, year: year ? Number(year[1]) : null };
    }
  }
  return { series: null, year: year ? Number(year[1]) : null };
}

function takeType(state) {
  const ms = take(state, /\bms\b|\bmark(?:ing)?\s*schemes?\b/);
  const qp = take(state, /\bqp\b|\bquestion\s*papers?\b/);
  if (ms && qp) return "both";
  if (ms) return "ms";
  if (qp) return "qp";
  return take(state, /\b(?:er|examiners?\s*reports?|gt|(?:grade\s*)?thresholds?|inserts?|confidential\s*instructions?)\b/)
    ? "other"
    : null;
}

function takeComponent(state, hasSeries) {
  // "9702/21", then "paper 21", "p2" or "qp 21"
  const match =
    take(state, /(?<=\b\d{4})\s*\/\s*([1-9])([1-9])?\b(?!\.)/) ??
    take(state, /\b(?:p|papers?|components?)\s*([1-9])([1-9])?\b(?!\.)/) ??
    // A bare number is only a component next to a series: "9702 21 mj22"
    (hasSeries ? take(state, /\b([1-9])([1-9])\b(?!\.)/) : null);
  if (!match) return null;
  const variant = match[2] ?? take(state, /\b(?:variant|v)\s*([1-9])\b/)?.[1] ?? "";
  return match[1] + variant;
}

/**
 * @param {string} text  lowercase search text
 * @returns {{
 *   paper: { component: string|null, series: string|null, year: number|null, type: string|null } | null,
 *   year: number | null,  // a year on its own isn't a paper request
 *   rest: string,
 * }}
 */
function parseCambridgePaper(text) {
  const state = { text: text.replace(/_/g, " ") };
  const { series, year } = takeSeries(state);
  // "9702_s22_qp_21": the type sits between the series and the component.
  const type = takeType(state);
  const component = takeComponent(state, Boolean(series && year));
  if (!component && !series && !type) return { paper: null, year, rest: state.text };
  return { paper: { component, series, year, type }, year, rest: state.text };
}

/** "Paper 2" / "component 21", "May/June 2022", "mark scheme" */
function describePaper({ component, series, year, type }) {
  return [
    component && (component.length === 2 ? `component ${component}` : `Paper ${component}`),
    series ? `${PAPER_SERIES[series]}${year ? ` ${year}` : ""}` : year && String(year),
    type === "both" ? "question paper and mark scheme" : TYPE_LABELS[type],
  ]
    .filter(Boolean)
    .join(", ");
}

/** Whether every sitting of a series has passed, so its papers could be public. */
function isSeriesOver(series, year, now) {
  return now.getTime() >= Date.UTC(year, SERIES_OVER_FROM_MONTH[series], 1);
}

// Further ahead than this is a number in the text, like "w50", not a series.
const MAX_YEARS_AHEAD = 3;

/** Whether a longer text names an exam series whose papers can't be public yet. */
function mentionsUnreleasedPaper(text, now = new Date()) {
  let rest = String(text ?? "").normalize("NFKC").toLowerCase();
  const lastYear = now.getUTCFullYear() + MAX_YEARS_AHEAD;
  for (;;) {
    const { paper, rest: next } = parseCambridgePaper(rest);
    if (!paper?.series) return false;
    const { series, year } = paper;
    if (year && year <= lastYear && !isSeriesOver(series, year, now)) return true;
    rest = next;
  }
}

module.exports = {
  PAPER_COUNTS,
  parseCambridgePaper,
  describePaper,
  isSeriesOver,
  mentionsUnreleasedPaper,
};
