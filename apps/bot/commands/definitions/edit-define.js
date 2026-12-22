const {
  getDefinitionsConfig,
  searchDefinitions,
  resolveDefinition,
  definitionChoice,
  buildEditModal,
} = require("../../utils/definitions");
const {
  getContributionBlock,
  getContributionScope,
} = require("../../utils/definitionCards");

module.exports = {
  // Mounted as /definition edit by definition.js
  subcommand: (subcommand) => subcommand
    .setName("edit")
    .setDescription("Improve a definition (your change is reviewed unless you wrote it as a helper).")
    .addStringOption((opt) =>
      opt
        .setName("term")
        .setDescription("Definition to edit")
        .setRequired(true)
        .setAutocomplete(true),
    ),

  async autocomplete(interaction) {
    const results = await searchDefinitions(
      interaction.options.getFocused(),
      await getContributionScope(interaction, "definition edit"),
    );
    return interaction.respond(results.map(definitionChoice));
  },

  // Opens a pre-filled form; the submission is handled in systems/definitions.js
  async execute(interaction) {
    if (!getDefinitionsConfig().enabled) {
      return interaction.reply({ content: "📘 Definitions are currently turned off." });
    }

    const { definition, others } = await resolveDefinition(
      interaction.options.getString("term", true),
    );
    if (!definition) {
      return interaction.reply({
        content: "❌ No definition found. Pick one from the suggestions list.",
      });
    }
    if (others.length) {
      return interaction.reply({
        content:
          "❌ That term is defined in more than one subject. Pick the exact one from the suggestions list.",
      });
    }

    const blocked = await getContributionBlock(interaction, definition.subjectId);
    if (blocked) return interaction.reply(blocked);

    return interaction.showModal(buildEditModal(definition));
  },
};
