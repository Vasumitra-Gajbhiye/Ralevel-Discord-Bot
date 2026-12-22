const { ContextMenuCommandBuilder, ApplicationCommandType } = require("discord.js");
const { markSolved } = require("../../utils/helpActions");

// Message context menu (right-click → Apps → Mark solved) for the help queue.
// Never gives rep or XP: thanking someone is up to the student (Give Rep).
module.exports = {
  // Refusals would only add noise to the thread. The card shows the result.
  alwaysPrivate: true,
  data: new ContextMenuCommandBuilder()
    .setName("Mark solved")
    .setType(ApplicationCommandType.Message)
    .setDMPermission(false),

  async execute(interaction) {
    await interaction.deferReply({ ephemeral: true });
    await interaction.editReply({
      content: await markSolved(interaction),
      allowedMentions: { parse: [] },
    });
  },
};
