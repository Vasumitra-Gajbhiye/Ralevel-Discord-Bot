// models/examReminder.js
// One reminder a member set for their own exam (/study reminders). Everything here
// is needed to send it or to let them manage it. The bot never fills in or suggests
// a time, and nothing here may be logged.
const mongoose = require("mongoose");
const { REMINDER_ALERTS, REMINDER_LIMIT } = require("../reminderConfig");

const ExamReminderSchema = new mongoose.Schema(
  {
    // Random and short enough for a button's custom ID
    _id: { type: String, required: true },
    guildId: { type: String, required: true },
    userId: { type: String, required: true },
    // 1 to REMINDER_LIMIT, unique per member, so the limit holds under a race
    slot: { type: Number, min: 1, max: REMINDER_LIMIT, required: true },

    startsAt: { type: Date, required: true },
    // IANA name, to show the local time again and to correct it
    timeZone: { type: String, required: true },
    // Exam subject ID, or "" for none. Never what someone typed.
    subjectId: { type: String, default: "" },
    alerts: { type: [{ type: String, enum: Object.keys(REMINDER_ALERTS) }], required: true },
    paused: { type: Boolean, default: false },
    // Goes up with every change by the member, so an old button can't undo one
    revision: { type: Number, default: 1 },

    // The alert to send next, or null when none are left
    nextAlert: { type: String, enum: [...Object.keys(REMINDER_ALERTS), null], default: null },
    nextAt: { type: Date, default: null },
    // Which sweep is sending it. A claim nobody finished can be taken over later.
    claimToken: { type: String, default: "" },
    claimedAt: { type: Date, default: null },
    // Set just before Discord is asked. From then on it's never sent again.
    attemptedAt: { type: Date, default: null },
    // How the last alert went, for the member's own list
    lastResult: {
      type: String,
      enum: ["", "sent", "closed", "failed", "unsure", "skipped"],
      default: "",
    },

    // MongoDB deletes the reminder at this time
    expiresAt: { type: Date, required: true },
  },
  // A claim or a deletion must survive a database failover
  { versionKey: false, writeConcern: { w: "majority" } },
);

// The limit per member. Starts with userId so /privacy delete-my-data uses it too.
ExamReminderSchema.index({ userId: 1, guildId: 1, slot: 1 }, { unique: true });
// Makes a double click save one reminder
ExamReminderSchema.index({ userId: 1, guildId: 1, startsAt: 1 }, { unique: true });
// Finds what is due
ExamReminderSchema.index({ guildId: 1, nextAt: 1 });
// Deletes reminders after the exam
ExamReminderSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports =
  mongoose.models["ExamReminder"] || mongoose.model("ExamReminder", ExamReminderSchema);
