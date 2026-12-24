const {
  canUseCommand,
  checkStudyAccess,
  findStudySubject,
  isStudyFeatureEnabled,
} = require("../../utils/studyPolicy");
const {
  STATUS_FEATURE,
  STATUS_SETTING_KEY,
  buildDisabledMessage,
  buildOverviewMessage,
  buildStatusMessage,
  buildSubjectPicker,
  checkAllSubjects,
  subjectChoices,
} = require("../../utils/studyStatus");

module.exports = {
  subcommand: (sub) =>
    sub
      .setName("status")
      .setDescription("See which subjects are locked right now")
      .addStringOption((opt) =>
        opt
          .setName("subject")
          .setDescription("Only check this subject. Leave it out to see every locked one")
          .setMaxLength(100)
          .setAutocomplete(true),
      ),

  // Autocomplete skips the dispatcher's role gate, so check it here.
  async autocomplete(interaction) {
    if (
      !isStudyFeatureEnabled(STATUS_FEATURE) ||
      !canUseCommand(STATUS_SETTING_KEY, interaction.member)
    ) {
      return interaction.respond([]);
    }
    return interaction.respond(subjectChoices(interaction.options.getFocused()));
  },

  async execute(interaction) {
    await interaction.deferReply();

    if (!isStudyFeatureEnabled(STATUS_FEATURE)) {
      return interaction.editReply(buildDisabledMessage());
    }

    const typed = interaction.options.getString("subject");
    if (!typed) {
      return interaction.editReply(
        buildOverviewMessage(await checkAllSubjects(interaction.guild), interaction.client),
      );
    }

    const subject = findStudySubject(typed);
    if (!subject) {
      return interaction.editReply(buildSubjectPicker(interaction.user.id));
    }

    const decision = await checkStudyAccess({
      feature: STATUS_FEATURE,
      subject: subject.id,
      guild: interaction.guild,
    });
    return interaction.editReply(buildStatusMessage(decision, interaction.client));
  },
};
