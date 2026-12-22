const { elementChoices, lookupElement } = require("../../utils/studyElements");
const { canUseCommand } = require("../../utils/studyPolicy");

module.exports = {
  subcommand: (sub) =>
    sub
      .setName("element")
      .setDescription("Look up an element's symbol, position and relative atomic mass")
      .addStringOption((opt) =>
        opt
          .setName("query")
          .setDescription("Name, symbol or atomic number, e.g. magnesium, Mg or 12")
          .setRequired(true)
          .setMaxLength(100)
          .setAutocomplete(true),
      ),

  // Autocomplete skips the dispatcher's role gate, so check it here.
  async autocomplete(interaction) {
    if (!canUseCommand("study element", interaction.member)) return interaction.respond([]);
    return interaction.respond(
      await elementChoices(interaction.options.getFocused(), interaction.guild),
    );
  },

  async execute(interaction) {
    await interaction.deferReply();
    return interaction.editReply(
      await lookupElement({
        query: interaction.options.getString("query"),
        userId: interaction.user.id,
        guild: interaction.guild,
      }),
    );
  },
};
