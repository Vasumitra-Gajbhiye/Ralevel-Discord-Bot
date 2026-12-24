const {
  QUALIFICATION_CHOICES,
  RESULTS_SETTING_KEY,
  lookupResults,
  seriesChoices,
  subjectChoices,
} = require("../../utils/resultsGuide");
const { canUseCommand } = require("../../utils/studyPolicy");

module.exports = {
  subcommand: (sub) =>
    sub
      .setName("grade-thresholds")
      .setDescription("Find official grade thresholds or the raw mark and UMS converter")
      .addStringOption((opt) =>
        opt
          .setName("subject")
          .setDescription("Subject name or code, e.g. Physics, 9702 or YPH11")
          .setRequired(true)
          .setMaxLength(100)
          .setAutocomplete(true),
      )
      .addStringOption((opt) =>
        opt
          .setName("qualification")
          .setDescription("Which A Level you take")
          .addChoices(...QUALIFICATION_CHOICES),
      )
      .addStringOption((opt) =>
        opt
          .setName("series")
          .setDescription("When you sat the exams, e.g. June 2026")
          .setMaxLength(50)
          .setAutocomplete(true),
      )
      .addStringOption((opt) =>
        opt
          .setName("papers")
          .setDescription("Cambridge only: your paper codes, e.g. 11 21 31 41 51")
          .setMaxLength(100),
      ),

  // Autocomplete skips the dispatcher's role gate, so check it here.
  async autocomplete(interaction) {
    if (!canUseCommand(RESULTS_SETTING_KEY, interaction.member)) return interaction.respond([]);
    const { name, value } = interaction.options.getFocused(true);
    const qualification = interaction.options.getString("qualification");
    return interaction.respond(
      name === "series"
        ? seriesChoices({
            query: value,
            subject: interaction.options.getString("subject"),
            qualification,
          })
        : await subjectChoices({ query: value, qualification, guild: interaction.guild }),
    );
  },

  async execute(interaction) {
    await interaction.deferReply();
    return interaction.editReply(
      await lookupResults({
        subject: interaction.options.getString("subject"),
        qualification: interaction.options.getString("qualification"),
        series: interaction.options.getString("series"),
        papers: interaction.options.getString("papers"),
        userId: interaction.user.id,
        guild: interaction.guild,
      }),
    );
  },
};
