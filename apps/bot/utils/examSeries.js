/**
 * Exam series as short IDs: j(anuary), m(arch), s (June) or w (the autumn one) and
 * the year, e.g. "s26". Shared by /study grade-thresholds and /study exam-timetable.
 */
const { isSeriesOver, parseCambridgePaper } = require("@ralevel/shared/cambridgePapers");
const { plain } = require("./studyReference");

/**
 * "june 2026", "mj26" or "s26" as a series ID, or just the year if that's all there is.
 * @returns {{ series: string | null, year?: number | null }}
 */
function readSeries(text) {
  const query = plain(text).trim();
  if (/^[jmsw]\d{2}$/.test(query)) return { series: query };
  const january = query.match(/\bjan(?:uary)?\s*[/-]?\s*(?:20)?(\d{2})\b/);
  if (january) return { series: `j${january[1]}` };
  const { paper, year } = parseCambridgePaper(query);
  const wantedYear = paper?.year ?? year;
  if (!paper?.series || !wantedYear) return { series: null, year: wantedYear ?? null };
  return { series: `${paper.series}${String(wantedYear).slice(2)}` };
}

/** Whether every sitting has passed. January exams end that month. */
function isOver(series, now) {
  const year = 2000 + Number(series.slice(1));
  return series[0] === "j"
    ? now.getTime() >= Date.UTC(year, 1, 1)
    : isSeriesOver(series[0], year, now);
}

module.exports = { readSeries, isOver };
