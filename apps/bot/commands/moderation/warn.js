const { ModLog, Warning } = require("@ralevel/db");
const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  EmbedBuilder,
} = require("discord.js");
const crypto = require("crypto");
const logModAction = require("../../utils/logModAction");
const modPoints = require("../../utils/modPoints");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("warn")
    .setDescription("Warn a user.")
    .addUserOption((opt) =>
      opt.setName("user").setDescription("User to warn").setRequired(true),
    )
    .addStringOption((opt) =>
      opt
        .setName("reason")
        .setDescription("Reason for warning")
        .setRequired(true),
    ),

  async execute(interaction) {
    await interaction.deferReply();

    const user = interaction.options.getUser("user");
    const reason = interaction.options.getString("reason");

    return modPoints.withUserLock(user.id, async () => {
      const actionId = crypto.randomUUID();
      const preview = await modPoints.previewInfraction(user.id, "warn");
      const expiresAt = modPoints.computeExpiresAt("warn");
      const expiresTs = expiresAt ? Math.floor(expiresAt.getTime() / 1000) : null;

      await Warning.create({
        userId: user.id,
        userTag: user.tag,
        moderatorId: interaction.user.id,
        moderatorTag: interaction.user.tag,
        reason,
        actionId,
        expiresAt,
      });

      // Log action (DB + channel)
      await logModAction({
        interaction,
        userId: user.id,
        userTag: user.tag,
        moderatorTag: interaction.user.tag,
        moderatorId: interaction.user.id,
        action: "warn",
        reason,
        actionId,
      });

      await modPoints.recordPoints({
        preview,
        userId: user.id,
        userTag: user.tag,
        sourceActionId: actionId,
        moderatorId: interaction.user.id,
        moderatorTag: interaction.user.tag,
        reason,
        expiresAt,
      });
      const enforcement = await modPoints.enforceThreshold({
        interaction,
        preview,
        user,
        userId: user.id,
        userTag: user.tag,
        reason,
      });
      await modPoints.logAutoBan({
        interaction,
        preview,
        enforcement,
        userId: user.id,
        userTag: user.tag,
      });

      // DM the user (the auto-ban sends its own ban DM instead)
      if (!enforcement.banned) {
        const pointsExtra = modPoints.buildInfractionDmExtra(preview, {
          reason,
          serverName: interaction.guild.name,
          userTag: user.tag,
          userId: user.id,
        });
        const expiryLine = expiresTs
          ? `\nThis warning expires <t:${expiresTs}:D>.`
          : "";
        try {
          await user.send(
            `⚠️ You have been warned in **r/Alevel**.\nReason: **${reason}**${expiryLine}${pointsExtra}`,
          );
        } catch {
          // ignore if DMs are closed
        }
      }

      const pointsField = modPoints.buildPointsField(preview, enforcement);

      // Confirmation embed
      const embed = new EmbedBuilder()
        .setTitle("User Warned ✅")
        .setColor("Yellow")
        .addFields(
          { name: "User", value: `<@${user.id}>`, inline: true },
          { name: "Reason", value: reason, inline: true },
          {
            name: "Expires",
            value: expiresTs ? `<t:${expiresTs}:R>` : "Never",
            inline: true,
          },
          { name: "Action ID", value: actionId, inline: false },
        )
        .setTimestamp();
      if (pointsField) embed.addFields(pointsField);

      return interaction.editReply({ embeds: [embed] });
    });
  },
};
