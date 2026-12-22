/**
 * Tells staff about new, reopened and escalated report cases in the channel set
 * in Settings → Study tools. Each case carries the notice it still needs, so one
 * created before a restart, or escalated from the dashboard, isn't lost.
 *
 * Notices never include reporters, report counts, staff notes or message text.
 * This keeps running when new reports are turned off.
 */
const { MessageFlags, PermissionFlagsBits } = require("discord.js");
const { clearNotice, listPendingNotices } = require("@ralevel/db");
const { createBoundedSet } = require("../utils/boundedSet");
const { getRoleId, tryGetGuildConfig } = require("../utils/guildConfigStore");
const { logReportError } = require("../utils/privateReports");

const CHECK_INTERVAL_MS = 20_000;
// Older ones are only in the queue, so setting a channel doesn't post a backlog.
const MAX_NOTICE_AGE_MS = 60 * 60 * 1000;

const HEADINGS = {
  new: "🚩 **New report**",
  reopened: "🔁 **Closed case reported again**",
  escalated: "⬆️ **Case escalated**",
};

// Posted but maybe not cleared yet, so a failed write can't repeat a message.
const posted = createBoundedSet(1000);
let running = false;
let lastProblem = null;

function dashboardText() {
  const base = process.env.DASHBOARD_URL?.trim().replace(/\/+$/, "");
  return /^https?:\/\//.test(base ?? "")
    ? `Review: <${base}/moderation/reports>`
    : "Review it in the dashboard under **Moderation → Reports**.";
}

function buildNotice({ kind, category, messageUrl }) {
  const adminRoleId = kind === "escalated" ? getRoleId("admin") : "";
  return {
    content: [
      `${adminRoleId ? `<@&${adminRoleId}> ` : ""}${HEADINGS[kind]} · ${category.label}`,
      `Message: ${messageUrl}`,
      dashboardText(),
    ].join("\n"),
    allowedMentions: { parse: [], roles: adminRoleId ? [adminRoleId] : [] },
    flags: MessageFlags.SuppressEmbeds,
  };
}

/** Log why notices can't be posted, once per change rather than on every check. */
function reportProblem(problem) {
  if (problem && problem !== lastProblem) console.warn(`[reports] No staff notices: ${problem}`);
  lastProblem = problem;
}

/** The staff channel, or null when it's missing or members could read it. */
async function getStaffChannel(client, guildId, channelId) {
  const guild = client.guilds.cache.get(guildId);
  const channel = await guild?.channels.fetch(channelId).catch(() => null);
  if (typeof channel?.send !== "function") {
    reportProblem("the report channel is missing or can't hold messages.");
    return null;
  }
  const everyone = channel.permissionsFor(guild.roles.everyone);
  if (!everyone || everyone.has(PermissionFlagsBits.ViewChannel)) {
    reportProblem("@everyone can see the report channel. Choose a staff-only one.");
    return null;
  }
  reportProblem(null);
  return channel;
}

async function postNotices(client, now = new Date()) {
  const config = tryGetGuildConfig();
  const channelId = config?.study?.reportChannelId;
  if (!channelId || running || !client.isReady()) return;

  running = true;
  try {
    const notices = await listPendingNotices({
      guildId: config.guildId,
      since: new Date(now.getTime() - MAX_NOTICE_AGE_MS),
    });
    if (!notices.length) return;
    const channel = await getStaffChannel(client, config.guildId, channelId);
    if (!channel) return;

    for (const notice of notices) {
      const key = `${notice.caseId}:${notice.kind}:${notice.at.getTime()}`;
      if (!posted.has(key)) {
        await channel.send(buildNotice(notice));
        posted.add(key);
      }
      await clearNotice(notice);
    }
  } catch (err) {
    logReportError("Posting a staff notice", err);
  } finally {
    running = false;
  }
}

function startReportNotices(client) {
  setInterval(() => postNotices(client), CHECK_INTERVAL_MS).unref();
}

module.exports = { postNotices, startReportNotices };
