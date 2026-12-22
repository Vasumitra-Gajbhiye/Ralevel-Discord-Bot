/**
 * Help queue questions (/helper): posting them once, claims, solved replies and
 * their monthly totals.
 * Every change is one conditional write, so repeated clicks and two people acting
 * together can't both win.
 */
const Counter = require("./models/counter");
const HelpQuestion = require("./models/helpQuestion");
const HelpStat = require("./models/helpStat");

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const HELP_MAX_OPEN = 3;
// A claim lapses if the helper hasn't replied by then.
const HELP_CLAIM_MS = 20 * MINUTE_MS;
// Unclaimed questions older than this stand out in the queue.
const HELP_LATE_MS = 2 * HOUR_MS;
const HELP_UNANSWERED_MS = 24 * HOUR_MS;
const HELP_RETENTION_DAYS = 30;
// Two people can each lose a race once per change; this is plenty.
const MAX_ATTEMPTS = 5;

const HELP_CLOSE_REASONS = {
  duplicate: "Duplicate",
  spam: "Spam or off-topic",
  // Closed by the student
  withdrawn: "No longer needed",
  // The thread was deleted
  gone: "Thread deleted",
};
const FINISHED = ["solved", "closed"];
const isInvalid = ({ status, closeReason }) =>
  status === "closed" && ["duplicate", "spam"].includes(closeReason);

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
    waitingSince: now,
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

/* ================= CHANGES ================= */

const getQuestion = (questionNo) => HelpQuestion.findOne({ questionNo }).lean();

/**
 * Change a question that may be changing under us. `decide` looks at the current
 * version and returns what to set, or why not. The write only matches that
 * version, so of two people acting together one wins and the other is decided
 * again against the result.
 * @param {(question: object) => { set: object } | { problem: string }} decide
 * @returns {Promise<
 *   { ok: true, question: object, before: object }
 *   | { ok: false, problem: string, question: object | null }
 * >}
 */
async function change(filter, decide) {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const before = await HelpQuestion.findOne(filter).lean();
    if (!before) return { ok: false, problem: "missing", question: null };
    const { set, problem } = decide(before);
    if (problem) return { ok: false, problem, question: before };
    const question = await HelpQuestion.findOneAndUpdate(
      { questionNo: before.questionNo, revision: before.revision },
      { $set: set, $inc: { revision: 1 } },
      { new: true },
    ).lean();
    if (question) return { ok: true, question, before };
  }
  throw new Error("Help question kept changing");
}

const isClaimed = ({ assigneeId, claimExpiresAt }, now) =>
  Boolean(assigneeId) && (!claimExpiresAt || claimExpiresAt > now);
const claimUntil = (now) => new Date(now.getTime() + HELP_CLAIM_MS);
const keepUntil = (now) => new Date(now.getTime() + HELP_RETENTION_DAYS * 24 * HOUR_MS);
const NO_CLAIM = { assigneeId: "", claimExpiresAt: null, needsDetail: false };
/** When the record goes. Never while the thread is locked, or nobody would unlock it. */
const expiry = (at, isLocked) =>
  isLocked ? { expiresAt: null, expiresAfterLock: at } : { expiresAt: at, expiresAfterLock: null };

/* ----- helpers ----- */

function claimQuestion({ questionNo, helperId, now = new Date() }) {
  return change({ questionNo }, (q) => {
    if (q.status !== "open") return { problem: "notOpen" };
    if (q.askerId === helperId) return { problem: "ownQuestion" };
    if (isClaimed(q, now)) return { problem: q.assigneeId === helperId ? "alreadyYours" : "claimed" };
    return { set: { assigneeId: helperId, claimExpiresAt: claimUntil(now) } };
  });
}

function releaseQuestion({ questionNo, actorId, isStaff = false }) {
  return change({ questionNo }, (q) => {
    if (q.status !== "open") return { problem: "notOpen" };
    if (!q.assigneeId) return { problem: "notClaimed" };
    if (q.assigneeId !== actorId && !isStaff) return { problem: "notYours" };
    return { set: { assigneeId: "", claimExpiresAt: null } };
  });
}

