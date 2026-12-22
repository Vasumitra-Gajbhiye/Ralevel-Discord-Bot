/**
 * What /study reminders shows: the form, its private preview, the list and one
 * reminder. Also the DM itself.
 *
 * Until "Turn on" is pressed nothing is saved: the choice travels in the preview's
 * custom IDs, and what was typed into a form that failed a check is read back from
 * the reply. Never log a custom ID from here: it holds the exam time and zone.
 */
const { createHash } = require("node:crypto");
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
const { REMINDER_ALERTS, REMINDER_LIMIT, getUpcomingAlerts } = require("@ralevel/db");
const { cleanLine, truncate } = require("./definitions");
const { tryGetGuildConfig } = require("./guildConfigStore");
const { findTimeZone, formatLocal, formatOffset, toFormValues } = require("./reminderTimes");
const { getStudySubjects } = require("./studyPolicy");
const { MAX_OPTIONS, REFERENCE_COLOR } = require("./studyReference");

const REMINDER_PREFIX = "er:";
const NO_MENTIONS = { parse: [] };
const NEW = "new";

/* ================= CUSTOM IDS ================= */

const USER = "(\\d{17,20})";
const ALERTS = "(dh|d|h)";
const REMINDER = "([0-9a-f]{12})\\.(\\d{1,5})";
const TARGET = "(new|[0-9a-f]{12}\\.\\d{1,5})";
// The longest is just under Discord's limit of 100 characters.
const ID_FORMATS = [
  // A checked choice: turn it on, change its alerts, show its preview, edit it
  [
    new RegExp(`^er:(on|set|see|edit):${USER}:([0-9a-z]{5,6}):([\\w+/-]{1,32}):([0-9a-f]{8}|-):${ALERTS}:${TARGET}$`),
    ["userId", "minutes", "timeZone", "subjectHash", "alertCode", "target"],
  ],
  // The form, or a reply to one that failed a check
  [new RegExp(`^er:(form|fix|zone):${USER}:${ALERTS}:${TARGET}$`), ["userId", "alertCode", "target"]],
  [new RegExp(`^er:(list|add|pick|stop):${USER}$`), ["userId"]],
  // A saved reminder
  [new RegExp(`^er:(show|open|hold|go|del):${USER}:${REMINDER}$`), ["userId", "reminderId", "revision"]],
];

/** The parts of a custom ID, or null if it isn't one we'd have made. */
function parseReminderId(customId) {
  for (const [pattern, names] of ID_FORMATS) {
    const match = pattern.exec(customId);
    if (match) {
      const [, action, ...values] = match;
      return { action, ...Object.fromEntries(names.map((name, i) => [name, values[i]])) };
    }
  }
  return null;
}

const ALERT_CODES = { dh: ["day", "hour"], d: ["day"], h: ["hour"] };
const toAlertCode = (alerts) =>
  Object.keys(ALERT_CODES).find((code) => ALERT_CODES[code].join() === [...alerts].sort().join());

// Subject IDs can be too long for a custom ID.
const hashSubject = (id) => createHash("sha256").update(id).digest("hex").slice(0, 8);

const toReminderTarget = ({ _id, revision }) => `${_id}.${revision}`;

/** @param {object} choice  { startsAt, timeZone, subject, alerts, target } */
function buildChoiceId(action, userId, { startsAt, timeZone, subject, alerts, target }) {
  return [
    `${REMINDER_PREFIX}${action}`,
    userId,
    Math.floor(startsAt.getTime() / 60_000).toString(36),
    timeZone,
    subject ? hashSubject(subject.id) : "-",
    toAlertCode(alerts),
    target,
  ].join(":");
}

/**
 * The choice in a preview's custom ID, checked again. `gone` means its subject or
 * zone isn't available anymore.
 */
function readChoice({ minutes, timeZone, subjectHash, alertCode, target }) {
  const subject = getStudySubjects().find((s) => hashSubject(s.id) === subjectHash) ?? null;
  return {
    startsAt: new Date(parseInt(minutes, 36) * 60_000),
    timeZone,
    subject,
    alerts: ALERT_CODES[alertCode] ?? [],
    target,
    gone: findTimeZone(timeZone).zone !== timeZone || (subjectHash !== "-" && !subject),
  };
}

/** What a saved or new choice is about, for the store: { reminderId, revision } or null */
function readTarget(target) {
  if (target === NEW) return null;
  const [reminderId, revision] = target.split(".");
  return { reminderId, revision: Number(revision) };
}

