const { ContextMenuCommandBuilder, ApplicationCommandType } = require("discord.js");
const {
  REPORT_SETTING_KEY,
  logReportError,
  modmailHint,
  startReport,
} = require("../../utils/privateReports");

// Message context menu (right-click → Apps → Report privately). Its menu and
// buttons are handled in systems/reports.js.
module.exports = {
  // Reports are private whatever the dashboard says, see systems/commands.js.
  alwaysPrivate: true,
  data: new ContextMenuCommandBuilder()
    .setName(REPORT_SETTING_KEY)
    .setType(ApplicationCommandType.Message)
    .setDMPermission(false),

  async execute(interaction) {
    // Handled here because the dispatcher logs whole errors, which can contain
    // the reporter's ID.
    try {
      await interaction.deferReply({ ephemeral: true });
      await interaction.editReply(await startReport(interaction));
    } catch (err) {
      logReportError("Opening a report", err);
      await interaction[interaction.deferred ? "editReply" : "reply"]({
        content: `❌ I couldn't open the report. Nothing was sent.\n${modmailHint(interaction.client)}`,
        ephemeral: true,
      }).catch(() => {});
    }
  },
};
