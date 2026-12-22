/**
 * Private report cases: filing a report (bot) and reviewing cases (dashboard).
 * Reporter IDs go in through fileReport and never come back out.
 */
const mongoose = require("mongoose");
const ReportCase = require("./models/reportCase");
const {
  ACTIVE_REPORT_STATUSES,
  CLOSED_REPORT_STATUSES,
  REPORT_ACTIONS,
  REPORT_CATEGORIES,
  REPORT_REASON_MAX,
  REPORT_RETENTION_DAYS,
  getMainCategory,
  getMessageUrl,
  getReportActionProblem,
  getReportCategory,
} = require("./reportConfig");

const SNOWFLAKE_RE = /^\d{17,20}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
// Two reports can each lose a race once per state change; this is plenty.
const MAX_ATTEMPTS = 5;

/* ================= REPORTING ================= */

/**
 * Open a case for the message, or add the member to the one it has. Safe to
 * repeat: every write only matches while this member isn't in the case yet.
 * A new report on a closed case reopens it, so it can't go unseen.
 * @returns {Promise<"created" | "joined" | "reopened" | "duplicate">}
 */
async function fileReport({
  guildId,
  channelId,
  messageId,
  authorId,
  reporterId,
  category,
  now = new Date(),
}) {
  if (![guildId, channelId, messageId, authorId, reporterId].every((id) => SNOWFLAKE_RE.test(id))) {
    throw new TypeError("Invalid report ID");
  }
  if (!getReportCategory(category)) throw new TypeError("Invalid report category");

  const message = { guildId, messageId };
  const notReportedYet = { ...message, "reporters.userId": { $ne: reporterId } };
  const reporters = { userId: reporterId, category, at: now };
  const counts = { reportCount: 1, [`categoryCounts.${category}`]: 1 };

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const reopened = await ReportCase.updateOne(
      { ...notReportedYet, status: { $in: CLOSED_REPORT_STATUSES } },
      {
        $set: {
          status: "open",
          assignee: null,
          escalatedAt: null,
          closedAt: null,
          expiresAt: null,
          notice: { kind: "reopened", at: now },
        },
        $push: { reporters, history: { action: "reopen", by: null, reason: "", at: now } },
        $inc: { ...counts, revision: 1 },
      },
    );
    if (reopened.modifiedCount) return "reopened";

    try {
      const saved = await ReportCase.updateOne(
        { ...notReportedYet, status: { $nin: CLOSED_REPORT_STATUSES } },
        {
          $push: { reporters },
          $inc: counts,
          $setOnInsert: {
            channelId,
            authorId,
            createdAt: now,
            status: "open",
            assignee: null,
            escalatedAt: null,
            closedAt: null,
            expiresAt: null,
            history: [],
            revision: 1,
            notice: { kind: "new", at: now },
          },
        },
        { upsert: true, setDefaultsOnInsert: false },
      );
      return saved.upsertedCount ? "created" : "joined";
    } catch (err) {
      // The unique index refused a second case: the member is already in this
      // one, or someone else opened or closed it a moment ago.
      if (err?.code !== 11000) throw err;
    }
    if (await hasReported({ guildId, messageId, reporterId })) return "duplicate";
  }
  throw new Error("Report case kept changing");
}

async function hasReported({ guildId, messageId, reporterId }) {
  return Boolean(
    await ReportCase.exists({ guildId, messageId, "reporters.userId": reporterId }),
  );
}

/** Whether the member has sent any report since `since`. */
async function hasReportedSince({ guildId, reporterId, since }) {
  return Boolean(
    await ReportCase.exists({
      guildId,
      reporters: { $elemMatch: { userId: reporterId, at: { $gt: since } } },
    }),
  );
}

/* ================= STAFF NOTICES ================= */

/** Active cases the bot hasn't announced to staff yet, oldest first. */
async function listPendingNotices({ guildId, since, limit = 10 }) {
  const cases = await ReportCase.find({
    guildId,
    status: { $in: ACTIVE_REPORT_STATUSES },
    "notice.at": { $gt: since },
  })
    .select("guildId channelId messageId categoryCounts notice")
    .sort({ createdAt: 1 })
    .limit(limit)
    .lean();
  return cases.map((c) => ({
    caseId: c._id,
    kind: c.notice.kind,
    at: c.notice.at,
    category: getMainCategory(c.categoryCounts),
    messageUrl: getMessageUrl(c),
  }));
}

/** Leaves a newer notice in place, e.g. an escalation while this one was posted. */
async function clearNotice({ caseId, at }) {
  await ReportCase.updateOne({ _id: caseId, "notice.at": at }, { $set: { notice: null } });
}

/* ================= REVIEW ================= */

const toStaff = (staff) =>
  staff ? { id: staff.id, email: staff.email, name: staff.name ?? "" } : null;

