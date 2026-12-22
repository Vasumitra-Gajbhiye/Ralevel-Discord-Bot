/**
 * Report privately: checks, messages and saving, shared by the message action
 * (commands/moderation/report-privately.js) and its menu and buttons
 * (systems/reports.js).
 *
 * Every reply is private. Reporter IDs are part of the button IDs, so never log
 * a whole Discord or database error from here: use logReportError.
 */
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
} = require("discord.js");
const {
  REPORT_CATEGORIES,
  REPORT_COOLDOWN_MS,
  fileReport,
  getMessageUrl,
  getReportCategory,
  hasReported,
  hasReportedSince,
} = require("@ralevel/db");
const { createBoundedSet } = require("./boundedSet");
const { tryGetGuildConfig } = require("./guildConfigStore");
const { canUseCommand, isStudyFeatureEnabled, withTimeout } = require("./studyPolicy");
const { modmailText } = require("./studyStatus");

const REPORTS_FEATURE = "reports";
const REPORT_SETTING_KEY = "Report privately";
const REPORT_PREFIX = "report:";
// Mongoose waits 10s for a lost connection. The member shouldn't.
const STORAGE_TIMEOUT_MS = 8000;

const CATEGORY_IDS = REPORT_CATEGORIES.map((c) => c.id).join("|");
const CUSTOM_ID_RE = new RegExp(
  `^report:(?:(pick)|(cancel)|(send):(${CATEGORY_IDS})):(\\d{17,20}):(\\d{17,20}):(\\d{17,20})$`,
);

// Discord: Unknown Channel, Unknown Message
const GONE_CODES = new Set([10003, 10008]);

// Members with a click being handled. Stops a double click, and two reports sent
// together from getting past the cooldown.
const busyMembers = new Set();
// Replies that ended in a receipt, a refusal or "Cancelled". A click that was
// already on its way must not change what they say.
const finishedReplies = createBoundedSet(1000);

/** Error type and code only: full errors can contain the reporter's ID. */
function logReportError(step, err) {
  console.error(`[reports] ${step} failed: ${err?.name ?? "Error"} ${err?.code ?? ""}`.trim());
}

/* ================= CUSTOM IDS ================= */

const encodeTarget = ({ userId, channelId, messageId }) => `${userId}:${channelId}:${messageId}`;

/** What a menu or button says it acts on, or null if it isn't one we'd have made. */
function parseReportId(customId) {
  const match = CUSTOM_ID_RE.exec(customId);
  if (!match) return null;
  const [, pick, cancel, send, category, userId, channelId, messageId] = match;
  return { action: pick ?? cancel ?? send, category: category ?? null, userId, channelId, messageId };
}

/* ================= MESSAGES ================= */

/** Every message sets all three fields, so an edit clears whatever was there. */
const text = (content, components = []) => ({ content, embeds: [], components });

const modmailHint = (client) => `Need help now? ${modmailText(client)}`;

const buildProblem = (problem, client) => text(`${problem}\n${modmailHint(client)}`);

const buildSendButton = (target, category, label) =>
  new ButtonBuilder()
    .setCustomId(`${REPORT_PREFIX}send:${category}:${encodeTarget(target)}`)
    .setLabel(label)
    .setStyle(ButtonStyle.Danger);

