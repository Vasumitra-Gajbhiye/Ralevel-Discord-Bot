// models/helpStat.js
// Monthly help queue totals per subject. Totals only: no question or member IDs
// are stored, so there is nothing here for /privacy to delete.
const mongoose = require("mongoose");

const count = { type: Number, default: 0 };

const HelpStatSchema = new mongoose.Schema({
  guildId: { type: String, required: true },
  // UTC month the question was asked in, "2026-12"
  month: { type: String, required: true },
  // Exam subject ID (GuildConfig.examLocking)
  subjectId: { type: String, required: true },
  asked: count,
  // Times a helper role was pinged
  pings: count,
});

HelpStatSchema.index({ guildId: 1, month: -1, subjectId: 1 }, { unique: true });

module.exports = mongoose.models["HelpStat"] || mongoose.model("HelpStat", HelpStatSchema);
