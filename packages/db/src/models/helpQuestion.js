// models/helpQuestion.js
// One question asked through /helper in a help queue channel. Holds IDs, status
// and times only: what the student wrote is in the Discord thread and nowhere else.
const mongoose = require("mongoose");

const HelpQuestionSchema = new mongoose.Schema(
  {
    // The short ID members see: 12 -> "Q12"
    questionNo: { type: Number, required: true },
    // The private preview it was confirmed from, so confirming twice posts once
    previewId: { type: String, required: true },
    guildId: { type: String, required: true },
    channelId: { type: String, required: true },
    // Exam subject ID (GuildConfig.examLocking)
    subjectId: { type: String, required: true },
    // Empty once the student has deleted their data
    askerId: { type: String, default: "" },

    // "posting" = reserved, but the thread isn't confirmed yet
    status: {
      type: String,
      enum: ["posting", "open", "solved", "closed"],
      default: "posting",
    },
    threadId: { type: String, default: "" },
    // The bot's message with the question and its buttons
    cardId: { type: String, default: "" },
    createdAt: { type: Date, required: true },
    // When it joined the queue: when it was asked, or last reopened
    waitingSince: { type: Date, required: true },

    // The helper who took it, or "" while nobody has
    assigneeId: { type: String, default: "" },
    // When the claim lapses unless they reply first. null = no deadline
    claimExpiresAt: { type: Date, default: null },
    // A helper asked the student for more detail and is waiting for it
    needsDetail: { type: Boolean, default: false },
    // First message in the thread from anyone but the student or a bot
    firstReplyAt: { type: Date, default: null },
    // Counted as unanswered after 24 hours
    unansweredCounted: { type: Boolean, default: false },

    // The reply the student chose
    solvedReplyId: { type: String, default: "" },
    // Stays true when reopened, so a question counts as solved once
    solvedCounted: { type: Boolean, default: false },
    closeReason: { type: String, default: "" },
    closedById: { type: String, default: "" },
    // MongoDB deletes the record at this time. null = keep
    expiresAt: { type: Date, default: null },
    // The bot locked the thread because the subject is restricted
    threadLocked: { type: Boolean, default: false },
    // expiresAt of a finished question, put aside while its thread is locked: only
    // the record says that the bot has to unlock it
    expiresAfterLock: { type: Date, default: null },
    // Goes up with every change, so two people can't overwrite each other
    revision: { type: Number, default: 1 },
  },
  // The student is told the question is posted once this is saved
  { versionKey: false, writeConcern: { w: "majority" } },
);

HelpQuestionSchema.index({ questionNo: 1 }, { unique: true });
// Makes "one question per confirmed preview" hold when clicks arrive together
HelpQuestionSchema.index({ previewId: 1 }, { unique: true });
// Open question limit and /privacy delete-my-data
HelpQuestionSchema.index({ askerId: 1, status: 1 });
// The queue, oldest first
HelpQuestionSchema.index({ guildId: 1, status: 1, waitingSince: 1 });
// Messages and Mark solved in a question's thread
HelpQuestionSchema.index({ threadId: 1 });
// Deletes finished questions once their retention period is over
HelpQuestionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports =
  mongoose.models["HelpQuestion"] || mongoose.model("HelpQuestion", HelpQuestionSchema);
