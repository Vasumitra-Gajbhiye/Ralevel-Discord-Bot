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
const {
  HELP_CLAIM_MS,
  HELP_CLOSE_REASONS,
  HELP_LATE_MS,
  getMessageUrl,
} = require("@ralevel/db");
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
  // The queue: a filter is a subject ID, _all or _late
  [new RegExp(`^hq:(queue|open):${SNOWFLAKE}:(_all|_late|[a-z0-9-]{1,50}):(\\d{1,4})$`), ["userId", "filter", "page"]],
  [new RegExp(`^hq:(filter):${SNOWFLAKE}$`), ["userId"]],
  // Actions on a question, from its card or from the queue
  [/^hq:(card|list):(take|release|detail|close|reopen):(\d{1,9})$/, ["step", "questionNo"]],
  [/^hq:(reason):(\d{1,9})$/, ["questionNo"]],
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

/** A question that can't be posted. The text stays, to copy or, with `target`, to edit. */
function buildRefusal({ problem, subject, draft, target = null }) {
  const controls = target && [
    row(
      button(`hq:edit:${target.userId}:${target.channelId}:${subject.id}`, "Edit"),
      button(`hq:cancel:${target.userId}:${target.channelId}`, "Cancel"),
    ),
  ];
  return {
    ...notice(`${problem}\nNothing was posted.`, controls ?? []),
    embeds: subject && draft.stuck ? [buildQuestionEmbed(subject, draft)] : [],
  };
}

function buildRestrictedText(decision, consequence) {
  const icon = decision.state === STUDY_STATES.restricted ? "🔴" : "🟡";
  return `${icon} ${decision.displayReason} ${consequence} Server rules: <${REGULATIONS_URL}>`;
}

/* ================= THE THREAD ================= */

const CLAIM_MINUTES = HELP_CLAIM_MS / 60_000;

/** One line on where the question is. `subjectName` is for the exam pause. */
function describeStatus(question, subjectName) {
  const { status, assigneeId, needsDetail, threadLocked } = question;
  if (status === "solved") {
    const { guildId, threadId, solvedReplyId } = question;
    const url = getMessageUrl({ guildId, channelId: threadId, messageId: solvedReplyId });
    return `✅ **Solved** by this reply: ${url}`;
  }
  if (status === "closed") return `🔒 **Closed:** ${HELP_CLOSE_REASONS[question.closeReason]}.`;
  if (threadLocked) return `🔴 **Paused** while ${subjectName} is restricted. It reopens by itself.`;
  if (needsDetail) return `💬 **Waiting for more detail** from <@${question.askerId}>.`;
  if (assigneeId) return `🙋 <@${assigneeId}> **is helping.** Others can still reply.`;
  return "🟡 **Waiting for a helper.** Anyone can reply.";
}

/** What can be done with the question now. `place` is "card" or "list". */
function buildActions(question, place) {
  const action = (step, label, style) =>
    button(`hq:${place}:${step}:${question.questionNo}`, label, style);
  if (question.status !== "open") {
    return question.closeReason === "gone" ? [] : [action("reopen", "Reopen")];
  }
  return [
    question.assigneeId
      ? action("release", "Release")
      : action("take", "Take question", ButtonStyle.Success),
    ...(question.needsDetail ? [] : [action("detail", "Needs detail")]),
    action("close", "Close"),
  ];
}

function buildCardState(question, intro, subjectName) {
  const actions = buildActions(question, "card");
  return {
    content: [
      intro,
      describeStatus(question, subjectName),
      question.status === "open" && !question.threadLocked
        ? "-# Got your answer? Open the menu of the reply that helped and choose **Apps → Mark solved**."
        : null,
    ]
      .filter(Boolean)
      .join("\n"),
    components: actions.length ? [row(...actions)] : [],
  };
}

/** The card after a change. The student's words are in its embed, which stays as it is. */
function buildCardUpdate(message, question, subjectName) {
  const [intro] = message.content.split("\n");
  return { ...buildCardState(question, intro, subjectName), allowedMentions: NO_MENTIONS };
}

/** The first message in the question's thread. The only one that pings the role. */
function buildCard({ question, roleId, subject, draft }) {
  return {
    // Still "posting" until this message is there
    ...buildCardState(
      { ...question, status: "open" },
      `<@&${roleId}> <@${question.askerId}> needs help with **${subject.label}**.`,
      subject.label,
    ),
    embeds: [buildQuestionEmbed(subject, draft).setFooter({ text: questionLabel(question) })],
    allowedMentions: { parse: [], roles: [roleId], users: [question.askerId] },
    // If Discord got the first try, a retry returns the same message.
    nonce: `help-${question.questionNo}`,
    enforceNonce: true,
  };
}

/** Ask the student for more. Pings only them. */
function buildDetailRequest(question) {
  return {
    content: `💬 <@${question.askerId}> a helper needs a bit more to go on. Add the full question, your working, or the step where you got stuck.`,
    allowedMentions: { parse: [], users: [question.askerId] },
  };
}

