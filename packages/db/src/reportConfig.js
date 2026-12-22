/**
 * Private report settings shared by the bot, the model and the dashboard, so
 * keep this file free of Mongoose.
 */

// In order of urgency: a tie between categories shows the first one.
const REPORT_CATEGORIES = [
  { id: "leak", label: "Suspected leak", description: "Real or claimed exam content" },
  { id: "scam", label: "Scam", description: "Selling papers, fake links or fraud" },
  { id: "harassment", label: "Harassment", description: "Abuse, threats or targeting someone" },
  { id: "other", label: "Other", description: "Anything else moderators should see" },
];

const REPORT_STATUSES = {
  open: "Open",
  claimed: "Claimed",
  escalated: "Escalated",
  dismissed: "Dismissed",
  resolved: "Resolved",
};
const ACTIVE_REPORT_STATUSES = ["open", "claimed", "escalated"];
const CLOSED_REPORT_STATUSES = ["dismissed", "resolved"];

// Closed cases, reporter IDs included, are deleted after this long.
const REPORT_RETENTION_DAYS = 90;
const REPORT_COOLDOWN_MS = 60_000;

function getReportCategory(id) {
  return REPORT_CATEGORIES.find((c) => c.id === id) ?? null;
}

function getMessageUrl({ guildId, channelId, messageId }) {
  return `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
}

module.exports = {
  REPORT_CATEGORIES,
  REPORT_STATUSES,
  ACTIVE_REPORT_STATUSES,
  CLOSED_REPORT_STATUSES,
  REPORT_RETENTION_DAYS,
  REPORT_COOLDOWN_MS,
  getReportCategory,
  getMessageUrl,
};
