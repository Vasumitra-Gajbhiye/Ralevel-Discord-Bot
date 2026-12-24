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
    require("./grade-thresholds"),
    require("./exam-timetable"),
    require("./reminders"),
  ],
);
