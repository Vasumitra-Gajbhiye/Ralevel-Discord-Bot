const mongoose = require("mongoose");
const { Schema, model } = mongoose;

const DashboardAccessSchema = new Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    name: { type: String, default: "", trim: true },
    // Moderation → Reports. Only someone who has it can give it to others.
    canReviewReports: { type: Boolean, default: false },
    // Operations → Community answers. Given the same way
    canReviewAnswers: { type: Boolean, default: false },
    // Set by another answer reviewer, never by the person. Shows when a helper
    // and a reviewer are the same person, so nobody approves their own answer.
    discordUserId: { type: String, default: "" },
  },
  { timestamps: true },
);

// One dashboard person per Discord account
DashboardAccessSchema.index(
  { discordUserId: 1 },
  { unique: true, partialFilterExpression: { discordUserId: { $gt: "" } } },
);

module.exports =
  mongoose.models.DashboardAccess ||
  model("DashboardAccess", DashboardAccessSchema);
