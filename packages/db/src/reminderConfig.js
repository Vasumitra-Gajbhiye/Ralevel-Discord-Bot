/**
 * Rules for exam reminders (/study reminders). Kept free of Mongoose, like the
 * other config files here.
 */
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const REMINDER_LIMIT = 20;
const REMINDER_MAX_DAYS_AHEAD = 366;
// A reminder is deleted this long after its exam, paused or not.
const REMINDER_KEEP_MS = DAY_MS;

// Earliest first. An alert that is later than `lateMs` is skipped, not sent.
const REMINDER_ALERTS = {
  day: { label: "1 day before", beforeMs: DAY_MS, lateMs: 6 * HOUR_MS },
  hour: { label: "1 hour before", beforeMs: HOUR_MS, lateMs: 20 * 60 * 1000 },
};

const getAlertTime = (startsAt, alert) =>
  new Date(startsAt.getTime() - REMINDER_ALERTS[alert].beforeMs);

/** The chosen alerts that are still to come after `after`, earliest first. */
function getUpcomingAlerts({ startsAt, alerts }, after) {
  return Object.keys(REMINDER_ALERTS)
    .filter((alert) => alerts.includes(alert))
    .map((alert) => ({ alert, at: getAlertTime(startsAt, alert) }))
    .filter(({ at }) => at > after);
}

/** Whether it's too late to send the alert that was due at `nextAt`. */
function isAlertTooLate({ startsAt, nextAlert, nextAt }, now) {
  return now >= startsAt || now - nextAt > REMINDER_ALERTS[nextAlert].lateMs;
}

module.exports = {
  REMINDER_ALERTS,
  REMINDER_KEEP_MS,
  REMINDER_LIMIT,
  REMINDER_MAX_DAYS_AHEAD,
  getUpcomingAlerts,
  isAlertTooLate,
};
