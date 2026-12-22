// models/resourceStat.js
// Monthly totals for /resource, per course. Totals only: no user, search text,
// link or time is stored, so there is nothing here for /privacy to delete.
const mongoose = require("mongoose");

const count = { type: Number, default: 0 };

const ResourceStatSchema = new mongoose.Schema({
  guildId: { type: String, required: true },
  // UTC month, "2026-12"
  month: { type: String, required: true },
  // Syllabus code, or "other" when the search named no supported course
  course: { type: String, required: true },
  searches: count,
  // Searches answered by asking for a course or paper details
  clarified: count,
  // Searches with no exact match
  noMatch: count,
  helpful: count,
  stillStuck: count,
});

ResourceStatSchema.index({ guildId: 1, month: -1, course: 1 }, { unique: true });

module.exports =
  mongoose.models["ResourceStat"] || mongoose.model("ResourceStat", ResourceStatSchema);
