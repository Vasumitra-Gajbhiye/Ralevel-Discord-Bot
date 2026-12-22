/**
 * Community answers: suggesting them (bot), reviewing and publishing them
 * (dashboard) and the ones /resource may show.
 * Every change only matches the version that was read, so repeated clicks, stale
 * pages and two people acting together can't overwrite each other. Self-approval
 * is refused here, whatever the caller checked.
 */
const mongoose = require("mongoose");
const CommunityAnswer = require("./models/communityAnswer");
const Counter = require("./models/counter");
const {
  ANSWER_ACTIONS,
  ANSWER_LIMITS,
  ANSWER_MAX_WAITING,
  ANSWER_RETENTION_DAYS,
  getAnswerActionProblem,
  isAnswerAuthor,
  isAnswerExpired,
  normalizeAnswerContent,
  normalizeAnswerUrl,
} = require("./answerConfig");

const DAY_MS = 24 * 60 * 60 * 1000;
const WAITING = ["review", "changes"];
const LIVE = ["approved", "published"];
const CONTENT_KEYS = ["title", "explanation", "misconception", "source", "topicId", "years", "reviewBy"];

const pickContent = (answer) => Object.fromEntries(CONTENT_KEYS.map((key) => [key, answer[key]]));
const toSaved = ({ answerNo }) => ({ ok: true, answerNo });
const isSameContent = (a, b) => CONTENT_KEYS.every((key) => a[key] === b[key]);

/** Content that skipped the caller's checks is a bug. Doesn't say what was in it. */
function requireContent(raw, now) {
  const checked = normalizeAnswerContent(raw, { now });
  if (!checked.ok) throw new TypeError("Invalid answer content");
  return checked.content;
}

/* ================= SUGGESTING ================= */

/**
 * Save a suggestion for review. The preview ID means sending it twice saves once.
 * @returns {Promise<{ ok: true, answerNo: number } | { ok: false, problem: "tooMany" | "alreadySent" }>}
 */
async function nominateAnswer({ guildId, previewId, nominatorId, origin, redditUrl = "", content, now = new Date() }) {
  const text = requireContent(content, now);
  const existing = await CommunityAnswer.findOne({ previewId }).lean();
  // Changed text would be lost without a word if this counted as sent.
  if (existing) return isSameContent(existing, text) ? toSaved(existing) : { ok: false, problem: "alreadySent" };

  const waiting = await CommunityAnswer.countDocuments({
    guildId,
    nominatorId,
    status: { $in: WAITING },
    // Approved ones that staff are correcting aren't the helper's to finish
    everApproved: false,
  });
  if (waiting >= ANSWER_MAX_WAITING) return { ok: false, problem: "tooMany" };

  const { seq } = await Counter.findOneAndUpdate(
    { _id: "communityAnswerNo" },
    { $inc: { seq: 1 } },
    { new: true, upsert: true },
  ).lean();
  try {
    await CommunityAnswer.create({
      ...text,
      answerNo: seq,
      guildId,
      previewId,
      origin,
      redditUrl,
      nominatorId,
      editorIds: [],
      everApproved: false,
      status: "review",
      url: "",
      publishedAt: null,
      createdAt: now,
      updatedAt: now,
      expiresAt: null,
      history: [{ action: "nominate", by: null, reason: "", at: now }],
      revision: 1,
    });
    return { ok: true, answerNo: seq };
  } catch (err) {
    if (err?.code !== 11000) throw err;
    return toSaved(await CommunityAnswer.findOne({ previewId }).lean());
  }
}

/**
 * Whether the helper may still change it in Discord. Not after a first approval:
 * from then on only an identified dashboard user can edit, so deleting their data
 * can never leave an edit without a known author.
 */
const canResubmit = ({ status, everApproved }) => WAITING.includes(status) && !everApproved;

/** What a helper suggested, latest change first. */
function listOwnAnswers({ guildId, nominatorId, limit = 25 }) {
  return CommunityAnswer.find({ guildId, nominatorId }).sort({ updatedAt: -1 }).limit(limit).lean();
}

function getOwnAnswer({ guildId, nominatorId, answerNo }) {
  return CommunityAnswer.findOne({ guildId, nominatorId, answerNo }).lean();
}

/**
 * Send a changed suggestion for review again.
 * @returns {Promise<{ ok: true, answerNo: number } | { ok: false, problem: "missing" | "closed" | "stale" }>}
 */
