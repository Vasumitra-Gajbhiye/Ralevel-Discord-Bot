/**
 * Handles the forms, menus and buttons for suggesting a reviewed answer, opened
 * from the help queue. All state is in the custom ID and the message, so they keep
 * working after a restart. utils/answerActions.js checks everything on each step.
 */
const { createBoundedSet } = require("../utils/boundedSet");
const {
  buildRedditForm,
  checkHelper,
  chooseLevel,
  chooseQuestion,
  chooseRedditPost,
  openAnswerForm,
  openOwn,
  previewAnswer,
  previewForm,
  readPreview,
  readScope,
  sendAnswer,
  showHub,
  showOwn,
} = require("../utils/answerActions");
const { ANSWER_PREFIX, parseAnswerId } = require("../utils/answerMessages");
const { notice } = require("../utils/helpMessages");

// Previews being sent, so a double click does nothing.
const sending = new Set();
// A click that was already on its way must not send a cancelled preview, or say
// that nothing was sent. Sending one twice is safe: the database saves it once.
const cancelled = createBoundedSet(1000);
const sent = createBoundedSet(1000);

const privately = (interaction, message) => interaction.reply({ ...message, ephemeral: true });

/** Put a private result in the message that was clicked. */
const inPlace = (run) => async (interaction, target) => {
  await interaction.deferUpdate();
  await interaction.editReply(await run(interaction, target));
};

/** Open the form. A problem goes in a new message, so the preview stays. */
async function openForm(interaction, target) {
  const { form, problem } = await openAnswerForm(interaction, target);
  return form ? interaction.showModal(form) : privately(interaction, notice(problem));
}

async function openRedditForm(interaction) {
  const { problem } = await checkHelper(interaction);
  return problem
    ? privately(interaction, notice(problem))
    : interaction.showModal(buildRedditForm(interaction.user.id));
}

/** A menu on the preview: the same text with one part of the scope changed. */
const rescope = (field) =>
  inPlace((interaction, target) =>
    previewAnswer(interaction, {
      origin: target.origin,
      scope: readScope({ ...target, [field]: interaction.values[0] }),
      draft: readPreview(interaction.message),
    }),
  );

async function handleSend(interaction, target) {
  const { id } = interaction.message;
  // Before anything is saved, so an expired interaction never sends unseen.
  await interaction.deferUpdate();
  if (sending.has(id) || cancelled.has(id)) return;
  sending.add(id);
  try {
    const result = await sendAnswer(interaction, { ...target, scope: readScope(target) });
    if (!result.embeds.length) sent.add(id);
    await interaction.editReply(result);
  } finally {
    sending.delete(id);
  }
}

async function handleCancel(interaction) {
  const { id } = interaction.message;
  if (sending.has(id)) return interaction.deferUpdate();
  if (sent.has(id)) {
    return interaction.update(notice("Closed. What you sent is in **Your suggestions**."));
  }
  cancelled.add(id);
  return interaction.update(notice("Cancelled. Nothing was sent."));
}

const HANDLERS = {
  hub: inPlace(showHub),
  question: inPlace(chooseQuestion),
  link: openRedditForm,
  reddit: inPlace(chooseRedditPost),
  level: inPlace(chooseLevel),
  topic: (interaction, target) => openForm(interaction, { ...target, topicId: interaction.values[0] }),
  form: inPlace(previewForm),
  retopic: rescope("topicId"),
  years: rescope("from"),
  date: rescope("day"),
  edit: (interaction, target) =>
    openForm(interaction, {
      ...target,
      scope: readScope(target),
      draft: readPreview(interaction.message),
    }),
  redo: inPlace((interaction, target) => previewForm(interaction, { ...target, scope: readScope(target) })),
  send: handleSend,
  cancel: handleCancel,
  mine: inPlace((interaction) => showOwn(interaction)),
  open: inPlace(openOwn),
};

function communityAnswersSystem(client) {
  client.on("interactionCreate", async (interaction) => {
    const isOurs =
      (interaction.isStringSelectMenu() || interaction.isButton() || interaction.isModalSubmit()) &&
      interaction.customId.startsWith(ANSWER_PREFIX);
    if (!isOurs) return;

    try {
      const target = parseAnswerId(interaction.customId);
      if (!target || target.userId !== interaction.user.id) {
        await privately(interaction, notice("❌ This belongs to someone else."));
        return;
      }
      await HANDLERS[target.action](interaction, target);
    } catch (err) {
      // Only the kind of error: Discord's include the request, with what was typed.
      console.error("[answers] Handling a click failed:", err?.name, err?.code ?? "");
      const failure = { ...notice("❌ Something went wrong. Please try again."), ephemeral: true };
      const respond = interaction.deferred || interaction.replied ? "followUp" : "reply";
      await interaction[respond](failure).catch(() => {});
    }
  });
}

module.exports = { communityAnswersSystem };