/** Pick a category. With one chosen, this is the preview to confirm or cancel. */
function buildReportForm(target, category = null) {
  const id = encodeTarget(target);
  const chosen = getReportCategory(category);
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`${REPORT_PREFIX}pick:${id}`)
    .setPlaceholder("What's wrong with this message?")
    .addOptions(
      REPORT_CATEGORIES.map((c) => ({
        label: c.label,
        description: c.description,
        value: c.id,
        default: c.id === chosen?.id,
      })),
    );
  const cancel = new ButtonBuilder()
    .setCustomId(`${REPORT_PREFIX}cancel:${id}`)
    .setLabel("Cancel")
    .setStyle(ButtonStyle.Secondary);
  const link = getMessageUrl({ ...target, guildId: tryGetGuildConfig().guildId });

  if (!chosen) {
    return text(
      `**Report privately**\n${link}\nChoose what's wrong. Nothing is sent until you confirm.`,
      [
        new ActionRowBuilder().addComponents(menu),
        new ActionRowBuilder().addComponents(cancel),
      ],
    );
  }

  return text(
    [
      "**Check your report**",
      `Message: ${link}`,
      `Reason: **${chosen.label}**`,
      "",
      "Moderators see the message link and reason, not who reported it. The person who wrote it isn't told.",
    ].join("\n"),
    [
      new ActionRowBuilder().addComponents(menu),
      new ActionRowBuilder().addComponents(
        buildSendButton(target, chosen.id, "Send report"),
        cancel,
      ),
    ],
  );
}

// The same for a first or a fifth report, so it never reveals other reporters.
function buildReceipt(category, client) {
  return text(
    [
      "✅ **Report sent to the moderators.** Thank you.",
      category === "leak" ? "Please don't open, save or pass on the material." : null,
      `Something to add? ${modmailText(client)}`,
    ]
      .filter(Boolean)
      .join("\n"),
  );
}

const ALREADY_REPORTED =
  "ℹ️ You've already reported this message, so there's nothing more to send.";

/**
 * The save may still have gone through, so this offers another try (repeating is
 * safe) but no Cancel, which would claim that nothing was sent.
 */
function buildStorageFailure(client, target) {
  return text(
    `❌ **I couldn't confirm that your report was saved.** Try again, or go straight to the moderators.\n${modmailText(client)}`,
    [new ActionRowBuilder().addComponents(buildSendButton(target, target.category, "Try again"))],
  );
}

/* ================= CHECKS ================= */

/** Why this member can't use reporting at all, or null. */
function getAccessProblem(interaction) {
  const guildId = tryGetGuildConfig()?.guildId;
  if (!guildId || interaction.guild?.id !== guildId) {
    return "❌ Private reporting only works inside the server.";
  }
  if (!isStudyFeatureEnabled(REPORTS_FEATURE)) {
    return "❌ Private reporting isn't turned on right now, so this report can't be sent.";
  }
  if (!canUseCommand(REPORT_SETTING_KEY, interaction.member)) {
    return "❌ You do not have permission to use this command.";
  }
  return null;
}

async function canSeeChannel(channel, member) {
  const permissions = channel.permissionsFor(member);
  if (!permissions?.has(PermissionFlagsBits.ViewChannel)) return false;
  if (channel.type !== ChannelType.PrivateThread) return true;
  if (permissions.has(PermissionFlagsBits.ManageThreads)) return true;
  // Private threads are only visible to people who were added.
  return Boolean(await channel.members.fetch(member.id).catch(() => null));
}

/**
 * Ask Discord about the message again: it may have been deleted, or the member
 * may have lost the channel, since they opened the report.
 * @returns {Promise<{ authorId: string } | { problem: string }>}
 */
async function checkMessage(interaction, { channelId, messageId }) {
  const gone = { problem: "❌ That message or channel isn't there anymore, so this report can't be sent." };
  const unknown = {
    problem: "❌ I can't check that message right now, so this report can't be sent.",
  };
  const fetchFailure = (err) => {
    if (GONE_CODES.has(err?.code)) return gone;
    logReportError("Checking the message", err);
    return unknown;
  };

  let channel;
  try {
    channel = await interaction.guild.channels.fetch(channelId);
  } catch (err) {
    return fetchFailure(err);
  }
  if (!channel?.messages || channel.guildId !== interaction.guild.id) return gone;
  if (!(await canSeeChannel(channel, interaction.member))) {
    return { problem: "❌ You can't see that channel anymore, so this report can't be sent." };
  }

  try {
    const message = await channel.messages.fetch({ message: messageId, force: true });
    if (message.author.id === interaction.user.id) {
      return { problem: "❌ That's your own message. You can delete it yourself." };
    }
    return { authorId: message.author.id };
  } catch (err) {
    return fetchFailure(err);
  }
}

