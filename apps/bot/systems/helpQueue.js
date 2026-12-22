/**
 * Handles the forms, menus and buttons of the help queue (/helper). All state is
 * in the custom ID and the message it is on, so they keep working after a restart.
 * Settings, roles, channel access and exam restrictions are checked on every step.
 */
const { closeDeleted, recordReply } = require("@ralevel/db");
const { createBoundedSet } = require("../utils/boundedSet");
const {
  checkQuestion,
  confirmQuestion,
  previewQuestion,
  startQuestion,
} = require("../utils/helpAsking");
const {
  closeForReason,
  openQueueItem,
  runAction,
  showQueue,
} = require("../utils/helpActions");
const {
  HELP_PREFIX,
  buildQuestionForm,
  notice,
  parseHelpId,
  readForm,
  readPreview,
} = require("../utils/helpMessages");
const { sweepHelpQueue } = require("../utils/helpSweeps");
const { refreshCard } = require("../utils/helpThreads");

const SWEEP_INTERVAL_MS = 60_000;

// Members whose question is being posted. Stops a double click, and two previews
// sent together from getting past the open question limit.
const posting = new Set();
// Previews that ended in a posted question or "Cancelled". A click that was
// already on its way must not change what they say.
const finished = createBoundedSet(1000);

const privately = (interaction, message) => interaction.reply({ ...message, ephemeral: true });

/** Open the form from a menu or preview. Its result replaces that message. */
async function openForm(interaction, { channelId, subjectId, draft }) {
  const { guild, member } = interaction;
  const check = await checkQuestion({ channelId, subjectId, member, guild });
  if (check.problem) return privately(interaction, notice(check.problem));
  return interaction.showModal(
    buildQuestionForm({ channelId, subject: check.subject, redo: true, draft }),
  );
}

async function handleForm(interaction, { action, channelId, subjectId }) {
  if (action === "redo" && interaction.isFromMessage()) await interaction.deferUpdate();
  else await interaction.deferReply({ ephemeral: true });
  const draft = readForm(interaction.fields);
  await interaction.editReply(
    await previewQuestion({ interaction, channelId, subjectId, draft }),
  );
}

async function handlePost(interaction, target) {
  const { id } = interaction.message;
  // Before anything is posted, so an expired interaction never posts unseen.
  await interaction.deferUpdate();
  if (posting.has(target.userId) || finished.has(id)) return;
  posting.add(target.userId);
  try {
    const result = await confirmQuestion({ interaction, ...target });
    if (!result.components.length) finished.add(id);
    await interaction.editReply(result);
  } finally {
    posting.delete(target.userId);
  }
}

async function handleCancel(interaction, { userId }) {
  const { id } = interaction.message;
  if (posting.has(userId) || finished.has(id)) return interaction.deferUpdate();
  finished.add(id);
  return interaction.update(notice("Cancelled. Nothing was posted."));
}

const ASKING = {
  ask: (interaction, { channelId }) => startQuestion(interaction, channelId),
  pick: (interaction, { channelId }) =>
    openForm(interaction, { channelId, subjectId: interaction.values[0] }),
  edit: (interaction, target) =>
    openForm(interaction, { ...target, draft: readPreview(interaction.message) }),
  post: handlePost,
  cancel: handleCancel,
};

/** Put a private result in the message that was clicked. */
const inPlace = (run) => async (interaction, target) => {
  await interaction.deferUpdate();
  await interaction.editReply(await run(interaction, target));
};

/** The card is public, so its results go in a new private reply. */
async function handleCard(interaction, target) {
  await interaction.deferReply({ ephemeral: true });
  await interaction.editReply(await runAction(interaction, target));
}

// Private to one member, like ASKING.
const QUEUE = {
  queue: inPlace(showQueue),
  filter: inPlace((interaction) => showQueue(interaction, { filter: interaction.values[0] })),
  open: inPlace(openQueueItem),
};

// For everyone: each action checks what this member may do.
const ACTIONS = {
  card: handleCard,
  list: inPlace(runAction),
  reason: inPlace(closeForReason),
};

async function handleInteraction(interaction) {
  const target = parseHelpId(interaction.customId);
  // Only the member who opened a form can send it.
  if (target && interaction.isModalSubmit()) return handleForm(interaction, target);
  if (ACTIONS[target?.action]) return ACTIONS[target.action](interaction, target);
  const handle = ASKING[target?.action] ?? QUEUE[target?.action];
  if (!handle || target.userId !== interaction.user.id) {
    return privately(interaction, notice("❌ This belongs to someone else."));
  }
  return handle(interaction, target);
}

function helpQueueSystem(client) {
  client.on("interactionCreate", async (interaction) => {
    const isOurs =
      (interaction.isStringSelectMenu() || interaction.isButton() || interaction.isModalSubmit()) &&
      interaction.customId.startsWith(HELP_PREFIX);
    if (!isOurs) return;

    try {
      await handleInteraction(interaction);
    } catch (err) {
      // Not the whole error: Discord's include the request, with the student's words.
      console.error("[help] Handling a click failed:", err?.stack ?? err);
      const failure = {
        ...notice("❌ Something went wrong. Please try again."),
        ephemeral: true,
      };
      const respond = interaction.deferred || interaction.replied ? "followUp" : "reply";
      await interaction[respond](failure).catch(() => {});
    }
  });

  const closeWith = (filter) =>
    closeDeleted(filter).catch((err) =>
      console.error("[help] Couldn't close a deleted question:", err.message),
    );
  client.on("threadDelete", (thread) => closeWith({ threadId: thread.id }));
  client.on("channelDelete", (channel) => closeWith({ channelId: channel.id }));
}

/**
 * A message in a question's thread. Called by the message router for every
 * message, so anything but one of the bot's own threads returns at once.
 */
async function handleHelpReply(message) {
  const { author, channel, client, createdAt, system, webhookId } = message;
  if (system || webhookId || !channel.isThread?.() || channel.ownerId !== client.user.id) return;
  try {
    const { ok, before, question } = await recordReply({
      threadId: channel.id,
      authorId: author.id,
      at: createdAt,
    });
    if (ok && before.needsDetail !== question.needsDetail) {
      await refreshCard(client, question.questionNo);
    }
  } catch (err) {
    // The sweeps look for missed replies before they act on one.
    console.error("[help] Couldn't record a reply:", err.message);
  }
}

function startHelpQueueSweeper(client) {
  setInterval(() => sweepHelpQueue(client), SWEEP_INTERVAL_MS).unref();
}

module.exports = { helpQueueSystem, handleHelpReply, startHelpQueueSweeper };