/**
 * What staff may see. Lists every field on purpose: anything added to the model,
 * and above all `reporters`, stays out until someone puts it here.
 */
function toStaffView(c) {
  return {
    id: String(c._id),
    status: c.status,
    category: getMainCategory(c.categoryCounts).id,
    categoryCounts: Object.fromEntries(
      REPORT_CATEGORIES.map(({ id }) => [id, c.categoryCounts?.[id] ?? 0]),
    ),
    reportCount: c.reportCount,
    messageUrl: getMessageUrl(c),
    authorId: c.authorId,
    assignee: toStaff(c.assignee),
    createdAt: c.createdAt,
    closedAt: c.closedAt ?? null,
    expiresAt: c.expiresAt ?? null,
    revision: c.revision,
    history: (c.history ?? []).map((h) => ({
      action: h.action,
      by: toStaff(h.by),
      reason: h.reason ?? "",
      at: h.at,
    })),
  };
}

/** Escalated cases first, then the oldest. Closed cases: latest first. */
async function listReportCases({ guildId, view = "active", page = 1, pageSize = 20 }) {
  const closed = view === "closed";
  const filter = {
    guildId,
    status: { $in: closed ? CLOSED_REPORT_STATUSES : ACTIVE_REPORT_STATUSES },
  };
  const [cases, total] = await Promise.all([
    ReportCase.find(filter)
      .select("-reporters")
      .sort(closed ? { closedAt: -1, _id: -1 } : { escalatedAt: -1, createdAt: 1, _id: 1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    ReportCase.countDocuments(filter),
  ]);
  return { items: cases.map(toStaffView), total };
}

function buildActionUpdate(reportCase, action, actor, now) {
  const active = (status) => (reportCase.status === "escalated" ? "escalated" : status);
  switch (action) {
    case "claim":
      return { status: active("claimed"), assignee: actor };
    case "release":
      return { status: active("open"), assignee: null };
    case "escalate":
      return {
        status: "escalated",
        assignee: null,
        escalatedAt: now,
        notice: { kind: "escalated", at: now },
      };
    default:
      return {
        status: action === "dismiss" ? "dismissed" : "resolved",
        closedAt: now,
        expiresAt: new Date(now.getTime() + REPORT_RETENTION_DAYS * DAY_MS),
        notice: null,
      };
  }
}

/**
 * Apply a staff action. `revision` is the version the moderator was looking at:
 * if the case has changed since, nothing is saved and the current case comes back.
 * @param {{ id: string, email: string, name: string }} request.actor  the signed-in dashboard user
 * @returns {Promise<
 *   { ok: true, reportCase: object }
 *   | { ok: false, status: 400 | 404 | 409, error: string, reportCase?: object }
 * >}
 */
async function applyReportAction({
  guildId,
  caseId,
  action,
  revision,
  reason: rawReason,
  actor,
  now = new Date(),
}) {
  const reason = typeof rawReason === "string" ? rawReason.trim() : "";
  if (!Object.hasOwn(REPORT_ACTIONS, action)) {
    return { ok: false, status: 400, error: "That action doesn't exist." };
  }
  if (!Number.isInteger(revision)) {
    return { ok: false, status: 400, error: "Reload the page and try again." };
  }
  if (!reason || reason.length > REPORT_REASON_MAX) {
    return {
      ok: false,
      status: 400,
      error: `Give a reason of up to ${REPORT_REASON_MAX} characters.`,
    };
  }
  const missing = { ok: false, status: 404, error: "This case no longer exists." };
  if (!mongoose.isObjectIdOrHexString(caseId)) return missing;

  const target = { _id: caseId, guildId };
  const conflict = (current, error) =>
    current ? { ok: false, status: 409, error, reportCase: toStaffView(current) } : missing;
  const current = await ReportCase.findOne(target).select("-reporters").lean();
  if (!current) return missing;
  const problem = getReportActionProblem(current, action, actor.id);
  if (problem) return conflict(current, problem);

  // Only matches the version they were looking at, so a stale page or the slower
  // of two people changes nothing.
  const updated = await ReportCase.findOneAndUpdate(
    { ...target, revision },
    {
      $set: buildActionUpdate(current, action, toStaff(actor), now),
      $push: { history: { action, by: toStaff(actor), reason, at: now } },
      $inc: { revision: 1 },
    },
    { new: true },
  )
    .select("-reporters")
    .lean();
  if (updated) return { ok: true, reportCase: toStaffView(updated) };
  return conflict(
    await ReportCase.findOne(target).select("-reporters").lean(),
    "This case changed while you were looking at it. Check it and try again.",
  );
}

module.exports = {
  fileReport,
  hasReported,
  hasReportedSince,
  listPendingNotices,
  clearNotice,
  listReportCases,
  applyReportAction,
};
