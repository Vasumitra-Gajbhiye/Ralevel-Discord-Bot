/**
 * Keeps question threads in Discord in step with their records: the card, replies
 * missed while the bot was offline, and locking while a subject is restricted.
 */
const { SnowflakeUtil } = require("discord.js");
const { closeDeleted, getQuestion, recordReply, setThreadLocked } = require("@ralevel/db");
const { buildCardUpdate } = require("./helpMessages");
const { findStudySubject } = require("./studyPolicy");

const UNKNOWN_CHANNEL = 10003;
const UNKNOWN_MESSAGE = 10008;

const getSubjectName = (subjectId) => findStudySubject(subjectId)?.label ?? subjectId;

/** The question's thread, or null if it was deleted. Then the question is closed too. */
async function fetchThread(client, { threadId }) {
  try {
    return await client.channels.fetch(threadId);
  } catch (err) {
    if (err?.code !== UNKNOWN_CHANNEL) throw err;
    await closeDeleted({ threadId });
    return null;
  }
}

/** Posting and editing only work in a thread that isn't archived. */
async function fetchActiveThread(client, question) {
  const thread = await fetchThread(client, question);
  if (thread?.archived) await thread.edit({ archived: false });
  return thread;
}

// Question -> its last card edit, so a slow edit can't overwrite a newer one.
const cardEdits = new Map();

async function editCard(client, questionNo) {
  const question = await getQuestion(questionNo);
  if (!question?.cardId) return;
  try {
    const thread = await fetchActiveThread(client, question);
    if (!thread) return;
    const card = await thread.messages.fetch(question.cardId);
    await card.edit(buildCardUpdate(card, question, getSubjectName(question.subjectId)));
  } catch (err) {
    // The record is right either way, and the buttons check it on every click.
    if (err?.code !== UNKNOWN_MESSAGE) {
      console.error(`[help] Couldn't update the card of question ${questionNo}:`, err.message);
    }
  }
}

/** Show the question's current state on its card. Never fails the action before it. */
async function refreshCard(client, questionNo) {
  const previous = cardEdits.get(questionNo) ?? Promise.resolve();
  const edit = previous
    .then(() => editCard(client, questionNo))
    .catch((err) => console.error(`[help] Couldn't read question ${questionNo}:`, err.message));
  cardEdits.set(questionNo, edit);
  await edit;
  if (cardEdits.get(questionNo) === edit) cardEdits.delete(questionNo);
}

/**
 * Record a reply the bot missed, for example during a restart, before deciding
 * that there wasn't one.
 * @param {(authorId: string) => boolean} isFrom  whose message to look for
 * @returns {Promise<boolean>} whether there is one
 */
async function catchUpReply(client, question, { since, isFrom }) {
  const thread = await fetchThread(client, question);
  // Closed with its thread, so there is nothing left to decide.
  if (!thread) return true;
  // The lowest ID of that moment, so nothing sent then is skipped.
  const after = String(
    SnowflakeUtil.generate({ timestamp: since, workerId: 0n, processId: 0n, increment: 0n }),
  );
  const messages = [...(await thread.messages.fetch({ after, limit: 100 })).values()];
  const reply = messages
    .filter((m) => !m.author.bot && !m.webhookId && !m.system && isFrom(m.author.id))
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp)[0];
  if (!reply) return false;
  await recordReply({ threadId: thread.id, authorId: reply.author.id, at: reply.createdAt });
  return true;
}

/**
 * Lock or unlock. Discord only does it in a thread that isn't archived, so an old
 * finished one is archived again afterwards. Active threads are limited per server.
 */
async function editLock(thread, { status }, locked, reason) {
  const archiveAgain = thread.archived && status !== "open";
  await thread.edit({ archived: false, locked, reason });
  if (archiveAgain) await thread.edit({ archived: true, reason });
}

/**
 * Lock the thread while its subject is restricted. The record is marked first, so
 * a restart in between can't leave a thread locked that nobody unlocks.
 */
async function lockThread(client, question) {
  const thread = await fetchThread(client, question);
  // Without our mark, a moderator locked it: that's theirs to undo.
  if (!thread || thread.locked) return;
  const { questionNo, threadLocked } = question;
  let current = question;
  if (!threadLocked) {
    const result = await setThreadLocked({ questionNo, locked: true });
    // Expired or deleted a moment ago. Nothing would remember to unlock it.
    if (result.problem === "missing") return;
    current = result.question;
  }
  // Marked but open means the last try was cut off, or someone unlocked it too early.
  await editLock(thread, current, true, "Subject restricted");
  // The card of a finished question doesn't mention the lock.
  if (current.status === "open") await refreshCard(client, questionNo);
}

async function unlockThread(client, question, now) {
  const { questionNo } = question;
  const thread = await fetchThread(client, question);
  if (thread?.locked) await editLock(thread, question, false, "Subject no longer restricted");
  // Last, because the record may be deleted once this is saved.
  const { question: current } = await setThreadLocked({ questionNo, locked: false, now });
  if (current?.status === "open") await refreshCard(client, questionNo);
}

module.exports = {
  getSubjectName,
  fetchActiveThread,
  refreshCard,
  catchUpReply,
  lockThread,
  unlockThread,
};