async function resubmitAnswer({ guildId, nominatorId, answerNo, revision, content, now = new Date() }) {
  const text = requireContent(content, now);
  const current = await getOwnAnswer({ guildId, nominatorId, answerNo });
  if (!current) return { ok: false, problem: "missing" };
  // The same click again.
  if (current.status === "review" && isSameContent(current, text)) return { ok: true, answerNo };
  if (!canResubmit(current)) return { ok: false, problem: "closed" };
  const updated = await CommunityAnswer.findOneAndUpdate(
    { answerNo, guildId, nominatorId, revision, status: { $in: WAITING }, everApproved: false },
    {
      $set: { ...text, status: "review", updatedAt: now },
      $push: { history: { action: "resubmit", by: null, reason: "", at: now } },
      $inc: { revision: 1 },
    },
    { new: true },
  ).lean();
  return updated ? { ok: true, answerNo } : { ok: false, problem: "stale" };
}

/* ================= REVIEW ================= */

const toStaff = (staff) =>
  staff ? { id: staff.id, email: staff.email, name: staff.name ?? "" } : null;

/**
 * What a reviewer may see. Lists every field on purpose: the helper's Discord ID
 * stays out, they only learn whether they wrote it themselves.
 */
function toReviewView(answer, viewer, now) {
  return {
    id: String(answer._id),
    answerNo: answer.answerNo,
    ...pickContent(answer),
    status: answer.status,
    isExpired: LIVE.includes(answer.status) && isAnswerExpired(answer, now),
    isOwn: isAnswerAuthor(answer, viewer),
    origin: answer.origin,
    redditUrl: answer.redditUrl,
    url: answer.url,
    publishedAt: answer.publishedAt ?? null,
    createdAt: answer.createdAt,
    updatedAt: answer.updatedAt,
    expiresAt: answer.expiresAt ?? null,
    revision: answer.revision,
    // Why this person can't do each thing now, or null if they can
    problems: Object.fromEntries(
      Object.keys(ANSWER_ACTIONS).map((action) => [
        action,
        getAnswerActionProblem(answer, action, viewer, now),
      ]),
    ),
    history: answer.history.map((h) => ({
      action: h.action,
      by: toStaff(h.by),
      reason: h.reason ?? "",
      at: h.at,
    })),
  };
}

/** The dashboard's lists. Every entry is in exactly one of them. */
function buildViewFilters(now) {
  const today = now.toISOString().slice(0, 10);
  return {
    review: { status: "review" },
    publish: { status: "approved", reviewBy: { $gte: today } },
    live: { status: "published", reviewBy: { $gte: today } },
    update: { $or: [{ status: "changes" }, { status: { $in: LIVE }, reviewBy: { $lt: today } }] },
    closed: { status: { $in: ["rejected", "withdrawn"] } },
  };
}

/**
 * One list, oldest change first (closed: latest first), and the size of each list.
 * @param {{ id: string, discordUserId: string }} request.viewer
 */
