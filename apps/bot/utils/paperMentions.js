/**
 * Finds syllabus codes and unreleased exam series in what a student typed, for
 * checks that decide whether it may be posted. Never log what is passed in here.
 */
const { mentionsUnreleasedPaper } = require("@ralevel/shared/cambridgePapers");
const { plain } = require("./studyReference");

// Four digits by themselves or joined to letters: "9702/22", "9702_s24_qp_22", "9702s24".
const FOUR_DIGITS = /(?<!\d)\d{4}(?!\d)/g;
// "3.9702", "£9702"
const NUMBER_BEFORE = /(?:\d\.|[$£€]\s?)$/;
// "9702.5", "9702%", "9702 J", but not the series in "9702 s24" or "9702 m/j 24"
const NUMBER_AFTER =
  /^(?:\.\d|\s?%|\s?(?:k?J|k?N|k?Pa|k?W|k?V|K|k?Hz|k?g|[ckm]?m|s|mol)(?![A-Za-z])(?![\s_/-]*(?:\d|[jJ]\b)))/;

/**
 * Numbers that could be syllabus codes. Look them up to find out.
 * @param {boolean} [options.prose]  leave out amounts such as "9702 J" and "9702.5"
 * @returns {string[]} each once
 */
function findPossibleCodes(value, { prose = false } = {}) {
  const text = String(value ?? "").normalize("NFKC");
  const matches = [...text.matchAll(FOUR_DIGITS)].filter(({ 0: code, index }) => {
    if (!prose) return true;
    const before = text.slice(Math.max(0, index - 2), index);
    return !NUMBER_BEFORE.test(before) && !NUMBER_AFTER.test(text.slice(index + code.length));
  });
  return [...new Set(matches.map(([code]) => code))];
}

// "By 2027 it may reach": the verb, not the month in "may paper" or "2027 may".
const VERB =
  /(?<!\b20\d{2}\s*)\b(?:may|march)\s+(?!(?:june?|papers?|series|sessions?|exams?|questions?|variants?|qp|ms)\b)(?=[a-z]+\b)/g;

/** Whether the text names an exam series that isn't over, also as "9702s27". */
function namesUnreleasedSeries(value, { prose = false, now } = {}) {
  // Split "9702s27qp22" into words, but not "28th": "june 28th" is a day.
  const text = plain(value).replace(/(\d)(?=[a-z])(?!(?:st|nd|rd|th)\b)/g, "$1 ");
  return mentionsUnreleasedPaper(prose ? text.replace(VERB, " ") : text, now);
}

module.exports = { findPossibleCodes, namesUnreleasedSeries };
