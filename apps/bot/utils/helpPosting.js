/**
 * Turns a confirmed question into one thread with one ping. The database record
 * comes first and every thread name starts with its question number, so whatever
 * a failure or restart leaves behind can be found and finished or removed.
 */
const { ThreadAutoArchiveDuration } = require("discord.js");
const {
  discardPosting,
  listStuckPostings,
  markPosted,
  reserveQuestion,
} = require("@ralevel/db");
const { tryGetGuildConfig } = require("./guildConfigStore");
const { buildCard, buildThreadName, threadPrefix } = require("./helpMessages");
const { countTopicGap, getQuestionTopicId } = require("./topicGaps");

// Long past any posting that is still running.
const STUCK_AFTER_MS = 5 * 60 * 1000;
const UNKNOWN_CHANNEL = 10003;

/**
 * Settle a question whose posting was cut off. A thread with its card is a posted
 * question; an empty thread is removed. Throws if Discord or the database can't
 * say, and then the record stays for the next try.
 * @returns {Promise<string | null>} the thread ID, or null when nothing is left in Discord
 */
async function settlePosting(client, question) {
  const channel = await client.channels.fetch(question.channelId).catch((err) => {
    if (err?.code === UNKNOWN_CHANNEL) return null;
    throw err;
  });

  let postedIn = null;
  if (channel) {
    const { threads } = await channel.threads.fetchActive();
    const own = [...threads.values()].filter(
      (t) => t.ownerId === client.user.id && t.name.startsWith(threadPrefix(question)),
    );
    for (const thread of own) {
      // The card is always the first message.
      const messages = await thread.messages.fetch({ after: thread.id, limit: 10 });
      const card = [...messages.values()].find(
        (m) => m.author.id === client.user.id && m.embeds.length > 0,
      );
      if (card && !postedIn) {
        await markPosted({ questionNo: question.questionNo, threadId: thread.id, cardId: card.id });
        postedIn = thread.id;
      } else {
        await thread.delete("Unfinished help question");
      }
    }
  }
  if (!postedIn) await discardPosting(question.questionNo);
  return postedIn;
}

/**
 * Post a question. Call it only after every check has passed.
 * @returns {Promise<
 *   { status: "posted", threadId: string }
 *   | { status: "failed" }    nothing is left in Discord, so trying again is safe
 *   | { status: "unknown" }   sorted out later by recoverPostings
 * >}
 */
async function postQuestion({ client, previewId, askerId, channel, roleId, subject, draft }) {
  let reserved;
  try {
    reserved = await reserveQuestion({
      guildId: channel.guild.id,
      previewId,
      askerId,
      channelId: channel.id,
      subjectId: subject.id,
    });
  } catch (err) {
    // Nothing has been sent to Discord. A record that was saved anyway is removed later.
    console.error("[help] Couldn't save a question:", err.message);
    return { status: "failed" };
  }
  const { created, question } = reserved;
  if (!created) {
    return question?.threadId
      ? { status: "posted", threadId: question.threadId }
      : { status: "unknown" };
  }

  let card = null;
  try {
    const thread = await channel.threads.create({
      name: buildThreadName(question, draft),
      autoArchiveDuration: ThreadAutoArchiveDuration.ThreeDays,
      reason: "Help question",
    });
    card = await thread.send(buildCard({ question, roleId, subject, draft }));
    await markPosted({ questionNo: question.questionNo, threadId: thread.id, cardId: card.id });
    const topicId = getQuestionTopicId(`${draft.stuck}\n${draft.tried}`, subject.syllabusCodes ?? []);
    countTopicGap(topicId, "questions");
    return { status: "posted", threadId: thread.id };
  } catch (err) {
    console.error(`[help] Posting question ${question.questionNo} failed:`, err.message);
    // It is in Discord. Only the record is behind, and recoverPostings catches it up.
    if (card) return { status: "posted", threadId: card.channelId };
  }

  try {
    const threadId = await settlePosting(client, question);
    return threadId ? { status: "posted", threadId } : { status: "failed" };
  } catch (err) {
    console.error(`[help] Couldn't tidy up question ${question.questionNo}:`, err.message);
    return { status: "unknown" };
  }
}

/** Finish or remove questions whose posting never ended, e.g. after a restart. */
async function recoverPostings(client, now = new Date()) {
  const stuck = await listStuckPostings({
    guildId: tryGetGuildConfig()?.guildId,
    before: new Date(now.getTime() - STUCK_AFTER_MS),
  });
  for (const question of stuck) {
    try {
      await settlePosting(client, question);
    } catch (err) {
      console.error(`[help] Couldn't recover question ${question.questionNo}:`, err.message);
    }
  }
}

module.exports = { postQuestion, recoverPostings };
