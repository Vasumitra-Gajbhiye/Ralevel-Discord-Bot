/**
 * Community answers: what an entry holds, who may do what with it and which
 * addresses are allowed. Shared by the bot, the model and the dashboard, so keep
 * this file free of Mongoose.
 */

const ANSWER_STATUSES = {
  review: "Waiting for review",
  changes: "Changes requested",
  approved: "Waiting to be published",
  published: "Published",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

/**
 * What staff can do. `from` is where the entry has to be. `independent` needs
 * someone who wrote none of the text, `identified` a reviewer whose Discord ID is
 * known. See getAnswerActionProblem.
 */
const ANSWER_ACTIONS = {
  approve: { label: "Approve", from: ["review"], independent: true, identified: true },
  request: { label: "Request changes", from: ["review"], independent: true },
  reject: { label: "Reject", from: ["review", "changes"], independent: true },
  edit: {
    label: "Edit",
    from: ["review", "changes", "approved", "published", "withdrawn"],
    identified: true,
  },
  publish: { label: "Confirm it's live", from: ["approved", "published"] },
  withdraw: { label: "Withdraw", from: ["approved", "published"] },
};

// Short enough to be read on a phone and to fit in one Discord form and embed.
const ANSWER_LIMITS = {
  title: 90,
  explanation: 1500,
  misconception: 500,
  source: 300,
  reason: 500,
  url: 300,
};
const ANSWER_FIELDS = ["title", "explanation", "misconception", "source"];
const FIELD_NAMES = {
  title: "The title",
  explanation: "The explanation",
  misconception: "The common mistake",
  source: "The source",
};

// An approved answer has to be checked again at least this often.
const ANSWER_MAX_MONTHS = 12;
const ANSWER_REVIEW_MONTHS = [3, 6, 12];
// Rejected and withdrawn entries, staff history included, are deleted after this long.
const ANSWER_RETENTION_DAYS = 90;
const ANSWER_MAX_WAITING = 5;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const TOPIC_ID_RE = /^\d{4}-\d{1,2}$/;
const YEARS_RE = /^\d{4}(?:–\d{4})?$/;

/* ================= DATES ================= */

const toDay = (date) => date.toISOString().slice(0, 10);

/** The day `months` from now. The last day of the month when it has fewer days. */
function addMonths(now, months) {
  const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months + 1, 0));
  last.setUTCDate(Math.min(now.getUTCDate(), last.getUTCDate()));
  return toDay(last);
}

/** The review date is the last day (UTC) an answer is shown. */
const isAnswerExpired = ({ reviewBy }, now = new Date()) => toDay(now) > reviewBy;

function getReviewDateProblem(reviewBy, now) {
  const isDay =
    typeof reviewBy === "string" &&
    DAY_RE.test(reviewBy) &&
    !Number.isNaN(Date.parse(reviewBy)) &&
    // Date.parse can roll impossible dates over (30 Feb -> 1 March).
    toDay(new Date(reviewBy)) === reviewBy;
  if (!isDay) return "Choose a real review date.";
  if (reviewBy <= toDay(now)) return "The review date must be in the future.";
  return reviewBy > addMonths(now, ANSWER_MAX_MONTHS)
    ? `The review date can be at most ${ANSWER_MAX_MONTHS} months away.`
    : null;
}

/* ================= ADDRESSES ================= */

/**
 * A page on ralevel.com in its normal form, or null. The start has to be typed
 * out exactly, so a port, sign-in details, another host or odd slashes never get
 * as far as being tidied up by the URL parser.
 */
function normalizeAnswerUrl(value) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text.length > ANSWER_LIMITS.url || !/^https:\/\/ralevel\.com\/[\x21-\x7e]+$/i.test(text)) return null;
  if (text.includes("\\")) return null;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.origin !== "https://ralevel.com" || url.username || url.password) return null;
  // The home page isn't an answer.
  if (url.pathname === "/") return null;
  // Brackets would end a Markdown link early.
  const href = url.href.replace(/\(/g, "%28").replace(/\)/g, "%29");
  return href.length <= ANSWER_LIMITS.url ? href : null;
}