async function listAnswers({ guildId, view = "review", page = 1, pageSize = 10, viewer, now = new Date() }) {
  const filters = buildViewFilters(now);
  const names = Object.keys(filters);
  const [answers, ...totals] = await Promise.all([
    CommunityAnswer.find({ guildId, ...filters[view] })
      .sort(view === "closed" ? { updatedAt: -1, answerNo: -1 } : { updatedAt: 1, answerNo: 1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    ...names.map((name) => CommunityAnswer.countDocuments({ guildId, ...filters[name] })),
  ]);
  const counts = Object.fromEntries(names.map((name, i) => [name, totals[i]]));
  return { items: answers.map((a) => toReviewView(a, viewer, now)), total: counts[view], counts };
}

/** What an action changes, besides the history and revision. */
function buildActionUpdate(answer, action, { url, content, actor, now }) {
  const deleteLater = new Date(now.getTime() + ANSWER_RETENTION_DAYS * DAY_MS);
  switch (action) {
    case "approve":
      // The next edit needs a new approval, from someone who didn't make it.
      return { status: "approved", everApproved: true, editorIds: [] };
    case "request":
      return { status: "changes" };
    case "reject":
      return { status: "rejected", expiresAt: deleteLater };
    case "edit":
      // The page still has the old text, so it has to be confirmed again too.
      return {
        ...content,
        status: "review",
        editorIds: [...new Set([...answer.editorIds, actor.id])],
        publishedAt: null,
        expiresAt: null,
      };
    case "publish":
      return { status: "published", url, publishedAt: now };
    default:
      return { status: "withdrawn", publishedAt: null, expiresAt: deleteLater };
  }
}

const refuse = (status, error) => ({ ok: false, status, error });

/**
 * Apply a reviewer's action. `revision` is the version they were looking at: if
 * the entry has changed since, nothing is saved and the current one comes back.
 * @param {string} [request.url]  for "publish". The caller has opened the page
 * @param {object} [request.content]  for "edit"
 * @param {{ id: string, email: string, name: string, discordUserId: string }} request.actor
 * @returns {Promise<
 *   { ok: true, answer: object }
 *   | { ok: false, status: 400 | 404 | 409, error: string, answer?: object }
 * >}
 */
async function applyAnswerAction({
  guildId,
  answerId,
  action,
  revision,
  reason: rawReason,
  url: rawUrl,
  content: rawContent,
  actor,
  now = new Date(),
}) {
  if (!Object.hasOwn(ANSWER_ACTIONS, action)) return refuse(400, "That action doesn't exist.");
  if (!Number.isInteger(revision)) return refuse(400, "Reload the page and try again.");
  const reason = typeof rawReason === "string" ? rawReason.trim() : "";
  if (!reason || reason.length > ANSWER_LIMITS.reason) {
    return refuse(400, `Give a reason of up to ${ANSWER_LIMITS.reason} characters.`);
  }
  const url = action === "publish" ? normalizeAnswerUrl(rawUrl) : null;
  if (action === "publish" && !url) {
    return refuse(400, "Use the full address of a page on https://ralevel.com.");
  }
  let content = null;
  if (action === "edit") {
    const checked = normalizeAnswerContent(rawContent, { now });
    if (!checked.ok) return refuse(400, checked.errors.join(" "));
    ({ content } = checked);
  }

  const missing = refuse(404, "This answer no longer exists.");
  if (!mongoose.isObjectIdOrHexString(answerId)) return missing;
  const target = { _id: answerId, guildId };
  const conflict = (answer, error) =>
    answer ? { ...refuse(409, error), answer: toReviewView(answer, actor, now) } : missing;

  const current = await CommunityAnswer.findOne(target).lean();
  if (!current) return missing;
  if (current.revision !== revision) return conflict(current, STALE);
  const problem = getAnswerActionProblem(current, action, actor, now);
  if (problem) return conflict(current, problem);
  // A withdrawn answer can go back to review as it is.
  if (content && current.status !== "withdrawn" && isSameContent(current, content)) {
    return refuse(400, "Nothing was changed.");
  }

  // `current` was checked, so only that version may change.
  const updated = await CommunityAnswer.findOneAndUpdate(
    { ...target, revision },
    {
      $set: { ...buildActionUpdate(current, action, { url, content, actor, now }), updatedAt: now },
      $push: { history: { action, by: toStaff(actor), reason, at: now } },
      $inc: { revision: 1 },
    },
    { new: true },
  ).lean();
  if (updated) return { ok: true, answer: toReviewView(updated, actor, now) };
  return conflict(await CommunityAnswer.findOne(target).lean(), STALE);
}

const STALE = "This answer changed while you were looking at it. Check the new version and try again.";

/* ================= /resource ================= */

/** Published answers whose review date hasn't passed, without their explanations. */
function listPublishedAnswers({ guildId, now = new Date() }) {
  return CommunityAnswer.find({ guildId, ...buildViewFilters(now).live })
    .select("answerNo title topicId years reviewBy url publishedAt")
    .sort({ answerNo: 1 })
    .lean();
}

/* ================= PRIVACY ================= */

/**
 * /privacy delete-my-data: suggestions nobody has approved are deleted, and the
 * member's ID is taken off the others. Approved text was reviewed as an answer
 * for everyone, so it stays.
 */
async function deleteAnswerData(userId) {
  await CommunityAnswer.deleteMany({ nominatorId: userId, everApproved: false });
  await CommunityAnswer.updateMany({ nominatorId: userId }, { $set: { nominatorId: "" } });
}

module.exports = {
  nominateAnswer,
  canResubmit,
  listOwnAnswers,
  getOwnAnswer,
  resubmitAnswer,
  listAnswers,
  applyAnswerAction,
  listPublishedAnswers,
  deleteAnswerData,
};
