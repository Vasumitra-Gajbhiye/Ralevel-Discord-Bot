const { lookupTable } = require("../../utils/studyElements");

module.exports = {
  subcommand: (sub) =>
    sub.setName("table").setDescription("Open an interactive periodic table"),

  async execute(interaction) {
    await interaction.deferReply();
    return interaction.editReply(
      await lookupTable({
        commandName: interaction.commandName,
        guild: interaction.guild,
      }),
    );
  },
};
