/**
 * Study tools settings (GuildConfig.study): one switch per feature group, the
 * date the exam schedule is confirmed up to, the approved formula cards, the
 * withdrawn study links, the staff channel for private reports, and the
 * channels and staff roles of the help queue.
 * Shared by the bot, the models and the dashboard, so keep this file free of
 * Mongoose.
 *
 * Every switch is off until an admin turns it on. A group with
 * `available: false` isn't built yet: its switch can't be turned on, so
 * merging the feature later never makes it live by surprise.
 */

const STUDY_FEATURES = [
  {
    id: "status",
    label: "Discussion status",
    description:
      "/study status: which subjects are locked right now, or whether one can be discussed.",
    available: true,
  },
  {
    id: "reference",
    label: "Reference cards",
    description:
      "/study table, /study element and /study formula. Formula cards also need approving below.",
    available: true,
  },
  {
    id: "resources",
    label: "Resource finder",
    description:
      "/resource: links to notes, practice, flashcards, syllabuses, released papers and mark schemes. /past-paper: Cambridge papers and mark schemes on Best Exam Help.",
    available: true,
  },
  {
    id: "definitions",
    label: "Definition cards",
    description:
      "/define asks which meaning you want, shows reviewed examples and hides restricted subjects. When off, /define works as it always has.",
    available: true,
  },
  {
    id: "reports",
    label: "Private reporting",
    description:
      "Apps → Report privately on a message. Staff review cases in Moderation → Reports, which keeps working when this is off.",
    available: true,
  },
  {
    id: "helpQueue",
    label: "Help queue",
    description:
      "/helper previews a question, posts it in its own thread and keeps it in a queue until it's solved. Only in the channels chosen below.",
    available: true,
  },
  {
    id: "answers",
    label: "Community answers",
    description:
      "Helpers suggest answers in the help queue, and /resource shows the ones that were reviewed and published on ralevel.com. Staff review them in Operations → Community answers, which keeps working when this is off. Needs the help queue and the resource finder.",
    available: true,
  },
  {
    id: "results",
    label: "Results guide",
    description:
      "/study grade-thresholds: official grade thresholds and mark converters for a subject and series.",
    available: true,
  },
  {
    id: "timetable",
    label: "Timetable finder",
    description:
      "/study exam-timetable: which official exam timetable to open, by board, series and zone. Always private.",
    available: true,
  },
  {
    id: "reminders",
    label: "Exam reminders",
    description:
      "/study reminders: private DMs before an exam, at times members enter themselves. Turning it off stops every waiting DM.",
    available: true,
  },
];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
// Stops "confirmed" being set once to a far-off date and forgotten.
const MAX_CONFIRM_DAYS = 366;
// "<card ID>:<revision>", see getCardApprovalKey in @ralevel/shared/formulaCards
const CARD_APPROVAL_RE = /^[a-z0-9-]{1,60}:[0-9a-f]{8}$/;
const MAX_CARD_APPROVALS = 500;
// Resource.id in @ralevel/shared/resourceCatalogue or OfficialLink.id in officialLinks
const RESOURCE_ID_RE = /^[a-z0-9-]{1,60}$/;
const MAX_WITHDRAWN = 500;
const CHANNEL_ID_RE = /^\d{17,20}$/;
const MAX_HELP_CHANNELS = 50;
const ROLE_KEY_RE = /^[\w-]{1,60}$/;
// Who sees every subject's questions and can close them, besides each subject's helpers.
const DEFAULT_HELP_STAFF_ROLE_KEYS = ["admin", "dcHead", "hlpHead", "srMods", "jrMods"];

function buildDefaultStudy() {
  return {
    features: Object.fromEntries(STUDY_FEATURES.map(({ id }) => [id, false])),
    scheduleConfirmedUntil: "",
    approvedCards: [],
    withdrawnResources: [],
    reportChannelId: "",
    helpChannelIds: [],
    helpStaffRoleKeys: [...DEFAULT_HELP_STAFF_ROLE_KEYS],
  };
}

/** Start of a YYYY-MM-DD day in UTC as epoch ms, or null if it isn't a real date. */
function parseUtcDay(value) {
  if (typeof value !== "string" || !DATE_RE.test(value)) return null;
  const start = Date.parse(`${value}T00:00:00.000Z`);
  if (Number.isNaN(start)) return null;
  // Date.parse can roll impossible dates over (30 Feb -> 1 March).
  return new Date(start).toISOString().startsWith(value) ? start : null;
}