/** Why the member can't report this message now (duplicate or cooldown), or null. */
async function getRepeatProblem({ guildId, messageId, reporterId, now }) {
  const [duplicate, tooSoon] = await Promise.all([
    hasReported({ guildId, messageId, reporterId }),
    hasReportedSince({
      guildId,
      reporterId,
      since: new Date(now.getTime() - REPORT_COOLDOWN_MS),
    }),
  ]);
  if (duplicate) return ALREADY_REPORTED;
  if (tooSoon) {
    return `⏳ You can send one report every ${REPORT_COOLDOWN_MS / 1000} seconds. Nothing was sent. Please try again shortly.`;
  }
  return null;
}

/* ================= STEPS ================= */

/** The reply to Apps → Report privately. */
async function startReport(interaction) {
  const { client } = interaction;
  const problem = getAccessProblem(interaction);
  if (problem) return buildProblem(problem, client);

  const target = {
    userId: interaction.user.id,
    channelId: interaction.channelId,
    messageId: interaction.targetId,
  };
  const checked = await checkMessage(interaction, target);
  if (checked.problem) return buildProblem(checked.problem, client);
  try {
    const repeat = await withTimeout(
      getRepeatProblem({
        guildId: interaction.guild.id,
        messageId: target.messageId,
        reporterId: target.userId,
        now: new Date(),
      }),
      STORAGE_TIMEOUT_MS,
    );
    if (repeat) return buildProblem(repeat, client);
  } catch (err) {
    logReportError("Reading reports", err);
    return buildProblem("❌ I can't take reports right now.", client);
  }
  return buildReportForm(target);
}

/** The preview for the chosen category. Saves nothing. */
function previewReport(interaction, target) {
  const problem = getAccessProblem(interaction);
  if (problem) return buildProblem(problem, interaction.client);
  return buildReportForm(target, interaction.values[0]);
}

/** Check everything again, then save. */
async function sendReport(interaction, target) {
  const { client } = interaction;
  const checked = await checkMessage(interaction, target);
  // After the Discord requests, so a switch turned off meanwhile still counts.
  const problem = getAccessProblem(interaction) ?? checked.problem;
  if (problem) return buildProblem(problem, client);

  const guildId = interaction.guild.id;
  const { channelId, messageId, category, userId: reporterId } = target;
  const now = new Date();
  try {
    const repeat = await withTimeout(
      getRepeatProblem({ guildId, messageId, reporterId, now }),
      STORAGE_TIMEOUT_MS,
    );
    if (repeat) return buildProblem(repeat, client);

    const { authorId } = checked;
    const result = await withTimeout(
      fileReport({ guildId, channelId, messageId, authorId, reporterId, category, now }),
      STORAGE_TIMEOUT_MS,
    );
    if (result === "duplicate") return buildProblem(ALREADY_REPORTED, client);
  } catch (err) {
    logReportError("Saving a report", err);
    return buildStorageFailure(client, target);
  }
  return buildReceipt(category, client);
}

const STEPS = {
  pick: previewReport,
  send: sendReport,
  cancel: () => text("Cancelled. Nothing was sent."),
};

/**
 * Handle a click on a report. Null when there is nothing to change: the member's
 * last click is still being handled, or this report is already finished.
 */
async function continueReport(interaction, target) {
  const { id } = interaction.message;
  if (busyMembers.has(target.userId) || finishedReplies.has(id)) return null;
  busyMembers.add(target.userId);
  try {
    const result = await STEPS[target.action](interaction, target);
    if (result.components.length === 0) finishedReplies.add(id);
    return result;
  } finally {
    busyMembers.delete(target.userId);
  }
}

module.exports = {
  REPORT_PREFIX,
  REPORT_SETTING_KEY,
  parseReportId,
  logReportError,
  modmailHint,
  startReport,
  continueReport,
};
