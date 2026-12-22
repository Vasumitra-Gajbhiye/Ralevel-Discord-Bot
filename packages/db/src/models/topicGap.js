// models/topicGap.js
// Monthly totals of what students couldn't find, per approved topic. Totals only:
// no user, search, question or link is stored, so there is nothing here for
// /privacy to delete.
const mongoose = require("mongoose");

const count = { type: Number, default: 0 };

const TopicGapSchema = new mongoose.Schema({
  guildId: { type: String, required: true },
  // UTC month, "2026-12"
  month: { type: String, required: true },
  // StudyTopic.id in @ralevel/shared/studyTopics, or "other"
  topicId: { type: String, required: true },
  // /resource searches with no exact match
  searches: count,
  // Still stuck pressed on a /resource card
  stillStuck: count,
  // Questions posted with /helper
  questions: count,
});

TopicGapSchema.index({ guildId: 1, month: -1, topicId: 1 }, { unique: true });

module.exports = mongoose.models["TopicGap"] || mongoose.model("TopicGap", TopicGapSchema);