/** A saved reminder as a choice. A subject that was removed is left out. */
function toChoice(reminder) {
  return {
    startsAt: reminder.startsAt,
    timeZone: reminder.timeZone,
    subject: getStudySubjects().find((s) => s.id === reminder.subjectId) ?? null,
    alerts: reminder.alerts,
    target: toReminderTarget(reminder),
  };
}

/* ================= PARTS ================= */

/** Sets every field, so an edit clears whatever was there. */
const notice = (content, components = []) => ({
  content,
  embeds: [],
  components,
  allowedMentions: NO_MENTIONS,
});

const button = (customId, label, style = ButtonStyle.Secondary) =>
  new ButtonBuilder().setCustomId(customId).setLabel(label).setStyle(style);
const row = (...items) => new ActionRowBuilder().addComponents(...items);
const listButton = (userId) => button(`er:list:${userId}`, "My reminders");

const stamp = (date, style) => `<t:${Math.floor(date.getTime() / 1000)}:${style}>`;
const subjectName = (subject) => subject?.label ?? "Exam";

const SELF_ENTERED =
  "⚠️ **You entered this time yourself.** It doesn't come from your exam board, your centre or this server. If your centre gives you a different date or time, follow your centre and change it here.";

const commandName = () =>
  `/${tryGetGuildConfig()?.commandDisplayNames?.study || "study"} reminders`;

/* ================= THE FORM ================= */

const FIELDS = [
  {
    key: "date",
    label: "Exam date from your centre",
    title: "Date",
    placeholder: "Year-month-day, e.g. 2027-05-12",
    max: 20,
  },
  {
    key: "time",
    label: "Local start time from your centre",
    title: "Time",
    placeholder: "24-hour clock, e.g. 09:00 or 13:30",
    max: 20,
  },
  {
    key: "zone",
    label: "Your centre's time zone",
    title: "Time zone",
    placeholder: "e.g. Asia/Kolkata or Europe/London",
    max: 60,
  },
  {
    key: "subject",
    label: "Subject (optional)",
    title: "Subject",
    placeholder: "A subject in this server, e.g. Physics or 9702",
    max: 60,
    optional: true,
  },
];

function buildReminderForm({ userId, alertCode = "dh", target = NEW, typed = {} }) {
  return new ModalBuilder()
    .setCustomId(`er:form:${userId}:${alertCode}:${target}`)
    .setTitle(target === NEW ? "New exam reminder" : "Change exam reminder")
    .addComponents(
      ...FIELDS.map(({ key, label, placeholder, max, optional }) => {
        const input = new TextInputBuilder()
          .setCustomId(key)
          .setLabel(label)
          .setPlaceholder(placeholder)
          .setStyle(TextInputStyle.Short)
          .setRequired(!optional)
          .setMaxLength(max);
        // An empty value isn't allowed.
        if (typed[key]) input.setValue(truncate(typed[key], max));
        return row(input);
      }),
    );
}

const readForm = (fields) =>
  Object.fromEntries(
    FIELDS.map(({ key, max }) => [key, truncate(cleanLine(fields.getTextInputValue(key)), max)]),
  );

const EMPTY = "(empty)";

/** What was typed, back from the reply to a form that failed a check. */
function readTyped(message) {
  const fields = message?.embeds?.[0]?.fields ?? [];
  return Object.fromEntries(
    FIELDS.map(({ key, title }) => {
      const value = fields.find((f) => f.name === title)?.value ?? "";
      return [key, value === EMPTY ? "" : value];
    }),
  );
}

/** A choice as the form takes it. */
const toTyped = ({ startsAt, timeZone, subject }) => ({
  ...toFormValues(startsAt, timeZone),
  zone: timeZone,
  subject: subject?.label ?? "",
});

/** Say what is wrong and keep everything that was typed. */
function buildProblemMessage(problem, { typed, userId, alertCode, target, zones = [] }) {
  const id = (action) => `er:${action}:${userId}:${alertCode}:${target}`;
  const components = [];
  if (zones.length) {
    components.push(
      row(
        new StringSelectMenuBuilder()
          .setCustomId(id("zone"))
          .setPlaceholder("Choose your centre's time zone")
          .addOptions(zones.slice(0, MAX_OPTIONS).map((zone) => ({ label: zone, value: zone }))),
      ),
    );
  }
  components.push(row(button(id("fix"), "Fix it", ButtonStyle.Primary), listButton(userId)));
  return {
    content: `❌ ${problem} Nothing has been saved.`,
    embeds: [
      new EmbedBuilder().setColor(REFERENCE_COLOR).addFields(
        FIELDS.map(({ key, title }) => ({ name: title, value: typed[key] || EMPTY, inline: true })),
      ),
    ],
    components,
    allowedMentions: NO_MENTIONS,
  };
}

