const { RESTJSONErrorCodes } = require("discord.js");
const { DEFAULT_BAN_MESSAGES } = require("@ralevel/db");
const { renderMessageTemplate } = require("@ralevel/shared");
const { getGuildConfig } = require("./guildConfigStore");

const DELETE_MESSAGE_SECONDS = {
  "1m": 60,
  "1h": 3600,
  "1d": 86400,
  "7d": 604800,
};

function formatBanError(err) {
  const code = err?.code ?? err?.rawError?.code;
  const message = err?.message || String(err);
  if (code != null) return `${message} (code ${code})`;
  return message;
}

/** Why Discord would refuse this ban, or null. Members who left can always be tried. */
async function findBanBlocker(guild, targetId) {
  try {
    const member = await guild.members.fetch(targetId);
    if (!member || member.bannable) return null;
  } catch {
    return null; // Not in the server, or unknown: let the ban itself decide
  }
  return "❌ I can't ban this user. Move my role above theirs and check that I have the **Ban Members** permission.";
}

/** Whether the user is banned right now. Skips the cache, which can be out of date. */
async function isBanned(guild, targetId) {
  try {
    await guild.bans.fetch({ user: targetId, force: true });
    return true;
  } catch (err) {
    if (err?.code === RESTJSONErrorCodes.UnknownBan) return false;
    throw err;
  }
}

/**
 * DM the user the configured ban template, ban them by ID, and verify the ban.
 * The DM has to go first, because a banned user may no longer be reachable. If
 * the ban then fails, the DM is deleted.
 * `user` may be null when the account cannot be fetched (DM is skipped).
 * @returns {Promise<{ ok: true } | { ok: false, error: string }>}
 */
async function banUser({
  guild,
  targetId,
  user,
  userTag,
  reason,
  appealable,
  deleteMessages,
}) {
  const blocker = await findBanBlocker(guild, targetId);
  if (blocker) return { ok: false, error: blocker };

  let dm = null;
  const fail = async (error) => {
    await dm?.delete?.().catch(() => {});
    return { ok: false, error };
  };

  if (user) {
    try {
      const banMessages = {
        ...DEFAULT_BAN_MESSAGES,
        ...getGuildConfig().moderation?.banMessages,
      };
      const template = appealable
        ? banMessages.banAppealable
        : banMessages.banNotAppealable;

      const message = renderMessageTemplate(template, {
        reason,
        serverName: guild.name,
        userTag,
        userId: targetId,
        appealUrl: banMessages.appealUrl,
      });

      dm = await user.send(message);
    } catch {}
  }

  // Ban by user ID — works even if they are not in the server
  try {
    await guild.bans.create(targetId, {
      reason,
      deleteMessageSeconds: DELETE_MESSAGE_SECONDS[deleteMessages],
    });
  } catch (err) {
    console.error("[ban] bans.create failed:", err);
    return fail(`❌ Failed to ban this user: ${formatBanError(err)}`);
  }

  try {
    if (!(await isBanned(guild, targetId))) {
      return fail(
        "❌ Ban API returned success, but the user is not on the ban list. Check bot **Ban Members** permission and try again.",
      );
    }
  } catch (err) {
    // Discord accepted the ban, so a failed check doesn't mean that it failed.
    console.error("[ban] could not verify the ban:", err);
  }

  return { ok: true };
}

module.exports = banUser;
module.exports.isBanned = isBanned;
module.exports.DELETE_MESSAGE_SECONDS = DELETE_MESSAGE_SECONDS;
