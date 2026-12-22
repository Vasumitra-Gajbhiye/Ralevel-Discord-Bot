const {
  canUseCommand,
  checkStudyAccess,
  findStudySubject,
  isStudyFeatureEnabled,
  subjectsForChannel,
} = require("../../utils/studyPolicy");
const {
  STATUS_FEATURE,
  STATUS_SETTING_KEY,
  buildDisabledMessage,
  buildStatusMessage,
  buildSubjectPicker,
  subjectChoices,
} = require("../../utils/studyStatus");

module.exports = {
  subcommand: (sub) =>
    sub
      .setName("status")
      .setDescription("Check whether a subject can be discussed right now")
      .addStringOption((opt) =>
        opt
          .setName("subject")
          .setDescription("Subject to check (default: this channel's subject)")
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
    const here = typed ? [] : subjectsForChannel(interaction.channel);
    const subject = typed
      ? findStudySubject(typed)
      : here.length === 1
        ? here[0]
        : null;

    if (!subject) {
      return interaction.editReply(
        buildSubjectPicker({
          userId: interaction.user.id,
          subjects: here,
          unknownInput: Boolean(typed),
        }),
      );
    }

    const decision = await checkStudyAccess({
      feature: STATUS_FEATURE,
      subject: subject.id,
      guild: interaction.guild,
    });
    return interaction.editReply(buildStatusMessage(decision, interaction.client));
  },
};
