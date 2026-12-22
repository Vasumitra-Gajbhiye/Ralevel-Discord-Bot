const { SlashCommandBuilder } = require("discord.js");
const {
  BOARDS,
  LEVELS,
  RESOURCE_SETTING_KEY,
  lookupResource,
  resourceChoices,
} = require("../../utils/resourceFinder");
const { canUseCommand } = require("../../utils/studyPolicy");

const readFilters = (interaction) => ({
  board: interaction.options.getString("board"),
  level: interaction.options.getString("level"),
  guild: interaction.guild,
});

module.exports = {
  // Searches are private whatever the dashboard says, see systems/commands.js.
  alwaysPrivate: true,
  data: new SlashCommandBuilder()
    .setName("resource")
    .setDescription("Find checked notes, practice, past papers and mark schemes")
    .addStringOption((opt) =>
      opt
        .setName("query")
        .setDescription("Course and topic or paper, e.g. 9702 2.1 or 9702/21 mj24 ms")
        .setRequired(true)
        .setMaxLength(100)
        .setAutocomplete(true),
    )
    .addStringOption((opt) =>
      opt.setName("board").setDescription("Your exam board").addChoices(...BOARDS),
    )
    .addStringOption((opt) =>
      opt.setName("level").setDescription("Only one half of the course").addChoices(...LEVELS),
    ),

  // Autocomplete skips the dispatcher's role gate, so check it here.
  async autocomplete(interaction) {
    if (!canUseCommand(RESOURCE_SETTING_KEY, interaction.member)) return interaction.respond([]);
    return interaction.respond(
      await resourceChoices({
        query: interaction.options.getFocused(),
        ...readFilters(interaction),
      }),
    );
  },

  async execute(interaction) {
    await interaction.deferReply({ ephemeral: true });
    return interaction.editReply(
      await lookupResource({
        query: interaction.options.getString("query"),
        userId: interaction.user.id,
        ...readFilters(interaction),
      }),
    );
  },
};