/** Off unless explicitly true, so older configs without `study` stay off. */
function isStudyFeatureEnabled(study, featureId) {
  const feature = STUDY_FEATURES.find((f) => f.id === featureId);
  return Boolean(feature?.available) && study?.features?.[featureId] === true;
}

/** Whether `now` is on or before the (UTC) day the schedule is confirmed up to. */
function isScheduleConfirmed(study, now = new Date()) {
  const start = parseUtcDay(study?.scheduleConfirmedUntil);
  return start !== null && now.getTime() < start + DAY_MS;
}

/**
 * Validate dashboard input for GuildConfig.study.
 * @returns {{ ok: true, study: object } | { ok: false, errors: string[] }}
 */
function normalizeStudyConfig(raw, { now = new Date() } = {}) {
  const input = raw && typeof raw === "object" ? raw : {};
  const errors = [];

  const scheduleConfirmedUntil = String(input.scheduleConfirmedUntil ?? "").trim();
  if (scheduleConfirmedUntil) {
    const start = parseUtcDay(scheduleConfirmedUntil);
    if (start === null) {
      errors.push("The schedule confirmation must be a real date (YYYY-MM-DD).");
    } else if (start > now.getTime() + MAX_CONFIRM_DAYS * DAY_MS) {
      errors.push("The schedule can be confirmed at most one year ahead.");
    }
  }

  const approvals = Array.isArray(input.approvedCards) ? input.approvedCards : [];
  const approvedCards = [...new Set(approvals)];
  if (!approvedCards.every((key) => typeof key === "string" && CARD_APPROVAL_RE.test(key))) {
    errors.push("The formula card approvals aren't valid. Reload the page and try again.");
  } else if (approvedCards.length > MAX_CARD_APPROVALS) {
    errors.push(`At most ${MAX_CARD_APPROVALS} formula cards can be approved.`);
  }

  const withdrawnResources = [
    ...new Set(Array.isArray(input.withdrawnResources) ? input.withdrawnResources : []),
  ];
  if (!withdrawnResources.every((id) => typeof id === "string" && RESOURCE_ID_RE.test(id))) {
    errors.push("The withdrawn links aren't valid. Reload the page and try again.");
  } else if (withdrawnResources.length > MAX_WITHDRAWN) {
    errors.push(`At most ${MAX_WITHDRAWN} links can be withdrawn.`);
  }

  const reportChannelId = String(input.reportChannelId ?? "").trim();
  if (reportChannelId && !CHANNEL_ID_RE.test(reportChannelId)) {
    errors.push("The report channel must be a Discord channel ID.");
  }

  const helpChannelIds = [...new Set(Array.isArray(input.helpChannelIds) ? input.helpChannelIds : [])];
  if (!helpChannelIds.every((id) => typeof id === "string" && CHANNEL_ID_RE.test(id))) {
    errors.push("The help queue channels must be Discord channel IDs.");
  } else if (helpChannelIds.length > MAX_HELP_CHANNELS) {
    errors.push(`At most ${MAX_HELP_CHANNELS} channels can use the help queue.`);
  }

  // Missing means "not set yet", an empty list means nobody.
  const helpStaffRoleKeys = [
    ...new Set(
      Array.isArray(input.helpStaffRoleKeys) ? input.helpStaffRoleKeys : DEFAULT_HELP_STAFF_ROLE_KEYS,
    ),
  ];
  if (!helpStaffRoleKeys.every((key) => typeof key === "string" && ROLE_KEY_RE.test(key))) {
    errors.push("The help queue staff roles aren't valid. Reload the page and try again.");
  }

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    study: {
      features: Object.fromEntries(
        STUDY_FEATURES.map(({ id }) => [id, isStudyFeatureEnabled(input, id)]),
      ),
      scheduleConfirmedUntil,
      approvedCards,
      withdrawnResources,
      reportChannelId,
      helpChannelIds,
      helpStaffRoleKeys,
    },
  };
}

module.exports = {
  STUDY_FEATURES,
  DEFAULT_HELP_STAFF_ROLE_KEYS,
  buildDefaultStudy,
  isStudyFeatureEnabled,
  isScheduleConfirmed,
  normalizeStudyConfig,
};