const REDDIT_POST =
  /^https:\/\/(?:(?:www|old|new)\.)?reddit\.com\/r\/([a-z0-9][a-z0-9_]{1,20})\/comments\/([a-z0-9]{4,10})(?:[/?#][\x21-\x7e]*)?$/i;

const buildRedditUrl = (subreddit, postId) =>
  `https://www.reddit.com/r/${subreddit}/comments/${postId}/`;

/**
 * The subreddit and ID of a public Reddit post, or null. Everything after the ID
 * is dropped: it repeats the title of the post. Never fetched.
 */
function parseRedditUrl(value) {
  const match = typeof value === "string" ? value.trim().match(REDDIT_POST) : null;
  // "u_name" is a member's own profile, so the link would hold their name.
  if (!match || /^u_/i.test(match[1])) return null;
  return { subreddit: match[1], postId: match[2].toLowerCase() };
}

/* ================= CONTENT ================= */

const tidyLine = (value) => value.replace(/\s+/g, " ").trim();
const tidyText = (value) =>
  value
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** Signs that text was copied from a chat or points at a person. */
const PRIVATE_TEXT = [
  [/<[@#][!&]?\d{17,20}>/, "Take out Discord mentions."],
  [/discord(?:app)?\.com\/channels\/|discord\.gg\//i, "Take out links to Discord."],
  [/reddit\.com\/|redd\.it\//i, "Take out links to Reddit. A post isn't a source to learn from."],
  [/[^\s@]+@[^\s@]+\.[a-z]{2,}/i, "Take out email addresses."],
];

/**
 * Check what a nomination or edit says. Whether the topic and years exist is
 * checked by the caller with isKnownScope from @ralevel/shared/studyTopics.
 * @returns {{ ok: true, content: object } | { ok: false, errors: string[] }}
 */
function normalizeAnswerContent(raw, { now = new Date() } = {}) {
  const input = raw && typeof raw === "object" ? raw : {};
  const errors = [];
  const content = {};
  for (const field of ANSWER_FIELDS) {
    const value = typeof input[field] === "string" ? input[field] : "";
    const tidy = field === "title" || field === "source" ? tidyLine : tidyText;
    content[field] = tidy(value);
    if (!content[field]) errors.push(`${FIELD_NAMES[field]} is missing.`);
    else if (content[field].length > ANSWER_LIMITS[field]) {
      errors.push(`${FIELD_NAMES[field]} can be at most ${ANSWER_LIMITS[field]} characters.`);
    }
  }
  // It becomes the text of a link in Discord.
  if (/[[\]<>`]|https?:/i.test(content.title)) {
    errors.push("The title can't have links, backticks, or the brackets [ ] < >.");
  }
  const text = ANSWER_FIELDS.map((field) => content[field]).join("\n");
  for (const [pattern, problem] of PRIVATE_TEXT) {
    if (pattern.test(text)) errors.push(problem);
  }

  if (typeof input.topicId === "string" && TOPIC_ID_RE.test(input.topicId)) {
    content.topicId = input.topicId;
  } else errors.push("Choose a topic.");
  if (typeof input.years === "string" && YEARS_RE.test(input.years)) content.years = input.years;
  else errors.push("Choose the exam years.");

  const dateProblem = getReviewDateProblem(input.reviewBy, now);
  if (dateProblem) errors.push(dateProblem);
  else content.reviewBy = input.reviewBy;

  return errors.length ? { ok: false, errors } : { ok: true, content };
}

/* ================= WHO MAY DO WHAT ================= */

/** Whether this reviewer wrote any of the text that is waiting for approval. */
function isAnswerAuthor({ nominatorId, editorIds = [] }, { id, discordUserId }) {
  return editorIds.includes(id) || Boolean(nominatorId && nominatorId === discordUserId);
}

/**
 * Why this person can't do this with the entry now, or null if they can.
 * @param {{ id: string, discordUserId: string }} actor  the signed-in reviewer
 */
function getAnswerActionProblem(answer, action, actor, now = new Date()) {
  const rule = Object.hasOwn(ANSWER_ACTIONS, action) ? ANSWER_ACTIONS[action] : null;
  if (!rule) return "That action doesn't exist.";
  if (!rule.from.includes(answer.status)) {
    return `Not possible now: ${ANSWER_STATUSES[answer.status].toLowerCase()}.`;
  }
  if (rule.identified && !actor.discordUserId) {
    return "Another reviewer has to add your Discord ID in Settings → Access first.";
  }
  if (rule.independent && isAnswerAuthor(answer, actor)) {
    return "You suggested or edited this, so someone else has to decide.";
  }
  if (["approve", "publish"].includes(action) && isAnswerExpired(answer, now)) {
    return "Its review date has passed. Edit it with a new date first.";
  }
  return null;
}

module.exports = {
  ANSWER_STATUSES,
  ANSWER_ACTIONS,
  ANSWER_LIMITS,
  ANSWER_FIELDS,
  ANSWER_MAX_MONTHS,
  ANSWER_REVIEW_MONTHS,
  ANSWER_RETENTION_DAYS,
  ANSWER_MAX_WAITING,
  addMonths,
  isAnswerExpired,
  normalizeAnswerUrl,
  parseRedditUrl,
  buildRedditUrl,
  normalizeAnswerContent,
  isAnswerAuthor,
  getAnswerActionProblem,
};
