/**
 * What a helper sees when suggesting a reviewed answer: where it comes from, its
 * topic, the form and a private preview. Everything chosen so far is in the custom
 * IDs and everything typed is in the preview's embed, so nothing is stored before
 * it is sent and the buttons keep working after a restart.
 */
const {
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require("discord.js");
const {
  ANSWER_LIMITS,
  ANSWER_REVIEW_MONTHS,
  ANSWER_STATUSES,
  addMonths,
  buildRedditUrl,
  canResubmit,
  isAnswerExpired,
} = require("@ralevel/db");
const { STUDY_COURSES } = require("@ralevel/shared/studySources");
const {
  STUDY_TOPICS,
  describeTopic,
  getSyllabusYears,
  getTopic,
} = require("@ralevel/shared/studyTopics");
const { cleanLine, cleanParagraph, truncate } = require("./definitions");
const { button, notice, questionLabel, row } = require("./helpMessages");

const ANSWER_PREFIX = "ans:";
const ANSWER_COLOR = 0x2ecc71;
const HUB_PAGE_SIZE = 8;
const DEFAULT_MONTHS = 6;

const USER = "(\\d{17,20})";
// A solved question, a Reddit post, or an own suggestion and the version shown
const ORIGIN = "(q\\d{1,9}|r\\w{2,21}\\.[a-z0-9]{4,10}|e\\d{1,9}\\.\\d{1,6})";
const TOPIC = "(\\d{4}-\\d{1,2})";
const ID_FORMATS = [
  [new RegExp(`^ans:(hub):${USER}:(\\d{1,4})$`), ["userId", "page"]],
  [new RegExp(`^ans:(question|link|reddit|mine|open):${USER}$`), ["userId"]],
  [new RegExp(`^ans:(level|topic):${USER}:${ORIGIN}$`), ["userId", "origin"]],
  [new RegExp(`^ans:(form):${USER}:${ORIGIN}:${TOPIC}$`), ["userId", "origin", "topicId"]],
  // The preview. The longest is 89 characters; Discord allows 100.
  [
    new RegExp(`^ans:(retopic|years|date|edit|redo|send|cancel):${USER}:${ORIGIN}:${TOPIC}:(\\d{4}):(\\d{8})$`),
    ["userId", "origin", "topicId", "from", "day"],
  ],
];

const FIELDS = [
  {
    key: "title",
    label: "Title",
    placeholder: "What it explains, e.g. Why g doesn't depend on mass",
    short: true,
  },
  {
    key: "explanation",
    label: "Explanation, in your own words",
    placeholder: "Write it from scratch. No names, student messages or unreleased exam content.",
  },
  {
    key: "misconception",
    label: "Common mistake",
    title: "Common mistake",
    placeholder: "What students often get wrong here, and why",
  },
  {
    key: "source",
    label: "Source",
    title: "Source",
    placeholder: "e.g. 9702 syllabus 2.1, or a textbook and page",
    short: true,
  },
];

const ORIGINAL_ONLY =
  "Write it yourself, from scratch. Leave out names, anything a student or Reddit user wrote, and unreleased exam content.";

/** The parts of a custom ID, or null if it isn't one we'd have made. */
function parseAnswerId(customId) {
  for (const [pattern, names] of ID_FORMATS) {
    const match = pattern.exec(customId);
    if (match) {
      const [, action, ...values] = match;
      return { action, ...Object.fromEntries(names.map((name, i) => [name, values[i]])) };
    }
  }
  return null;
}

/** @returns {{ kind: "question" | "reddit" | "edit", [key: string]: any }} */
function parseOrigin(origin) {
  const [first, second] = origin.slice(1).split(".");
  if (origin.startsWith("q")) return { kind: "question", questionNo: Number(first) };
  if (origin.startsWith("e")) return { kind: "edit", answerNo: Number(first), revision: Number(second) };
  return { kind: "reddit", redditUrl: buildRedditUrl(first, second) };
}

/* ================= STATE ================= */

const toDayId = (reviewBy) => reviewBy.replaceAll("-", "");

/** Topic, years and review date from a preview's custom ID. */
function readScope({ topicId, from, day }) {
  const { course } = getTopic(topicId) ?? {};
  return {
    topicId,
    years: getSyllabusYears(course).find((years) => years.startsWith(from)) ?? "",
    reviewBy: day.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3"),
  };
}

/** What a new suggestion starts with. */
function buildDefaultScope(topicId, now = new Date()) {
  const [years] = getSyllabusYears(getTopic(topicId).course);
  return { topicId, years, reviewBy: addMonths(now, DEFAULT_MONTHS) };
}

const buildPreviewId = (action, { userId, origin, scope }) =>
  `ans:${action}:${userId}:${origin}:${scope.topicId}:${scope.years.slice(0, 4)}:${toDayId(scope.reviewBy)}`;

/* ================= WHERE IT COMES FROM ================= */

const menu = (customId, placeholder, options) =>
  row(new StringSelectMenuBuilder().setCustomId(customId).setPlaceholder(placeholder).addOptions(options));

const hubButton = (userId, page = 1, label = "Back") => button(`ans:hub:${userId}:${page}`, label);

/**
 * The start: solved questions by thread link, so none of the student's words are
 * read or copied.
 * @param {(subjectId: string) => string} nameOf
 */
function buildHub({ userId, page, items, total, nameOf, problem = null }) {
  const pages = Math.max(1, Math.ceil(total / HUB_PAGE_SIZE));
  const lines = items.map((q) => `**${questionLabel(q)}** <#${q.threadId}> · ${truncate(nameOf(q.subjectId), 40)}`);
  return notice(
    [
      problem && `${problem}\n`,
      "**Reviewed answers**",
      "Explain something students often ask. Once someone else approves it and it's on ralevel.com, `/resource` can find it.",
      "",
      `**Solved questions**${pages > 1 ? ` · page ${page} of ${pages}` : ""}`,
      ...(lines.length ? lines : ["None from the last 30 days. You can start from a Reddit post instead."]),
    ]
      .filter((line) => line !== null)
      .join("\n"),
    [
      ...(items.length
        ? [
            menu(
              `ans:question:${userId}`,
              "Choose a solved question",
              items.map((q) => ({
                label: truncate(`${questionLabel(q)} · ${nameOf(q.subjectId)}`, 100),
                value: String(q.questionNo),
              })),
            ),
          ]
        : []),
      row(
        button(`ans:link:${userId}`, "From Reddit"),
        button(`ans:mine:${userId}`, "Your suggestions"),
        button(`hq:queue:${userId}:_all:1`, "Back to queue"),
      ),
      ...(pages > 1
        ? [
            row(
              hubButton(userId, page - 1, "Previous").setDisabled(page <= 1),
              hubButton(userId, page + 1, "Next").setDisabled(page >= pages),
            ),
          ]
        : []),
    ],
  );
}

function buildRedditForm(userId) {
  return new ModalBuilder()
    .setCustomId(`ans:reddit:${userId}`)
    .setTitle("Start from a Reddit post")
    .addComponents(
      row(
        new TextInputBuilder()
          .setCustomId("url")
          .setLabel("Link to the public post")
          .setPlaceholder("https://www.reddit.com/r/alevel/comments/…")
          .setRequired(true)
          .setMaxLength(ANSWER_LIMITS.url)
          .setStyle(TextInputStyle.Short),
      ),
    );
}

/* ================= TOPIC ================= */

const LEVELS = [
  { value: "AS", label: "AS Level" },
  { value: "A2", label: "A Level only (A2)" },
];
const topicOption = ({ id, ref, title }) => ({ label: truncate(`${ref} ${title}`, 100), value: id });

/** @param {string[]} courses  "9702" */
function buildLevelMenu({ userId, origin, courses }) {
  return notice("**Which part of the syllabus is it about?**", [
    menu(
      `ans:level:${userId}:${origin}`,
      "Choose a subject and level",
      courses.flatMap((course) =>
        LEVELS.map(({ value, label }) => ({
          label: `${STUDY_COURSES[course].name} ${course} · ${label}`,
          value: `${course}.${value}`,
        })),
      ),
    ),
    row(hubButton(userId)),
  ]);
}

function buildTopicMenu({ userId, origin, course, level }) {
  const topics = STUDY_TOPICS.filter((t) => t.course === course && t.level === level);
  return notice(`**Choose the topic, then write the answer.**\n${ORIGINAL_ONLY}`, [
    menu(`ans:topic:${userId}:${origin}`, "Choose a topic", topics.map(topicOption)),
    row(hubButton(userId)),
  ]);
}

/* ================= THE ANSWER ================= */

/** What was typed, tidied the way it is saved. */
function readForm(fields) {
  return Object.fromEntries(
    FIELDS.map(({ key, short }) => {
      const value = fields.getTextInputValue(key);
      return [key, (short ? cleanLine(value) : cleanParagraph(value)).slice(0, ANSWER_LIMITS[key])];
    }),
  );
}

/** The form for a new answer, or with `scope`, the one behind a preview's Edit. */
function buildAnswerForm({ userId, origin, topicId, scope = null, draft = {} }) {
  const modal = new ModalBuilder()
    .setCustomId(
      scope ? buildPreviewId("redo", { userId, origin, scope }) : `ans:form:${userId}:${origin}:${topicId}`,
    )
    .setTitle(truncate(getTopic(topicId).title, 45));
  for (const { key, label, placeholder, short } of FIELDS) {
    const input = new TextInputBuilder()
      .setCustomId(key)
      .setLabel(label)
      .setPlaceholder(placeholder)
      .setRequired(true)
      .setMaxLength(ANSWER_LIMITS[key])
      .setStyle(short ? TextInputStyle.Short : TextInputStyle.Paragraph);
    if (draft[key]) input.setValue(draft[key].slice(0, ANSWER_LIMITS[key]));
    modal.addComponents(row(input));
  }
  return modal;
}

function buildAnswerEmbed(draft, { topicId, years }) {
  const embed = new EmbedBuilder()
    .setColor(ANSWER_COLOR)
    .setFooter({ text: `${describeTopic(getTopic(topicId))} · Exams ${years}` });
  if (draft.title) embed.setTitle(draft.title);
  if (draft.explanation) embed.setDescription(draft.explanation);
  for (const { key, title } of FIELDS) {
    if (title && draft[key]) embed.addFields({ name: title, value: draft[key] });
  }
  return embed;
}

/** The answer back from a preview's embed, for sending or editing it. */
function readPreview(message) {
  const embed = message.embeds?.[0];
  return {
    title: embed?.title ?? "",
    explanation: embed?.description ?? "",
    ...Object.fromEntries(
      FIELDS.filter((f) => f.title).map(({ key, title }) => [
        key,
        embed?.fields?.find((f) => f.name === title)?.value ?? "",
      ]),
    ),
  };
}

const formatDay = (day) =>
  new Date(day).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function buildDateOptions(reviewBy, now) {
  const options = ANSWER_REVIEW_MONTHS.map((months) => ({
    label: `Check again in ${months} months`,
    description: formatDay(addMonths(now, months)),
    value: toDayId(addMonths(now, months)),
  }));
  const current = toDayId(reviewBy);
  if (!options.some((o) => o.value === current)) {
    options.unshift({ label: `Check again by ${formatDay(reviewBy)}`, value: current });
  }
  return options.map((o) => ({ ...o, default: o.value === current }));
}

/**
 * The private preview. `problem` is why it can't be sent as it is: the text and
 * every button stay, so nothing has to be typed again.
 */
function buildPreview({ userId, origin, scope, draft, problem = null, now = new Date() }) {
  const id = (action) => buildPreviewId(action, { userId, origin, scope });
  const topic = getTopic(scope.topicId);
  const topics = STUDY_TOPICS.filter((t) => t.course === topic.course && t.level === topic.level);
  return {
    ...notice(
      problem
        ? `${problem}\n**Nothing was sent.** Your text is still here.`
        : `**Check your answer.** Nothing is sent yet.\n${ORIGINAL_ONLY} Someone else reviews it before it's published, and your name isn't shown.`,
      [
        menu(id("retopic"), "Topic", topics.map((t) => ({ ...topicOption(t), default: t.id === topic.id }))),
        menu(
          id("years"),
          "Exam years",
          getSyllabusYears(topic.course).map((years) => ({
            label: `Exams in ${years}`,
            value: years.slice(0, 4),
            default: years === scope.years,
          })),
        ),
        menu(id("date"), "Review date", buildDateOptions(scope.reviewBy, now)),
        row(
          button(id("send"), "Send for review", ButtonStyle.Success),
          button(id("edit"), "Edit"),
          button(id("cancel"), "Cancel"),
        ),
      ],
    ),
    embeds: [buildAnswerEmbed(draft, scope)],
  };
}

function buildSent({ userId, answerNo }) {
  return notice(
    `✅ **Sent for review** as A${answerNo}. Someone else checks it before anything is published. You can follow it in **Your suggestions**.`,
    [row(button(`ans:mine:${userId}`, "Your suggestions"), hubButton(userId))],
  );
}

/* ================= OWN SUGGESTIONS ================= */

const isShown = (answer, now) => ["approved", "published"].includes(answer.status) && !isAnswerExpired(answer, now);
const describeState = (answer, now) =>
  ["approved", "published"].includes(answer.status) && !isShown(answer, now)
    ? "Needs an update"
    : ANSWER_STATUSES[answer.status];

function buildOwnList({ userId, answers, problem = null, now = new Date() }) {
  const back = row(hubButton(userId));
  if (!answers.length) {
    return notice([problem, "You haven't suggested any answers yet."].filter(Boolean).join("\n"), [back]);
  }
  return notice([problem, "**Your suggestions**, latest change first."].filter(Boolean).join("\n"), [
    menu(
      `ans:open:${userId}`,
      "Open one",
      answers.map((a) => ({
        label: truncate(`A${a.answerNo} ${a.title}`, 100),
        description: describeState(a, now),
        value: String(a.answerNo),
      })),
    ),
    back,
  ]);
}

/** One own suggestion. The reviewer's reason is shown, but not who they are. */
function buildOwnAnswer({ userId, answer, now = new Date() }) {
  const last = answer.history.at(-1);
  const reason = ["request", "reject", "withdraw"].includes(last?.action) ? last.reason : null;
  const editable = canResubmit(answer);
  const scope = { topicId: answer.topicId, years: answer.years, reviewBy: answer.reviewBy };
  const edit = { userId, origin: `e${answer.answerNo}.${answer.revision}`, scope };
  return {
    ...notice(
      [
        `**A${answer.answerNo}** · ${describeState(answer, now)}`,
        reason && `**Reason:** ${reason}`,
        isShown(answer, now) && answer.url ? `<${answer.url}>` : null,
        editable ? null : "-# Only reviewers can change it now.",
      ]
        .filter(Boolean)
        .join("\n"),
      [
        row(
          ...(editable ? [button(buildPreviewId("edit", edit), "Edit", ButtonStyle.Primary)] : []),
          button(`ans:mine:${userId}`, "Back"),
        ),
      ],
    ),
    embeds: [buildAnswerEmbed(answer, scope)],
  };
}

module.exports = {
  ANSWER_PREFIX,
  HUB_PAGE_SIZE,
  parseAnswerId,
  parseOrigin,
  readScope,
  buildDefaultScope,
  buildHub,
  buildRedditForm,
  buildLevelMenu,
  buildTopicMenu,
  readForm,
  buildAnswerForm,
  readPreview,
  buildPreview,
  buildSent,
  buildOwnList,
  buildOwnAnswer,
};
