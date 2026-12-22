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

// `from` is where the case has to be, see getReportActionProblem for who may act.
const REPORT_ACTIONS = {
  claim: { label: "Claim", from: ["open", "escalated"] },
  release: { label: "Release", from: ["claimed", "escalated"] },
  escalate: { label: "Escalate", from: ["open", "claimed"] },
  dismiss: { label: "Dismiss", from: ACTIVE_REPORT_STATUSES },
  resolve: { label: "Resolve", from: ACTIVE_REPORT_STATUSES },
};

const REPORT_REASON_MAX = 500;
// Closed cases, reporter IDs included, are deleted after this long.
const REPORT_RETENTION_DAYS = 90;
const REPORT_COOLDOWN_MS = 60_000;

function getReportCategory(id) {
  return REPORT_CATEGORIES.find((c) => c.id === id) ?? null;
}

/** The category most reporters chose. */
function getMainCategory(categoryCounts) {
  const count = ({ id }) => categoryCounts?.[id] ?? 0;
  return REPORT_CATEGORIES.reduce((top, c) => (count(c) > count(top) ? c : top));
}

/**
 * Why this person can't take this action on the case now, or null if they can.
 * Anyone may release a case, so an absent moderator can't block it.
 * @param {{ status: string, assignee: { id: string } | null }} reportCase
 */
function getReportActionProblem(reportCase, action, actorId) {
  const rule = Object.hasOwn(REPORT_ACTIONS, action) ? REPORT_ACTIONS[action] : null;
  if (!rule) return "That action doesn't exist.";
  const { status, assignee } = reportCase;
  if (!rule.from.includes(status)) {
    return `This case is already ${REPORT_STATUSES[status].toLowerCase()}.`;
  }
  if (action === "claim") return assignee ? "Someone has already claimed this case." : null;
  if (action === "release") return assignee ? null : "Nobody has claimed this case.";
  return assignee && assignee.id !== actorId
    ? "Someone else has claimed this case. Release it first."
    : null;
}

function getMessageUrl({ guildId, channelId, messageId }) {
  return `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
}

module.exports = {
  REPORT_CATEGORIES,
  REPORT_STATUSES,
  ACTIVE_REPORT_STATUSES,
  CLOSED_REPORT_STATUSES,
  REPORT_ACTIONS,
  REPORT_REASON_MAX,
  REPORT_RETENTION_DAYS,
  REPORT_COOLDOWN_MS,
  getReportCategory,
  getMainCategory,
  getReportActionProblem,
  getMessageUrl,
};