/** Staff choose why they are closing a question. */
function buildCloseReasons(question) {
  const reasons = ["duplicate", "spam", "withdrawn"];
  return notice(`Why are you closing **${questionLabel(question)}**? The reason is shown in its thread.`, [
    row(
      new StringSelectMenuBuilder()
        .setCustomId(`hq:reason:${question.questionNo}`)
        .setPlaceholder("Choose a reason")
        .addOptions(reasons.map((value) => ({ label: HELP_CLOSE_REASONS[value], value }))),
    ),
  ]);
}

/* ================= THE QUEUE ================= */

const QUEUE_PAGE_SIZE = 8;
const plural = (count, noun) => `${count} ${noun}${count === 1 ? "" : "s"}`;

function buildQueueLine(question, subjectName, now) {
  const waiting = Math.floor(question.waitingSince.getTime() / 1000);
  const late = !question.assigneeId && now - question.waitingSince >= HELP_LATE_MS;
  const state = question.threadLocked
    ? "🔴 paused"
    : question.needsDetail
      ? "💬 needs detail"
      : question.assigneeId
        ? `🙋 <@${question.assigneeId}>`
        : null;
  return [
    `**${questionLabel(question)}** <#${question.threadId}>`,
    truncate(subjectName, 40),
    `${late ? "⏰ " : ""}<t:${waiting}:R>`,
    state,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * The private queue. Titles come from Discord through the thread links, so this
 * holds none of the students' words.
 * @param {{ id: string, label: string }[]} subjects  the filters to offer
 * @param {boolean} showAnswers  the way to suggest reviewed answers (systems/communityAnswers.js)
 */
function buildQueue({ userId, filter, page, items, total, lateCount, subjects, askChannelId, showAnswers = false, now }) {
  const pages = Math.max(1, Math.ceil(total / QUEUE_PAGE_SIZE));
  const nameOf = (id) => subjects.find((s) => s.id === id)?.label ?? id;
  const lines = items.map((q) => buildQueueLine(q, nameOf(q.subjectId), now));
  const go = (target, label, disabled = false) =>
    button(`hq:queue:${userId}:${filter}:${target}`, label).setDisabled(disabled);

  const filters = [
    { label: "All my subjects", value: "_all" },
    { label: "Unclaimed for over 2 hours", value: "_late" },
    ...subjects.slice(0, 23).map((s) => ({ label: truncate(s.label, 100), value: s.id })),
  ].map((option) => ({ ...option, default: option.value === filter }));

  return notice(
    [
      `**Help queue** · ${plural(total, "question")}, oldest first${pages > 1 ? ` · page ${page} of ${pages}` : ""}`,
      lateCount ? `⏰ ${lateCount} unclaimed for over 2 hours` : null,
      "",
      ...(lines.length ? lines : ["Nothing is waiting here. 🎉"]),
    ]
      .filter((line) => line !== null)
      .join("\n"),
    [
      row(
        new StringSelectMenuBuilder()
          .setCustomId(`hq:filter:${userId}`)
          .setPlaceholder("Filter")
          .addOptions(filters),
      ),
      ...(items.length
        ? [
            row(
              new StringSelectMenuBuilder()
                .setCustomId(`hq:open:${userId}:${filter}:${page}`)
                .setPlaceholder("Take or manage a question")
                .addOptions(
                  items.map((q) => ({
                    label: truncate(`${questionLabel(q)} · ${nameOf(q.subjectId)}`, 100),
                    value: String(q.questionNo),
                  })),
                ),
            ),
          ]
        : []),
      row(
        ...(pages > 1
          ? [go(page - 1, "Previous", page <= 1), go(page + 1, "Next", page >= pages)]
          : []),
        go(page, "Refresh"),
        ...(askChannelId ? [buildAskButton(userId, askChannelId, "Ask a question")] : []),
        ...(showAnswers ? [button(`ans:hub:${userId}:1`, "Reviewed answers")] : []),
      ),
    ],
  );
}

/** One question opened from the queue, with an optional result of the last action. */
function buildQueueItem({ userId, question, subjectName, result = null }) {
  return notice(
    [
      result,
      `**${questionLabel(question)}** · ${subjectName} · <#${question.threadId}>`,
      describeStatus(question, subjectName),
    ]
      .filter(Boolean)
      .join("\n"),
    [
      row(
        ...buildActions(question, "list"),
        button(`hq:queue:${userId}:_all:1`, "Back to queue"),
      ),
    ],
  );
}

module.exports = {
  HELP_PREFIX,
  CLAIM_MINUTES,
  QUEUE_PAGE_SIZE,
  NO_MENTIONS,
  questionLabel,
  threadPrefix,
  parseHelpId,
  readForm,
  readPreview,
  buildThreadName,
  notice,
  button,
  row,
  buildAskButton,
  buildQuestionForm,
  buildSubjectPicker,
  buildPreview,
  buildRefusal,
  buildRestrictedText,
  buildCard,
  buildCardUpdate,
  buildDetailRequest,
  buildCloseReasons,
  buildQueue,
  buildQueueItem,
};
