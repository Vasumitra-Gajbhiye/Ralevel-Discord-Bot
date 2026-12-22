const { openReminders } = require("../../systems/examReminders");

module.exports = {
  // Someone's exam times are never shown to others, whatever the dashboard says.
  alwaysPrivate: true,
  subcommand: (sub) =>
    sub
      .setName("reminders")
      .setDescription("Get a private DM before an exam, at a time you enter yourself"),
  execute: openReminders,
};
