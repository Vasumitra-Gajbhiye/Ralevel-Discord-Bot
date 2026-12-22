const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require("discord.js");
const {
  ANSWER_RETENTION_DAYS,
  HELP_RETENTION_DAYS,
  REPORT_RETENTION_DAYS,
  XP_GRANT_RETENTION_DAYS,
} = require("@ralevel/db");
const {
  isContentOptedOut,
  setContentOptOut,
} = require("../../utils/contentOptOut");
const {
  getDeletionCooldownRemaining,
  getStoredUserData,
  deleteUserData,
} = require("../../utils/deleteUserData");

const PRIVACY_POLICY_URL =
  "https://ralevel.com/legal/ralevel-bot/privacy-policy";
const CONFIRM_TIMEOUT_MS = 60_000;

const OPT_OUT_SCOPE =
  "Covers reputation thank-you detection on your messages and sticky line counting. " +
  "It does not cover modmail or moderator DM conversations (you're sending those to staff through the bot) " +
  "or moderation tools such as /purge filters. XP counts your messages but never reads their text.";

// The same text for everyone. This reply can be made public in the dashboard, so
// it must never say whether this member has sent a report.
const REPORTS_NOTE = `If you've used **Report privately**, your ID is kept with the report so it's counted once. Moderators aren't shown it, and it's deleted ${REPORT_RETENTION_DAYS} days after the case closes.`;

const HELP_NOTE = `Questions you asked with **/helper** or took as a helper: IDs, status and times, never the text. Deleted ${HELP_RETENTION_DAYS} days after a question is solved or closed, or once an exam lock on its thread ends if that's later.`;

const ANSWERS_NOTE = `Reviewed answers you suggested as a helper: the text and your ID, which reviewers aren't shown. Rejected and withdrawn ones are deleted after ${ANSWER_RETENTION_DAYS} days.`;

const REMINDERS_NOTE =
  "Exam reminders you turned on with **/study reminders**: your ID, exam time, time zone, subject, choices and how the last DM went. Deleted a day after the exam, or as soon as you cancel one. If you leave the server, they're deleted when the bot sees that you've left, which can take longer if it was offline.";

const DEFINITIONS_NOTE =
  "Glossary definitions you wrote or suggested with **/definition**: the text, your ID and your Discord name.";

const NOT_DELETED =
  "Moderation records (warnings, notes, timeouts, bans, reports about your messages), modmail tickets, confessions, " +
  "certificates, XP bans and rep bans are **not** deleted. Contact staff through modmail about those.";

function guildIdOf(interaction) {
  return interaction.guildId || process.env.GUILD_ID;
}

function cooldownText(remainingMs) {
  const unix = Math.ceil((Date.now() + remainingMs) / 1000);
  return `⏳ You can only delete your data once every 24 hours. Try again <t:${unix}:R>.`;
}

async function handleStatus(interaction) {
  const data = await getStoredUserData(
    guildIdOf(interaction),
    interaction.user.id,
  );

  const embed = new EmbedBuilder()
    .setTitle("🔒 Your Privacy Settings")
    .setColor("#00AEEF")
    .addFields(
      {
        name: "Message-content processing",
        value: `${data.contentOptOut ? "**Off** (you've opted out)" : "**On**"}\n${OPT_OUT_SCOPE}`,
      },
      {
        name: "What the bot stores about you",
        value: [
          `• XP: **${data.xp}** (messages counted: **${data.messages}**)`,
          `• How many messages you sent between XP updates, about every 90 seconds (kept ${XP_GRANT_RETENTION_DAYS} days)`,
          `• Reputation: **${data.rep}**`,
          "• Which messages you gave or received rep for (kept 30 days)",
          `• Poll votes: **${data.pollVotes}**`,
          "• Your privacy preferences",
          `• ${DEFINITIONS_NOTE}`,
        ].join("\n"),
      },
      {
        name: "Study features and reports",
        value: [
          `• ${HELP_NOTE}`,
          `• ${ANSWERS_NOTE}`,
          `• ${REMINDERS_NOTE}`,
          `• ${REPORTS_NOTE}`,
        ].join("\n"),
      },
      {
        name: "Deleting your data",
        value: `\`/privacy delete-my-data\` removes your XP, message count, reputation (and rep records), poll votes, exam reminders, the records of your help questions, answers you suggested that were never approved, your ID in approved answers and private reports, and your ID and name in glossary definitions. If an exam lock is on a help question's thread, your ID goes at once and the rest when the lock ends. Threads and messages in Discord stay.\n${NOT_DELETED}`,
      },
      { name: "Privacy policy", value: PRIVACY_POLICY_URL },
    )
    .setTimestamp();

  return interaction.reply({ embeds: [embed] });
}

