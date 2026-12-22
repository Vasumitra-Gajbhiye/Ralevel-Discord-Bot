/**
 * What students couldn't find, counted per approved topic (TopicGap). The words
 * of a search or question are only used here to pick the topic, never stored.
 */
const { TopicGap } = require("@ralevel/db");
const { RESOURCES } = require("@ralevel/shared/resourceCatalogue");
const { OTHER_TOPIC, STUDY_TOPICS, getTopic } = require("@ralevel/shared/studyTopics");
const { tryGetGuildConfig } = require("./guildConfigStore");
const { ANSWER_FEATURE } = require("./publishedAnswers");
const { findResourceInText, findTopicByWords } = require("./resourceSearch");
const { isStudyFeatureEnabled } = require("./studyPolicy");

/** Approved topic of a page: "9702-2" for lesson 2.1, "other" for a course page. */
function getResourceTopicId({ course, ref, topicRef }) {
  const number = topicRef ?? ref?.split(".")[0];
  return getTopic(`${course}-${number}`)?.id ?? OTHER_TOPIC;
}

/** Topic a search was about. `best` is the closest page, if there was one. */
function getRequestTopicId(request, best = null) {
  const { courses, ref } = request;
  if (ref) return courses.length === 1 ? getResourceTopicId({ course: courses[0], ref }) : OTHER_TOPIC;
  const fromPage = best ? getResourceTopicId(best) : OTHER_TOPIC;
  if (fromPage !== OTHER_TOPIC) return fromPage;
  return findTopicByWords(request, STUDY_TOPICS)?.id ?? OTHER_TOPIC;
}

/** Topic named in a question's own words. */
function getQuestionTopicId(text, courses) {
  const course = courses.find((code) => STUDY_TOPICS.some((topic) => topic.course === code));
  if (!course) return OTHER_TOPIC;
  const found = findResourceInText(text, course, [
    ...RESOURCES.filter((r) => r.ref),
    ...STUDY_TOPICS.map((topic) => ({ ...topic, kind: "notes" })),
  ]);
  return found ? getResourceTopicId(found) : OTHER_TOPIC;
}

/**
 * Add one to a topic's total for this month, only while community answers are on.
 * Runs in the background: a failed count must never delay or break a reply.
 * @param {"searches" | "stillStuck" | "questions"} field
 */
function countTopicGap(topicId, field, now = new Date()) {
  const guildId = tryGetGuildConfig()?.guildId;
  if (!guildId || !isStudyFeatureEnabled(ANSWER_FEATURE)) return;
  Promise.resolve(
    TopicGap.updateOne(
      { guildId, month: now.toISOString().slice(0, 7), topicId: getTopic(topicId)?.id ?? OTHER_TOPIC },
      { $inc: { [field]: 1 } },
      { upsert: true },
    ),
  ).catch((err) => console.error("[answers] Failed to count a topic:", err.message));
}

module.exports = { getResourceTopicId, getRequestTopicId, getQuestionTopicId, countTopicGap };
