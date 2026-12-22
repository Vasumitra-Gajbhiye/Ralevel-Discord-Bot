/**
 * Private report cases: filing a report from the bot.
 * Reporter IDs go in through fileReport and never come back out.
 */
const ReportCase = require("./models/reportCase");
const { CLOSED_REPORT_STATUSES, getReportCategory } = require("./reportConfig");

const SNOWFLAKE_RE = /^\d{17,20}$/;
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

module.exports = { fileReport, hasReported, hasReportedSince };
