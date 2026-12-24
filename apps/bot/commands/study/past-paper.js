const { SlashCommandBuilder } = require("discord.js");
const { FIRST_PAPER_YEAR } = require("@ralevel/shared/bestExamHelp");
const {
  PAST_PAPER_SETTING_KEY,
  SERIES_CHOICES,
  lookupPastPaper,
  paperSubjectChoices,
} = require("../../utils/pastPapers");
const { canUseCommand } = require("../../utils/studyPolicy");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("past-paper")
    .setDescription("Get a Cambridge past paper and its mark scheme")
    .addStringOption((opt) =>
      opt
        .setName("subject")
        .setDescription("Subject name or code, e.g. Physics or 9702")
        .setRequired(true)
        .setMaxLength(100)
        .setAutocomplete(true),
    )
    .addIntegerOption((opt) =>
      opt
        .setName("year")
        .setDescription("Exam year, e.g. 2024")
        .setRequired(true)
        .setMinValue(FIRST_PAPER_YEAR)
        .setMaxValue(2099),
    )
    .addStringOption((opt) =>
      opt
        .setName("series")
        .setDescription("When it was sat")
        .setRequired(true)
        .addChoices(...SERIES_CHOICES),
    )
    .addStringOption((opt) =>
      opt
        .setName("paper")
        .setDescription("Paper and variant, e.g. 21. Leave it out to choose from a list")
        .setMaxLength(20),
    ),

  // Autocomplete skips the dispatcher's role gate, so check it here.
  async autocomplete(interaction) {
    if (!canUseCommand(PAST_PAPER_SETTING_KEY, interaction.member)) return interaction.respond([]);
    return interaction.respond(paperSubjectChoices(interaction.options.getFocused()));
  },

  async execute(interaction) {
    await interaction.deferReply();
    return interaction.editReply(
      await lookupPastPaper({
        subject: interaction.options.getString("subject"),
        year: interaction.options.getInteger("year"),
        series: interaction.options.getString("series"),
        paper: interaction.options.getString("paper"),
        userId: interaction.user.id,
        guild: interaction.guild,
      }),
    );
  },
};