/** The helper who took it is waiting for the student now, so their time stops. */
function requestDetail({ questionNo, helperId }) {
  return change({ questionNo }, (q) => {
    if (q.status !== "open") return { problem: "notOpen" };
    if (q.askerId === helperId) return { problem: "ownQuestion" };
    if (q.needsDetail) return { problem: "alreadyAsked" };
    const isAssignee = q.assigneeId === helperId;
    return { set: { needsDetail: true, ...(isAssignee && { claimExpiresAt: null }) } };
  });
}

/** Undo requestDetail when the student couldn't be told. */
function cancelDetailRequest({ questionNo, now = new Date() }) {
  return change({ questionNo }, (q) => {
    if (!q.needsDetail) return { problem: "nothing" };
    return {
      set: { needsDetail: false, ...(q.assigneeId && { claimExpiresAt: claimUntil(now) }) },
    };
  });
}

/**
 * Someone wrote in a question's thread. What they wrote isn't looked at: any
 * message from someone else counts as a reply.
 */
async function recordReply({ threadId, authorId, at = new Date() }) {
  const result = await change({ threadId }, (q) => {
    if (q.status !== "open") return { problem: "nothing" };
    if (authorId === q.askerId) {
      if (!q.needsDetail) return { problem: "nothing" };
      // The detail is here, so it's the helper's turn again.
      return { set: { needsDetail: false, ...(q.assigneeId && { claimExpiresAt: claimUntil(at) }) } };
    }
    const set = {};
    if (!q.firstReplyAt) set.firstReplyAt = at;
    if (q.assigneeId === authorId && q.claimExpiresAt) set.claimExpiresAt = null;
    return Object.keys(set).length ? { set } : { problem: "nothing" };
  });
  if (result.ok) await countFirstReply(result);
  return result;
}

async function countFirstReply({ question, before }) {
  if (before.firstReplyAt || !question.firstReplyAt) return;
  const waited = Math.max(0, question.firstReplyAt - question.createdAt);
  await countHelp(question, { replied: 1, replyMinutes: Math.round(waited / MINUTE_MS) });
}

/* ----- the student and staff ----- */

/** The student chose the reply that helped. */
async function solveQuestion({ threadId, askerId, replyId, repliedAt, now = new Date() }) {
  const result = await change({ threadId }, (q) => {
    if (q.askerId !== askerId) return { problem: "notAsker" };
    if (q.status === "solved") {
      return { problem: q.solvedReplyId === replyId ? "alreadySolved" : "solvedByOther" };
    }
    if (q.status !== "open") return { problem: "notOpen" };
    return {
      set: {
        ...NO_CLAIM,
        status: "solved",
        solvedReplyId: replyId,
        solvedCounted: true,
        firstReplyAt: q.firstReplyAt ?? repliedAt,
        ...expiry(keepUntil(now), q.threadLocked),
      },
    };
  });
  if (result.ok) {
    await countFirstReply(result);
    if (!result.before.solvedCounted) await countHelp(result.question, { solved: 1 });
  }
  return result;
}

/** The student may withdraw a question. Any other reason is for staff. */
async function closeQuestion({ questionNo, actorId, isStaff = false, reason, now = new Date() }) {
  if (!Object.hasOwn(HELP_CLOSE_REASONS, reason)) throw new TypeError("Invalid close reason");
  const result = await change({ questionNo }, (q) => {
    if (q.askerId !== actorId && !isStaff) return { problem: "notAllowed" };
    if (reason !== "withdrawn" && !isStaff) return { problem: "notAllowed" };
    if (q.status !== "open") return { problem: "notOpen" };
    return {
      set: {
        ...NO_CLAIM,
        status: "closed",
        closeReason: reason,
        closedById: actorId,
        ...expiry(keepUntil(now), q.threadLocked),
      },
    };
  });
  if (result.ok && isInvalid(result.question)) await countHelp(result.question, { invalid: 1 });
  return result;
}

/** Back into the queue. A question that staff closed can only be reopened by staff. */
async function reopenQuestion({ questionNo, actorId, isStaff = false, now = new Date() }) {
  const result = await change({ questionNo }, (q) => {
    if (q.status === "open") return { problem: "alreadyOpen" };
    if (q.status === "posting" || q.closeReason === "gone") return { problem: "missing" };
    if (!isStaff && (q.askerId !== actorId || isInvalid(q))) return { problem: "notAllowed" };
    return {
      set: {
        ...NO_CLAIM,
        status: "open",
        solvedReplyId: "",
        closeReason: "",
        closedById: "",
        ...expiry(null, q.threadLocked),
        waitingSince: now,
      },
    };
  });
  if (result.ok && isInvalid(result.before)) await countHelp(result.question, { invalid: -1 });
  return result;
}

