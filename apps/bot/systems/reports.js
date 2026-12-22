/**
 * Handles the menu and buttons of Apps → Report privately. All state is in the
 * custom ID, so they keep working after a restart. Every reply stays private.
 */
const {
  REPORT_PREFIX,
  continueReport,
  logReportError,
  modmailHint,
  parseReportId,
} = require("../utils/privateReports");

async function handleComponent(interaction) {
  const target = parseReportId(interaction.customId);
  if (!target || target.userId !== interaction.user.id) {
    return interaction.reply({
      content:
        "This report belongs to someone else. To report a message, open its menu and choose **Apps → Report privately**.",
      ephemeral: true,
    });
  }

  // Before saving, so an expired interaction never leaves a report without a receipt.
  await interaction.deferUpdate();
  const result = await continueReport(interaction, target);
  if (result) await interaction.editReply(result);
}

function reportSystem(client) {
  client.on("interactionCreate", async (interaction) => {
    const isComponent = interaction.isStringSelectMenu() || interaction.isButton();
    if (!isComponent || !interaction.customId.startsWith(REPORT_PREFIX)) return;

    try {
      await handleComponent(interaction);
    } catch (err) {
      logReportError("Handling a report", err);
      const failure = {
        content: `❌ Something went wrong, so I can't confirm your report. Please try again.\n${modmailHint(client)}`,
        ephemeral: true,
      };
      const respond = interaction.deferred || interaction.replied ? "followUp" : "reply";
      await interaction[respond](failure).catch(() => {});
    }
  });
}

module.exports = reportSystem;
