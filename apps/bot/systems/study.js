/**
 * Handles the menus and buttons shown by /study status, element, formula,
 * grade-thresholds and exam-timetable, and by /resource and /past-paper. All state is
 * in the custom ID and the selected value, so they keep working after a restart. Each
 * lookup checks the feature and restrictions again.
 */
const { createBoundedSet } = require("../utils/boundedSet");
const {
  HELPFUL_PREFIX,
  RESOURCE_MENU_PREFIX,
  RESOURCE_SETTING_KEY,
  STUCK_PREFIX,
  answerFeedback,
  lookupResourceChoice,
} = require("../utils/resourceFinder");
const {
  PAST_PAPER_PREFIX,
  PAST_PAPER_SETTING_KEY,
  lookupPastPaperChoice,
} = require("../utils/pastPapers");
const {
  RESULTS_MENU_PREFIX,
  RESULTS_SETTING_KEY,
  lookupResultsChoice,
} = require("../utils/resultsGuide");
const { canUseCommand, checkStudyAccess } = require("../utils/studyPolicy");
const { lookupElement } = require("../utils/studyElements");
const { lookupFormula } = require("../utils/studyFormulas");
const { ELEMENT_MENU_PREFIX, FORMULA_MENU_PREFIX } = require("../utils/studyReference");
const {
  STATUS_FEATURE,
  STATUS_MENU_PREFIX,
  STATUS_SETTING_KEY,
  buildStatusMessage,
} = require("../utils/studyStatus");
const {
  TIMETABLE_PREFIX,
  TIMETABLE_SETTING_KEY,
  lookupTimetableChoice,
} = require("../utils/timetableFinder");

const lookupProps = (interaction) => ({
  query: interaction.values[0],
  userId: interaction.user.id,
  guild: interaction.guild,
});

const MENUS = [
  {
    prefix: STATUS_MENU_PREFIX,
    settingKey: STATUS_SETTING_KEY,
    async buildResult(interaction) {
      const decision = await checkStudyAccess({
        feature: STATUS_FEATURE,
        subject: interaction.values[0],
        guild: interaction.guild,
      });
      return buildStatusMessage(decision, interaction.client);
    },
  },
  {
    prefix: ELEMENT_MENU_PREFIX,
    settingKey: "study element",
    buildResult: (interaction) => lookupElement(lookupProps(interaction)),
  },
  {
    prefix: FORMULA_MENU_PREFIX,
    settingKey: "study formula",
    buildResult: (interaction) => lookupFormula(lookupProps(interaction)),
  },
  {
    prefix: RESOURCE_MENU_PREFIX,
    settingKey: RESOURCE_SETTING_KEY,
    buildResult: (interaction) =>
      lookupResourceChoice({
        value: interaction.values[0],
        userId: interaction.user.id,
        guild: interaction.guild,
      }),
  },
  {
    prefix: PAST_PAPER_PREFIX,
    settingKey: PAST_PAPER_SETTING_KEY,
    buildResult: (interaction) =>
      lookupPastPaperChoice({
        value: interaction.values[0],
        userId: interaction.user.id,
        guild: interaction.guild,
      }),
  },
  {
    prefix: RESULTS_MENU_PREFIX,
    settingKey: RESULTS_SETTING_KEY,
    buildResult: (interaction) =>
      lookupResultsChoice({
        value: interaction.values[0],
        userId: interaction.user.id,
        guild: interaction.guild,
      }),
  },
  {
    prefix: TIMETABLE_PREFIX,
    settingKey: TIMETABLE_SETTING_KEY,
    buildResult: (interaction) =>
      lookupTimetableChoice({ value: interaction.values[0], userId: interaction.user.id }),
  },
];

// Cards whose feedback is being counted. The edit then removes the buttons, so
// this only has to catch a double tap.
const ratedCards = createBoundedSet(1000);

const feedbackButton = (prefix, kind) => ({
  prefix,
  settingKey: RESOURCE_SETTING_KEY,
  buildResult(interaction) {
    const { message } = interaction;
    if (ratedCards.has(message.id)) return null;
    ratedCards.add(message.id);
    const [, course, topicId, answerNos] = interaction.customId.slice(prefix.length).split(":");
    return answerFeedback({
      kind,
      course,
      topicId,
      answerNos,
      message,
      userId: interaction.user.id,
      member: interaction.member,
      guild: interaction.guild,
    });
  },
});

const BUTTONS = [
  feedbackButton(HELPFUL_PREFIX, "helpful"),
  feedbackButton(STUCK_PREFIX, "stillStuck"),
  {
    prefix: TIMETABLE_PREFIX,
    settingKey: TIMETABLE_SETTING_KEY,
    buildResult: (interaction) =>
      lookupTimetableChoice({
        value: interaction.customId.slice(TIMETABLE_PREFIX.length).split(":")[1],
        userId: interaction.user.id,
      }),
  },
];

async function handleComponent(interaction, { prefix, settingKey, buildResult }) {
  const [userId] = interaction.customId.slice(prefix.length).split(":");
  if (interaction.user.id !== userId) {
    return interaction.reply({
      content: "This menu belongs to someone else. Run the command yourself to use it.",
      ephemeral: true,
    });
  }
  // Roles may have changed since the menu was sent.
  if (!canUseCommand(settingKey, interaction.member)) {
    return interaction.reply({
      content: "❌ You do not have permission to use this command.",
      ephemeral: true,
    });
  }

  await interaction.deferUpdate();
  const result = await buildResult(interaction);
  if (result) return interaction.editReply(result);
}

function studySystem(client) {
  client.on("interactionCreate", async (interaction) => {
    const handlers = interaction.isStringSelectMenu()
      ? MENUS
      : interaction.isButton()
        ? BUTTONS
        : [];
    const component = handlers.find((c) => interaction.customId.startsWith(c.prefix));
    if (!component) return;

    try {
      await handleComponent(interaction, component);
    } catch (err) {
      // Not the whole error: Discord's include the message that was sent.
      console.error(`[study] ${component.prefix} failed:`, err?.stack ?? err);
      const failure = {
        content: "❌ I couldn't look that up. Please try again.",
        ephemeral: true,
      };
      const respond =
        interaction.deferred || interaction.replied ? "followUp" : "reply";
      await interaction[respond](failure).catch(() => {});
    }
  });
}

module.exports = studySystem;
