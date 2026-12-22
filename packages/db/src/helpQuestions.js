/**
 * Help queue questions (/helper): posting them once, and their monthly totals.
 * Every change is one conditional write, so repeated clicks and two people acting
 * together can't both win.
 */
const Counter = require("./models/counter");
const HelpQuestion = require("./models/helpQuestion");
const HelpStat = require("./models/helpStat");

const HELP_MAX_OPEN = 3;

/* ================= TOTALS ================= */

/**
 * Add to a subject's totals for the month the question was asked. A failed count
 * must never break the action it belongs to.
 */
async function countHelp({ guildId, subjectId, createdAt }, totals) {
  try {
    await HelpStat.updateOne(
      { guildId, month: createdAt.toISOString().slice(0, 7), subjectId },
      { $inc: totals },
      { upsert: true },
    );
  } catch (err) {
    console.error("[help] Failed to count:", err.message);
  }
}

/* ================= POSTING ================= */

/** Questions the member still has waiting, including one being posted. */
function countOpenQuestions({ guildId, askerId }) {
  return HelpQuestion.countDocuments({ guildId, askerId, status: { $in: ["posting", "open"] } });
}

/**
 * Save the question before anything appears in Discord. The unique preview ID
 * means only one of several clicks gets `created: true` and may post.
 * @returns {Promise<{ created: boolean, question: object | null }>}
 */
async function reserveQuestion({ guildId, previewId, askerId, channelId, subjectId, now = new Date() }) {
  const existing = await HelpQuestion.findOne({ previewId }).lean();
  if (existing) return { created: false, question: existing };

  const { seq } = await Counter.findOneAndUpdate(
    { _id: "helpQuestionNo" },
    { $inc: { seq: 1 } },
    { new: true, upsert: true },
  ).lean();
  const question = {
    questionNo: seq,
    previewId,
    guildId,
    channelId,
    subjectId,
    askerId,
    status: "posting",
    createdAt: now,
  };
  try {
    await HelpQuestion.create(question);
    return { created: true, question };
  } catch (err) {
    if (err?.code !== 11000) throw err;
    return { created: false, question: await HelpQuestion.findOne({ previewId }).lean() };
  }
}

/** The thread and its card exist: the question is open. Counts it once. */
async function markPosted({ questionNo, threadId, cardId }) {
  const question = await HelpQuestion.findOneAndUpdate(
    { questionNo, status: "posting" },
    { $set: { status: "open", threadId, cardId }, $inc: { revision: 1 } },
    { new: true },
  ).lean();
  // The card pings the helper role as it is posted.
  if (question) await countHelp(question, { asked: 1, pings: 1 });
  return question;
}

/** Forget a question that never made it to Discord. */
async function discardPosting(questionNo) {
  await HelpQuestion.deleteOne({ questionNo, status: "posting" });
}

/** Questions whose posting was cut off, e.g. by a restart. */
function listStuckPostings({ guildId, before }) {
  return HelpQuestion.find({ guildId, status: "posting", createdAt: { $lt: before } }).lean();
}

module.exports = {
  HELP_MAX_OPEN,
  countOpenQuestions,
  reserveQuestion,
  markPosted,
  discardPosting,
  listStuckPostings,
};
