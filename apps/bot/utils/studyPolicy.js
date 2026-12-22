/**
 * Decides whether a study feature may show content for a subject right now.
 * Read-only: never writes lock records or touches channel permissions.
 *
 * Subjects come from Settings → Exam subjects (GuildConfig examLocking).
 * ExamPaper has no subject field, only channelIds, so a paper affects every
 * subject mapped to one of its channels. Paper labels are never parsed.
 *
 * Always ask about the subject of the requested content, not the channel the
 * command was used in: a restriction applies server-wide.
 */
const { PermissionFlagsBits } = require("discord.js");
const {
  ExamPaper,
  isStudyFeatureEnabled: isFeatureOn,
  isScheduleConfirmed,
} = require("@ralevel/db");
const { getCommandAllowedRoleIds, tryGetGuildConfig } = require("./guildConfigStore");
const { memberRoleIds } = require("./definitions");
const { PERMANENT_LOCKED_CHANNEL_IDS } = require("./permanentLocks");

const STUDY_STATES = {
  disabled: "disabled",
  restricted: "restricted",
  unavailable: "unavailable",
  unrestricted: "unrestricted",
};

// Autocomplete asks on every keystroke. Windows are always compared with the
// current time, so only dashboard edits can be this late.
const PAPER_CACHE_MS = 10_000;
// Discord drops interactions after 3s; Mongoose would buffer for 10s.
const PAPER_READ_TIMEOUT_MS = 2000;

let paperCache = null;
// subject ID -> last logged reason
const loggedReasons = new Map();

/* ================= ACCESS ================= */

/**
 * The dispatcher's role gate, for autocomplete and menus, which don't pass
 * through it. Null means everyone, an empty list means nobody.
 * @param {string} settingKey  e.g. "study status"
 */
function canUseCommand(settingKey, member) {
  const allowed = getCommandAllowedRoleIds(settingKey);
  if (!allowed) return true;
  return memberRoleIds(member).some((id) => allowed.includes(id));
}

/* ================= SUBJECTS ================= */

function isStudyFeatureEnabled(featureId) {
  return isFeatureOn(tryGetGuildConfig()?.study, featureId);
}

function getStudySubjects({ enabledOnly = true } = {}) {
  const subjects = tryGetGuildConfig()?.examLocking?.subjects;
  if (!Array.isArray(subjects)) return [];
  return subjects.filter((s) => !enabledOnly || s.enabled !== false);
}

function subjectChannelIds(subject) {
  return (subject.channels ?? []).map((c) => c.id);
}

/**
 * Subject by ID, exact name or syllabus code. Null when nothing or more than
 * one subject matches, so callers never guess.
 */
function findStudySubject(ref) {
  const query = String(ref ?? "").trim().toLowerCase();
  if (!query) return null;

  const subjects = getStudySubjects({ enabledOnly: false });
  const byId = subjects.find((s) => s.id === query);
  if (byId) return byId;

  const matches = subjects.filter(
    (s) => s.label.trim().toLowerCase() === query || s.syllabusCodes?.includes(query),
  );
  return matches.length === 1 ? matches[0] : null;
}

/** Enabled subjects mapped to a channel. Threads and forum posts use their parent. */
function subjectsForChannel(channel) {
  if (!channel) return [];
  const channelId = channel.isThread?.() ? channel.parentId : channel.id;
  return getStudySubjects().filter((s) => subjectChannelIds(s).includes(channelId));
}

/* ================= RESTRICTIONS ================= */

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Papers that are, or are about to be, active in this guild. Rejects on failure. */
function loadPapers(guildId, now) {
  const age = paperCache ? now.getTime() - paperCache.loadedAt : -1;
  if (paperCache?.guildId === guildId && age >= 0 && age < PAPER_CACHE_MS) {
    return paperCache.promise;
  }

  const query = ExamPaper.find({
    guildId,
    $or: [
      { status: "locked" },
      {
        status: { $in: ["scheduled", "unlocked"] },
        lockAt: { $lte: new Date(now.getTime() + PAPER_CACHE_MS) },
        unlockAt: { $gt: now },
      },
    ],
  })
    .select("channelIds lockAt unlockAt status")
    .lean();

  const entry = {
    guildId,
    loadedAt: now.getTime(),
    promise: withTimeout(Promise.resolve(query), PAPER_READ_TIMEOUT_MS),
  };
  paperCache = entry;
  entry.promise.catch(() => {
    if (paperCache === entry) paperCache = null;
  });
  return entry.promise;
}

/**
 * - `locked` counts until the exam lock system releases it, even past unlockAt.
 * - `unlocked` before unlockAt means staff force-unlocked the channel early.
 *   Other zones may still be sitting the paper, so it counts until unlockAt.
 * - `cancelled` is how staff say a window doesn't apply.
 */
function isPaperActive(paper, now) {
  if (paper.status === "cancelled") return false;
  if (paper.status === "locked") return true;
  const t = now.getTime();
  return new Date(paper.lockAt).getTime() <= t && t < new Date(paper.unlockAt).getTime();
}

