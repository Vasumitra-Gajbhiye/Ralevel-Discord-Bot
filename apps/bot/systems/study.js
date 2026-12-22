/**
 * Handles the menus shown by /study status, /study element and /study formula.
 * All state is in the custom ID and the selected value, so menus keep working
 * after a restart. Each lookup checks the feature and restrictions again.
 */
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
];

async function handleMenu(interaction, { prefix, settingKey, buildResult }) {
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
  return interaction.editReply(await buildResult(interaction));
}

function studySystem(client) {
  client.on("interactionCreate", async (interaction) => {
    if (!interaction.isStringSelectMenu()) return;
    const menu = MENUS.find((m) => interaction.customId.startsWith(m.prefix));
    if (!menu) return;

    try {
      await handleMenu(interaction, menu);
    } catch (err) {
      console.error(`[study] Menu ${menu.prefix} failed:`, err);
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