/** The clocks go back, so this local time comes round twice. */
function buildRepeatedTimeMessage(choices, { userId }) {
  const [first] = choices;
  return notice(
    [
      `The clocks go back that day in ${first.timeZone}, so **${formatLocal(first.startsAt, first.timeZone)}** happens twice. Ask your centre which one they mean.`,
      ...choices.map(
        ({ startsAt, timeZone }, i) =>
          `${i === 0 ? "First" : "Second"}: ${formatOffset(startsAt, timeZone)}, ${stamp(startsAt, "F")} on your device`,
      ),
      "Nothing has been saved yet.",
    ].join("\n"),
    [
      row(
        ...choices.map((choice, i) =>
          button(buildChoiceId("see", userId, choice), i === 0 ? "The first one" : "The second one"),
        ),
        button(buildChoiceId("edit", userId, first), "Change"),
      ),
    ],
  );
}

/* ================= THE PREVIEW ================= */

function buildPreview(choice, { userId, now }) {
  const { startsAt, timeZone, subject, alerts, target } = choice;
  const upcoming = getUpcomingAlerts(choice, now);
  const skipped = alerts.length - upcoming.length;
  return {
    content: "**Check this before you turn it on.** Nothing has been saved yet.",
    embeds: [
      new EmbedBuilder()
        .setColor(REFERENCE_COLOR)
        .setTitle(truncate(`${subjectName(subject)} reminder`, 256))
        .setDescription(SELF_ENTERED)
        .addFields(
          {
            name: "Your centre's local time",
            value: `**${formatLocal(startsAt, timeZone)}**\n${timeZone}, ${formatOffset(startsAt, timeZone)}`,
          },
          {
            name: "The same moment on your device",
            value: `${stamp(startsAt, "F")}\nIf that looks wrong, check the time zone.`,
          },
          {
            name: "When I'll send you a DM",
            value: [
              ...upcoming.map(({ alert, at }) => `${REMINDER_ALERTS[alert].label}: ${stamp(at, "f")}`),
              ...(skipped ? ["The earlier one has already passed."] : []),
            ].join("\n"),
          },
          {
            name: "What is saved",
            value:
              "Your user ID, this time, the time zone, the subject and these choices. It's deleted a day after the exam, or as soon as you cancel it or leave the server.",
          },
        ),
    ],
    components: [
      row(
        new StringSelectMenuBuilder()
          .setCustomId(buildChoiceId("set", userId, choice))
          .setPlaceholder("When to remind you")
          .addOptions(
            Object.entries(ALERT_CODES).map(([code, list]) => ({
              label: list.map((alert) => REMINDER_ALERTS[alert].label).join(" and "),
              value: code,
              default: code === toAlertCode(alerts),
            })),
          ),
      ),
      row(
        button(
          buildChoiceId("on", userId, choice),
          target === NEW ? "Turn on reminder" : "Save changes",
          ButtonStyle.Success,
        ),
        button(buildChoiceId("edit", userId, choice), "Change"),
        button(`er:stop:${userId}`, "Don't save"),
      ),
    ],
    allowedMentions: NO_MENTIONS,
  };
}

function buildSavedMessage(reminder, { userId, isNew }) {
  return notice(
    [
      `✅ ${isNew ? "Reminder on" : "Changes saved"} for ${stamp(reminder.startsAt, "F")}. Next DM: ${stamp(reminder.nextAt, "f")}.`,
      "I can only reach you if you allow DMs from this server's members. If one doesn't get through, it isn't posted anywhere else, so don't rely on this alone.",
    ].join("\n"),
    [row(listButton(userId))],
  );
}

/* ================= THE LIST ================= */

const RESULTS = {
  closed: "⚠️ The last DM didn't get through. Allow DMs from this server's members.",
  failed: "⚠️ Discord refused the last DM.",
  unsure: "⚠️ The last DM may not have arrived. It isn't sent twice.",
  skipped: "⚠️ The last DM was skipped because it was too late, or you couldn't use this command then.",
};

