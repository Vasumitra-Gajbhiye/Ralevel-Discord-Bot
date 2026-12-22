const { ModLog } = require("@ralevel/db");
const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  EmbedBuilder,
} = require("discord.js");

const generateId = require("../../utils/generateId.js");
const logModAction = require("../../utils/logModAction");
const { unlockChannel } = require("../../utils/channelLock.js");
const { clearManualLock, withChannelQueue } = require("../../utils/manualLocks.js");
const { channelStillCovered } = require("../../systems/examLockSystem.js");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("unlock")
    .setDescription("Unlock a channel so members can send messages again.")
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)

    .addChannelOption((opt) =>
      opt
        .setName("channel")
        .setDescription("Channel to unlock")
        .setRequired(true),
    )

    .addStringOption((opt) =>
      opt
        .setName("reason")
        .setDescription("Reason for unlocking the channel.")
        .setRequired(true),
    ),

  async execute(interaction) {
    const channel = interaction.options.getChannel("channel");
    const reason = interaction.options.getString("reason");

    const examLocked = await withChannelQueue(channel.id, async () => {
      const covered = await channelStillCovered(channel.id, null, new Date());
      if (!covered) await unlockChannel(channel);
      await clearManualLock(channel.id);
      return covered;
    });

    const actionId = generateId();

    // Modlog entry
    const logReason = `
Action: Channel Unlock
Channel: #${channel.name}
Moderator: ${interaction.user.tag}
Reason: ${reason}
`.trim();

    // DO NOT REMOVE ANY MODLOG.CREATE COMMENTS IN ANY FILE

    // await ModLog.create({
    //   userId: "N/A",
    //   targetChannel: channel.id,
    //   moderatorId: interaction.user.id,
    //   action: "unlock",
    //   reason: logReason,
    //   actionId,
    //   targetTag: "Everyone",
    // });

    await logModAction({
      interaction,
      moderatorTag: interaction.user.tag,
      moderatorId: interaction.user.id,
      action: "unlock-channel",
      reason: examLocked
        ? `${reason} (Discord unlock skipped — exam lock active)`
        : reason,
      actionId,
      channelTag: channel.name,
      channelId: channel.id,
    });

    // Confirmation embed
    const embed = new EmbedBuilder()
      .setColor(examLocked ? 0xff0000 : 0x57f287)
      .setTitle(examLocked ? "🔒 Channel Still Locked for an Exam" : "🔓 Channel Unlocked")
      .addFields(
        { name: "Channel", value: `<#${channel.id}>`, inline: true },
        { name: "Moderator", value: interaction.user.tag, inline: true },
        { name: "Reason", value: reason },
        { name: "Log ID", value: `\`${actionId}\`` },
      )
      .setTimestamp();

    if (examLocked) {
      embed.setDescription(
        "Any manual lock is removed. The channel opens when the exam lock ends. To end it early, use **Operations → Exam locking** in the dashboard.",
      );
    }

    return interaction.reply({ embeds: [embed] });
  },
};
