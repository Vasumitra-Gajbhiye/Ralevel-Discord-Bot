/**
 * What members can do with /study reminders, for the command and its form, menus
 * and buttons (systems/examReminders.js). Every step checks the switch, the server
 * and the member's roles again, and only ever looks up that member's own reminders.
 */
const {
  REMINDER_LIMIT,
  REMINDER_MAX_DAYS_AHEAD,
  cancelReminder,
  createReminder,
  getReminder,
  getUpcomingAlerts,
  listReminders,
  setReminderPaused,
  updateReminder,
} = require("@ralevel/db");
const { tryGetGuildConfig } = require("./guildConfigStore");
const {
  ALERT_CODES,
  buildPreview,
  buildProblemMessage,
  buildReminderDetail,
  buildReminderForm,
  buildReminderList,
  buildRepeatedTimeMessage,
  buildSavedMessage,
  notice,
  readChoice,
  readForm,
  readTarget,
  readTyped,
  toAlertCode,
  toChoice,
  toTyped,
} = require("./reminderMessages");
const { findMoments, findTimeZone, readLocalTime } = require("./reminderTimes");
const {
  canUseCommand,
  findStudySubject,
  getStudySubjects,
  isStudyFeatureEnabled,
} = require("./studyPolicy");

const REMINDERS_FEATURE = "reminders";
const REMINDERS_SETTING_KEY = "study reminders";
const DAY_MS = 24 * 60 * 60 * 1000;

const isRemindersEnabled = () => isStudyFeatureEnabled(REMINDERS_FEATURE);

/** Why this member can't use reminders right now, or null. */
function getAccessProblem({ guild, member }) {
  // Settings are loaded for one server only.
  if (!guild || guild.id !== tryGetGuildConfig()?.guildId) {
    return "Exam reminders can only be used in the r/alevel server.";
  }
  if (!isRemindersEnabled()) {
    return "Exam reminders aren't turned on right now, so no DMs are sent. Saved ones are deleted a day after the exam, or now with `/privacy delete-my-data`.";
  }
  if (!canUseCommand(REMINDERS_SETTING_KEY, member)) {
    return "❌ You do not have permission to use this command.";
  }
  return null;
}

const ownerOf = (interaction) => ({ guildId: interaction.guild.id, userId: interaction.user.id });

/* ================= CHECKING WHAT WAS TYPED ================= */

/** An enabled exam subject by ID, name, code or the start of its name. Never free text. */
function findSubject(text) {
  const exact = findStudySubject(text);
  if (exact) return exact.enabled === false ? null : exact;
  const query = text.toLowerCase();
  const close = getStudySubjects().filter((s) => s.label.toLowerCase().startsWith(query));
  return close.length === 1 ? close[0] : null;
}

/** Why a moment can't have a reminder, or null. */
function getTimeProblem({ startsAt, alerts }, now) {
  if (startsAt <= now) return "That date and time have already passed.";
  if (startsAt - now > REMINDER_MAX_DAYS_AHEAD * DAY_MS) {
    return "That's more than a year away. Check the year.";
  }
  if (!getUpcomingAlerts({ startsAt, alerts }, now).length) {
    return "That's too soon: the reminder you chose would already have gone out.";
  }
  return null;
}

/** The preview for a form, or what to fix with everything they typed still there. */
function checkForm(typed, { userId, alertCode, target, now }) {
  const fail = (problem, zones) =>
    buildProblemMessage(problem, { typed, userId, alertCode, target, zones });

  const { local, problem } = readLocalTime(typed.date, typed.time);
  if (problem === "date") return fail("I couldn't read that date. Write it as year-month-day, like `2027-05-12`.");
  if (problem === "time") return fail("I couldn't read that time. Use the 24-hour clock, like `09:00` or `13:30`.");

  const { zone, suggestions, outdated } = findTimeZone(typed.zone);
  if (outdated) {
    return fail(
      `My clock data for ${outdated} is out of date, so I could get the time wrong. Please tell the moderators.`,
    );
  }
  if (!zone) {
    return suggestions.length
      ? fail("That isn't a full time zone name. Is it one of these?", suggestions)
      : fail(
          "I don't know that time zone. Use a region and city, like `Asia/Kolkata`. Short names like IST can mean several places.",
        );
  }
  const subject = typed.subject ? findSubject(typed.subject) : null;
  if (typed.subject && !subject) {
    return fail("That isn't one of this server's exam subjects. Try its full name or code, or leave it empty.");
  }

  const moments = findMoments(local, zone);
  if (!moments.length) {
    return fail(
      `The clocks go forward that day in ${zone}, so that time doesn't exist. Check it with your centre.`,
    );
  }
  let alerts = ALERT_CODES[alertCode];
  // A day's notice alone is no use for an exam within a day.
  if (!getUpcomingAlerts({ startsAt: moments[0], alerts }, now).length) alerts = ALERT_CODES.h;
  const choices = moments.map((startsAt) => ({ startsAt, timeZone: zone, subject, alerts, target }));
  const timeProblem = getTimeProblem(choices[choices.length - 1], now);
  if (timeProblem) return fail(timeProblem);
  return choices.length > 1
    ? buildRepeatedTimeMessage(choices, { userId })
    : buildPreview(choices[0], { userId, now });
}

