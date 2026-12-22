const { SlashCommandBuilder } = require("discord.js");
const { buildSubcommandCommand } = require("../../utils/subcommandCommand");

module.exports = buildSubcommandCommand(
  new SlashCommandBuilder()
    .setName("study")
    .setDescription("Study tools for A Level subjects"),
  [
    require("./status"),
    require("./table"),
    require("./element"),
    require("./formula"),
    require("./results"),
    require("./exams"),
    require("./reminders"),
  ],
);