/**
 * The thread or its channel was deleted, so nobody can answer anymore. A question
 * that was finished before stays as it was, but can't be reopened.
 */
async function closeDeleted(filter, now = new Date()) {
  await HelpQuestion.updateMany(
    { ...filter, status: "open" },
    {
      $set: { ...NO_CLAIM, status: "closed", closeReason: "gone", threadLocked: false, expiresAt: keepUntil(now) },
      $inc: { revision: 1 },
    },
  );
  await HelpQuestion.updateMany(
    { ...filter, status: { $in: FINISHED }, closeReason: { $ne: "gone" } },
    { $set: { closeReason: "gone" }, $inc: { revision: 1 } },
  );
  // Nothing left to unlock, so these may expire again.
  const locked = await HelpQuestion.find({ ...filter, threadLocked: true }).lean();
  for (const { questionNo } of locked) await setThreadLocked({ questionNo, locked: false, now });
}

/* ================= THE QUEUE ================= */

const unclaimed = (now) => ({ $or: [{ assigneeId: "" }, { claimExpiresAt: { $lte: now } }] });

/**
 * Open questions in these channels, longest waiting first.
 * @param {boolean} [request.lateOnly]  only unclaimed ones over HELP_LATE_MS
 */
async function listHelpQueue({
  guildId,
  channelIds,
  subjectId = null,
  lateOnly = false,
  page = 1,
  pageSize = 8,
  now = new Date(),
}) {
  const inScope = { guildId, status: "open", channelId: { $in: channelIds } };
  const late = {
    ...inScope,
    ...unclaimed(now),
    waitingSince: { $lte: new Date(now.getTime() - HELP_LATE_MS) },
  };
  const filter = { ...(lateOnly ? late : inScope), ...(subjectId && { subjectId }) };
  const [items, total, lateCount] = await Promise.all([
    HelpQuestion.find(filter)
      .sort({ waitingSince: 1, questionNo: 1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    HelpQuestion.countDocuments(filter),
    HelpQuestion.countDocuments(late),
  ]);
  return { items, total, lateCount };
}

/** Solved questions of these subjects in these channels, latest first. */
async function listSolvedQuestions({ guildId, channelIds, subjectIds, page = 1, pageSize = 8 }) {
  const filter = {
    guildId,
    status: "solved",
    channelId: { $in: channelIds },
    subjectId: { $in: subjectIds },
  };
  const [items, total] = await Promise.all([
    HelpQuestion.find(filter)
      // Set when it was solved, always the same time ahead. Paused ones go last.
      .sort({ expiresAt: -1, expiresAfterLock: -1, questionNo: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    HelpQuestion.countDocuments(filter),
  ]);
  return { items, total };
}

/* ================= DUE WORK ================= */

/** Claims nobody replied on in time. Not while the thread is locked: they can't reply. */
function listLapsedClaims({ guildId, now }) {
  return HelpQuestion.find({
    guildId,
    status: "open",
    threadLocked: false,
    claimExpiresAt: { $lte: now },
  }).lean();
}

function expireClaim({ questionNo, now }) {
  return change({ questionNo }, (q) => {
    const lapsed = q.status === "open" && q.assigneeId && !isClaimed(q, now);
    return lapsed ? { set: { assigneeId: "", claimExpiresAt: null } } : { problem: "nothing" };
  });
}

function listUnanswered({ guildId, now }) {
  return HelpQuestion.find({
    guildId,
    status: "open",
    firstReplyAt: null,
    unansweredCounted: false,
    createdAt: { $lte: new Date(now.getTime() - HELP_UNANSWERED_MS) },
  }).lean();
}

async function countUnanswered({ questionNo }) {
  const result = await change({ questionNo }, (q) =>
    q.status === "open" && !q.firstReplyAt && !q.unansweredCounted
      ? { set: { unansweredCounted: true } }
      : { problem: "nothing" },
  );
  if (result.ok) await countHelp(result.question, { unanswered: 1 });
  return result;
}

/** Subjects with a question whose thread may have to follow exam restrictions. */
function listHelpSubjects({ guildId }) {
  return HelpQuestion.distinct("subjectId", { guildId, status: { $in: ["open", ...FINISHED] } });
}

/** Open questions whose thread has to follow exam restrictions. */
function listOpenThreads({ guildId }) {
  return HelpQuestion.find({ guildId, status: "open" }).lean();
}

/**
 * Finished questions of these subjects by whether the bot locked their thread,
 * newest first. There can be a month of them, so they come in batches: pass the
 * last number of one as `before` to get the next.
 */
function listFinishedThreads({ guildId, subjectIds, threadLocked, before = Infinity, limit }) {
  return HelpQuestion.find({
    guildId,
    status: { $in: FINISHED },
    subjectId: { $in: subjectIds },
    threadLocked,
    // One that was deleted while being locked still has to be released.
    ...(!threadLocked && { closeReason: { $ne: "gone" } }),
    ...(before !== Infinity && { questionNo: { $lt: before } }),
  })
    .sort({ questionNo: -1 })
    .limit(limit)
    .lean();
}

/** Marking a thread as locked also stops its record from expiring until it's unlocked. */
async function setThreadLocked({ questionNo, locked, now = new Date() }) {
  const result = await change({ questionNo }, (q) => {
    if (q.threadLocked === locked && !(locked && q.expiresAt)) return { problem: "nothing" };
    if (locked) return { set: { threadLocked: true, ...expiry(q.expiresAt, true) } };
    // They couldn't reply while it was locked, so the time starts again.
    const restart = q.claimExpiresAt && { claimExpiresAt: claimUntil(now) };
    // Without a student it was only kept to unlock the thread. Deleted below, or
    // by MongoDB if that fails.
    const finishedUntil = q.askerId ? (q.expiresAfterLock ?? q.expiresAt ?? keepUntil(now)) : now;
    return {
      set: {
        threadLocked: false,
        ...expiry(q.status === "open" ? null : finishedUntil, false),
        ...restart,
      },
    };
  });
  if (result.ok && !locked && !result.question.askerId) {
    await HelpQuestion.deleteOne({ questionNo, askerId: "", threadLocked: false });
  }
  return result;
}

/** Records marked as locked before `expiresAfterLock` existed could still expire. */
async function holdLockedRecords({ guildId }) {
  const expiring = await HelpQuestion.find({
    guildId,
    threadLocked: true,
    expiresAt: { $ne: null },
  }).lean();
  for (const { questionNo } of expiring) await setThreadLocked({ questionNo, locked: true });
}

/* ================= PRIVACY ================= */

/**
 * /privacy delete-my-data: the member's own questions, and their ID on questions
 * they were helping with or closed. Threads and messages in Discord stay.
 */
async function deleteHelpData(userId) {
  const deleteUnlocked = () =>
    HelpQuestion.deleteMany({ askerId: userId, threadLocked: { $ne: true } });
  await deleteUnlocked();
  // Locked for an exam: keep the thread ID without the member until it's unlocked.
  await HelpQuestion.updateMany(
    { askerId: userId, threadLocked: true },
    {
      $set: {
        ...NO_CLAIM,
        askerId: "",
        status: "closed",
        closeReason: "withdrawn",
        closedById: "",
        ...expiry(null, true),
      },
      $inc: { revision: 1 },
    },
  );
  // Unlocked between those two steps
  await deleteUnlocked();
  await HelpQuestion.updateMany(
    { assigneeId: userId },
    { $set: { assigneeId: "", claimExpiresAt: null }, $inc: { revision: 1 } },
  );
  await HelpQuestion.updateMany({ closedById: userId }, { $set: { closedById: "" }, $inc: { revision: 1 } });
}

module.exports = {
  HELP_MAX_OPEN,
  HELP_CLAIM_MS,
  HELP_LATE_MS,
  HELP_RETENTION_DAYS,
  HELP_CLOSE_REASONS,
  countOpenQuestions,
  reserveQuestion,
  markPosted,
  discardPosting,
  listStuckPostings,
  getQuestion,
  claimQuestion,
  releaseQuestion,
  requestDetail,
  cancelDetailRequest,
  recordReply,
  solveQuestion,
  closeQuestion,
  reopenQuestion,
  closeDeleted,
  listHelpQueue,
  listSolvedQuestions,
  listLapsedClaims,
  expireClaim,
  listUnanswered,
  countUnanswered,
  listHelpSubjects,
  listOpenThreads,
  listFinishedThreads,
  holdLockedRecords,
  setThreadLocked,
  deleteHelpData,
};