/** /lock and the exam lock system both deny Send Messages to @everyone. */
function isChannelLocked(channel, guildId) {
  if (PERMANENT_LOCKED_CHANNEL_IDS.has(channel.id)) return false;
  // The @everyone role has the same ID as the guild.
  const everyone = channel.permissionOverwrites?.cache.get(guildId);
  return Boolean(everyone?.deny.has(PermissionFlagsBits.SendMessages));
}

async function evaluateSubject(subject, guild, now) {
  const { restricted, unavailable, unrestricted } = STUDY_STATES;
  const config = tryGetGuildConfig();

  // GuildConfig is loaded for one guild only.
  if (!guild || guild.id !== config?.guildId) return [unavailable, "wrong_guild"];
  if (!subject) return [unavailable, "unknown_subject"];

  const channelIds = subjectChannelIds(subject);
  if (channelIds.length === 0) return [unavailable, "no_channels"];

  let papers = null;
  try {
    papers = (await loadPapers(guild.id, now)).filter((p) => isPaperActive(p, now));
  } catch (err) {
    console.error("[study] Failed to read exam papers:", err.message);
  }

  // Any restriction we can see wins over anything we couldn't check.
  if (papers?.some((p) => p.channelIds.some((id) => channelIds.includes(id)))) {
    return [restricted, "exam_paper"];
  }
  const channels = channelIds.map((id) => guild.channels.cache.get(id));
  if (channels.some((c) => c && isChannelLocked(c, guild.id))) {
    return [restricted, "channel_locked"];
  }

  if (!papers) return [unavailable, "read_failed"];
  if (subject.enabled === false) return [unavailable, "subject_disabled"];
  if (channels.some((c) => !c)) return [unavailable, "channel_missing"];

  // An active paper in channels no subject lists could belong to any subject.
  const mapped = new Set(
    getStudySubjects({ enabledOnly: false }).flatMap(subjectChannelIds),
  );
  if (papers.some((p) => !p.channelIds.some((id) => mapped.has(id)))) {
    return [unavailable, "unmapped_paper"];
  }

  if (!isScheduleConfirmed(config.study, now)) {
    return [unavailable, "schedule_unconfirmed"];
  }
  return [unrestricted, "none"];
}

/** Tell staff why a subject can't be confirmed, once per change rather than per request. */
function logUnavailable(subject, state, reason) {
  if (!subject) return;
  const current = state === STUDY_STATES.unavailable ? reason : null;
  if ((loggedReasons.get(subject.id) ?? null) === current) return;
  loggedReasons.set(subject.id, current);
  if (current) console.warn(`[study] Can't confirm status of "${subject.id}": ${current}`);
}

/**
 * Text that is safe to show members: no channel names, paper names, times or
 * hints about whether an exam or a moderator caused the restriction.
 */
function displayReason(state, subject) {
  switch (state) {
    case STUDY_STATES.disabled:
      return "This study feature isn't turned on in this server.";
    case STUDY_STATES.restricted:
      return `Discussion of **${subject.label}** is restricted right now, in every channel of this server.`;
    case STUDY_STATES.unrestricted:
      return `No restriction is recorded for **${subject.label}** right now.`;
    default:
      return subject
        ? `I can't confirm whether **${subject.label}** can be discussed right now. Please treat it as restricted.`
        : "I can't confirm the status of that subject. Please treat it as restricted.";
  }
}

/**
 * Check a feature switch and the restrictions on one subject. Call it again for
 * every autocomplete, button, modal and delayed action, not only the command.
 *
 * @param {object} request
 * @param {string | null} request.feature  STUDY_FEATURES id. null checks only the
 *   restrictions, for work that must go on after its feature is turned off
 * @param {string} request.subject  subject ID, exact name or syllabus code of the content
 * @param {import("discord.js").Guild | null} request.guild
 * @param {Date} [request.now]
 * @returns {Promise<{
 *   state: "disabled" | "restricted" | "unavailable" | "unrestricted",
 *   allowed: boolean,       // true only for "unrestricted"
 *   reason: string,         // internal code: for logs and tests, not members
 *   displayReason: string,  // safe to show members
 *   subject: { id: string, label: string } | null,
 *   checkedAt: Date,
 * }>}
 */
async function checkStudyAccess({ feature, subject: ref, guild, now = new Date() }) {
  const subject = findStudySubject(ref);
  const [state, reason] = feature === null || isStudyFeatureEnabled(feature)
    ? await evaluateSubject(subject, guild, now)
    : [STUDY_STATES.disabled, "feature_disabled"];
  logUnavailable(subject, state, reason);

  return {
    state,
    allowed: state === STUDY_STATES.unrestricted,
    reason,
    displayReason: displayReason(state, subject),
    subject: subject ? { id: subject.id, label: subject.label } : null,
    checkedAt: now,
  };
}

function clearPaperCache() {
  paperCache = null;
}

module.exports = {
  STUDY_STATES,
  PAPER_CACHE_MS,
  canUseCommand,
  isStudyFeatureEnabled,
  getStudySubjects,
  findStudySubject,
  subjectsForChannel,
  checkStudyAccess,
  withTimeout,
  clearPaperCache,
};
