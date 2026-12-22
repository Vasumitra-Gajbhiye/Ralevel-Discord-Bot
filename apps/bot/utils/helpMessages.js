/**
 * What the help queue shows: the question form, its private preview and the card
 * in the question's thread. The preview uses the same embed as the card, so what
 * the student confirms is what is posted.
 *
 * The student's words are only ever in Discord. Buttons read them back from the
 * message they are on, never from the database.
 */
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require("discord.js");
const { REGULATIONS_URL } = require("../systems/ruleSync");
const { cleanLine, cleanParagraph, truncate } = require("./definitions");
const { STUDY_STATES } = require("./studyPolicy");

const HELP_PREFIX = "hq:";
const HELP_COLOR = 0x00aeef;
const NO_MENTIONS = { parse: [] };

const SNOWFLAKE = "(\\d{17,20})";
const SUBJECT = "([a-z0-9-]{1,50})";
// The longest is exactly Discord's limit of 100 characters.
const ID_FORMATS = [
  [new RegExp(`^hq:(ask|pick|cancel):${SNOWFLAKE}:${SNOWFLAKE}$`), ["userId", "channelId"]],
  [new RegExp(`^hq:(post|edit):${SNOWFLAKE}:${SNOWFLAKE}:${SUBJECT}$`), ["userId", "channelId", "subjectId"]],
  [new RegExp(`^hq:(form|redo):${SNOWFLAKE}:${SUBJECT}$`), ["channelId", "subjectId"]],
];

// Short enough for every field to fit in an embed and be read on a phone.
const FIELDS = [
  {
    key: "stuck",
    label: "What are you stuck on?",
    placeholder: "One question. \"I don't know where to start\" is fine too.",
    required: true,
    max: 600,
  },
  {
    key: "tried",
    label: "What have you tried? (optional)",
    title: "Tried so far",
    placeholder: "Your working, or the step where it goes wrong",
    max: 900,
  },
  {
    key: "reference",
    label: "Paper or question (optional)",
    title: "Paper or question",
    placeholder: "e.g. 9702/21 May/June 2024 Q3",
    max: 80,
    short: true,
  },
];

const questionLabel = ({ questionNo }) => `Q${questionNo}`;
const threadPrefix = (question) => `${questionLabel(question)} · `;

/** The parts of a custom ID, or null if it isn't one we'd have made. */
function parseHelpId(customId) {
  for (const [pattern, names] of ID_FORMATS) {
    const match = pattern.exec(customId);
    if (match) {
      const [, action, ...values] = match;
      return { action, ...Object.fromEntries(names.map((name, i) => [name, values[i]])) };
    }
  }
  return null;
}

/* ================= THE QUESTION ================= */

/** Links must show where they go: the bot posts this text under its own name. */
const showLinks = (text) => text.replace(/\]\(/g, "] (");

// Embed fields hold 1024 characters.
const MAX_VALUE = 1000;

/** What was typed into the form, tidied. Cleaning it twice changes nothing. */
function readForm(fields) {
  return Object.fromEntries(
    FIELDS.map(({ key, short }) => {
      const value = fields.getTextInputValue(key);
      const tidy = showLinks(short ? cleanLine(value) : cleanParagraph(value));
      return [key, truncate(tidy, MAX_VALUE)];
    }),
  );
}

function buildQuestionEmbed(subject, draft) {
  const embed = new EmbedBuilder()
    .setColor(HELP_COLOR)
    .setTitle(truncate(`${subject.label} question`, 256))
    .setDescription(draft.stuck);
  for (const { key, title } of FIELDS) {
    if (title && draft[key]) embed.addFields({ name: title, value: draft[key] });
  }
  return embed;
}

/** The question back from a preview's embed, for posting or editing it. */
function readPreview(message) {
  const embed = message.embeds?.[0];
  return Object.fromEntries(
    FIELDS.map(({ key, title }) => [
      key,
      (title ? embed?.fields?.find((f) => f.name === title)?.value : embed?.description) ?? "",
    ]),
  );
}

function buildThreadName(question, draft) {
  return truncate(`${threadPrefix(question)}${cleanLine(draft.stuck)}`, 100);
}

