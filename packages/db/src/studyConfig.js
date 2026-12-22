/**
 * Study tools settings (GuildConfig.study): one switch per feature group and
 * the date the exam schedule is confirmed up to. Shared by the bot, the models
 * and the dashboard, so keep this file free of Mongoose.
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
      "/study status: whether a subject can be discussed right now, with the matching server rule.",
    available: true,
  },
  {
    id: "reference",
    label: "Reference cards",
    description: "Periodic table, element lookup and formulas.",
    available: false,
  },
  {
    id: "resources",
    label: "Resource finder",
    description: "Notes, practice, released papers and mark schemes.",
    available: false,
  },
  {
    id: "reports",
    label: "Private reporting",
    description: "Report a message privately to moderators.",
    available: false,
  },
  {
    id: "helpQueue",
    label: "Help queue",
    description: "Structured helper requests, claims and solved replies.",
    available: false,
  },
  {
    id: "answers",
    label: "Community answers",
    description: "Reviewed answers reused across the community.",
    available: false,
  },
  {
    id: "results",
    label: "Results guide",
    description: "Official grade threshold and results links.",
    available: false,
  },
  {
    id: "timetable",
    label: "Timetable finder",
    description: "Official exam timetables by series and zone.",
    available: false,
  },
  {
    id: "reminders",
    label: "Exam reminders",
    description: "Opt-in personal reminders for self-entered exams.",
    available: false,
  },
];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
// Stops "confirmed" being set once to a far-off date and forgotten.
const MAX_CONFIRM_DAYS = 366;

function buildDefaultStudy() {
  return {
    features: Object.fromEntries(STUDY_FEATURES.map(({ id }) => [id, false])),
    scheduleConfirmedUntil: "",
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

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    study: {
      features: Object.fromEntries(
        STUDY_FEATURES.map(({ id }) => [id, isStudyFeatureEnabled(input, id)]),
      ),
      scheduleConfirmedUntil,
    },
  };
}

module.exports = {
  STUDY_FEATURES,
  buildDefaultStudy,
  isStudyFeatureEnabled,
  isScheduleConfirmed,
  normalizeStudyConfig,
};
