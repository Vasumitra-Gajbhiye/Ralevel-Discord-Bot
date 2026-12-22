/**
 * Published community answers as /resource links. Read from the database at most
 * every ANSWER_CACHE_MS, so a withdrawal counts within the usual 15 seconds. When
 * they can't be read there are none: an answer that may have been withdrawn is
 * never shown, and the checked-in catalogue doesn't depend on this.
 */
const { isAnswerExpired, listPublishedAnswers, normalizeAnswerUrl } = require("@ralevel/db");
const { answerRecord } = require("@ralevel/shared/resourceCatalogue");
const { getTopic, isKnownScope } = require("@ralevel/shared/studyTopics");
const { tryGetGuildConfig } = require("./guildConfigStore");
const { isStudyFeatureEnabled, withTimeout } = require("./studyPolicy");

const ANSWER_FEATURE = "answers";
const ANSWER_CACHE_MS = 10_000;
// Autocomplete has 3s in total, and the exam papers may take 2s of them.
const READ_TIMEOUT_MS = 800;
const ANSWER_ID_RE = /^answer-(\d{1,9})$/;

let cache = null;

function loadAnswers(guildId, now) {
  const age = cache ? now.getTime() - cache.loadedAt : -1;
  if (cache?.guildId === guildId && age >= 0 && age < ANSWER_CACHE_MS) return cache.promise;
  const promise = withTimeout(listPublishedAnswers({ guildId, now }), READ_TIMEOUT_MS).catch((err) => {
    // Kept like a result, so a lost database doesn't slow down every keystroke.
    console.error("[answers] Couldn't read published answers:", err.name, err.code ?? "");
    return [];
  });
  cache = { guildId, loadedAt: now.getTime(), promise };
  return promise;
}

/** Checked again here, so a wrong record can't become a link. */
function toResource(answer, now) {
  if (isAnswerExpired(answer, now) || !answer.publishedAt || !isKnownScope(answer)) return null;
  if (normalizeAnswerUrl(answer.url) !== answer.url) return null;
  const { course, level, ref, title: topicTitle } = getTopic(answer.topicId);
  return answerRecord({
    id: `answer-${answer.answerNo}`,
    course,
    level,
    topicRef: ref,
    title: answer.title,
    aliases: [topicTitle],
    years: answer.years,
    url: answer.url,
    verifiedOn: new Date(answer.publishedAt).toISOString().slice(0, 10),
  });
}

/** Catalogue records of every answer that may be shown now. Never rejects. */
async function getPublishedAnswers(now = new Date()) {
  const guildId = tryGetGuildConfig()?.guildId;
  if (!guildId || !isStudyFeatureEnabled(ANSWER_FEATURE)) return [];
  const answers = await loadAnswers(guildId, now);
  return answers.map((answer) => toResource(answer, now)).filter(Boolean);
}

const isAnswerId = (id) => ANSWER_ID_RE.test(id);
/** "answer-12" <-> "12", to fit several in a button's ID. */
const getAnswerNo = (id) => ANSWER_ID_RE.exec(id)?.[1] ?? null;
const getAnswerId = (answerNo) => `answer-${answerNo}`;

function clearAnswerCache() {
  cache = null;
}

module.exports = {
  ANSWER_FEATURE,
  ANSWER_CACHE_MS,
  getPublishedAnswers,
  isAnswerId,
  getAnswerNo,
  getAnswerId,
  clearAnswerCache,
};