/* ================= PRIVATE STEPS ================= */

/** Sets every field, so an edit clears whatever was there. */
const notice = (content, components = []) => ({
  content,
  embeds: [],
  components,
  allowedMentions: NO_MENTIONS,
});

const button = (customId, label, style = ButtonStyle.Secondary) =>
  new ButtonBuilder().setCustomId(customId).setLabel(label).setStyle(style);
const row = (...components) => new ActionRowBuilder().addComponents(...components);

const buildAskButton = (userId, channelId, label = "Ask a helper") =>
  button(`hq:ask:${userId}:${channelId}`, label, ButtonStyle.Primary);

/** The form. `redo` puts the result in the message it was opened from. */
function buildQuestionForm({ channelId, subject, redo = false, draft = {} }) {
  const modal = new ModalBuilder()
    .setCustomId(`hq:${redo ? "redo" : "form"}:${channelId}:${subject.id}`)
    .setTitle(truncate(`Ask about ${subject.label}`, 45));
  for (const { key, label, placeholder, required = false, max, short } of FIELDS) {
    const input = new TextInputBuilder()
      .setCustomId(key)
      .setLabel(label)
      .setPlaceholder(placeholder)
      .setRequired(required)
      .setMaxLength(max)
      .setStyle(short ? TextInputStyle.Short : TextInputStyle.Paragraph);
    if (draft[key]) input.setValue(draft[key].slice(0, max));
    modal.addComponents(row(input));
  }
  return modal;
}

function buildSubjectPicker({ userId, channelId, subjects }) {
  return notice("This channel covers several subjects. Which one is your question about?", [
    row(
      new StringSelectMenuBuilder()
        .setCustomId(`hq:pick:${userId}:${channelId}`)
        .setPlaceholder("Choose a subject")
        .addOptions(subjects.slice(0, 25).map((s) => ({ label: truncate(s.label, 100), value: s.id }))),
    ),
    row(button(`hq:cancel:${userId}:${channelId}`, "Cancel")),
  ]);
}

function buildPreview({ userId, channelId, roleId, subject, draft, suggestion }) {
  const target = `${userId}:${channelId}`;
  return {
    content: [
      suggestion ? `**This might answer it:** ${suggestion}\nStill stuck? Post your question below.\n` : null,
      "**Check your question.** Nothing is posted yet.",
      `It will be public in a new thread in <#${channelId}>, with your name on it. <@&${roleId}> will be pinged once.`,
    ]
      .filter(Boolean)
      .join("\n"),
    embeds: [buildQuestionEmbed(subject, draft)],
    components: [
      row(
        button(`hq:post:${target}:${subject.id}`, "Post question", ButtonStyle.Success),
        button(`hq:edit:${target}:${subject.id}`, "Edit"),
        button(`hq:cancel:${target}`, "Cancel"),
      ),
    ],
    allowedMentions: NO_MENTIONS,
  };
}

function buildRestrictedText(decision, consequence) {
  const icon = decision.state === STUDY_STATES.restricted ? "🔴" : "🟡";
  return `${icon} ${decision.displayReason} ${consequence} Server rules: <${REGULATIONS_URL}>`;
}

/* ================= THE THREAD ================= */

/** The first message in the question's thread. The only one that pings the role. */
function buildCard({ question, roleId, subject, draft }) {
  return {
    content: `<@&${roleId}> <@${question.askerId}> needs help with **${subject.label}**.`,
    embeds: [buildQuestionEmbed(subject, draft).setFooter({ text: questionLabel(question) })],
    allowedMentions: { parse: [], roles: [roleId], users: [question.askerId] },
    // If Discord got the first try, a retry returns the same message.
    nonce: `help-${question.questionNo}`,
    enforceNonce: true,
  };
}

module.exports = {
  HELP_PREFIX,
  NO_MENTIONS,
  questionLabel,
  threadPrefix,
  parseHelpId,
  readForm,
  readPreview,
  buildThreadName,
  notice,
  row,
  button,
  buildAskButton,
  buildQuestionForm,
  buildSubjectPicker,
  buildPreview,
  buildRestrictedText,
  buildCard,
};
