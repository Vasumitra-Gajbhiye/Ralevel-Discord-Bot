/**
 * Handles the subject menu shown by /study status. All state is in the custom
 * ID and the selected value, so menus keep working after a restart.
 */
const { checkStudyAccess } = require("../utils/studyPolicy");
const {
  STATUS_FEATURE,
  STATUS_MENU_PREFIX,
  buildStatusMessage,
  canUseStudyStatus,
} = require("../utils/studyStatus");

async function handleStatusMenu(interaction) {
  const [userId] = interaction.customId.slice(STATUS_MENU_PREFIX.length).split(":");
  if (interaction.user.id !== userId) {
    return interaction.reply({
      content: "This menu belongs to someone else. Run the command yourself to check a subject.",
      ephemeral: true,
    });
  }
  // Roles may have changed since the menu was sent.
  if (!canUseStudyStatus(interaction.member)) {
    return interaction.reply({
      content: "❌ You do not have permission to use this command.",
      ephemeral: true,
    });
  }

  await interaction.deferUpdate();
  const decision = await checkStudyAccess({
    feature: STATUS_FEATURE,
    subject: interaction.values[0],
    guild: interaction.guild,
  });
  return interaction.editReply(buildStatusMessage(decision, interaction.client));
}

function studySystem(client) {
  client.on("interactionCreate", async (interaction) => {
    if (
      !interaction.isStringSelectMenu() ||
      !interaction.customId.startsWith(STATUS_MENU_PREFIX)
    ) {
      return;
    }

    try {
      await handleStatusMenu(interaction);
    } catch (err) {
      console.error("[study] Status menu failed:", err);
      const failure = {
        content: "❌ I couldn't check that subject. Please try again.",
        ephemeral: true,
      };
      const respond =
        interaction.deferred || interaction.replied ? "followUp" : "reply";
      await interaction[respond](failure).catch(() => {});
    }
  });
}

module.exports = studySystem;