/* ================= STEPS ================= */

async function showList(interaction, note) {
  const owner = ownerOf(interaction);
  return buildReminderList(await listReminders(owner), { userId: owner.userId, note });
}

const GONE = "That reminder doesn't exist anymore.";
const CHANGED = "That reminder has changed since. This is how it is now.";

/** One reminder as it is now, or the list if it's gone. */
async function showReminder(interaction, reminderId, note) {
  const owner = ownerOf(interaction);
  const reminder = await getReminder({ ...owner, reminderId });
  if (!reminder) return showList(interaction, GONE);
  return buildReminderDetail(reminder, { userId: owner.userId, note });
}

function submitForm(interaction, { userId, alertCode, target, now }) {
  return checkForm(readForm(interaction.fields), { userId, alertCode, target, now });
}

/** A zone chosen for a form that failed on it. */
function chooseZone(interaction, { userId, alertCode, target, now }) {
  const typed = { ...readTyped(interaction.message), zone: interaction.values[0] };
  return checkForm(typed, { userId, alertCode, target, now });
}

/** The preview again, for a checked choice. `alertCode` replaces its alerts. */
function showPreview(interaction, target, alertCode = target.alertCode) {
  const choice = readChoice({ ...target, alertCode });
  const problem = choice.gone ? "That subject or time zone isn't available anymore." : getTimeProblem(choice, target.now);
  if (!problem) return buildPreview(choice, target);
  return buildProblemMessage(problem, {
    typed: toTyped(choice),
    userId: target.userId,
    alertCode: target.alertCode,
    target: target.target,
  });
}

/** "Turn on" or "Save changes": the only place a reminder is written. */
async function turnOn(interaction, target) {
  const choice = readChoice(target);
  // Time may have passed since the preview, so everything is checked again.
  if (choice.gone || getTimeProblem(choice, target.now)) return showPreview(interaction, target);

  const { userId, now } = target;
  const saved = readTarget(target.target);
  const details = {
    ...ownerOf(interaction),
    startsAt: choice.startsAt,
    timeZone: choice.timeZone,
    subjectId: choice.subject?.id ?? "",
    alerts: choice.alerts,
    now,
  };
  const result = saved
    ? await updateReminder({ ...details, ...saved })
    : await createReminder(details);

  switch (result.status) {
    case "created":
    case "saved":
      return buildSavedMessage(result.reminder, { userId, isNew: !saved });
    case "exists":
      return showList(interaction, "You already have a reminder for that date and time, so nothing was added.");
    case "limit":
      return showList(interaction, `You can have up to ${REMINDER_LIMIT} reminders. Cancel one first.`);
    case "changed":
      return showReminder(interaction, saved.reminderId, CHANGED);
    default:
      return showList(interaction, GONE);
  }
}

async function setPaused(interaction, { reminderId, revision, now }, paused) {
  const { status, reminder } = await setReminderPaused({
    ...ownerOf(interaction),
    reminderId,
    revision: Number(revision),
    paused,
    now,
  });
  if (status === "missing") return showList(interaction, GONE);
  if (status === "changed") return showReminder(interaction, reminderId, CHANGED);
  return buildReminderDetail(reminder, {
    userId: interaction.user.id,
    note: paused ? "⏸️ Paused. No DMs until you resume it." : "▶️ Resumed. DMs that were missed aren't sent.",
  });
}

async function cancel(interaction, { reminderId }) {
  const deleted = await cancelReminder({ ...ownerOf(interaction), reminderId });
  return showList(interaction, deleted ? "🗑️ Reminder cancelled and deleted." : GONE);
}

/* ================= FORMS ================= */

/** The form to open for a button, or null if its reminder is gone. */
async function findForm(interaction, target) {
  const { action, userId } = target;
  if (action === "add") return buildReminderForm({ userId });
  if (action === "fix") {
    return buildReminderForm({ ...target, typed: readTyped(interaction.message) });
  }
  if (action === "edit") return buildReminderForm({ ...target, typed: toTyped(readChoice(target)) });

  const reminder = await getReminder({ ...ownerOf(interaction), reminderId: target.reminderId });
  if (!reminder) return null;
  const choice = toChoice(reminder);
  return buildReminderForm({
    userId,
    alertCode: toAlertCode(choice.alerts),
    target: choice.target,
    typed: toTyped(choice),
  });
}

module.exports = {
  REMINDERS_FEATURE,
  REMINDERS_SETTING_KEY,
  GONE,
  cancel,
  chooseZone,
  findForm,
  getAccessProblem,
  isRemindersEnabled,
  notice,
  setPaused,
  showList,
  showPreview,
  showReminder,
  submitForm,
  turnOn,
};
