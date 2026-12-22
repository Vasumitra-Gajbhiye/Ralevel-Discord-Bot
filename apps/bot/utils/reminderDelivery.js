/**
 * Sends exam reminders. Each alert is claimed in the database first, so two bots or
 * a restart can't both send it.
 *
 * Discord can't promise exactly once, so this promises at most once:
 *
 * - Anything that fails before Discord is asked is tried again, until it's too late.
 * - Once Discord has been asked, it's never sent again. If the answer got lost, the
 *   member sees "may not have arrived" in their list.
 *
 * Never log who a reminder is for, its time or its zone, or an error's message:
 * Discord's and MongoDB's can include all of them.
 */
const { RESTJSONErrorCodes } = require("discord.js");
const {
  claimDueReminder,
  dropClaimedReminder,
  finishReminder,
  isAlertTooLate,
  settleLostAttempts,
  startReminderAttempt,
} = require("@ralevel/db");
const { tryGetGuildConfig } = require("./guildConfigStore");
const { REMINDERS_FEATURE, REMINDERS_SETTING_KEY, isRemindersEnabled } = require("./reminderActions");
const { buildReminderDm } = require("./reminderMessages");
const { canUseCommand, checkStudyAccess } = require("./studyPolicy");

// Per sweep, so one busy morning can't hold up the next check of the switch.
const MAX_PER_SWEEP = 200;
const SENDERS = 5;

let running = false;

function logReminderError(step, err) {
  console.error(`[reminders] ${step} failed: ${err?.name ?? "Error"} ${err?.code ?? ""}`.trim());
}

/** Discord answered and said no, so nothing was sent. */
const isRefusal = (err) => err?.status >= 400 && err.status < 500;
const isClosedDm = (err) =>
  err?.code === RESTJSONErrorCodes.CannotSendMessagesToThisUser ||
  // "Cannot send messages to this user due to having no mutual guilds"
  err?.code === 50278;

/** The member, or null when they have left the server. */
async function fetchMember(guild, userId) {
  try {
    // Not from the cache: they may have left or lost a role.
    return await guild.members.fetch({ user: userId, force: true });
  } catch (err) {
    const gone = [RESTJSONErrorCodes.UnknownMember, RESTJSONErrorCodes.UnknownUser];
    if (gone.includes(err?.code)) return null;
    throw err;
  }
}

/** The subject's name, unless it's restricted now: then the DM goes without it. */
async function findSubjectLabel({ subjectId }, guild, now) {
  if (!subjectId) return null;
  const decision = await checkStudyAccess({ feature: REMINDERS_FEATURE, subject: subjectId, guild, now });
  return decision.allowed ? decision.subject.label : null;
}

/**
 * Send one claimed alert. Throwing before the attempt leaves the claim to run out,
 * and a later sweep tries again.
 */
async function deliver(reminder, guild, clock) {
  if (isAlertTooLate(reminder, clock())) return finishReminder(reminder, "skipped");

  const member = await fetchMember(guild, reminder.userId);
  if (!member) return dropClaimedReminder(reminder);
  if (!canUseCommand(REMINDERS_SETTING_KEY, member)) return finishReminder(reminder, "skipped");

  const subjectLabel = await findSubjectLabel(reminder, guild, clock());
  let channel;
  try {
    channel = await member.createDM();
  } catch (err) {
    if (isClosedDm(err)) return finishReminder(reminder, "closed");
    throw err;
  }

  // Everything above took time, so look again at all of it that can change.
  if (!isRemindersEnabled()) return undefined;
  const now = clock();
  if (isAlertTooLate(reminder, now)) return finishReminder(reminder, "skipped");
  if (!(await startReminderAttempt(reminder, now))) return undefined;

  let result = "sent";
  try {
    await channel.send({
      ...buildReminderDm({ reminder, subjectLabel, guildName: guild.name }),
      // discord.js repeats a request that timed out. This makes Discord drop the copy.
      nonce: `${reminder._id}${reminder.revision}${reminder.nextAlert[0]}`,
      enforceNonce: true,
    });
  } catch (err) {
    if (isClosedDm(err)) result = "closed";
    else {
      result = isRefusal(err) ? "failed" : "unsure";
      logReminderError("Sending a DM", err);
    }
  }
  return finishReminder(reminder, result);
}

/** Send everything that is due. */
async function sendDueReminders(client, clock = () => new Date()) {
  if (running || !client.isReady() || !isRemindersEnabled()) return;
  const guild = client.guilds.cache.get(tryGetGuildConfig()?.guildId);
  if (!guild) return;

  running = true;
  let left = MAX_PER_SWEEP;
  const work = async () => {
    // The switch is checked for each one, so turning it off stops the rest.
    while (left > 0 && isRemindersEnabled()) {
      left -= 1;
      const reminder = await claimDueReminder({ guildId: guild.id, now: clock() });
      if (!reminder) return;
      await deliver(reminder, guild, clock).catch((err) => logReminderError("A delivery", err));
    }
  };
  try {
    await settleLostAttempts({ guildId: guild.id, now: clock() });
    await Promise.all(Array.from({ length: SENDERS }, work));
  } catch (err) {
    logReminderError("Looking for due reminders", err);
  } finally {
    running = false;
  }
}

module.exports = { fetchMember, logReminderError, sendDueReminders };