function describeNext({ paused, nextAlert, nextAt }) {
  if (paused) return "⏸️ Paused";
  if (!nextAlert) return "No more DMs";
  return `Next DM ${stamp(nextAt, "R")}`;
}

function describeReminder(reminder) {
  const { startsAt, timeZone, lastResult } = reminder;
  return [
    `**${subjectName(toChoice(reminder).subject)}** · ${stamp(startsAt, "F")}`,
    `${formatLocal(startsAt, timeZone)} in ${timeZone} · ${describeNext(reminder)}`,
    ...(RESULTS[lastResult] ? [RESULTS[lastResult]] : []),
  ].join("\n");
}

const optionLabel = (reminder) =>
  truncate(
    `${subjectName(toChoice(reminder).subject)} · ${formatLocal(reminder.startsAt, reminder.timeZone)}`,
    100,
  );

function buildReminderList(reminders, { userId, note = "" }) {
  const addButton = button(`er:add:${userId}`, "Add a reminder", ButtonStyle.Primary);
  if (reminders.length === 0) {
    return notice(
      [
        ...(note ? [note] : []),
        "**You have no exam reminders.**",
        "Add one with the date, start time and time zone your centre gave you. I'll send you a DM before it, and nobody else sees it.",
      ].join("\n"),
      [row(addButton)],
    );
  }
  return {
    content: note,
    embeds: [
      new EmbedBuilder()
        .setColor(REFERENCE_COLOR)
        .setTitle(`Your exam reminders (${reminders.length} of ${REMINDER_LIMIT})`)
        .setDescription(reminders.map(describeReminder).join("\n\n"))
        .setFooter({ text: "You entered these times yourself. Your centre's instructions come first." }),
    ],
    components: [
      row(
        new StringSelectMenuBuilder()
          .setCustomId(`er:pick:${userId}`)
          .setPlaceholder("Change, pause or cancel one")
          .addOptions(
            reminders.map((r) => ({ label: optionLabel(r), value: toReminderTarget(r) })),
          ),
      ),
      ...(reminders.length < REMINDER_LIMIT ? [row(addButton)] : []),
    ],
    allowedMentions: NO_MENTIONS,
  };
}

function buildReminderDetail(reminder, { userId, note = "" }) {
  const id = (action) => `er:${action}:${userId}:${toReminderTarget(reminder)}`;
  return {
    content: note,
    embeds: [
      new EmbedBuilder()
        .setColor(REFERENCE_COLOR)
        .setTitle("Exam reminder")
        .setDescription(
          [
            describeReminder(reminder),
            `DMs: ${reminder.alerts.map((alert) => REMINDER_ALERTS[alert].label).join(" and ")}`,
            "",
            SELF_ENTERED,
          ].join("\n"),
        ),
    ],
    components: [
      row(
        button(id("open"), "Change", ButtonStyle.Primary),
        reminder.paused ? button(id("go"), "Resume") : button(id("hold"), "Pause"),
        button(id("del"), "Cancel reminder", ButtonStyle.Danger),
        listButton(userId),
      ),
    ],
    allowedMentions: NO_MENTIONS,
  };
}

/* ================= THE DM ================= */

/**
 * @param {string | null} request.subjectLabel  null when it wasn't given or can't be named now
 */
function buildReminderDm({ reminder, subjectLabel, guildName }) {
  const { startsAt, timeZone } = reminder;
  return {
    content: [
      `⏰ **${subjectLabel ? `${subjectLabel} exam` : "Exam"} ${stamp(startsAt, "R")}**`,
      `You entered: ${formatLocal(startsAt, timeZone)} in ${timeZone}. On this device: ${stamp(startsAt, "F")}`,
      "Check your centre's instructions. If they're different, follow your centre.",
      `-# You set this up in ${guildName}. Use ${commandName()} there to change or stop it.`,
    ].join("\n"),
    allowedMentions: NO_MENTIONS,
  };
}

module.exports = {
  REMINDER_PREFIX,
  NEW,
  notice,
  parseReminderId,
  buildChoiceId,
  readChoice,
  readTarget,
  toChoice,
  toTyped,
  toAlertCode,
  ALERT_CODES,
  buildReminderForm,
  readForm,
  readTyped,
  buildProblemMessage,
  buildRepeatedTimeMessage,
  buildPreview,
  buildSavedMessage,
  buildReminderList,
  buildReminderDetail,
  buildReminderDm,
};
