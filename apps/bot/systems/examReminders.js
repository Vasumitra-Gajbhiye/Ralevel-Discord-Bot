/**
 * Handles the form, menus and buttons of /study reminders, and sends the DMs. All
 * state before a reminder is saved is in the custom ID and the message it is on, so
 * they keep working after a restart.
 */
const { GatewayDispatchEvents } = require("discord.js");
const { deleteMemberReminders } = require("@ralevel/db");
const {
  GONE,
  cancel,
  chooseZone,
  findForm,
  getAccessProblem,
  notice,
  setPaused,
  showList,
  showPreview,
  showReminder,
  submitForm,
  turnOn,
} = require("../utils/reminderActions");
const { logReminderError, sendDueReminders } = require("../utils/reminderDelivery");
const { createLeaverCheck } = require("../utils/reminderLeavers");
const { REMINDER_PREFIX, parseReminderId, readTarget } = require("../utils/reminderMessages");

const SWEEP_INTERVAL_MS = 30_000;

const privately = (interaction, content) =>
  interaction.reply({ ...notice(content), ephemeral: true });

// Each puts its result in the message that was used.
const STEPS = {
  form: submitForm,
  zone: chooseZone,
  see: showPreview,
  set: (interaction, target) => showPreview(interaction, target, interaction.values[0]),
  on: turnOn,
  stop: () => notice("Nothing was saved."),
  list: (interaction) => showList(interaction),
  pick: (interaction) =>
    showReminder(interaction, readTarget(interaction.values[0])?.reminderId ?? ""),
  hold: (interaction, target) => setPaused(interaction, target, true),
  go: (interaction, target) => setPaused(interaction, target, false),
  del: cancel,
};
const FORMS = ["add", "fix", "edit", "open"];

async function handleInteraction(interaction) {
  const target = parseReminderId(interaction.customId);
  if (!target || target.userId !== interaction.user.id) {
    return privately(interaction, "❌ This belongs to someone else, or it's out of date.");
  }
  const problem = getAccessProblem(interaction);
  if (problem) return privately(interaction, problem);

  if (FORMS.includes(target.action)) {
    const form = await findForm(interaction, target);
    return form ? interaction.showModal(form) : privately(interaction, GONE);
  }
  // Before anything is saved, so an expired click never turns one on unseen.
  await interaction.deferUpdate();
  return interaction.editReply(
    await STEPS[target.action](interaction, { ...target, now: new Date() }),
  );
}

/** Run a step, and never let an error's text reach the log: it can hold the exam time. */
async function runSafely(interaction, run) {
  try {
    await run();
  } catch (err) {
    logReminderError("A step", err);
    const failure = {
      ...notice("❌ Something went wrong. Open your reminders again to see what is saved."),
      ephemeral: true,
    };
    const respond = interaction.deferred || interaction.replied ? "followUp" : "reply";
    await interaction[respond](failure).catch(() => {});
  }
}

/** /study reminders */
const openReminders = (interaction) =>
  runSafely(interaction, async () => {
    await interaction.deferReply({ ephemeral: true });
    const problem = getAccessProblem(interaction);
    await interaction.editReply(problem ? notice(problem) : await showList(interaction));
  });

function examRemindersSystem(client) {
  client.on("interactionCreate", async (interaction) => {
    const isOurs =
      (interaction.isStringSelectMenu() || interaction.isButton() || interaction.isModalSubmit()) &&
      interaction.customId.startsWith(REMINDER_PREFIX);
    if (isOurs) await runSafely(interaction, () => handleInteraction(interaction));
  });

  // Discord's own event, because discord.js drops guildMemberRemove for anyone it
  // hasn't cached. Needs the members intent. The leaver check below finds the rest.
  client.ws.on(GatewayDispatchEvents.GuildMemberRemove, ({ guild_id: guildId, user }) =>
    deleteMemberReminders({ guildId, userId: user.id }).catch((err) =>
      logReminderError("Deleting a former member's reminders", err),
    ),
  );
}

function startReminderSweeper(client) {
  const deleteLeaversReminders = createLeaverCheck();
  setInterval(() => {
    sendDueReminders(client);
    deleteLeaversReminders(client);
  }, SWEEP_INTERVAL_MS).unref();
}

module.exports = { examRemindersSystem, openReminders, startReminderSweeper };