async function handleMessageContent(interaction) {
  // "off" turns message-content processing off, i.e. opts the member out.
  const optOut = interaction.options.getString("setting", true) === "off";
  await setContentOptOut(interaction.user.id, optOut);

  return interaction.reply({
    content: optOut
      ? `✅ Message-content processing is **off**. The bot will no longer read the text of your messages for reputation or sticky counting. You can still receive rep from others and give it with **Apps → Give Rep** on a message.\n-# ${OPT_OUT_SCOPE}`
      : "✅ Message-content processing is **on**. Your thank-you messages can award reputation again.",
  });
}

async function handleDeleteMyData(interaction) {
  const userId = interaction.user.id;

  const remaining = await getDeletionCooldownRemaining(userId);
  if (remaining > 0) {
    return interaction.reply({ content: cooldownText(remaining) });
  }

  // Scoped to the invoking user so nobody else's click can match.
  const confirmId = `privacy-delete-confirm:${userId}`;
  const cancelId = `privacy-delete-cancel:${userId}`;
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(confirmId)
      .setLabel("Confirm")
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(cancelId)
      .setLabel("Cancel")
      .setStyle(ButtonStyle.Secondary),
  );

  const response = await interaction.reply({
    content: [
      "⚠️ **Delete your data?** This can't be undone.",
      "",
      "This permanently deletes your **XP and message count**, **reputation** (and records of rep you gave or received), **poll votes**, **exam reminders** (none are sent after this) and the records of your **help questions** (their threads stay, but leave the queue; if one is locked for an exam, your ID goes now and the rest when the lock ends), and removes rank / reputation roles they earned you. It also deletes **answers you suggested** that were never approved, and removes your ID from approved ones and from any **private reports** you've sent, and your ID and name from **glossary definitions** you wrote or suggested; those stay.",
      "Your message-content setting is kept.",
      "",
      NOT_DELETED,
      "",
      `-# This confirmation expires in ${CONFIRM_TIMEOUT_MS / 1000} seconds.`,
    ].join("\n"),
    components: [row],
  });

  let button;
  try {
    button = await response.awaitMessageComponent({
      filter: (i) =>
        i.user.id === userId && [confirmId, cancelId].includes(i.customId),
      time: CONFIRM_TIMEOUT_MS,
    });
  } catch {
    return interaction.editReply({
      content: "⌛ Timed out — nothing was deleted.",
      components: [],
    });
  }

  if (button.customId === cancelId) {
    return button.update({ content: "Cancelled — nothing was deleted.", components: [] });
  }

  // Re-check in case a second confirmation was opened in parallel.
  const remainingNow = await getDeletionCooldownRemaining(userId);
  if (remainingNow > 0) {
    return button.update({ content: cooldownText(remainingNow), components: [] });
  }

  await button.deferUpdate();
  const result = await deleteUserData({
    guild: interaction.guild,
    guildId: guildIdOf(interaction),
    userId,
  });

  if (result.busy) {
    return interaction.editReply({
      content: "⏳ An XP sync is running right now, so nothing was deleted. Please try again in a minute.",
      components: [],
    });
  }

  return interaction.editReply({
    content: [
      "🗑️ Your data has been deleted: XP, message count, reputation, poll votes, exam reminders, help question records, any pending XP, your ID in private reports, and your ID and name in glossary definitions. The record of a help question whose thread is locked for an exam goes when the lock ends.",
      isContentOptedOut(userId)
        ? "Message-content processing is still **off** for you."
        : "Message-content processing is **on** (`/privacy message-content off` to opt out).",
      "If you keep chatting, new XP will be counted from zero.",
    ].join("\n"),
    components: [],
  });
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName("privacy")
    .setDescription("View or change what the bot stores about you.")
    .addSubcommand((sub) =>
      sub
        .setName("status")
        .setDescription("See your privacy settings and what the bot stores about you."),
    )
    .addSubcommand((sub) =>
      sub
        .setName("message-content")
        .setDescription("Turn off (or back on) the bot reading your message text.")
        .addStringOption((opt) =>
          opt
            .setName("setting")
            .setDescription("Off = the bot stops reading your message text")
            .setRequired(true)
            .addChoices(
              { name: "on", value: "on" },
              { name: "off", value: "off" },
            ),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("delete-my-data")
        .setDescription("Delete your XP, message count, reputation, poll votes and exam reminders."),
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    if (sub === "status") return handleStatus(interaction);
    if (sub === "message-content") return handleMessageContent(interaction);
    if (sub === "delete-my-data") return handleDeleteMyData(interaction);
  },
};
