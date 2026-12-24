const { canUseCommand } = require("../../utils/studyPolicy");
const {
  BOARD_CHOICES,
  TIMETABLE_SETTING_KEY,
  lookupTimetable,
  timetableSeriesChoices,
} = require("../../utils/timetableFinder");

module.exports = {
  // A zone hints at where someone lives, so replies are private whatever the dashboard says.
  alwaysPrivate: true,
  subcommand: (sub) =>
    sub
      .setName("exam-timetable")
      .setDescription("Find the official exam timetable for your board and zone")
      .addStringOption((opt) =>
        opt
          .setName("board")
          .setDescription("Your exam board. Cambridge if you leave it out")
          .addChoices(...BOARD_CHOICES),
      )
      .addStringOption((opt) =>
        opt
          .setName("series")
          .setDescription("Cambridge only: when your exams are, e.g. June 2027")
          .setMaxLength(50)
          .setAutocomplete(true),
      ),

  // Autocomplete skips the dispatcher's role gate, so check it here.
  async autocomplete(interaction) {
    if (!canUseCommand(TIMETABLE_SETTING_KEY, interaction.member)) return interaction.respond([]);
    return interaction.respond(timetableSeriesChoices(interaction.options.getFocused()));
  },

  async execute(interaction) {
    await interaction.deferReply({ ephemeral: true });
    return interaction.editReply(
      lookupTimetable({
        board: interaction.options.getString("board"),
        series: interaction.options.getString("series"),
        userId: interaction.user.id,
      }),
    );
  },
};
