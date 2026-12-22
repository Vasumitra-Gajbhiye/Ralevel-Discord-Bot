// models/communityAnswer.js
// One reusable explanation: suggested by a helper in Discord, reviewed on the
// dashboard and published on ralevel.com by its owner. Every word is written for
// this entry: nothing is ever copied from a thread, ticket or Reddit post.
const mongoose = require("mongoose");
const { ANSWER_STATUSES } = require("../answerConfig");

// Lengths are checked by normalizeAnswerContent. Not here: Mongoose repeats the
// whole text in its error messages, and those get logged.
const text = { type: String, required: true };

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
    // An ANSWER_ACTIONS id, or "nominate" / "resubmit" from Discord
    action: { type: String, required: true },
    // null = the helper who suggested it
    by: { type: StaffSchema, default: null },
    reason: { type: String, default: "" },
    at: { type: Date, required: true },
  },
  { _id: false },
);

const CommunityAnswerSchema = new mongoose.Schema(
  {
    // The short ID people see: 12 -> "A12", "answer-12" in /resource
    answerNo: { type: Number, required: true },
    guildId: { type: String, required: true },
    // The private preview it was sent from, so sending twice saves once
    previewId: { type: String, required: true },

    title: text,
    explanation: text,
    misconception: text,
    source: text,
    // StudyTopic.id in @ralevel/shared/studyTopics, "9702-2"
    topicId: text,
    // Exam years of the syllabus, "2025–2027"
    years: text,
    // YYYY-MM-DD (UTC), the last day it is shown
    reviewBy: text,

    // What gave the helper the idea. A help question isn't named: its thread
    // would lead back to the student.
    origin: { type: String, enum: ["question", "reddit"], required: true },
    // Subreddit and post ID only, never the title. Empty for a help question
    redditUrl: { type: String, default: "" },

    // Discord ID. Empty once the helper has deleted their data
    nominatorId: { type: String, default: "" },
    // Dashboard users who changed the text since it was last approved
    editorIds: { type: [String], default: [] },
    // Someone other than its author has approved a version of it
    everApproved: { type: Boolean, default: false },

    status: { type: String, enum: Object.keys(ANSWER_STATUSES), default: "review" },
    // Page on ralevel.com. Only live while the status is "published"
    url: { type: String, default: "" },
    // When someone last confirmed the page
    publishedAt: { type: Date, default: null },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
    // MongoDB deletes the entry at this time. null = keep
    expiresAt: { type: Date, default: null },
    history: { type: [HistorySchema], default: [] },
    // Goes up with every change, so an outdated page can't overwrite one
    revision: { type: Number, default: 1 },
  },
  { versionKey: false, writeConcern: { w: "majority" } },
);

CommunityAnswerSchema.index({ answerNo: 1 }, { unique: true });
// Makes "one suggestion per preview" hold when clicks arrive together
CommunityAnswerSchema.index({ previewId: 1 }, { unique: true });
// Dashboard lists and the answers /resource can show
CommunityAnswerSchema.index({ guildId: 1, status: 1, updatedAt: 1 });
// "Your suggestions" in Discord and /privacy delete-my-data
CommunityAnswerSchema.index({ nominatorId: 1, updatedAt: -1 });
// Deletes rejected and withdrawn entries once their retention period is over
CommunityAnswerSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports =
  mongoose.models["CommunityAnswer"] ||
  mongoose.model("CommunityAnswer", CommunityAnswerSchema);
