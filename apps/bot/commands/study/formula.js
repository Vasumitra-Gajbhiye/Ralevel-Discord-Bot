const {
  COURSE_CODES,
  courseLabel,
  formulaChoices,
  lookupFormula,
} = require("../../utils/studyFormulas");
const { canUseCommand } = require("../../utils/studyPolicy");

module.exports = {
  subcommand: (sub) =>
    sub
      .setName("formula")
      .setDescription("Look up a formula, its symbols and units")
      .addStringOption((opt) =>
        opt
          .setName("query")
          .setDescription("Name, symbol or equation, e.g. kinetic energy")
          .setRequired(true)
          .setMaxLength(100)
          .setAutocomplete(true),
      )
      .addStringOption((opt) =>
        opt
          .setName("subject")
          .setDescription("Only search one course")
          .addChoices(
            ...COURSE_CODES.map((code) => ({ name: `Cambridge ${courseLabel(code)}`, value: code })),
          ),
      ),

  // Autocomplete skips the dispatcher's role gate, so check it here.
  async autocomplete(interaction) {
    if (!canUseCommand("study formula", interaction.member)) return interaction.respond([]);
    return interaction.respond(
      await formulaChoices({
        query: interaction.options.getFocused(),
        course: interaction.options.getString("subject"),
        guild: interaction.guild,
      }),
    );
  },

  async execute(interaction) {
    await interaction.deferReply();
    return interaction.editReply(
      await lookupFormula({
        query: interaction.options.getString("query"),
        course: interaction.options.getString("subject"),
        userId: interaction.user.id,
        guild: interaction.guild,
      }),
    );
  },
};
