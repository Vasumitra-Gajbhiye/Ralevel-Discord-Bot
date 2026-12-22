// commands/helper/helper.js
const { HelperRole } = require("@ralevel/db");

const {
  SlashCommandBuilder,
  ButtonBuilder,
  ButtonStyle,
  ActionRowBuilder,
  EmbedBuilder,
} = require("discord.js");

const { getGuildConfig } = require("../../utils/guildConfigStore");
const { getHelpChannelIds, getHomeChannelId, isHelpChannel } = require("../../utils/helpAccess");
const { showQueue } = require("../../utils/helpActions");
const { startQuestion } = require("../../utils/helpAsking");

/** discord.js gives every collector failure the same code and names the reason in the text. */
const isTimeout = (err) =>
  err?.code === "InteractionCollectorError" && err.message.endsWith("reason: time");

const usesHelpQueue = (interaction) => isHelpChannel(getHomeChannelId(interaction.channel));

module.exports = {
  // Previews are private whatever the dashboard says, see systems/commands.js.
  alwaysPrivate: usesHelpQueue,
  data: new SlashCommandBuilder()
    .setName("helper")
    .setDescription(
      "Request help from the assigned subject helper in this channel."
    ),

  async execute(interaction) {
    if (usesHelpQueue(interaction)) {
      const { guild, member } = interaction;
      // Helpers get the queue, which has a button to ask. Students get the form.
      if ((await getHelpChannelIds(member, guild)).length) {
        await interaction.deferReply({ ephemeral: true });
        return interaction.editReply(await showQueue(interaction));
      }
      return startQuestion(interaction, getHomeChannelId(interaction.channel));
    }

    // Everywhere else: ping the helper role after a short wait.
    const channelId = interaction.channel.id;

    // Fetch helper role assigned to this channel
    const helperData = await HelperRole.findOne({ channelId });
    if (!helperData) {
      return interaction.reply({
        content:
          "⚠️ This channel does not have a helper role assigned.\nAsk a staff member to run **/sethelper @role** in this channel.",
        ephemeral: true,
      });
    }

    const helperRoleId = helperData.roleId;
    const pingDelayMs = getGuildConfig().helper?.pingDelayMs ?? 10_000;
    const pingDelaySec = Math.max(1, Math.ceil(pingDelayMs / 1000));

    // Cancel request button
    const cancelBtn = new ButtonBuilder()
      .setCustomId("cancel_request")
      .setLabel("Cancel Request")
      .setStyle(ButtonStyle.Danger);

    const row = new ActionRowBuilder().addComponents(cancelBtn);

    const triggerTime = Math.floor(Date.now() / 1000) + pingDelaySec;
    const relativeTime = `<t:${triggerTime}:R>`;

    const embed = new EmbedBuilder()
      .setTitle("⏳ Helper Request Pending")
      .setDescription(
        `A helper will be pinged **${relativeTime}**.\n\n` +
          `If your issue is solved before that, click **Cancel Request** to stop the ping.`
      )
      .setColor("#00AEEF");

    const msg = await interaction.reply({
      embeds: [embed],
      components: [row],
    });

    let button;
    try {
      button = await msg.awaitMessageComponent({
        filter: (i) => i.user.id === interaction.user.id,
        time: pingDelayMs,
      });
    } catch (err) {
      // Only running out of time means help is still wanted. Anything else, such
      // as a deleted message, must not ping the role.
      if (!isTimeout(err)) throw err;
      await interaction.channel.send({
        content: `📩 <@&${helperRoleId}> — help requested by <@${interaction.user.id}>`,
      });

      // Clean chat
      return interaction.deleteReply();
    }

    await button.update({
      content: "✅ Helper request cancelled.",
      embeds: [],
      components: [],
    });
  },
};
