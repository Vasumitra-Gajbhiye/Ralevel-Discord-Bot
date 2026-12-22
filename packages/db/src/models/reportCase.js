// models/reportCase.js
// One staff case per reported message ("Report privately"). Holds IDs, the
// category, times and staff decisions: never message text or attachments.
const mongoose = require("mongoose");
const { REPORT_CATEGORIES, REPORT_STATUSES } = require("../reportConfig");

const categoryIds = REPORT_CATEGORIES.map((c) => c.id);

const ReporterSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true },
    category: { type: String, enum: categoryIds, required: true },
    at: { type: Date, required: true },
  },
  { _id: false },
);

// A dashboard user, not a Discord member
const StaffSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    email: { type: String, required: true },
    // From Settings → Access when they acted; may be empty
    name: { type: String, default: "" },
  },
  { _id: false },
);

const HistorySchema = new mongoose.Schema(
  {
    // A REPORT_ACTIONS id, or "reopen" when a new report reopens a closed case
    action: { type: String, required: true },
    // null = the bot
    by: { type: StaffSchema, default: null },
    reason: { type: String, default: "" },
    at: { type: Date, required: true },
  },
  { _id: false },
);

const ReportCaseSchema = new mongoose.Schema(
  {
    guildId: { type: String, required: true },
    channelId: { type: String, required: true },
    messageId: { type: String, required: true },
    // Author of the reported message, for when the message is gone
    authorId: { type: String, required: true },

    // Kept only to count each person once. Left out of every query unless asked
    // for by name, and never shown to staff.
    reporters: { type: [ReporterSchema], select: false },
    // Counted separately so they survive a reporter deleting their data
    reportCount: { type: Number, default: 0 },
    categoryCounts: Object.fromEntries(
      categoryIds.map((id) => [id, { type: Number, default: 0 }]),
    ),
    createdAt: { type: Date, required: true },

    status: { type: String, enum: Object.keys(REPORT_STATUSES), default: "open" },
    assignee: { type: StaffSchema, default: null },
    escalatedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    // MongoDB deletes the case at this time. null = keep
    expiresAt: { type: Date, default: null },
    history: { type: [HistorySchema], default: [] },
    // Goes up with every status change, so an outdated page can't overwrite one
    revision: { type: Number, default: 1 },

    // Staff channel message the bot still has to post: { kind, at } or null
    notice: {
      type: new mongoose.Schema(
        {
          kind: { type: String, enum: ["new", "reopened", "escalated"], required: true },
          at: { type: Date, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
  },
  // The member's receipt promises the report is saved
  { versionKey: false, writeConcern: { w: "majority" } },
);

// Makes "one case per message" hold when reports arrive together
ReportCaseSchema.index({ guildId: 1, messageId: 1 }, { unique: true });
// Dashboard queue and pending staff notices
ReportCaseSchema.index({ guildId: 1, status: 1, createdAt: 1 });
// Report cooldown and /privacy delete-my-data
ReportCaseSchema.index({ "reporters.userId": 1 });
// Deletes closed cases once their retention period is over
ReportCaseSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports =
  mongoose.models["ReportCase"] || mongoose.model("ReportCase", ReportCaseSchema);
