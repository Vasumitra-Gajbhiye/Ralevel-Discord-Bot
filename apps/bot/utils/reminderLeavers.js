/**
 * Deletes the exam reminders of members who left while the bot couldn't see it: it
 * was offline, lost its connection, runs without the members intent, or the
 * deletion failed at the time.
 *
 * Goes through everyone with a reminder, a few at a time, and starts again an hour
 * after it reached the end. Runs with the feature turned off too, because saved
 * reminders stay then. Nothing is deleted unless Discord answers that the person
 * isn't in the server.
 */
const { deleteMemberReminders, findNextReminderOwner } = require("@ralevel/db");
const { tryGetGuildConfig } = require("./guildConfigStore");
const { fetchMember, logReminderError } = require("./reminderDelivery");

// Lookups per call, which is every 30 seconds
const MAX_LOOKUPS = 5;
const PASS_INTERVAL_MS = 60 * 60 * 1000;

/** A check that remembers how far it got. A restart starts from the beginning. */
function createLeaverCheck() {
  let running = false;
  let lastUserId = "";
  let nextPassAt = 0;

  return async function deleteLeaversReminders(client) {
    if (running || !client.isReady() || Date.now() < nextPassAt) return;
    const guild = client.guilds.cache.get(tryGetGuildConfig()?.guildId);
    if (!guild) return;

    running = true;
    try {
      for (let i = 0; i < MAX_LOOKUPS; i += 1) {
        const userId = await findNextReminderOwner({ guildId: guild.id, after: lastUserId });
        if (!userId) {
          lastUserId = "";
          nextPassAt = Date.now() + PASS_INTERVAL_MS;
          return;
        }
        // Moves on even if this one fails, so it can't hold up the rest. The next
        // pass tries it again.
        lastUserId = userId;
        try {
          const member = await fetchMember(guild, userId);
          if (!member) await deleteMemberReminders({ guildId: guild.id, userId });
        } catch (err) {
          logReminderError("Checking for a former member", err);
        }
      }
    } catch (err) {
      logReminderError("Looking for former members", err);
    } finally {
      running = false;
    }
  };
}

module.exports = { createLeaverCheck };
