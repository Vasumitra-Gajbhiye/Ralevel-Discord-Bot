/**
 * Who may use the help queue (/helper) and where. Nothing here is cached, so a
 * changed role, channel permission or setting counts on the next click.
 */
const { ChannelType, PermissionFlagsBits } = require("discord.js");
const { HelperRole } = require("@ralevel/db");
const { STUDY_COURSES } = require("@ralevel/shared/studySources");
const { memberRoleIds } = require("./definitions");
const { resolveRoleKeys, tryGetGuildConfig } = require("./guildConfigStore");
const {
  canUseCommand,
  findStudySubject,
  isStudyFeatureEnabled,
  subjectsForChannel,
  withTimeout,
} = require("./studyPolicy");
const { findCourseSubject } = require("./studyReference");

const HELP_FEATURE = "helpQueue";
const HELPER_SETTING_KEY = "helper";
// Discord drops an interaction after 3s, and Mongoose waits 10s for a lost connection.
const READ_TIMEOUT_MS = 2000;

const THREAD_PARENTS = new Set([ChannelType.GuildText, ChannelType.GuildAnnouncement]);
const BOT_PERMISSIONS = [
  "ViewChannel",
  "ReadMessageHistory",
  "EmbedLinks",
  "CreatePublicThreads",
  "SendMessagesInThreads",
  // To close question threads while the subject is restricted
  "ManageThreads",
];

/** Settings belong to a channel, so threads use the one they are in. */
const getHomeChannelId = (channel) => (channel?.isThread?.() ? channel.parentId : channel?.id);

/** Whether /helper uses the help queue here. Elsewhere it only pings, as before. */
function isHelpChannel(channelId) {
  if (!isStudyFeatureEnabled(HELP_FEATURE)) return false;
  return Boolean(tryGetGuildConfig()?.study?.helpChannelIds?.includes(channelId));
}

async function getHelperRoleId(channelId) {
  const mapping = await withTimeout(
    Promise.resolve(HelperRole.findOne({ channelId })),
    READ_TIMEOUT_MS,
  );
  return mapping?.roleId ?? null;
}

/** Why questions can't be posted in this channel whoever asks, or null. For staff, not members. */
function getSetupProblem({ channel, roleId, subjects, guild }) {
  if (!THREAD_PARENTS.has(channel.type)) return "it isn't a normal text channel";
  if (!roleId) return "it has no helper role (run /sethelper)";
  if (!subjects.length) return "no exam subject lists it, so restrictions can't be checked";
  const role = guild.roles.cache.get(roleId);
  if (!role) return "its helper role was deleted";
  if (!channel.permissionsFor(role)?.has(PermissionFlagsBits.ViewChannel)) {
    return "its helper role can't see it";
  }
  const own = channel.permissionsFor(guild.members.me);
  const missing = own?.missing(BOT_PERMISSIONS) ?? BOT_PERMISSIONS;
  if (missing.length) return `the bot is missing ${missing.join(", ")}`;
  // Discord shows the mention but tells nobody.
  if (!role.mentionable && !own.has(PermissionFlagsBits.MentionEveryone)) {
    return "the bot can't ping its helper role (allow anyone to mention the role, or give the bot Mention Everyone)";
  }
  return null;
}

/**
 * Everything that must hold before a member can ask in a channel, apart from exam
 * restrictions, which depend on the subject. Run it again on every step.
 * @returns {Promise<{ problem: string } | { channel: object, roleId: string, subjects: object[] }>}
 */
async function checkAsk({ channelId, member, guild }) {
  if (!guild || guild.id !== tryGetGuildConfig()?.guildId) {
    return { problem: "❌ Questions only work inside the server." };
  }
  if (!isHelpChannel(channelId)) {
    return { problem: "❌ The help queue isn't turned on for that channel anymore." };
  }
  if (!canUseCommand(HELPER_SETTING_KEY, member)) {
    return { problem: "❌ You do not have permission to use this command." };
  }
  const channel = guild.channels.cache.get(channelId);
  const canPost = channel
    ?.permissionsFor(member)
    ?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessagesInThreads]);
  if (!canPost || member.isCommunicationDisabled?.()) return { problem: "❌ You can't post in that channel." };

  const roleId = await getHelperRoleId(channelId);
  const subjects = subjectsForChannel(channel);
  const setupProblem = getSetupProblem({ channel, roleId, subjects, guild });
  if (setupProblem) {
    console.warn(`[help] No questions in channel ${channelId}: ${setupProblem}.`);
    return { problem: "❌ This channel isn't fully set up for questions yet. Please tell a staff member." };
  }
  return { channel, roleId, subjects };
}

/* ================= HELPERS AND STAFF ================= */

/** Staff see every subject's questions and can close them (Settings → Study tools). */
function isHelpStaff(member) {
  const allowed = resolveRoleKeys(tryGetGuildConfig()?.study?.helpStaffRoleKeys ?? []);
  return memberRoleIds(member).some((id) => allowed.includes(id));
}

const canView = (channelId, member, guild) =>
  Boolean(
    guild.channels.cache
      .get(channelId)
      ?.permissionsFor(member)
      ?.has(PermissionFlagsBits.ViewChannel),
  );

/** Whether the member helps in this question's channel, now. */
async function canHelp({ channelId }, member, guild) {
  if (!canView(channelId, member, guild)) return false;
  if (isHelpStaff(member)) return true;
  const roleId = await getHelperRoleId(channelId);
  return Boolean(roleId) && memberRoleIds(member).includes(roleId);
}

/** Channels whose questions the member may see in the queue. Empty for students. */
async function getHelpChannelIds(member, guild) {
  if (!guild || guild.id !== tryGetGuildConfig()?.guildId) return [];
  const mappings = await withTimeout(Promise.resolve(HelperRole.find({}).lean()), READ_TIMEOUT_MS);
  const roleIds = memberRoleIds(member);
  const isStaff = isHelpStaff(member);
  return mappings
    .filter((m) => (isStaff || roleIds.includes(m.roleId)) && canView(m.channelId, member, guild))
    .map((m) => m.channelId);
}

/** Courses with an approved topic list ("9702") that use any of these channels. */
function getHelperCourses(channelIds) {
  return Object.keys(STUDY_COURSES).filter((course) =>
    findCourseSubject(course)?.channels.some((c) => channelIds.includes(c.id)),
  );
}

/** A channel where the member can ask about one of these courses ("9702"), or null. */
async function findAskChannelId({ course, member, guild }) {
  for (const { id } of findStudySubject(course)?.channels ?? []) {
    if (isHelpChannel(id) && !(await checkAsk({ channelId: id, member, guild })).problem) return id;
  }
  return null;
}

module.exports = {
  HELP_FEATURE,
  HELPER_SETTING_KEY,
  getHomeChannelId,
  isHelpChannel,
  getHelperRoleId,
  checkAsk,
  isHelpStaff,
  canHelp,
  getHelpChannelIds,
  getHelperCourses,
  findAskChannelId,
};
