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

module.exports =
  mongoose.models["HelpQuestion"] || mongoose.model("HelpQuestion", HelpQuestionSchema);
